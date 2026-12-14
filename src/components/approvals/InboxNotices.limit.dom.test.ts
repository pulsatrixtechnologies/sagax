// @vitest-environment happy-dom
// M-20261209-042: a closed "at its limit" notice stays closed for that account and window.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EngineLimit } from "../../../shared/limit-reset";

const fixture = vi.hoisted(() => ({ limits: [] as unknown[] }));

vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: unknown) => unknown) => select({ activeView: "chat", welcomeOpen: false, appSettingsOpen: false, bots: [], routineRuns: [] }),
  useStoreDispatch: () => () => {},
  shallowEqual: (a: unknown, b: unknown) => a === b,
}));
vi.mock("@/lib/connection-notice", () => ({ useConnectionNotice: () => null }));
vi.mock("../ConnectionNotice", () => ({ canOpenPersonalHere: () => false, connectionNoticeText: (kind: string) => kind, openPersonal: () => {} }));
vi.mock("../ReleaseNotesPrompt", () => ({ useWhatsNewNotice: () => null }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => null }));
vi.mock("@/lib/limit-resets", () => ({
  useEngineLimits: () => fixture.limits,
  limitLine: (limit: { name: string; usedPercent: number }) => `${limit.name}: ${limit.usedPercent}%`,
}));
vi.mock("@/lib/perspicax-org", () => ({ useMyEngines: () => [] }));
vi.mock("@/lib/update-prompt", () => ({ openUpdatePrompt: () => {}, requestUpdateCheck: () => {} }));
vi.mock("@/lib/live-events", () => ({ retryLiveEventsNow: () => {} }));

import { useInboxNotices } from "@/lib/inbox-notices";
import { InboxNoticesSource } from "./InboxNotices";
// [D-20261212-052] the Inbox tray draws a notice as a row; open, it carries its words, its action and its close
import { InboxNoticeItem } from "./InboxTrayRows";

// [M-20261210-019] the notices are Inbox items now: the same closed memory, read in the Inbox
const Inbox = () => createElement("div", null, useInboxNotices().map((notice) => createElement(InboxNoticeItem, { key: notice.id, notice, open: true, onOpen: () => {} })));

const HOUR = 3_600_000;
const reset = Date.now() + 5 * HOUR;
const limit = (over: Partial<EngineLimit> = {}): EngineLimit => ({
  engine: "claude", name: "Claude", driver: "claude", window: "weekly", usedPercent: 100, resetsAt: reset, blocked: true, ...over,
});

let host: HTMLDivElement;
let root: Root;
const render = () => act(async () => root.render(createElement("div", null, createElement(InboxNoticesSource), createElement(Inbox))));
const titles = () => [...host.querySelectorAll("[data-inbox-notice-title]")].map((node) => node.textContent);
const closeTop = () => act(async () => host.querySelector<HTMLButtonElement>("[data-inbox-notice-close]")!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  fixture.limits = [limit()];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("stays closed across a refreshed reading, another bot's refusal, a remount and a restart", async () => {
  await render();
  expect(titles()).toEqual(["Claude: 100%"]);
  await closeTop();
  expect(titles()).toEqual([]);
  // refreshed usage: new fetch, reset read a few minutes differently (a refusal's own clock)
  fixture.limits = [limit({ usedPercent: 99, resetsAt: reset + 4 * 60_000 })];
  await render();
  expect(titles()).toEqual([]);
  // the limit drops out for one reading, then is back
  fixture.limits = [];
  await render();
  fixture.limits = [limit({ window: null, resetsAt: reset + 1000 })];
  await render();
  expect(titles()).toEqual([]);
  // remount (a restart keeps localStorage)
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
  expect(titles()).toEqual([]);
});

it("shows again for a new window after the reset, and for another account or kind of limit", async () => {
  await render();
  await closeTop();
  fixture.limits = [limit({ engine: "codex", name: "Codex" })];
  await render();
  expect(titles()).toEqual(["Codex: 100%"]);
  fixture.limits = [limit({ window: "5-hour", resetsAt: reset - 4 * HOUR })];
  await render();
  expect(titles()).toEqual(["Claude: 100%"]);
  vi.useFakeTimers({ now: reset + 2 * HOUR, toFake: ["Date"] });
  fixture.limits = [limit({ resetsAt: reset + 7 * 24 * HOUR })];
  await render();
  expect(titles()).toEqual(["Claude: 100%"]);
});
