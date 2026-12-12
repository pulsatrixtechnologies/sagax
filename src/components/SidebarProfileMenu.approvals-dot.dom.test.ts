// @vitest-environment happy-dom
// The approvals dot on the sidebar avatar opens the Inbox tray [D-20261212-052]: a
// button of its own beside the account button (never inside it), shown
// while a request awaits the person, in the wide row and in the
// foot's pill and rail avatar. Opening it never opens the account menu.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAchievementsForTests } from "@/lib/achievements";
import { closeInboxTray, inboxTrayOpen, openInboxTray } from "@/lib/inbox-tray";
import { setOrgApprovalsCount } from "@/lib/org-approvals";
import type { AppState } from "@/state/store";

const fixture = vi.hoisted(() => ({ state: {} as Partial<AppState>, dispatch: vi.fn(), orgAdmin: false, waitingCount: 2 }));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => fixture.orgAdmin ? { viewerRole: "admin", org: { name: "Nimbus" } } : null,
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    api: vi.fn((path: string) => path === "/api/approvals?count=1"
      ? Promise.resolve({ count: fixture.waitingCount })
      : new Promise(() => {})),
    useStore: () => ({ state: { ...original.initialState, ...fixture.state }, dispatch: fixture.dispatch }),
  };
});

import { SidebarProfileMenu } from "./SidebarProfileMenu";

const waiting = (count: number) => [{
  id: "b1",
  tasks: Array.from({ length: count }, (_, index) => ({ id: `t${index}`, activity: "waiting-on-you" })),
}] as unknown as AppState["bots"];

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  fixture.dispatch.mockReset();
  fixture.waitingCount = 2;
  fixture.state = { config: { profile: { name: "Sample Person", email: "person@example.com" } } as AppState["config"], bots: waiting(2) };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetAchievementsForTests();
  fixture.orgAdmin = false;
  setOrgApprovalsCount(0);
});

const render = (props: Parameters<typeof SidebarProfileMenu>[0] = {}) =>
  act(async () => { root.render(createElement(SidebarProfileMenu, props)); });
const dot = () => container.querySelector<HTMLButtonElement>("[data-avatar-approvals]");
// The wide foot keeps the account menu docked above the name (the switch
// is on by default). That button has no aria-haspopup. The closed menu,
// on the wide row and the rail, still does.
const accountButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="Sample Person"]')!;
// each open of the Inbox tray takes the next number
const trayNumber = () => { openInboxTray(); const now = inboxTrayOpen()!.nonce; closeInboxTray(); return now; };
let trayBefore = 0;
beforeEach(() => { trayBefore = trayNumber(); });
const opensApprovals = () => (inboxTrayOpen() ? inboxTrayOpen()!.nonce - trayBefore : 0);

describe("the avatar's approvals dot", () => {
  it("uses the server count, even when the store still has waiting conversations", async () => {
    fixture.waitingCount = 0;
    await render();
    expect(dot()).toBeNull();
    fixture.waitingCount = 3;
    await act(async () => { window.dispatchEvent(new Event("sagax:inbox-changed")); });
    expect(dot()).not.toBeNull();
    expect(dot()!.getAttribute("data-avatar-approvals")).toBe("3");
  });

  for (const [variant, props] of [
    ["the wide row", {}],
    ["the foot's pill", { avatarOnly: true, withName: true }],
    ["the rail avatar", { avatarOnly: true }],
  ] as const) {
    it(`is a real button beside the account button, named for what it opens, in ${variant}`, async () => {
      await render(props);
      const button = dot()!;
      expect(button.tagName).toBe("BUTTON");
      expect(button.getAttribute("type")).toBe("button");
      expect(button.getAttribute("aria-label")).toBe("Open approvals, 2 pending");
      expect(button.closest("button[aria-label=\"Sample Person\"]")).toBeNull();
      expect(accountButton().contains(button)).toBe(false);
    });

    it(`opens Approvals on a click, not the account menu, in ${variant}`, async () => {
      await render(props);
      // A docked menu (the foot's pill, switch on) is already in the page.
      // The click must leave it as it was, and must not open one that was closed.
      const menus = () => container.querySelectorAll('[role="menu"]').length;
      const before = menus();
      const expanded = accountButton().getAttribute("aria-expanded");
      act(() => dot()!.click());
      expect(opensApprovals()).toBe(1);
      expect(accountButton().getAttribute("aria-expanded")).toBe(expanded);
      expect(menus()).toBe(before);
      if (variant !== "the foot's pill") expect(container.querySelector('[role="menu"]')).toBeNull();
    });
  }

  for (const key of ["Enter", " "]) {
    it(`opens Approvals once from the keyboard (${key === " " ? "Space" : key}), not the account menu`, async () => {
      await render();
      const button = dot()!;
      // a native <button type="button">: the browser turns Enter and Space into its click
      expect(button.tagName).toBe("BUTTON");
      expect(button.getAttribute("type")).toBe("button");
      act(() => {
        button.focus();
        button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        button.click();
        button.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(button);
      expect(opensApprovals()).toBe(1);
      expect(accountButton().getAttribute("aria-expanded")).toBe("false");
      expect(container.querySelector('[role="menu"]')).toBeNull();
    });
  }
});

describe("sidebar trophy", () => {
  it("opens Achievements from its own focusable button", async () => {
    resetAchievementsForTests({ status: "ready", snapshot: {
      points: 75, maxPoints: 100, level: { level: 1, from: 0, to: 100 },
      unlockedCount: 1, count: 10, streak: 1, rewards: [], recent: [], items: [],
      settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: false },
    } });
    await render();
    const trophy = container.querySelector<HTMLButtonElement>("button[data-gamertag]")!;
    expect(accountButton().contains(trophy)).toBe(false);
    expect(trophy.getAttribute("aria-label")).toContain("Open achievements");
    trophy.focus();
    expect(document.activeElement).toBe(trophy);
    act(() => trophy.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "showAchievements" });
    expect(accountButton().getAttribute("aria-expanded")).toBe("false");
  });
});

it.each([true, false])("keeps an 18px line in the admin approvals count with avatarOnly=%s", async (avatarOnly) => {
  fixture.orgAdmin = true;
  setOrgApprovalsCount(3);
  await render({ avatarOnly });
  const badge = container.querySelector("[data-admin-approvals]");
  expect(badge?.classList.contains(avatarOnly ? "text-[11px]/[18px]" : "text-[13px]/[18px]")).toBe(true);
});
