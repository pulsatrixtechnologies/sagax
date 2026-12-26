// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect, useReducer, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import type { ServerFrame } from "../../../shared/wire";
import { foldLiveFrame } from "./fold-live-frame";
import { initialState, type AppState, type Bot } from "./model";
import { reducer } from "./reducer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("folds 120 successive topic announcements while the open bot is rendering (#10775)", async () => {
  const topics = Array.from({ length: 121 }, (_, i) => ({ threadId: `t${i}`, title: `Topic ${i}`, createdAt: i + 1 }));
  const bot: Bot = {
    id: "bot", name: "Ada", threadId: "t0", messages: [], tasks: topics.slice(0, 1),
    title: "", description: "", notifications: true, color: "green", unread: false,
    modelSelection: { instanceId: "fake", model: "test" },
  };
  const initial: AppState = { ...initialState, bots: [bot], selectedId: bot.id, activeView: "chat" };
  const host = document.createElement("div");
  const root = createRoot(host);
  function OpenBot() {
    const [state, rawDispatch] = useReducer(reducer, initial);
    const stateRef = useRef(state);
    const tasks = state.bots[0]!.tasks!;
    // Deliver the next frame at the commit boundary so React cannot batch
    // the entire burst into one render and hide nested updates.
    useLayoutEffect(() => {
      stateRef.current = state;
      const next = topics[tasks.length];
      if (!next) return;
      const frame = { kind: "bot", bot: { ...bot, threadId: next.threadId, tasks: [...tasks, next] } };
      foldLiveFrame(frame as ServerFrame, {
        rawDispatch, dispatch: rawDispatch, stateRef,
        clearStream() {}, flushDeltas() {}, deltaBuffer: { push() {} },
        withTaskWrites: value => value, botPatchQueue: { overlayFor: () => ({}), cancel() {} },
        showThreadsRef: { current: false }, refreshInstancesPeripheral() {},
      });
    }, [state, tasks]);
    return tasks.map(task => task.threadId).join(",");
  }
  try {
    await act(async () => { root.render(createElement(OpenBot)); });
    expect(host.textContent).toBe(topics.map(task => task.threadId).join(","));
  } finally {
    act(() => root.unmount());
  }
});
