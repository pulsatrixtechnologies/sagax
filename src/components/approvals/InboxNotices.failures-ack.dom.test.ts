// @vitest-environment happy-dom
// [M-20261216-008] the failed-runs notice acknowledges on close and counts
// routines: closing marks the runs it counted seen through the existing
// per-run route (seen on the server, so the notice is gone on every device)
// and patches them seen locally until the server's frames arrive; a repeated
// failure of an acknowledged routine is the same problem and stays quiet; a
// different routine's failure shows again.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ runs: [] as Array<Record<string, unknown>>, dispatched: [] as Array<Record<string, unknown>> }));

vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: unknown) => unknown) => select({ activeView: "chat", welcomeOpen: false, appSettingsOpen: false, bots: [], routineRuns: fx.runs }),
  useStoreDispatch: () => (action: Record<string, unknown>) => { fx.dispatched.push(action); },
  shallowEqual: (a: unknown, b: unknown) => a === b,
}));
vi.mock("@/lib/connection-notice", () => ({ useConnectionNotice: () => null }));
vi.mock("../ConnectionNotice", () => ({ canOpenPersonalHere: () => false, connectionNoticeText: (kind: string) => kind, openPersonal: () => {} }));
vi.mock("../ReleaseNotesPrompt", () => ({ useWhatsNewNotice: () => null }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => null }));
vi.mock("@/lib/limit-resets", () => ({ useEngineLimits: () => [], limitLine: () => "" }));
vi.mock("@/lib/perspicax-org", () => ({ useMyEngines: () => [] }));
vi.mock("@/lib/update-prompt", () => ({ openUpdatePrompt: () => {}, requestUpdateCheck: () => {} }));
vi.mock("@/lib/live-events", () => ({ retryLiveEventsNow: () => {} }));
vi.mock("@/lib/routines", async () => await import("../../../shared/routines"));

import { useInboxNotices } from "@/lib/inbox-notices";
import { InboxNoticesSource } from "./InboxNotices";
import { InboxNoticeItem } from "./InboxTrayRows";

const Inbox = () => createElement("div", null, useInboxNotices().map((notice) => createElement(InboxNoticeItem, { key: notice.id, notice, open: true, onOpen: () => {} })));

const run = (id: string, routineId: string, patch: Record<string, unknown> = {}) => ({ id, routineId, status: "failed", createdAt: 1, ...patch });
/** What the server answers after the person acknowledged a run. */
const seen = (id: string, routineId: string) => ({ ...run(id, routineId), seenAt: 5 });

let host: HTMLDivElement;
let root: Root;
const render = () => act(async () => root.render(createElement("div", null, createElement(InboxNoticesSource), createElement(Inbox))));
const titles = () => [...host.querySelectorAll("[data-inbox-notice-title]")].map((node) => node.textContent);
const closeTop = () => act(async () => host.querySelector<HTMLButtonElement>("[data-inbox-notice-close]")!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  fx.runs = []; fx.dispatched = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("closing marks the runs the notice counted seen, on the server and locally", async () => {
  fx.runs = [run("r1", "ra"), run("r2", "ra"), run("r3", "rb")];
  await render();
  expect(titles()).toEqual(["2 routines with failed runs to look at"]);
  await closeTop();
  expect(titles()).toEqual([]);
  expect(fx.dispatched).toEqual([
    { type: "markRoutineRunSeen", runId: "r1" },
    { type: "routineRunPatched", run: expect.objectContaining({ id: "r1", seenAt: expect.any(Number) }) },
    { type: "markRoutineRunSeen", runId: "r2" },
    { type: "routineRunPatched", run: expect.objectContaining({ id: "r2", seenAt: expect.any(Number) }) },
    { type: "markRoutineRunSeen", runId: "r3" },
    { type: "routineRunPatched", run: expect.objectContaining({ id: "r3", seenAt: expect.any(Number) }) },
  ]);
});

it("stays closed when the same acknowledged routine fails again", async () => {
  fx.runs = [run("r1", "ra")];
  await render();
  expect(titles()).toHaveLength(1);
  await closeTop();
  // the server stamped r1 and the same routine failed again: the same problem, not news
  fx.runs = [seen("r1", "ra"), run("r2", "ra")];
  await render();
  expect(titles()).toEqual([]);
});

it("shows again for a different routine's failure, in the routines' words", async () => {
  fx.runs = [run("r1", "ra")];
  await render();
  expect(titles()).toEqual(["1 routine with failed runs to look at"]);
  await closeTop();
  fx.runs = [seen("r1", "ra"), run("r2", "rb")];
  await render();
  expect(titles()).toEqual(["1 routine with failed runs to look at"]);
  expect(fx.dispatched.filter((action) => action.type === "markRoutineRunSeen")).toEqual([{ type: "markRoutineRunSeen", runId: "r1" }]);
});