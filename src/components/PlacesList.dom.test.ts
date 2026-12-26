// @vitest-environment happy-dom
// Interface presets, lot D1 (M-20261217-036, #8300): a layout's list of
// places and its More menu, drawn with the sidebar's own place rows from the
// one registry (src/lib/places.ts). The account menu reads the same registry:
// a place the layout's list shows leaves the account menu.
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
import { OPEN_PALETTE_EVENT } from "@/lib/command-palette-open";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { PlacesList } from "./PlacesList";
import { SidebarProfileMenu } from "./SidebarProfileMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const rows = () => [...host.querySelectorAll<HTMLButtonElement>("[data-sidebar-place]")].map((row) => row.dataset.sidebarPlace);
const row = (id: string) => host.querySelector<HTMLButtonElement>(`[data-sidebar-place="${id}"]`)!;
const openMore = () => act(() => { host.querySelector<HTMLElement>("[data-places-more]")!.closest("button")!.click(); });
const moreItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [data-menu-key]')].map((item) => item.dataset.menuKey);

beforeEach(() => {
  localStorage.clear();
  resetUiLayoutStoreForTests();
  accountMenuAbove.set("off");
  fixture.dispatch.mockReset();
  fixture.state = { config: { profile: { name: "Ada" } } as AppState["config"], activeView: "chat" };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  resetUiLayoutStoreForTests();
});

describe("PlacesList", () => {
  it("draws the layout's places in order, each once, and the rest under More", () => {
    act(() => root.render(createElement(PlacesList, { left: "places", onCompose: () => {} })));
    expect(rows()).toEqual(["new", "search", "library", "routines", "capabilities"]);
    openMore();
    expect(moreItems()).toEqual(["team-map", "memory", "achievements"]);
  });

  it("each row opens its own action", () => {
    const compose = vi.fn();
    const palette = vi.fn();
    window.addEventListener(OPEN_PALETTE_EVENT, palette);
    act(() => root.render(createElement(PlacesList, { left: "places", onCompose: compose })));
    act(() => { row("new").click(); });
    act(() => { row("search").click(); });
    act(() => { row("routines").click(); });
    act(() => { row("capabilities").click(); });
    window.removeEventListener(OPEN_PALETTE_EVENT, palette);
    expect(compose).toHaveBeenCalledTimes(1);
    expect(palette).toHaveBeenCalledTimes(1);
    expect(fixture.dispatch.mock.calls.map(([action]) => action)).toEqual([{ type: "showRoutines" }, { type: "togglePlugins", open: true }]);
    openMore();
    act(() => { document.querySelector<HTMLElement>('[role="menu"] [data-menu-key="memory"]')!.click(); });
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "toggleMemoryManager", open: true });
  });

  it("lights the place on screen", () => {
    fixture.state = { ...fixture.state, activeView: "routines" };
    act(() => root.render(createElement(PlacesList, { left: "rail", onCompose: () => {} })));
    expect(rows()).toEqual(["new", "search", "pages", "routines", "capabilities"]);
    expect(row("routines").getAttribute("aria-current")).toBe("page");
    expect(row("pages").getAttribute("aria-current")).toBeNull();
  });

  it("a place the person hid from the list (Customize) is under More instead", () => {
    const layout = defaultUiLayout();
    setUiLayout({ ...layout, zones: { ...layout.zones, places: { order: ["new", "search", "team-map", "pages", "capabilities"], hidden: ["routines"] } } });
    act(() => root.render(createElement(PlacesList, { left: "places", onCompose: () => {} })));
    expect(rows()).toEqual(["new", "search", "library", "capabilities"]);
    openMore();
    expect(moreItems()).toEqual(["team-map", "routines", "memory", "achievements"]);
  });

  it("draws nothing for a layout without its own list", () => {
    act(() => root.render(createElement(PlacesList, { left: "bots", onCompose: () => {} })));
    expect(host.innerHTML).toBe("");
  });
});

describe("the account menu reads the same registry", () => {
  const menuKeys = () => {
    act(() => { host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click(); });
    return [...document.querySelectorAll<HTMLElement>('[role="menu"] [data-menu-key]')].map((item) => item.dataset.menuKey);
  };

  it("keeps My profile and My apps with the Sagax layout, and opens My apps through its place", () => {
    act(() => root.render(createElement(SidebarProfileMenu, { avatarOnly: true, withName: true })));
    const keys = menuKeys();
    expect(keys.filter((key) => key === "my-profile" || key === "pages")).toEqual(["my-profile", "pages"]);
    act(() => { document.querySelector<HTMLElement>('[role="menu"] [data-menu-key="pages"]')!.click(); });
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "showPublishedPages" });
  });

  it("leaves My apps to the list when the layout's list shows it (Dots), and keeps it where the list has the library instead (Claude, #10941)", () => {
    interfaceLayoutChoice.set("dots");
    act(() => root.render(createElement(SidebarProfileMenu, { avatarOnly: true, withName: true })));
    const keys = menuKeys();
    expect(keys).toContain("my-profile");
    expect(keys).not.toContain("pages");
    act(() => root.unmount());
    root = createRoot(host);
    act(() => { interfaceLayoutChoice.set("claude"); });
    act(() => root.render(createElement(SidebarProfileMenu, { avatarOnly: true, withName: true })));
    expect(menuKeys()).toContain("pages");
  });
});
