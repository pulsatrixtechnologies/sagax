import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { USER_PREFERENCE_KEYS } from "../../../shared/user-preferences";
import { SETTINGS } from "../../../shared/settings-actions";
import {
  getComposerBarLayout,
  resetComposerBarLayout,
  resetComposerBarLayoutStoreForTests,
  setComposerBarLayout,
  COMPOSER_BAR_LAYOUT_KEY,
} from "../composer-bar-layout";
import { usagePillPlacement } from "../usage-pill-preferences";
import {
  COMPOSER_BAR_LAYOUT_LEGACY_KEY,
  defaultUiLayout,
  getUiLayout,
  migrateFromLegacy,
  parseUiLayout,
  resetUiLayoutStoreForTests,
  resetUiLayoutToDefaults,
  serializeUiLayout,
  setUiLayout,
  USAGE_PILL_PLACEMENT_LEGACY_KEY,
} from "./preference";
import { conversationHeaderHidden } from "./conversation-header-order";
import { hideInZone, moveInZone, restoreInZone } from "./draft";
import { UI_LAYOUT_KEY } from "./types";

function installMemoryStorage(): void {
  const map = new Map<string, string>();
  const memory = {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(key: string) { return map.has(key) ? map.get(key)! : null; },
    setItem(key: string, value: string) { map.set(key, String(value)); },
    removeItem(key: string) { map.delete(key); },
    key(index: number) { return [...map.keys()][index] ?? null; },
  } satisfies Storage;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memory });
}

describe("sagax.uiLayout.v1 (D-20261127-004)", () => {
  beforeEach(() => {
    installMemoryStorage();
    resetUiLayoutStoreForTests();
    resetComposerBarLayoutStoreForTests();
  });

  const shipped = [
    ["collapse", "search", "new", "pinnedTiles", "builtin:general", "builtin:integrated", "accountUsage"], // a186d83ef28
    ["collapse", "search", "new", "pinnedTiles", "projects", "library", "builtin:general", "builtin:integrated", "accountUsage"], // b4f5965e9dd
    ["collapse", "search", "new", "pinnedTiles", "projects", "dots-work", "dots-roster", "library", "builtin:general", "builtin:integrated", "accountUsage"], // ab419d0f493
    ["collapse", "search", "new", "pinnedTiles", "projects", "dots-work", "dots-roster", "library", "builtin:general", "builtin:integrated", "accountUsage", "placesInbox", "threadOwner"], // bdbb69e51e2
    ["collapse", "search", "new", "pinnedTiles", "projects", "dots-work", "dots-roster", "library", "builtin:general", "builtin:integrated", "accountUsage", "placesInbox"], // bc87e18e408
    ["collapse", "search", "new", "pinnedTiles", "projects", "dots-work", "dots-work-date", "dots-roster", "library", "builtin:general", "builtin:integrated", "accountUsage", "placesInbox"], // 4814c89fbe3
    ["collapse", "search", "new", "pinnedTiles", "projects", "placesPinned", "unreadFilter", "dots-work", "dots-work-date", "dots-roster", "library", "builtin:general", "builtin:integrated", "accountUsage", "placesInbox"], // 7d859ef08a5
  ];
  it.each(shipped.map(order => ({ order })))("updates an untouched sidebar once: $order", ({ order }) => {
    localStorage.setItem(UI_LAYOUT_KEY, JSON.stringify({ version: 1, zones: { sidebar: { order, hidden: [] } } }));
    const layout = getUiLayout();
    expect(layout.zones.sidebar.order).toEqual(defaultUiLayout().zones.sidebar.order);
    if (order.includes("unreadFilter")) {
      expect(JSON.parse(localStorage.getItem(UI_LAYOUT_KEY)!).zones.sidebar.order).toEqual(layout.zones.sidebar.order);
    }
    const chosen = shipped.at(-1)!;
    setUiLayout({ ...layout, zones: { ...layout.zones, sidebar: { ...layout.zones.sidebar, order: chosen } } });
    expect(parseUiLayout(localStorage.getItem(UI_LAYOUT_KEY)).zones.sidebar.order).toEqual(chosen);
  });

  it("leaves a different order and hidden choices alone", () => {
    const order = [...shipped.at(-1)!];
    [order[0], order[1]] = [order[1], order[0]];
    const read = (order: string[], hidden: string[]) => parseUiLayout(JSON.stringify({ version: 1, zones: { sidebar: { order, hidden } } })).zones.sidebar.order;
    expect(read(order, [])).toEqual(order);
    expect(read(shipped.at(-1)!, ["search"])).toEqual(shipped.at(-1)!.filter(id => id !== "search"));
  });

  it("adds Projects to old sidebars and saves moves, hiding and restoring", () => {
    const old = defaultUiLayout();
    old.zones.sidebar.order = ["pinnedTiles", "builtin:general", "section:Team"];
    const initial = parseUiLayout(serializeUiLayout(old));
    const order = initial.zones.sidebar.order;
    const pins = order.indexOf("pinnedTiles");
    expect(order.slice(pins, pins + 4)).toEqual(["pinnedTiles", "placesPinned", "unreadFilter", "projects"]);
    const moved = moveInZone(initial, "sidebar", "projects", order.indexOf("section:Team"));
    setUiLayout(moved);
    resetUiLayoutStoreForTests();
    const saved = getUiLayout().zones.sidebar.order;
    expect(saved.indexOf("projects")).toBeGreaterThan(saved.indexOf("section:Team"));
    const hidden = parseUiLayout(serializeUiLayout(hideInZone(moved, "sidebar", "projects")));
    expect(hidden.zones.sidebar.hidden).toContain("projects");
    expect(hidden.zones.sidebar.order).not.toContain("projects");
    expect(restoreInZone(hidden, "sidebar", "projects", 0).zones.sidebar.order[0]).toBe("projects");
  });

  afterEach(() => {
    resetUiLayoutStoreForTests();
    resetComposerBarLayoutStoreForTests();
  });

  it("is a synced appearance key a bot can change", () => {
    expect(USER_PREFERENCE_KEYS).toContain(UI_LAYOUT_KEY);
    const spec = SETTINGS.find((setting) => setting.key === "appearance.uiLayout");
    expect(spec?.value).toBe("object");
  });

  it("parses, serializes, and defaults broken JSON", () => {
    expect(parseUiLayout(null)).toEqual(defaultUiLayout());
    expect(parseUiLayout("{")).toEqual(defaultUiLayout());
    const raw = serializeUiLayout({
      version: 1,
      zones: {
        ...defaultUiLayout().zones,
        composerBar: {
          order: ["voice", "plus"],
          hidden: ["usage"],
          left: 1,
          usagePlacement: "below",
        },
      },
    });
    const parsed = parseUiLayout(raw);
    expect(parsed.zones.composerBar.order).toEqual(["voice", "plus", "model"]);
    expect(parsed.zones.composerBar.left).toBe(1);
    expect(parsed.zones.composerBar.hidden).toEqual(["usage"]);
    expect(parsed.zones.composerBar.usagePlacement).toBe("below");
  });

  it("keeps the header arrows visible in a layout saved before them (#9513)", () => {
    // The raw document a client saved before the pair existed (#9513).
    const layout = parseUiLayout(JSON.stringify({
      version: 1,
      zones: {
        conversationHeader: {
          order: ["title", "botPanel", "exportMenu", "liveCall", "tasks"],
          hidden: ["tasks"],
        },
      },
    }));
    const zone = layout.zones.conversationHeader;
    expect(zone.order).toContain("historyArrows");
    expect(zone.hidden).not.toContain("historyArrows");
    expect(conversationHeaderHidden(zone, "historyArrows")).toBe(false);
  });

  it("migrates from composerBarLayout and usagePillPlacement legacy keys", () => {
    localStorage.setItem(
      COMPOSER_BAR_LAYOUT_LEGACY_KEY,
      JSON.stringify({ order: ["voice", "model", "plus", "usage"], left: 2 }),
    );
    localStorage.setItem(USAGE_PILL_PLACEMENT_LEGACY_KEY, "above");
    const migrated = migrateFromLegacy();
    expect(migrated.zones.composerBar.order).toEqual(["voice", "model", "plus", "usage"]);
    expect(migrated.zones.composerBar.left).toBe(2);
    expect(migrated.zones.composerBar.usagePlacement).toBe("above");
    expect(getUiLayout()).toEqual(migrated);
    expect(parseUiLayout(localStorage.getItem(UI_LAYOUT_KEY))).toEqual(migrated);
  });

  // D-20261204-015: the bar has no Stop; a layout saved with one drops it and
  // keeps every other button on its side of the field
  it("drops the bar's former Stop from a saved layout, each button kept on its side", () => {
    const parsed = parseUiLayout(JSON.stringify({ version: 1, zones: { composerBar: { order: ["plus", "stop", "model", "usage", "voice"], hidden: [], left: 2, usagePlacement: "inBar" } } }));
    expect(parsed.zones.composerBar).toMatchObject({ order: ["plus", "model", "usage", "voice"], left: 1 });
    const hidden = parseUiLayout(JSON.stringify({ version: 1, zones: { composerBar: { order: ["plus", "model", "usage", "voice"], hidden: ["stop"], left: 1 } } }));
    expect(hidden.zones.composerBar).toMatchObject({ order: ["plus", "model", "usage", "voice"], hidden: [], left: 1 });
    localStorage.setItem(COMPOSER_BAR_LAYOUT_LEGACY_KEY, JSON.stringify({ order: ["stop", "voice", "model", "plus", "usage"], left: 2 }));
    expect(getUiLayout().zones.composerBar).toMatchObject({ order: ["voice", "model", "plus", "usage"], left: 1 });
  });

  it("mirrors legacy keys when uiLayout is saved", () => {
    const next = defaultUiLayout();
    next.zones.composerBar.order = ["model", "plus", "voice", "usage"];
    next.zones.composerBar.left = 2;
    next.zones.composerBar.usagePlacement = "below";
    setUiLayout(next);
    expect(JSON.parse(localStorage.getItem(COMPOSER_BAR_LAYOUT_LEGACY_KEY) ?? "{}")).toEqual({
      order: ["model", "plus", "voice", "usage"],
      left: 2,
    });
    expect(localStorage.getItem(USAGE_PILL_PLACEMENT_LEGACY_KEY)).toBe("below");
  });

  it("keeps fields received from the phone while a desktop draft was already open", () => {
    const draft = hideInZone(getUiLayout(), "botPanelButtons", "share");
    const pageBar = { person: "ada", order: ["comments"], shown: ["comments"] };
    const phone = { version: 1, zones: { composerBar: { extra: 4 } }, pageBar, future: true };
    localStorage.setItem(UI_LAYOUT_KEY, JSON.stringify(phone));
    setUiLayout(draft);
    expect(getUiLayout()).toMatchObject(phone);
    expect(getUiLayout().zones.botPanelButtons.hidden).toContain("share");
  });

  it("round trips a phone layout through a desktop draft, including fields this version cannot edit", () => {
    const pageBar = { person: "ada", order: ["comments"], shown: ["comments"], extra: 3 };
    const future = { flags: [null, true] };
    const zones = { composerBar: { hidden: ["usage"], extra: future }, mobile: future };
    localStorage.setItem(UI_LAYOUT_KEY, JSON.stringify({ version: 1, zones, pageBar, future }));
    setUiLayout(hideInZone(getUiLayout(), "botPanelButtons", "share"));
    expect(JSON.parse(localStorage.getItem(UI_LAYOUT_KEY)!)).toMatchObject({ zones, pageBar, future });
    resetUiLayoutToDefaults();
    expect(getUiLayout().pageBar).toBeFalsy();
    // Omission means an older writer, so a global reset must send an explicit clear.
    expect(JSON.parse(localStorage.getItem(UI_LAYOUT_KEY)!)).toMatchObject({ pageBar: null, future });
  });

  it("resets the whole interface to defaults", () => {
    setUiLayout({
      ...defaultUiLayout(),
      zones: {
        ...defaultUiLayout().zones,
        composerBar: {
          order: ["voice"],
          hidden: ["plus", "model", "usage"],
          left: 0,
          usagePlacement: "above",
        },
      },
    });
    const reset = resetUiLayoutToDefaults();
    // An explicit clear distinguishes Reset from an older phone omitting the field.
    // The reset also says the context's place goes on purpose (#10518 C).
    const defaults = defaultUiLayout();
    defaults.zones.composerBar = { ...defaults.zones.composerBar, ringPins: null, contextKept: null };
    expect(reset).toEqual({ ...defaults, pageBar: null });
    expect(getUiLayout()).toEqual(reset);
  });

  it("keeps composer-bar-layout and usagePillPlacement facades working", () => {
    expect(USER_PREFERENCE_KEYS).toContain(COMPOSER_BAR_LAYOUT_KEY);
    expect(USER_PREFERENCE_KEYS).toContain(usagePillPlacement.key);
    setComposerBarLayout({ order: ["model", "plus", "voice", "usage"], left: 2 });
    expect(getComposerBarLayout()).toEqual({ order: ["model", "plus", "voice", "usage"], left: 2 });
    usagePillPlacement.set("above");
    expect(usagePillPlacement.get()).toBe("above");
    expect(getUiLayout().zones.composerBar.usagePlacement).toBe("above");
    setComposerBarLayout(resetComposerBarLayout());
    expect(getComposerBarLayout().order).toEqual(["plus", "model", "usage", "voice"]);
  });
});
