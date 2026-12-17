// Interface presets, lot D1 (M-20261217-036, #8300): every place of the app
// once, each opening its own action, and each shown once per layout: in the
// layout's own list, in its More menu, or in the account menu.
import { describe, expect, it, vi } from "vitest";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUTS } from "./interface-layout";
import { ACCOUNT_PLACES, LISTED_PLACE_IDS, layOutPlaces, openPlace, PLACE_IDS, PLACES, type PlaceId } from "./places";
import { ZONE_REGISTRY } from "./ui-layout/registry";
import { defaultUiLayout } from "./ui-layout/preference";
import type { ZoneLayout } from "./ui-layout/types";

const zone = (over: Partial<ZoneLayout> = {}): ZoneLayout => ({ order: [...LISTED_PLACE_IDS], hidden: [], ...over });
const ids = (places: { id: PlaceId }[]) => places.map((place) => place.id);
const withMobile = { mobileUrl: "https://example.com/get" };

describe("each place opens its action", () => {
  it("New writes to someone, Search opens the palette, the mobile row opens its link, the others dispatch their page", () => {
    const opened: unknown[] = [];
    const handlers = {
      dispatch: vi.fn((action: unknown) => opened.push(action)),
      compose: vi.fn(() => opened.push("compose")),
      palette: vi.fn(() => opened.push("palette")),
      link: vi.fn((url: string) => opened.push(`link:${url}`)),
    };
    for (const id of PLACE_IDS) openPlace(PLACES[id], handlers, withMobile);
    expect(opened).toEqual([
      "compose",
      "palette",
      { type: "showTeamMap" },
      { type: "showPublishedPages" },
      { type: "showRoutines" },
      { type: "togglePlugins", open: true },
      { type: "toggleMemoryManager", open: true },
      { type: "showAchievements" },
      { type: "showProfile" },
      "link:https://example.com/get",
    ]);
  });

  it("each place has its own id, a Sagax name and an icon", () => {
    expect(PLACE_IDS).toEqual(["new", "search", "team-map", "pages", "routines", "capabilities", "memory", "achievements", "my-profile", "mobile"]);
    for (const id of PLACE_IDS) {
      expect(PLACES[id].id).toBe(id);
      expect(PLACES[id].label).toMatch(/^[\w.]+$/);
      expect(PLACES[id].icon).toBeTruthy();
    }
    expect(PLACES.pages.label).toBe("settings.section.pages");
    expect(PLACES["my-profile"].tourId).toBe("nav-automations");
  });

  it("a place is lit while its page is on screen", () => {
    const on = (id: PlaceId, view: Parameters<NonNullable<(typeof PLACES)[PlaceId]["active"]>>[0]) => PLACES[id].active?.(view) ?? false;
    expect(on("pages", { activeView: "pages", ownProfile: false })).toBe(true);
    expect(on("pages", { activeView: "chat", ownProfile: false })).toBe(false);
    expect(on("my-profile", { activeView: "chat", ownProfile: true })).toBe(true);
    expect(on("routines", { activeView: "routines", ownProfile: false })).toBe(true);
  });
});

describe("a place shows once per layout", () => {
  it("in every layout, no place is in two of the list, the More menu and the account menu", () => {
    for (const id of INTERFACE_LAYOUT_IDS) {
      const { list, more, account } = layOutPlaces(INTERFACE_LAYOUTS[id].left, zone(), withMobile);
      const all = [...ids(list), ...ids(more), ...ids(account)];
      expect(new Set(all).size, id).toBe(all.length);
    }
  });

  it("a layout with its own list holds every place once, between its list, More and the account menu", () => {
    for (const left of ["places", "rail"] as const) {
      const { list, more, account } = layOutPlaces(left, zone(), withMobile);
      expect([...ids(list), ...ids(more), ...ids(account)].sort()).toEqual([...PLACE_IDS].sort());
    }
  });

  it("Claude's column: New, Search, Team map, My apps, Routines, Capabilities; More holds the rest; the account menu keeps My profile and mobile", () => {
    const laid = layOutPlaces(INTERFACE_LAYOUTS.claude.left, zone(), withMobile);
    expect(ids(laid.list)).toEqual(["new", "search", "team-map", "pages", "routines", "capabilities"]);
    expect(ids(laid.more)).toEqual(["memory", "achievements"]);
    expect(ids(laid.account)).toEqual(["my-profile", "mobile"]);
  });

  it("the Dots rail and list: New, Search, My apps, Routines, Capabilities; Team map goes to More", () => {
    const laid = layOutPlaces(INTERFACE_LAYOUTS.dots.left, zone(), withMobile);
    expect(ids(laid.list)).toEqual(["new", "search", "pages", "routines", "capabilities"]);
    expect(ids(laid.more)).toEqual(["team-map", "memory", "achievements"]);
  });

  it("the layouts without a list keep today's account menu and draw no More", () => {
    for (const id of ["sagax", "grok", "duet"] as const) {
      expect(layOutPlaces(INTERFACE_LAYOUTS[id].left, zone(), withMobile)).toEqual({ list: [], more: [], account: ACCOUNT_PLACES.map((place) => PLACES[place]) });
    }
  });

  it("follows the person's order, and a place hidden from the list moves to More", () => {
    const laid = layOutPlaces("places", zone({ order: ["capabilities", "new", "search", "team-map", "pages"], hidden: ["routines"] }), withMobile);
    expect(ids(laid.list)).toEqual(["capabilities", "new", "search", "team-map", "pages"]);
    expect(ids(laid.more)).toEqual(["routines", "memory", "achievements"]);
    expect(ids(laid.account)).toEqual(["my-profile", "mobile"]);
  });

  it("an account row hidden from the list goes back to the account menu, its own place", () => {
    const laid = layOutPlaces("places", zone({ hidden: ["pages"] }), withMobile);
    expect(ids(laid.list)).not.toContain("pages");
    expect(ids(laid.more)).toEqual(["memory", "achievements"]);
    expect(ids(laid.account)).toEqual(["my-profile", "mobile", "pages"]);
  });

  it("Get Sagax on mobile shows only once there is a link", () => {
    expect(ids(layOutPlaces("places", zone(), { mobileUrl: null }).account)).toEqual(["my-profile"]);
    expect(PLACES.mobile.shown?.({ mobileUrl: null })).toBe(false);
  });
});

describe("the places list is a Customize zone (D-20261127-004)", () => {
  it("lists the places a layout's list can draw, each hideable under its own name", () => {
    const spec = ZONE_REGISTRY.places;
    expect(spec.labelKey).toBe("ui.customize.zone.places");
    expect(spec.components.map((entry) => entry.id)).toEqual([...LISTED_PLACE_IDS]);
    for (const entry of spec.components) {
      expect(entry.hideable).toBe(true);
      expect(entry.labelKey).toBe(PLACES[entry.id as PlaceId].label);
    }
    expect(defaultUiLayout().zones.places).toEqual({ order: [...LISTED_PLACE_IDS], hidden: [] });
  });
});
