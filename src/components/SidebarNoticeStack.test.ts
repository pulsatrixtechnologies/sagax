// @vitest-environment happy-dom
// The notice stack (D-20261208-034, D-20261208-035): the reminders wait at
// the foot of the sidebar and show one card at a time, the rest stacked
// behind it, each closed on its own. The rail keeps them behind one button.
// [M-20261210-022] Only the update ready and a failed update
// [D-20261210-037], its release notes, the server restarting or upgrading,
// the server unavailable and Perspicax unreachable [D-20261210-038] stay
// here; every other kind is an Inbox item behind the foot's bell
// [M-20261210-019].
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
  calls: [] as string[],
}));

vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: unknown) => unknown) => select(fixture.state),
  useStoreDispatch: () => () => {},
  shallowEqual: (a: unknown, b: unknown) => a === b,
}));
vi.mock("@/lib/connection-notice", () => ({ useConnectionNotice: () => fixture.connection }));
vi.mock("./ConnectionNotice", () => ({
  canOpenPersonalHere: () => false,
  connectionNoticeText: (kind: string) => `connection ${kind}`,
  openPersonal: () => {},
}));
vi.mock("./ReleaseNotesPrompt", () => ({ useWhatsNewNotice: () => fixture.release }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => fixture.update }));
vi.mock("@/lib/limit-resets", () => ({ useEngineLimits: () => fixture.limits, limitLine: (limit: { name: string }) => `${limit.name} is at its limit` }));
vi.mock("@/lib/perspicax-org", () => ({ useMyEngines: () => fixture.engines }));
// [M-20261216-008] the notice counts routines with news: real-shaped runs and the shared notice logic.
vi.mock("@/lib/routines", async () => await import("../../shared/routines"));
vi.mock("@/lib/onboarding", () => ({ hostedMember: () => true }));
vi.mock("@/lib/update-prompt", () => ({ openUpdatePrompt: () => fixture.calls.push("openUpdatePrompt"), requestUpdateCheck: () => fixture.calls.push("requestUpdateCheck") }));
vi.mock("@/lib/live-events", () => ({ retryLiveEventsNow: () => fixture.calls.push("retryLiveEventsNow") }));

import { useInboxNotices } from "@/lib/inbox-notices";
import { WelcomeViewerContext } from "./onboarding/welcome-viewer";
import { InboxNoticesSource } from "./approvals/InboxNotices";
import { NoticeCards, SidebarNoticeStack } from "./SidebarNoticeStack";

let inboxTitles: string[] = [];
function InboxReader() {
  inboxTitles = useInboxNotices().map((notice) => notice.title);
  return null;
}

const waitingBots = (threads: string[]) => threads.map((threadId, index) => ({
  id: `bot-${index}`, hidden: false, tasks: [{ activity: "waiting-on-you", threadId }],
}));

let host: HTMLDivElement;
let root: Root;
const render = (rail: boolean, hosted = false) => act(async () => root.render(createElement(WelcomeViewerContext.Provider, { value: hosted ? { hosted: true, canSave: false } as never : null },
  createElement(InboxNoticesSource), createElement(InboxReader), createElement(SidebarNoticeStack, { rail }))));
const cards = () => host.querySelectorAll(".sb-notice-card");
const title = () => host.querySelector(".sb-notice-title")?.textContent;
const closeTop = () => act(async () => host.querySelector<HTMLButtonElement>(".sb-notice-close")!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  fixture.state = { activeView: "chat", welcomeOpen: false, appSettingsOpen: false, bots: [], routineRuns: [] };
  fixture.update = null;
  fixture.connection = null;
  fixture.release = null;
  fixture.engines = [];
  fixture.limits = [];
  fixture.calls = [];
  inboxTitles = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("shows one notice at a time above the foot and closes them one at a time", async () => {
  fixture.connection = { kind: "updating", dismiss: () => { fixture.connection = null; } };
  fixture.update = { status: "downloaded", version: "9.9.9" };
  fixture.release = { version: "9.9.8", open: () => {}, dismiss: () => { fixture.release = null; } };
  await render(false);
  // one card, the rest stacked behind it: the server's state first
  expect(cards()).toHaveLength(1);
  const stack = host.querySelector("[data-sidebar-notice-stack]")!;
  expect(stack.getAttribute("data-behind")).toBe("2");
  expect(title()).toBe("connection updating");
  expect(host.textContent).toContain("2 more");
  // closing the top notice shows the next one
  await closeTop();
  await render(false);
  expect(cards()).toHaveLength(1);
  expect(title()).toBe("Update ready");
  expect(host.textContent).toContain("9.9.9 is ready");
  expect(host.textContent).toContain("1 more");
  await closeTop();
  await render(false);
  expect(title()).toBe("What's new in 9.9.8");
  expect(host.querySelector("[data-sidebar-notice-stack]")!.getAttribute("data-behind")).toBe("0");
  // closing the last one empties the stack
  await closeTop();
  await render(false);
  expect(host.querySelector("[data-sidebar-notice-stack]")).toBeNull();
  expect(inboxTitles).toEqual([]);
});

it("keeps the server unavailable in the sidebar, with its retry", async () => {
  fixture.connection = { kind: "server_unreachable", dismiss: () => {} };
  await render(false);
  expect(title()).toBe("connection server_unreachable");
  expect(host.querySelector(".sb-notice-action")?.textContent).toBe("Retry");
  expect(inboxTitles).toEqual([]);
});

it("draws no other kind in the sidebar: each is an Inbox item (M-20261210-022)", async () => {
  fixture.state.bots = waitingBots(["thread-a", "thread-b"]);
  fixture.state.routineRuns = [{ id: "r1", routineId: "ra", status: "failed", createdAt: 1 }];
  fixture.engines = [{ instanceId: "e1", displayName: "Sample account", myTurns: "expired" }];
  fixture.limits = [{ engine: "claude", name: "Claude", window: "weekly", usedPercent: 100, resetsAt: Date.now() + 3_600_000, blocked: true }];
  await render(false, true);
  expect(host.querySelector("[data-sidebar-notice-stack]")).toBeNull();
  expect(host.textContent).toBe("");
  expect(inboxTitles).toEqual([
    "1 routine with failed runs to look at",
    "Sample account",
    "Claude is at its limit",
    "Your team's shared Sagax",
  ]);
  await render(true, true);
  expect(host.querySelector("button[aria-label='Notifications']")).toBeNull();
});

it("keeps a failed update in the sidebar, with its retry, and out of the bell's list (D-20261210-037)", async () => {
  fixture.update = { status: "error", version: "9.9.9" };
  await render(false);
  expect(title()).toBe("Update failed");
  expect(host.querySelector(".sb-notice-action")?.textContent).toBe("Try again");
  expect(inboxTitles).toEqual([]);
  await act(async () => host.querySelector<HTMLButtonElement>(".sb-notice-action")!.click());
  expect(fixture.calls).toEqual(["requestUpdateCheck"]);
});

it("keeps Perspicax unreachable in the sidebar, with its retry, and out of the bell's list (D-20261210-038)", async () => {
  fixture.connection = { kind: "perspicax_unreachable", dismiss: () => {} };
  await render(false);
  expect(title()).toBe("connection perspicax_unreachable");
  expect(host.querySelector(".sb-notice-action")?.textContent).toBe("Retry");
  expect(inboxTitles).toEqual([]);
  await act(async () => host.querySelector<HTMLButtonElement>(".sb-notice-action")!.click());
  expect(fixture.calls).toEqual(["retryLiveEventsNow"]);
});

it("keeps the notices behind one button on the collapsed rail, never a second bell", async () => {
  fixture.update = { status: "downloaded", version: "9.9.9" };
  await render(true);
  expect(host.querySelector("[data-sidebar-notice-stack]")).toBeNull();
  const button = host.querySelector<HTMLButtonElement>("button[aria-label='Notifications']")!;
  expect(button).not.toBeNull();
  expect(button.getAttribute("aria-expanded")).toBe("false");
  // the bell is the Inbox's (M-20261210-019): this button wears the top notice's own glyph
  expect(button.querySelector("svg")?.getAttribute("class")).toContain("lucide-sparkles");
  await act(async () => button.click());
  expect(host.querySelector("[data-sidebar-notice-stack]")).not.toBeNull();
  expect(host.textContent).toContain("Update ready");
});

it("shows the first change's image on a What's new card", async () => {
  await act(async () => root.render(createElement(NoticeCards, {
    notices: [{
      id: "release:0.9.0",
      family: "new",
      title: "What's new in 0.9.0",
      body: "2 changes, including Tools, in the reply.",
      thumb: "data:image/svg+xml,thumb",
      action: { label: "See what's new", run: () => {} },
      dismiss: () => {},
    }],
  })));
  const img = host.querySelector<HTMLImageElement>(".sb-notice-thumb img");
  expect(img).not.toBeNull();
  expect(img?.getAttribute("src")).toBe("data:image/svg+xml,thumb");
  expect(img?.getAttribute("alt")).toBe("");
  expect(host.textContent).toContain("See what's new");
});

it("shows nothing when there is nothing to remind", async () => {
  await render(false);
  expect(host.querySelector("[data-sidebar-notice-stack]")).toBeNull();
  await render(true);
  expect(host.querySelector("button[aria-label='Notifications']")).toBeNull();
});
