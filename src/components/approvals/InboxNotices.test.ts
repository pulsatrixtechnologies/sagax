// @vitest-environment happy-dom
// [M-20261210-019] The notices are Inbox items (D-20261208-034, D-20261208-035
// kept: what is new, what waits, what to fix, a tip). Each kind the sidebar
// stack showed is an item of the Inbox with its words, its action and its
// close; the bell counts the same list. [M-20261210-022] Except the update
// ready and a failed one [D-20261210-037], its release notes, and the
// server's own state (restarting, upgrading, unavailable, Perspicax
// unreachable [D-20261210-038]): those stay in the sidebar
// (SidebarNoticeStack.test.ts).
// The requests waiting on the person are the Inbox's own rows: no notice repeats them.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  update: null as { status: string; version?: string } | null,
  connection: null as { kind: string; dismiss: () => void } | null,
  release: null as { version: string; open: () => void; dismiss: () => void } | null,
  engines: [] as unknown[],
  limits: [] as unknown[],
  dispatched: [] as unknown[],
  calls: [] as string[],
}));

vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: unknown) => unknown) => select(fixture.state),
  useStoreDispatch: () => (action: unknown) => { fixture.dispatched.push(action); },
  shallowEqual: (a: unknown, b: unknown) => a === b,
}));
vi.mock("@/lib/connection-notice", () => ({ useConnectionNotice: () => fixture.connection }));
vi.mock("../ConnectionNotice", () => ({
  canOpenPersonalHere: () => false,
  connectionNoticeText: (kind: string) => `connection ${kind}`,
  openPersonal: () => {},
}));
vi.mock("../ReleaseNotesPrompt", () => ({ useWhatsNewNotice: () => fixture.release }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => fixture.update }));
vi.mock("@/lib/limit-resets", () => ({ useEngineLimits: () => fixture.limits, limitLine: (limit: { name: string }) => `${limit.name} is at its limit` }));
vi.mock("@/lib/perspicax-org", () => ({ useMyEngines: () => fixture.engines }));
// [M-20261216-008] the notice counts routines with news: the fixtures below
// are real-shaped runs and the notice logic is the shared one, unchanged.
vi.mock("@/lib/routines", async () => await import("../../../shared/routines"));
vi.mock("@/lib/onboarding", () => ({ hostedMember: () => true }));
vi.mock("@/lib/update-prompt", () => ({ openUpdatePrompt: () => fixture.calls.push("openUpdatePrompt"), requestUpdateCheck: () => fixture.calls.push("requestUpdateCheck") }));
vi.mock("@/lib/live-events", () => ({ retryLiveEventsNow: () => fixture.calls.push("retryLiveEventsNow") }));

import { useInboxNotices } from "@/lib/inbox-notices";
import { WelcomeViewerContext } from "../onboarding/welcome-viewer";
import { InboxNoticesSource } from "./InboxNotices";
// [D-20261212-052] the Inbox tray draws a notice as a row; open, it carries its words, its action and its close
import { InboxNoticeItem } from "./InboxTrayRows";

function Inbox() {
  return createElement("div", null, useInboxNotices().map((notice) => createElement(InboxNoticeItem, { key: notice.id, notice, open: true, onOpen: () => {} })));
}

let host: HTMLDivElement;
let root: Root;
const render = (hosted = false) => act(async () => root.render(createElement(WelcomeViewerContext.Provider, { value: hosted ? { hosted: true, canSave: false } as never : null },
  createElement(InboxNoticesSource), createElement(Inbox))));
const items = () => [...host.querySelectorAll<HTMLElement>("[data-inbox-notice]")];
const item = (title: string) => items().find((node) => node.querySelector("[data-inbox-notice-title]")?.textContent === title);
const titles = () => items().map((node) => node.querySelector("[data-inbox-notice-title]")?.textContent);
const click = (node: Element | null | undefined) => act(async () => { (node as HTMLElement).click(); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  fixture.state = { activeView: "chat", welcomeOpen: false, appSettingsOpen: false, bots: [], routineRuns: [] };
  fixture.update = null;
  fixture.connection = null;
  fixture.release = null;
  fixture.engines = [];
  fixture.limits = [];
  fixture.dispatched = [];
  fixture.calls = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("lists every kind the sidebar stack showed as an Inbox item, with its words and its action", async () => {
  fixture.state.routineRuns = [{ id: "r1", routineId: "ra", status: "failed", createdAt: 1 }, { id: "r2", routineId: "rb", status: "failed", createdAt: 2 }];
  fixture.engines = [{ instanceId: "e1", displayName: "Sample account", myTurns: "expired" }];
  fixture.limits = [{ engine: "claude", name: "Claude", window: "weekly", usedPercent: 100, resetsAt: Date.now() + 3_600_000, blocked: true }];
  await render(true);

  expect(titles()).toEqual([
    "2 routines with failed runs to look at",
    "Sample account",
    "Claude is at its limit",
    "Your team's shared Sagax",
  ]);
  const actionOf = (title: string) => item(title)!.querySelector<HTMLButtonElement>("[data-inbox-notice-action]")!;
  // the same family tag the sidebar card carried
  expect(item("2 routines with failed runs to look at")!.textContent).toContain("To fix");
  expect(item("Sample account")!.textContent).toContain("Needs you");
  expect(item("Sample account")!.textContent).toContain("Session expired, sign in again");
  expect(item("Your team's shared Sagax")!.textContent).toContain("Tip");

  expect(actionOf("2 routines with failed runs to look at").textContent).toBe("Run logs");
  await click(actionOf("2 routines with failed runs to look at"));
  expect(actionOf("Sample account").textContent).toBe("Sign in again");
  await click(actionOf("Sample account"));
  expect(actionOf("Claude is at its limit").textContent).toBe("Usage");
  await click(actionOf("Claude is at its limit"));
  expect(fixture.dispatched).toEqual([
    { type: "showRoutines", section: "logs", runStatus: "problems" },
    { type: "toggleAppSettings", open: true, section: "providers" },
    { type: "toggleAppSettings", open: true, section: "usage" },
  ]);
  expect(fixture.calls).toEqual([]);
});

it("leaves the sidebar's kinds out of the Inbox (M-20261210-022, D-20261210-037, D-20261210-038)", async () => {
  for (const kind of ["updating", "server_unreachable", "perspicax_unreachable"]) {
    fixture.connection = { kind, dismiss: () => {} };
    fixture.update = { status: "downloaded", version: "9.9.9" };
    fixture.release = { version: "9.9.8", open: () => {}, dismiss: () => {} };
    await render();
    expect(items(), kind).toHaveLength(0);
    expect(host.querySelector("[data-inbox-notice]")).toBeNull();
  }
  fixture.connection = null;
  fixture.release = null;
  fixture.update = { status: "error", version: "9.9.9" };
  await render();
  expect(items()).toHaveLength(0);
  expect(host.querySelector("[data-inbox-notice]")).toBeNull();
});

it("closes each item on its own, with a named close, and the tip for good", async () => {
  fixture.state.routineRuns = [{ id: "r1", routineId: "ra", status: "failed", createdAt: 1 }];
  await render(true);
  expect(titles()).toEqual(["1 routine with failed runs to look at", "Your team's shared Sagax"]);
  const close = items()[1]!.querySelector<HTMLButtonElement>("[data-inbox-notice-close]")!;
  expect(close.getAttribute("aria-label")).toBe("Dismiss");
  expect(close.className).toContain("ui-icon-button");
  await click(close);
  expect(titles()).toEqual(["1 routine with failed runs to look at"]);
  // the tip stays closed after a restart
  await act(async () => root.unmount());
  root = createRoot(host);
  await render(true);
  expect(titles()).toEqual(["1 routine with failed runs to look at"]);
  await click(items()[0]!.querySelector("[data-inbox-notice-close]"));
  expect(items()).toHaveLength(0);
  expect(host.querySelector("[data-inbox-notice]")).toBeNull();
});

it("never repeats the requests waiting on the person as a notice: they are the Inbox's own rows", async () => {
  fixture.state.bots = [{ id: "b1", hidden: false, tasks: [{ activity: "waiting-on-you", threadId: "t1" }, { activity: "waiting-on-you", threadId: "t2" }] }];
  await render();
  expect(items()).toHaveLength(0);
  expect(host.textContent).not.toContain("Open approvals");
});

const dismissalsReads = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([key]) => key === "sagax.limitNoticeDismissed").length;

it("reads the dismissal storage once per render, however many notices check it (#8516)", async () => {
  fixture.state.config = { viewer: { principalId: "pr_a" } };
  fixture.state.routineRuns = [{ id: "r1", routineId: "ra", status: "failed", createdAt: 1 }];
  fixture.engines = [{ instanceId: "e1", displayName: "Sample account", myTurns: "expired" }];
  fixture.limits = [{ engine: "claude", name: "Claude", window: "weekly", usedPercent: 100, resetsAt: Date.now() + 3_600_000, blocked: true }];
  fixture.update = { status: "error", version: "9.9.9" };
  const spy = vi.spyOn(window.localStorage, "getItem");
  await render();
  expect(titles()).toHaveLength(3); // the failed update stays in the sidebar, checked here as well
  expect(dismissalsReads(spy)).toBe(1);
  spy.mockRestore();
});

it("an account switch on one device shows the notices the next person never closed (#8516)", async () => {
  fixture.state.config = { viewer: { principalId: "pr_a" } };
  fixture.limits = [{ engine: "claude", name: "Claude", window: "weekly", usedPercent: 100, resetsAt: Date.now() + 3_600_000, blocked: true }];
  await render();
  expect(titles()).toEqual(["Claude is at its limit"]);
  await click(items()[0]!.querySelector("[data-inbox-notice-close]")!);
  expect(items()).toHaveLength(0);
  // the other person signs in on this device: the same notice shows for them
  fixture.state.config = { viewer: { principalId: "pr_b" } };
  await render();
  expect(titles()).toEqual(["Claude is at its limit"]);
  // and it stays closed for the first person, back on their account
  fixture.state.config = { viewer: { principalId: "pr_a" } };
  await render();
  expect(items()).toHaveLength(0);
});

it("shows nothing when there is nothing to remind", async () => {
  await render();
  expect(host.querySelector("[data-inbox-notice]")).toBeNull();
});
