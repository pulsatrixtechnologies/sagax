// @vitest-environment happy-dom
// [M-20261210-019] The Inbox bell: the foot's round button, right before
// Connect apps, the same button; it opens the Inbox on Waiting, as a tray
// above it [D-20261212-052], and closes it again. Its iOS-style
// badge is the Waiting tab's number (the server's waiting requests and the
// notices), nothing at zero, "99+" above 99; its name says the count.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "@/state/store";

const fixture = vi.hoisted(() => ({ state: {} as Partial<AppState>, dispatch: vi.fn(), count: 0, countReads: 0 }));
vi.mock("@/lib/routines-badge-preferences", () => ({ useShowRoutinesBadge: () => false }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    api: vi.fn((path: string) => {
      if (path === "/api/approvals?count=1") { fixture.countReads += 1; return Promise.resolve({ count: fixture.count }); }
      return new Promise(() => {});
    }),
    useStore: () => ({ state: { ...original.initialState, ...fixture.state }, dispatch: fixture.dispatch }),
  };
});

import { publishInboxNotices, type InboxNotice } from "@/lib/inbox-notices";
import { closeInboxTray, inboxTrayOpen } from "@/lib/inbox-tray";
import { setLocale } from "@/lib/i18n";
import { SidebarInboxBell } from "./SidebarInboxBell";
import { SidebarFoot, SidebarRailFoot } from "./SidebarFoot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const notice = (id: string): InboxNotice => ({ id, family: "fix", title: `Notice ${id}`, dismiss: () => {} });

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  setLocale("en");
  fixture.dispatch.mockReset();
  fixture.count = 0;
  fixture.countReads = 0;
  fixture.state = { config: { profile: { name: "Sample Person" } } as AppState["config"] };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  publishInboxNotices([]);
  closeInboxTray();
  setLocale("en");
});

const render = async (element: Parameters<Root["render"]>[0]) => {
  await act(async () => { root.render(element); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};
const bell = () => host.querySelector<HTMLButtonElement>("[data-sidebar-inbox-bell]")!;
const badge = () => host.querySelector("[data-inbox-badge]")?.textContent ?? null;

describe("the Inbox bell in the sidebar foot", () => {
  it("sits immediately before Connect apps, the same round button, on the wide foot and the rail", async () => {
    await render(createElement(SidebarFoot, { onOpenApps: () => {} }));
    const apps = host.querySelector<HTMLButtonElement>("[data-sidebar-connect-apps]")!;
    expect(bell()).not.toBeNull();
    expect(bell().nextElementSibling).toBe(apps);
    expect(bell().className).toBe(apps.className);
    expect(bell().className).toContain("rounded-full");
    expect(bell().className).toContain("size-9");

    await render(createElement(SidebarRailFoot, { onOpenApps: () => {} }));
    const railApps = host.querySelector<HTMLButtonElement>("[data-sidebar-connect-apps]")!;
    expect(bell().nextElementSibling).toBe(railApps);
    expect(bell().className).toBe(railApps.className);
    expect(bell().hasAttribute("data-sidebar-rail-bare")).toBe(true);
  });

  it("counts the waiting requests and the notices, one number with the Waiting tab, and names it", async () => {
    fixture.count = 2;
    publishInboxNotices([notice("a")]);
    await render(createElement(SidebarInboxBell));
    expect(badge()).toBe("3");
    // #7265: the badge's digits roll to a new count; the text read stays the count
    expect(host.querySelector("[data-inbox-badge] [data-rolling-number]")).not.toBeNull();
    expect(bell().getAttribute("aria-label")).toBe("Inbox, 3 waiting");
    expect(bell().getAttribute("title")).toMatch(/^Inbox, 3 waiting\n(⌘|Ctrl)\+click: full page$/);
    // the sidebar's few are not the Inbox's: a failed update and Perspicax unreachable never change the badge (D-20261210-037, D-20261210-038)
    await act(async () => { publishInboxNotices([
      notice("a"),
      { ...notice("release:9.9.9"), family: "new", sidebar: true },
      { ...notice("update:error:9.9.9"), sidebar: true },
      { ...notice("perspicax_unreachable"), sidebar: true },
    ]); });
    expect(badge()).toBe("3");
    // a notice closed leaves the count at once
    await act(async () => { publishInboxNotices([]); });
    expect(badge()).toBe("2");
    expect(fixture.countReads).toBe(1);
    setLocale("fr");
    await render(createElement(SidebarInboxBell, { bare: true }));
    expect(bell().getAttribute("aria-label")).toBe("Boîte de réception, 2 en attente");
  });

  it("shows no badge at zero, the count up to 99, then 99+", async () => {
    await render(createElement(SidebarInboxBell));
    expect(badge()).toBeNull();
    expect(bell().getAttribute("aria-label")).toBe("Inbox");
    for (const [waiting, shown] of [[1, "1"], [12, "12"], [99, "99"], [100, "99+"], [120, "99+"]] as const) {
      fixture.count = waiting;
      await act(async () => { window.dispatchEvent(new Event("sagax:inbox-changed")); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(badge()).toBe(shown);
      expect(bell().getAttribute("aria-label")).toBe(`Inbox, ${waiting} waiting`);
    }
  });

  it("opens the Inbox tray on Waiting, as the account menu's row opened the Inbox, and closes it again", async () => {
    await render(createElement(SidebarInboxBell));
    expect(bell().getAttribute("aria-expanded")).toBe("false");
    await act(async () => { bell().click(); });
    expect(inboxTrayOpen()).toMatchObject({ filters: { tab: "pending", scope: "all" }, key: null });
    expect(bell().getAttribute("aria-expanded")).toBe("true");
    expect(bell().hasAttribute("data-open")).toBe(true);
    // the Inbox changes no view of the app: it opens over whatever is on screen
    expect(fixture.dispatch).not.toHaveBeenCalled();
    await act(async () => { bell().click(); });
    expect(inboxTrayOpen()).toBeNull();
    expect(bell().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the same tray from the keyboard and pointer [D-20261212-125]", async () => {
    await render(createElement(SidebarInboxBell));
    // a click from Enter or Space carries no pointer detail
    await act(async () => { bell().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
    const keyboard = inboxTrayOpen()!;
    expect(keyboard.filters.tab).toBe("pending");
    await act(async () => { closeInboxTray(); });
    await act(async () => { bell().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
    expect(inboxTrayOpen()).toMatchObject({ filters: keyboard.filters, key: keyboard.key });
    expect(inboxTrayOpen()!.nonce).toBeGreaterThan(keyboard.nonce);
  });
});
