// @vitest-environment happy-dom
// The Deny of a desktop notification reaches the store through useStoreLive (#10573).
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { initialState, type Action, type AppState, type Bot, type Message } from "./model";
import { useStoreLive } from "./use-store-live";

vi.mock("@/lib/live-events", () => ({ openLiveEvents: () => () => {}, publishLiveFrame() {}, publishMissedFrames() {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (card: object): Bot => ({
  id: "bot", name: "Ada", threadId: "t1", title: "", description: "", notifications: true, color: "green", unread: false,
  modelSelection: { instanceId: "fake", model: "test" },
  messages: [{ id: "m1", role: "bot", text: "", card: { requestId: "r1", ...card } } as unknown as Message],
});

type Tap = (id: string, action: "deny", target: Record<string, unknown> | null) => void;

afterEach(() => vi.unstubAllGlobals());

it("sends a notification's Deny as the card's own decision, once, and only while the card is open", async () => {
  let tap: Tap | undefined;
  let click: ((id: string, target: unknown) => void) | undefined;
  const stop = vi.fn();
  vi.stubGlobal("ogb", {
    onNotificationAction: (listener: Tap) => { tap = listener; return stop; },
    onNotificationClick: (listener: typeof click) => { click = listener; return () => {}; },
  });
  const sent: Action[] = [];
  let state: AppState = { ...initialState, bots: [bot({})] };
  function Live() {
    const stateRef = useRef(state);
    stateRef.current = state;
    useStoreLive({
      stateRef, rawDispatch() {}, dispatch, clearStream() {}, flushDeltas() {}, resetStreams() {},
      deltaBuffer: { push() {}, dispose() {} }, withTaskWrites: value => value,
      botPatchQueue: { overlayFor: () => ({}), cancel() {} }, showThreadsRef: { current: false },
    });
    return null;
  }
  const dispatch = (action: Action) => { sent.push(action); };
  const root = createRoot(document.createElement("div"));
  await act(async () => { root.render(createElement(Live)); });

  // A notice from before the reload can be clicked before the first new banner.
  click?.("previous", { botId: "bot", threadId: "t1" });
  expect(sent).toContainEqual(expect.objectContaining({ type: "select", id: "bot" }));
  sent.length = 0;

  expect(tap, "the store listens as soon as it starts").toBeTypeOf("function");
  tap!("n1", "deny", { threadId: "t1", requestId: "r1" });
  tap!("n1", "deny", { threadId: "t1", requestId: "r1" });
  expect(sent).toEqual([expect.objectContaining({ type: "decideRequest", threadId: "t1", requestId: "r1", behavior: "deny" })]);

  // answered meanwhile on another device: the listener reads the state of now
  state = { ...state, bots: [bot({ answered: "allow" })] };
  await act(async () => { root.render(createElement(Live)); });
  tap!("n2", "deny", { threadId: "t1", requestId: "r1" });
  expect(sent).toHaveLength(1);

  await act(async () => { root.unmount(); });
  expect(stop).toHaveBeenCalled();
});
