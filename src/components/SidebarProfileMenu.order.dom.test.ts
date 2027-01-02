// @vitest-environment happy-dom
// D-20261207-013: the account menu's order and hairlines. Usage at the top,
// alone; a hairline; My profile and My apps; a hairline; Settings and Help
// (Archived bots after them when there are any); a hairline; the foot
// (Switch account or organization, Sign out) unchanged. A row that is not
// there for a person (Usage hidden, no foot, no archived bot) leaves no
// hairline at the top, at the end or twice in a row. The keyboard walks the
// rows in the order they are drawn. The Inbox is no row of it: it is the
// sidebar foot's bell (M-20261210-019, SidebarInboxBell.test.ts).
// D-20261214-014 (#7338): Sidebar view sits between Settings and Help, the
// same four densities as Settings > Appearance; the two drawn lists below
// gained that one row, nothing else moved.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "@/state/store";

const fixture = vi.hoisted(() => ({ state: {} as Partial<AppState>, dispatch: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    api: vi.fn(() => new Promise(() => {})),
    useStore: () => ({ state: { ...original.initialState, ...fixture.state }, dispatch: fixture.dispatch }),
  };
});

import { accountMenuAbove } from "@/lib/account-menu-above";
import { ownMenuItems } from "@/lib/menu-keys";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import type { SidebarMenuItem } from "./SidebarPopoverMenu";
import { footerMenuItems, profileMenuItems, SidebarProfileMenu } from "./SidebarProfileMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => {};
const handlers = new Proxy({}, { get: () => noop }) as Parameters<typeof profileMenuItems>[0]["handlers"];
const archived: SidebarMenuItem = { key: "archived", label: "Archived bots", onSelect: noop };
const HR = "---";

/** The rows as drawn: each key, with a hairline wherever one is drawn. */
const layout = (menu: SidebarMenuItem[]) => menu.flatMap((item) => (item.separatorBefore ? [HR, item.key] : [item.key]));

const menu = (patch: Partial<Parameters<typeof profileMenuItems>[0]> = {}, places: SidebarMenuItem[] = []) => footerMenuItems(places, profileMenuItems({
  usagePercent: 98,
  usageRows: [],
  monthCost: null,
  mobile: false,
  updateItem: null,
  switchTargets: [],
  canAddOrganization: false,
  signOut: false,
  handlers,
  myProfile: { active: false, onOpen: noop },
  ...patch,
}));

const switchTargets = [{ id: "local", name: "This computer", local: true, active: true }, { id: "acme", name: "Acme", local: false, active: false }];

describe("the account menu's order and hairlines (D-20261207-013)", () => {
  it("is Usage alone, My profile and My apps, Settings and Help, then the foot, and no Inbox row (M-20261210-019)", () => {
    expect(layout(menu({ switchTargets, signOut: true }))).toEqual([
      "usage", HR, "my-profile", "pages", HR, "settings", "help", HR, "switch-organization", "sign-out",
    ]);
  });

  it("keeps Archived bots just above the foot's hairline, after Help", () => {
    expect(layout(menu({ switchTargets, signOut: true }, [archived]))).toEqual([
      "usage", HR, "my-profile", "pages", HR, "settings", "help", "archived", HR, "switch-organization", "sign-out",
    ]);
    expect(layout(menu({}, [archived]))).toEqual(["usage", HR, "my-profile", "pages", HR, "settings", "help", "archived"]);
  });

  it("leaves no hairline at the top when Usage is hidden, nor at the end without a foot", () => {
    expect(layout(menu({ hideAccountUsage: true }))).toEqual(["my-profile", "pages", HR, "settings", "help"]);
    expect(layout(menu())).toEqual(["usage", HR, "my-profile", "pages", HR, "settings", "help"]);
  });

  it("keeps Get Sagax on mobile just above My apps, and Switch account in a business session", () => {
    const business = menu({
      mobile: true,
      accounts: [{ id: "north", name: "North office", local: false, active: true, switchable: false }],
      signOut: true,
    });
    expect(layout(business)).toEqual([
      "usage", HR, "my-profile", "mobile", "pages", HR, "settings", "help", HR, "switch-account", "sign-out",
    ]);
    expect(layout(menu({ signOut: true }))).toEqual(["usage", HR, "my-profile", "pages", HR, "settings", "help", HR, "sign-out"]);
  });

  it("never draws a hairline first, last or twice in a row, whatever rows are there", () => {
    const order = ["usage", "my-profile", "mobile", "pages", "settings", "help", "archived", "switch-organization", "sign-out"];
    for (const hideAccountUsage of [false, true]) for (const mobile of [false, true]) for (const places of [[], [archived]])
      for (const targets of [[], switchTargets]) for (const signOut of [false, true]) {
        const rows = layout(menu({ hideAccountUsage, mobile, switchTargets: targets, signOut }, places));
        const label = JSON.stringify({ hideAccountUsage, mobile, places: places.length, targets: targets.length, signOut });
        expect(rows[0], label).not.toBe(HR);
        expect(rows.at(-1), label).not.toBe(HR);
        expect(rows.join(" "), label).not.toContain(`${HR} ${HR}`);
        const keys = rows.filter((row) => row !== HR);
        expect(keys, label).toEqual(order.filter((key) => keys.includes(key)));
      }
  });
});

describe("the account menu as drawn, and its keyboard order", () => {
  let root: Root;
  let container: HTMLDivElement;
  const render = (places: SidebarMenuItem[]) => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root.render(createElement(SidebarProfileMenu, { avatarOnly: true, withName: true, places })));
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click(); });
    return container.querySelector<HTMLElement>('[role="menu"]')!;
  };
  /** The menu's own rows and hairlines, top to bottom (no submenu's). */
  const drawn = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>('[role="separator"], [role="menuitem"]')]
    .filter((node) => node.closest('[role="menu"]') === panel)
    .map((node) => (node.getAttribute("role") === "separator" ? HR : node.dataset.menuKey));

  beforeEach(() => {
    accountMenuAbove.set("off");
    resetUiLayoutStoreForTests();
    fixture.state = { config: { profile: { name: "Sample Person", email: "person@example.com" } } as AppState["config"] };
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    resetUiLayoutStoreForTests();
  });

  it("hands Settings a stable return target when its menu row goes away", () => {
    const panel = render([]);
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    const settings = panel.querySelector<HTMLButtonElement>('[data-menu-key="settings"]')!;
    act(() => { settings.focus(); settings.click(); });
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleAppSettings" });
    expect(document.activeElement === trigger).toBe(true);
  });

  it("draws Usage alone, then My profile and My apps, then Settings, Help and Archived bots, and no Inbox row", () => {
    const panel = render([archived]);
    expect(drawn(panel)).toEqual(["usage", HR, "my-profile", "pages", HR, "settings", "sidebar-view", "help", "archived"]);
    expect(panel.querySelector('[data-menu-key="inbox"]')).toBeNull();
    // Tab and the arrow keys' shared helper walk the rows in that same order
    expect(ownMenuItems(panel).map((node) => node.dataset.menuKey)).toEqual(["usage", "my-profile", "pages", "settings", "sidebar-view", "help", "archived"]);
  });

  it("starts on My profile with no hairline above it while Usage is hidden", () => {
    const hidden = defaultUiLayout();
    hidden.zones.sidebar.hidden = [...hidden.zones.sidebar.hidden, "accountUsage"];
    setUiLayout(hidden);
    const panel = render([]);
    expect(drawn(panel)).toEqual(["my-profile", "pages", HR, "settings", "sidebar-view", "help"]);
  });
});
