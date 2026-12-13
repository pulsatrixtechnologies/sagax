// @vitest-environment happy-dom
// A call's face (the bar above the composer, the sidebar pills) and its host read the store by slice. Under a tree
// that publishes the store's source and nothing else, a whole-store read (`useStore()`) throws, so these components
// cannot go back to rendering on every dispatch; and a change elsewhere in the store (a bot's frame, an unread mark)
// renders none of them again while the call's own state still does.
import { act, createElement, Profiler, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { initialState, type Action, type AppState, type Bot } from "@/state/store";
import { createStoreSource, StoreSourceContext } from "@/state/store-selector";
import { LiveCallBar } from "./LiveCallBar";
import { LiveCallHost } from "./LiveCallHost";
import { CallReducedPill, LiveCallPill, LiveCallRowPill } from "./LiveCallPill";

const atlas: Bot = {
  id: "atlas", threadId: "thread-atlas", name: "Atlas", title: "", description: "", notifications: true,
  color: "green", unread: false, messages: [], modelSelection: { instanceId: "claude", model: "test" },
};
const nimbus: Bot = { ...atlas, id: "nimbus", threadId: "thread-nimbus", name: "Nimbus" };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("renders a call's bar, pills and host again for the call's own state only, never for a change elsewhere in the store", () => {
  const renders: Record<string, number> = {};
  const counted = (id: string, element: ReactElement) => createElement(Profiler, { id, onRender: (name) => { renders[name] = (renders[name] ?? 0) + 1; } }, element);
  let state: AppState = { ...initialState, bots: [atlas, nimbus] };
  const source = createStoreSource<AppState, Action>(state, () => {});
  const publish = (next: AppState) => act(() => { state = next; source.publish(next); source.notify(); });

  act(() => root.render(createElement(StoreSourceContext.Provider, { value: source },
    counted("host", createElement(LiveCallHost)),
    counted("bar", createElement(LiveCallBar, { bot: atlas })),
    counted("row", createElement(LiveCallRowPill, { botId: "atlas", forceStartedAt: 0 })),
    counted("reduced", createElement(CallReducedPill, { bot: atlas })),
    counted("pill", createElement(LiveCallPill, { onOpen: () => {}, currentBotId: "nimbus" })),
  )));
  expect(host.querySelector("[data-live-row-pill]")?.getAttribute("title")).toContain("Atlas");
  const first = { ...renders };
  expect(Object.keys(first).sort()).toEqual(["bar", "host", "pill", "reduced", "row"]);

  // another bot's frame, a notice, the connection of a view: nothing a call shows
  publish({ ...state, bots: [atlas, { ...nimbus, unread: true }], notice: { kind: "bot-gone", botName: "Nimbus" } });
  publish({ ...state, activeView: "routines" });
  expect(renders).toEqual(first);

  // the call's own state reaches the bar and the pills that show it
  publish({ ...state, liveCall: { callId: "call-1", botId: "atlas", threadId: "thread-atlas", client: "ios", voice: "alto", startedAt: 0, status: "live" }, liveCallVersion: state.liveCallVersion + 1 });
  expect(renders.bar).toBeGreaterThan(first.bar!);
  expect(renders.row).toBeGreaterThan(first.row!);
  // the pill names its bot: that bot's new name shows, and only there
  const before = { ...renders };
  publish({ ...state, bots: [{ ...atlas, name: "Atlas Prime" }, state.bots[1]!] });
  expect(host.querySelector("[data-live-row-pill]")?.getAttribute("title")).toContain("Atlas Prime");
  expect(renders.host).toBe(before.host);
  expect(renders.bar).toBe(before.bar);
});
