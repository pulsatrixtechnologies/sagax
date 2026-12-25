// @vitest-environment happy-dom
// M-20261209-042: reconnect, routine failure and update error notices stay closed once closed.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ engines: null as unknown, runs: [] as unknown[], update: null as unknown }));

vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: unknown) => unknown) => select({ activeView: "chat", welcomeOpen: false, appSettingsOpen: false, bots: [], routineRuns: fx.runs }),
  useStoreDispatch: () => () => {},
  shallowEqual: (a: unknown, b: unknown) => a === b,
}));
vi.mock("@/lib/connection-notice", () => ({ useConnectionNotice: () => null }));
vi.mock("../ConnectionNotice", () => ({ canOpenPersonalHere: () => false, connectionNoticeText: (kind: string) => kind, openPersonal: () => {} }));
vi.mock("../ReleaseNotesPrompt", () => ({ useWhatsNewNotice: () => null }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => fx.update }));
vi.mock("@/lib/limit-resets", () => ({ useEngineLimits: () => [], limitLine: () => "" }));
vi.mock("@/lib/perspicax-org", () => ({ useMyEngines: () => fx.engines }));
// [M-20261216-008] the notice counts routines with news: real-shaped runs and the shared notice logic.
vi.mock("@/lib/routines", async () => await import("../../../shared/routines"));
vi.mock("@/lib/update-prompt", () => ({ openUpdatePrompt: () => {}, requestUpdateCheck: () => {} }));
vi.mock("@/lib/live-events", () => ({ retryLiveEventsNow: () => {} }));

import { useInboxNotices, useSidebarNotices } from "@/lib/inbox-notices";
import { InboxNoticesSource } from "./InboxNotices";
// [D-20261212-052] the Inbox tray draws a notice as a row; open, it carries its words, its action and its close
import { InboxNoticeItem } from "./InboxTrayRows";

// The same closed memory, read wherever the notice is drawn. A failed update
// is a sidebar card (D-20261210-037); this still closes that occurrence.
const Inbox = () => createElement("div", null, [...useInboxNotices(), ...useSidebarNotices()].map((notice) => createElement(InboxNoticeItem, { key: notice.id, notice, open: true, onOpen: () => {} })));

const engine = (expired: boolean) => ({ instanceId: "e1", displayName: "Acct", myTurns: expired ? "expired" : "ok" });
// [M-20261216-008] one failed run of its own routine per id, so a new id is a new routine failing.
const runs = (...ids: string[]) => ids.map((id) => ({ id, routineId: `rt-${id}`, status: "failed", createdAt: 1 }));

let host: HTMLDivElement;
let root: Root;
const render = () => act(async () => root.render(createElement("div", null, createElement(InboxNoticesSource), createElement(Inbox))));
const remount = async () => { await act(async () => root.unmount()); root = createRoot(host); await render(); };
const titles = () => [...host.querySelectorAll("[data-inbox-notice-title]")].map((node) => node.textContent);
const closeTop = () => act(async () => host.querySelector<HTMLButtonElement>("[data-inbox-notice-close]")!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  fx.engines = []; fx.runs = []; fx.update = null;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("reconnect: stays closed through a reload gap and a restart, shows again after being connected", async () => {
  fx.engines = [engine(true)];
  await render();
  expect(titles()).toEqual(["Acct"]);
  await closeTop();
  fx.engines = null; await render();
  fx.engines = [engine(true)]; await render();
  expect(titles()).toEqual([]);
  await remount();
  expect(titles()).toEqual([]);
  fx.engines = [engine(false)]; await render();
  fx.engines = [engine(true)]; await render();
  expect(titles()).toEqual(["Acct"]);
});

// [M-20261216-008] stays closed on the same set after a restart; the same routine failing again is
// the same problem (InboxNotices.failures-ack.dom.test.ts); a different routine failing shows again.
it("routine failures: stays closed on the same set after a restart, shows for another routine's failed run", async () => {
  fx.runs = runs("a", "b");
  await render();
  expect(titles()).toHaveLength(1);
  await closeTop();
  await remount();
  expect(titles()).toEqual([]);
  fx.runs = runs("a", "b", "c"); await render();
  expect(titles()).toHaveLength(1);
});

it("update error: stays closed after a restart, shows for another version or status", async () => {
  fx.update = { status: "error", version: "1.2.3" };
  await render();
  expect(titles()).toHaveLength(1);
  await closeTop();
  await remount();
  expect(titles()).toEqual([]);
  fx.update = { status: "error", version: "1.2.4" }; await render();
  expect(titles()).toHaveLength(1);
});

it("a declined update stays closed after a restart, and the next version is offered", async () => {
  fx.update = { status: "downloaded", version: "1.2.0" };
  await render();
  expect(titles()).toEqual(["Update ready"]);
  await closeTop();
  await remount();
  expect(titles()).toEqual([]);
  fx.update = { status: "downloaded", version: "1.3.0" };
  await render();
  expect(titles()).toEqual(["Update ready"]);
});

it("works without storage: closes for this session and never throws", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
  fx.update = { status: "error", version: "1.2.3" };
  await render();
  expect(titles()).toHaveLength(1);
  await closeTop();
  expect(titles()).toEqual([]);
});
