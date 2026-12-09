// @vitest-environment happy-dom
// The notice stack (D-20261208-034, D-20261208-035): the reminders wait at
// the foot of the sidebar and show one card at a time, the rest stacked
// behind it, each closed on its own. The rail keeps them behind one bell.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  update: null as { status: string; version?: string } | null,
}));

vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: unknown) => unknown) => select(fixture.state),
  useStoreDispatch: () => () => {},
  shallowEqual: (a: unknown, b: unknown) => a === b,
}));
vi.mock("@/lib/connection-notice", () => ({ useConnectionNotice: () => null }));
vi.mock("./ConnectionNotice", () => ({
  canOpenPersonalHere: () => false,
  connectionNoticeText: (kind: string) => kind,
  openPersonal: () => {},
}));
vi.mock("./ReleaseNotesPrompt", () => ({ useWhatsNewNotice: () => null }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => fixture.update }));
vi.mock("@/lib/limit-resets", () => ({ useEngineLimits: () => [], limitLine: () => "" }));
vi.mock("@/lib/perspicax-org", () => ({ useMyEngines: () => [] }));
vi.mock("@/lib/update-prompt", () => ({ openUpdatePrompt: () => {}, requestUpdateCheck: () => {} }));
vi.mock("@/lib/live-events", () => ({ retryLiveEventsNow: () => {} }));

import { SidebarNoticeStack } from "./SidebarNoticeStack";

const waitingBots = (threads: string[]) => threads.map((threadId, index) => ({
  id: `bot-${index}`, hidden: false, tasks: [{ activity: "waiting-on-you", threadId }],
}));

let host: HTMLDivElement;
let root: Root;
const render = (rail: boolean) => act(async () => root.render(createElement(SidebarNoticeStack, { rail })));
const cards = () => host.querySelectorAll(".sb-notice-card");
const closeTop = () => act(async () => host.querySelector<HTMLButtonElement>(".sb-notice-close")!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  fixture.state = { activeView: "chat", welcomeOpen: false, appSettingsOpen: false, bots: [], routineRuns: [] };
  fixture.update = null;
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
  fixture.state.bots = waitingBots(["thread-a", "thread-b"]);
  fixture.update = { status: "downloaded", version: "9.9.9" };
  await render(false);
  // one card, the rest stacked behind it: the approvals wait first
  expect(cards()).toHaveLength(1);
  const stack = host.querySelector("[data-sidebar-notice-stack]")!;
  expect(stack.getAttribute("data-behind")).toBe("1");
  expect(host.textContent).toContain("Open approvals, 2 pending");
  expect(host.textContent).toContain("Needs you");
  expect(host.textContent).toContain("1 more");
  // closing the top notice shows the next one, alone
  await closeTop();
  expect(cards()).toHaveLength(1);
  expect(host.textContent).toContain("Update ready");
  expect(host.textContent).toContain("9.9.9 is ready");
  expect(host.textContent).not.toContain("1 more");
  expect(host.querySelector("[data-sidebar-notice-stack]")!.getAttribute("data-behind")).toBe("0");
  // closing the last one empties the stack
  await closeTop();
  expect(host.querySelector("[data-sidebar-notice-stack]")).toBeNull();
});

it("keeps the notices behind one bell on the collapsed rail", async () => {
  fixture.update = { status: "error", version: "9.9.9" };
  await render(true);
  expect(host.querySelector("[data-sidebar-notice-stack]")).toBeNull();
  const bell = host.querySelector<HTMLButtonElement>("button[aria-label='Notifications']")!;
  expect(bell).not.toBeNull();
  expect(bell.getAttribute("aria-expanded")).toBe("false");
  await act(async () => bell.click());
  expect(host.querySelector("[data-sidebar-notice-stack]")).not.toBeNull();
  expect(host.textContent).toContain("To fix");
});

it("shows nothing when there is nothing to remind", async () => {
  await render(false);
  expect(host.querySelector("[data-sidebar-notice-stack]")).toBeNull();
  await render(true);
  expect(host.querySelector("button[aria-label='Notifications']")).toBeNull();
});