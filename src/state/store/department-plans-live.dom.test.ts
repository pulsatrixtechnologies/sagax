// @vitest-environment happy-dom
// #11180: the connected app applies the department plans it is given, at start
// and live, and tells the server about changes made by hand.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadSectionOrder, saveSectionOrder } from "@/lib/sidebar-preferences";
import { readSectionParents, writeSectionParents } from "@/lib/section-tree";
import { initialState } from "./model";
import { useStoreLive, type UseStoreLiveArgs } from "./use-store-live";

const live = vi.hoisted(() => ({ handlers: undefined as undefined | { onSnapshotRequired(): unknown; onFrame(frame: unknown): void } }));
vi.mock("@/lib/live-events", () => ({
  openLiveEvents: (handlers: typeof live.handlers) => { live.handlers = handlers; return () => {}; },
  publishLiveFrame() {}, publishMissedFrames() {},
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rename = { at: 1, sections: ["Studio", "Design"], plan: { revision: "a", renameTeams: [{ from: "Work", to: "Studio" }], deleteEmptyTeams: [], sectionOrder: [] } };
const again = { at: 2, previous: 1, sections: ["Atelier", "Design"], plan: { ...rename.plan, revision: "b", renameTeams: [{ from: "Studio", to: "Atelier" }] } };
let snapshot: unknown;
let reports: unknown[];
let close = () => {};

beforeEach(async () => {
  localStorage.clear();
  reports = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/sidebar-sections")) reports.push([path, init?.method, JSON.parse(String(init?.body))]);
    const body = path.startsWith("/api/bots") ? { bots: [], groups: [], sections: [], departmentPlans: snapshot }
      : path.startsWith("/api/instances") ? { instances: [] } : {};
    return Response.json(body);
  }));
  writeSectionParents({ parents: { Design: "Work" } });
  saveSectionOrder(["section:Work", "section:Design"]);
});
afterEach(() => { close(); vi.unstubAllGlobals(); });

async function open() {
  const stateRef = { current: initialState };
  const args = {
    stateRef, rawDispatch() {}, dispatch() {}, clearStream() {}, flushDeltas() {}, resetStreams() {},
    deltaBuffer: { push() {}, dispose() {} }, withTaskWrites: (bot: unknown) => bot,
    botPatchQueue: { overlayFor: () => ({}), cancel() {} }, showThreadsRef: { current: false },
  } as unknown as UseStoreLiveArgs;
  const root = createRoot(document.createElement("div"));
  function App() { useStoreLive(args); return null; }
  await act(async () => { root.render(createElement(App)); });
  close = () => act(() => root.unmount());
  await act(async () => { await live.handlers!.onSnapshotRequired(); });
}

it("applies the plans missed while closed when it connects", async () => {
  snapshot = [rename];
  await open();
  expect(readSectionParents().parents).toEqual({ Design: "Studio" });
  expect(loadSectionOrder()).toEqual(["section:Studio", "section:Design"]);
});

it("applies a plan that arrives live, then reports a change made by hand", async () => {
  snapshot = [];
  await open();
  await act(async () => { live.handlers!.onFrame({ kind: "sections", sections: again.sections, departmentPlans: [rename, again] }); });
  expect(readSectionParents().parents).toEqual({ Design: "Atelier" });
  expect(reports).toEqual([]);
  writeSectionParents({ parents: {} });
  await vi.waitFor(() => expect(reports).toEqual([["/api/sidebar-sections?layout=1", "PUT", { at: 2, device: expect.any(String), edited: true }]]));
});
