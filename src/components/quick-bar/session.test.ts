// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { initialState, type Action, type Bot, type Message } from "@/state/store";
import { reducer } from "@/state/store/reducer";
import { handleQuickAction, quickAnswer } from "./session";

const bot = (id: string, extras: Partial<Bot> = {}) => ({
  id, name: id, threadId: id + "-chat", messages: [], tasks: [], color: "green", ...extras,
}) as Bot;
const bots = [bot("wren"), bot("finch", { chiefOfStaff: true }), bot("other", { ownerUserId: "someone" }), bot("hidden", { hidden: true })];
const dispatch = vi.fn<(action: Action) => void>();
const start = (viewer = "local-owner") => handleQuickAction({ kind: "start" }, null, bots, viewer, false, dispatch, vi.fn())!;
beforeEach(() => { localStorage.clear(); dispatch.mockClear(); });

it("remembers only a messaged bot per viewer, falling back to the viewer's primary bot", () => {
  const first = start();
  expect(first.botId).toBe("finch");
  const choice = handleQuickAction({ kind: "choose", botId: "wren" }, first, bots, first.viewer, false, dispatch, vi.fn());
  expect(choice?.botId).toBe("wren");
  handleQuickAction({ kind: "close" }, choice, bots, first.viewer, false, dispatch, vi.fn());
  expect(start().botId).toBe("finch");
  const menu = handleQuickAction({ kind: "start", botId: "wren" }, null, bots, first.viewer, false, dispatch, vi.fn());
  expect(start().botId).toBe("finch");
  handleQuickAction({ kind: "send", botId: "wren", text: "Hi" }, menu, bots, first.viewer, false, dispatch, vi.fn());
  expect(start().botId).toBe("wren");
  expect(start("another").botId).toBe("finch");
  for (const botId of ["hidden", "other"]) {
    handleQuickAction({ kind: "send", botId, text: "Test" }, { ...first, botId }, bots, first.viewer, false, dispatch, vi.fn());
  }
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(start().botId).toBe("wren");
});

it("sends once through the store, follows the same reconciled messages and opens their thread", () => {
  const first = start();
  const { botId, threadId, viewer } = first;
  const sent = handleQuickAction({ kind: "send", botId, text: "Hello" }, first, bots, viewer, false, dispatch, vi.fn())!;
  expect(dispatch).toHaveBeenCalledTimes(1);
  const action = dispatch.mock.calls[0]![0];
  expect(action).toMatchObject({ type: "send", botId, threadId, sendId: expect.stringMatching(/^quick-bar-/) });
  let state = reducer({ ...initialState, bots }, action);
  const message: Message = { id: "one", role: "user", kind: "text", text: "Hello", sendId: sent.first, at: 1 };
  state = reducer(state, { type: "messageAdded", threadId, message });
  state = reducer(state, { type: "messageAdded", threadId, message: { id: "two", parentId: "one", role: "bot", kind: "text", text: "Hi", at: 2 } });
  const active = state.bots.find(b => b.id === botId)!;
  expect(quickAnswer(active, sent)?.lines.map(l => l.text)).toEqual(["Hello", "Hi"]);
  expect(quickAnswer({ ...active, activity: "waiting-on-you" }, sent)?.waiting).toBe(true);
  const next = handleQuickAction({ kind: "send", botId, text: "Again" }, sent, state.bots, viewer, false, dispatch, vi.fn())!;
  expect(next.first).toBe(sent.first);
  handleQuickAction({ kind: "open", botId }, next, state.bots, viewer, false, dispatch, vi.fn());
  expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId, threadId });
  expect(handleQuickAction({ kind: "close" }, next, state.bots, viewer, false, dispatch, vi.fn())).toBeNull();
  expect(quickAnswer(active, sent)?.lines).toHaveLength(2);
});

it("routes a busy follow-up normally and keeps the exchange after a failed follow-up", () => {
  const first = start();
  const { botId, viewer } = first;
  const action = { kind: "send", botId, text: "Question" } as const;
  const busy = [bot(botId, { busy: true })];
  const sent = handleQuickAction(action, first, busy, viewer, false, dispatch, vi.fn())!;
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "send", busyMode: "auto" }));
  const failed = vi.fn();
  handleQuickAction(action, sent, busy, viewer, false, dispatch, failed);
  const follow = dispatch.mock.calls[1]![0];
  if (follow.type !== "send") throw new Error("Expected a follow-up");
  follow.onError?.("Offline");
  expect(failed).toHaveBeenCalledWith(sent.first, follow.sendId);
  const retry = handleQuickAction(action, { ...sent, error: follow.sendId }, busy, viewer, false, dispatch, failed)!;
  expect(retry.first).toBe(sent.first);
});
