// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { initialState, type Action, type Bot, type Message } from "@/state/store";
import { reducer } from "@/state/store/reducer";
import { withPicks } from "./picks";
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

it("sends the window the person pointed at with the message, once when it is also the element's own title (#11705)", () => {
  const at = { kind: "element" as const, app: "Sheets", title: "Open tickets", text: "" };
  expect(withPicks("Why?", [{ id: "1", ...at, window: "Q4 \n plan" }])).toBe("> **Sheets** · Q4 plan · Open tickets\n\nWhy?");
  expect(withPicks("Why?", [{ id: "1", ...at, window: "Open tickets" }])).toBe("> **Sheets** · Open tickets\n\nWhy?");
});

it("holds what was picked for this conversation only, shows it as chips and sends it in front of the person's words", async () => {
  const { pickChips } = await import("./picks");
  const session = handleQuickAction({ kind: "start", botId: "wren" }, null, bots, "local-owner", false, dispatch, vi.fn())!;
  const act = (action: Parameters<typeof handleQuickAction>[0], current = session, viewer = "local-owner") =>
    handleQuickAction(action, current, bots, viewer, false, dispatch, vi.fn())!;
  const target = { viewer: "local-owner", botId: "wren", threadId: session.threadId };
  const element = { kind: "element", app: "Sheets", icon: "iVBORw0KGgo=", title: "Open tickets", text: "" } as const;
  // A pick made for another bot, another topic or another person never lands here, nor does one with nothing in it.
  for (const wrong of [{ ...target, botId: "finch" }, { ...target, threadId: "elsewhere" }, { ...target, viewer: "bea" }]) {
    expect(act({ kind: "picked", target: wrong, pick: element }).picks).toBeUndefined();
  }
  expect(act({ kind: "picked", target, pick: element }, session, "bea").picks).toBeUndefined();
  expect(act({ kind: "picked", target, pick: { ...element, title: " " } }).picks).toBeUndefined();
  // A refusal is said in the bar, and the next good pick clears it.
  const refused = act({ kind: "pickEnd", reason: "secure" });
  expect(refused.note).toBe("secure");
  expect(act({ kind: "pickEnd", reason: "cancelled" }, refused).note).toBeUndefined();
  const one = act({ kind: "picked", target, pick: element }, refused);
  expect(one.note).toBeUndefined();
  const two = act({ kind: "picked", target, pick: { kind: "element", app: "Notes", title: "Draft", text: "first line\nsecond  line" } }, one);
  expect(pickChips(two.picks)).toEqual([
    { id: two.picks![0]!.id, app: "Sheets", icon: element.icon, label: "Open tickets", quoted: false },
    { id: two.picks![1]!.id, app: "Notes", label: "first line second line", quoted: true },
  ]);
  expect(act({ kind: "pickEnd", reason: "picked" }, two).picks).toHaveLength(2);
  // The chip's X removes that pick only.
  expect(pickChips(act({ kind: "unpick", id: two.picks![0]!.id }, two).picks)).toEqual([expect.objectContaining({ app: "Notes" })]);
  // Turning to another bot leaves the picks behind.
  expect(act({ kind: "choose", botId: "finch" }, two).picks).toBeUndefined();
  const sent = act({ kind: "send", botId: "wren", text: " Which one first? " }, two);
  expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({
    type: "send", botId: "wren",
    text: "> **Sheets** · Open tickets\n\n> **Notes** · Draft\n> first line\n> second  line\n\nWhich one first?",
  }));
  expect(sent.picks).toBeUndefined();
  act({ kind: "send", botId: "wren", text: "And then?" }, sent);
  expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ text: "And then?" }));
});

it("a plain click in a point layer takes its pick in place of that layer's earlier ones, the add key keeps them", () => {
  const session = handleQuickAction({ kind: "start", botId: "wren" }, null, bots, "local-owner", false, dispatch, vi.fn())!;
  const act = (action: Parameters<typeof handleQuickAction>[0], current: typeof session) =>
    handleQuickAction(action, current, bots, "local-owner", false, dispatch, vi.fn())!;
  const target = { viewer: "local-owner", botId: "wren", threadId: session.threadId };
  const pick = (title: string) => ({ kind: "element", app: "Mail", title, text: "" }) as const;
  // A pick from an earlier layer stays, whatever happens in the next one.
  const before = act({ kind: "picked", target, pick: pick("Inbox"), pass: 1, replace: true }, session);
  const first = act({ kind: "picked", target, pick: pick("Q4 budget review"), pass: 2, replace: true }, before);
  const added = act({ kind: "picked", target, pick: pick("Cloud line"), pass: 2 }, first);
  expect(added.picks!.map(held => held.kind === "element" && held.title)).toEqual(["Inbox", "Q4 budget review", "Cloud line"]);
  const replaced = act({ kind: "picked", target, pick: pick("Board"), pass: 2, replace: true }, added);
  expect(replaced.picks!.map(held => held.kind === "element" && held.title)).toEqual(["Inbox", "Board"]);
  // Without a layer (the older bar entry) a pick only ever adds.
  expect(act({ kind: "picked", target, pick: pick("Notes"), replace: true }, replaced).picks).toHaveLength(3);
});

it("keeps a picked title that holds a blank line inside one quotation", () => {
  const session = handleQuickAction({ kind: "start", botId: "wren" }, null, bots, "local-owner", false, dispatch, vi.fn())!;
  const picked = handleQuickAction(
    { kind: "picked", target: { viewer: "local-owner", botId: "wren", threadId: session.threadId },
      pick: { kind: "element", app: "Sheets", title: "First line\n\nSecond line", text: "" } },
    session, bots, "local-owner", false, dispatch, vi.fn())!;
  const sent = handleQuickAction({ kind: "send", botId: "wren", text: "Which one first?" }, picked, bots, "local-owner", false, dispatch, vi.fn())!;
  expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({
    type: "send", botId: "wren",
    text: "> **Sheets** · First line Second line\n\nWhich one first?",
  }));
  expect(sent.picks).toBeUndefined();
});

it("keeps Dot history private until requested and never substitutes another person's bot", () => {
  const open = (botId: string) => handleQuickAction({ kind: "start", dot: true, botId }, null, bots, "local-owner", false, dispatch, vi.fn());
  expect(open("other")).toBeNull();
  const session = open("wren")!;
  expect(session.dot).toBe(true);
  const row = bot("wren", { messages: [{ id: "a", role: "bot", kind: "text", text: "Hello", at: 1 }] });
  expect(quickAnswer(row, session)).toBeUndefined();
  const read = handleQuickAction({ kind: "read", botId: row.id }, session, [row], session.viewer, false, dispatch, vi.fn())!;
  expect(quickAnswer(row, read)?.lines.map(line => line.text)).toEqual(["Hello"]);
  expect(quickAnswer(row, start())).toBeUndefined();
});
