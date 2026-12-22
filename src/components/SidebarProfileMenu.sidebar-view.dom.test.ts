// @vitest-environment happy-dom
// D-20261214-014 (#7338): the sidebar's density is also chosen from the
// account menu at the bottom of the bar. Sidebar view › sits between Settings
// and Help, lists the four densities in the order Settings > Appearance lists
// them, checks the one in use and saves the one clicked through the same
// store. Without it (a caller that does not pass it) the menu is unchanged.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { selectLayoutForViewport } from "@/testing/layout-viewport";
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
import { loadSidebarDensity, setSidebarDensity, type SidebarDensity } from "@/lib/sidebar-preferences";
import { resetUiLayoutStoreForTests } from "@/lib/ui-layout/preference";
import { profileMenuItems, SidebarProfileMenu } from "./SidebarProfileMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => {};
const handlers = new Proxy({}, { get: () => noop }) as Parameters<typeof profileMenuItems>[0]["handlers"];
const menu = (sidebarView?: Parameters<typeof profileMenuItems>[0]["sidebarView"]) => profileMenuItems({
  usagePercent: null,
  usageRows: [],
  monthCost: null,
  mobile: false,
  updateItem: null,
  switchTargets: [],
  canAddOrganization: false,
  signOut: false,
  handlers,
  myProfile: { active: false, onOpen: noop },
  sidebarView,
});

describe("Sidebar view in the account menu (#7338)", () => {
  it("sits between Settings and Help and lists the four densities, the one in use checked", () => {
    const items = menu({ density: "tight", onChoose: noop });
    expect(items.map((item) => item.key)).toEqual(["usage", "my-profile", "pages", "settings", "sidebar-view", "help"]);
    const row = items.find((item) => item.key === "sidebar-view")!;
    expect(row.label).toBe("Sidebar view");
    expect(row.separatorBefore).toBeUndefined();
    expect(row.submenu!.map((entry) => [entry.key, entry.label, entry.checked])).toEqual([
      ["comfortable", "Comfortable", false],
      ["compact", "Compact", false],
      ["tight", "Minimal", true],
      ["icons", "Avatars only", false],
    ]);
  });

  it("hands the clicked density to its owner, each of the four", () => {
    const chosen: SidebarDensity[] = [];
    const row = menu({ density: "comfortable", onChoose: (density) => chosen.push(density) }).find((item) => item.key === "sidebar-view")!;
    for (const entry of row.submenu!) entry.onSelect?.();
    expect(chosen).toEqual(["comfortable", "compact", "tight", "icons"]);
  });

  it("leaves the menu as it was for a caller that does not pass it", () => {
    expect(menu().map((item) => item.key)).toEqual(["usage", "my-profile", "pages", "settings", "help"]);
  });
});

describe("Sidebar view as drawn at the foot of the bar", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    accountMenuAbove.set("off");
    resetUiLayoutStoreForTests();
    localStorage.clear();
    setSidebarDensity("comfortable");
    fixture.state = { config: { profile: { name: "Sample Person", email: "person@example.com" } } as AppState["config"] };
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    resetUiLayoutStoreForTests();
    setSidebarDensity("comfortable");
  });

  it("keeps Help without desktop controls on a Duet phone", () => {
    selectLayoutForViewport("duet");
    act(() => root.render(createElement(SidebarProfileMenu, { avatarOnly: true })));
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click(); });
    expect(document.querySelector('[data-menu-key="sidebar-view"]')).toBeNull();
    act(() => { document.querySelector<HTMLButtonElement>('[data-menu-key="help"]')!.click(); });
    const help = document.querySelector('[data-submenu="help"]');
    expect(help).not.toBeNull();
    expect(help!.textContent).not.toContain("Keyboard shortcuts");
  });

  it("opens the four choices and saves the tight list where Settings reads it", () => {
    act(() => root.render(createElement(SidebarProfileMenu, { avatarOnly: true, withName: true })));
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click(); });
    const row = document.querySelector<HTMLButtonElement>('[role="menu"] [data-menu-key="sidebar-view"]')!;
    expect(row.textContent).toContain("Sidebar view");
    // the same as Help › and the other second levels: a screen reader is told
    // it opens a menu, and whether it is open
    expect(row.getAttribute("aria-haspopup")).toBe("menu");
    expect(row.getAttribute("aria-expanded")).toBe("false");
    act(() => { row.click(); });
    const sub = document.querySelector<HTMLElement>('[data-submenu="sidebar-view"]')!;
    expect(row.getAttribute("aria-expanded")).toBe("true");
    const entries = [...sub.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')];
    expect(entries.map((entry) => entry.textContent)).toEqual(["Comfortable", "Compact", "Minimal", "Avatars only"]);
    act(() => { entries[2]!.click(); });
    expect(loadSidebarDensity()).toBe("tight");
  });

  it("opens Sidebar view with the right arrow, as Help does", () => {
    act(() => root.render(createElement(SidebarProfileMenu, { avatarOnly: true, withName: true })));
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click(); });
    const row = document.querySelector<HTMLButtonElement>('[role="menu"] [data-menu-key="sidebar-view"]')!;
    act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector('[data-submenu="sidebar-view"]')).not.toBeNull();
  });
});
