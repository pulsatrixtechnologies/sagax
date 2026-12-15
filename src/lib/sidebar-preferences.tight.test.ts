// #7338: the tight list is a fourth sidebar density beside the three that
// existed. It is stored and read like them, the choice lists it between
// Compact and Avatars only, and nobody lands on it without choosing it: an
// absent, unknown or older value still reads as before.
import { describe, expect, it } from "vitest";
import {
  SIDEBAR_DENSITIES,
  SIDEBAR_DENSITY_KEY,
  SIDEBAR_EXPANDED_DENSITY_KEY,
  effectiveSidebarDensity,
  loadSidebarDensity,
  parseSidebarDensity,
  saveSidebarDensity,
  toggleSidebarCollapsed,
} from "./sidebar-preferences";
import { sidebarLayoutInteractive, sidebarSectionCollapsed } from "./sidebar-layout";

function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe("the tight list, a fourth sidebar density (#7338)", () => {
  it("is a value of its own, listed between Compact and Avatars only", () => {
    expect(SIDEBAR_DENSITIES).toEqual(["comfortable", "compact", "tight", "icons"]);
    expect(parseSidebarDensity("tight")).toBe("tight");
  });

  it("is saved and read back under the density's one key", () => {
    const storage = memory();
    saveSidebarDensity("tight", storage);
    expect(storage.values.get(SIDEBAR_DENSITY_KEY)).toBe("tight");
    expect(loadSidebarDensity(storage)).toBe("tight");
  });

  it("changes nothing for a person who chose nothing or one of the three others", () => {
    expect(loadSidebarDensity(memory())).toBe("comfortable");
    expect(parseSidebarDensity(null)).toBe("comfortable");
    expect(parseSidebarDensity("minimal")).toBe("comfortable");
    for (const saved of ["comfortable", "compact", "icons"] as const) {
      expect(loadSidebarDensity(memory({ [SIDEBAR_DENSITY_KEY]: saved }))).toBe(saved);
    }
  });

  it("collapses to the rail and comes back as the tight list", () => {
    const storage = memory({ [SIDEBAR_DENSITY_KEY]: "tight" });
    expect(toggleSidebarCollapsed(storage)).toBe("icons");
    expect(storage.values.get(SIDEBAR_EXPANDED_DENSITY_KEY)).toBe("tight");
    expect(toggleSidebarCollapsed(storage)).toBe("tight");
  });

  it("gives way to the automatic rail at a medium width and holds in the phone drawer", () => {
    expect(effectiveSidebarDensity("tight", "medium")).toBe("icons");
    expect(effectiveSidebarDensity("tight", "wide")).toBe("tight");
    expect(effectiveSidebarDensity("tight", "phone")).toBe("tight");
  });

  it("keeps the teams that fold, as every list density does", () => {
    expect(sidebarLayoutInteractive("tight", "")).toBe(true);
    expect(sidebarSectionCollapsed("team:sales", ["team:sales"], "tight", "")).toBe(true);
    expect(sidebarSectionCollapsed("team:sales", ["team:sales"], "tight", "ada")).toBe(false);
  });
});
