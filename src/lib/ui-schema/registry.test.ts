import { expect, it } from "vitest";
import { ZONE_REGISTRY } from "../ui-layout/registry";
import { ZONE_IDS } from "../ui-layout/types";
import { elementId, PAGE_MAP } from "./pages";
import { ELEMENT_REGISTRY } from "./registry";

it("has one bounded rectangle per stable page element", () => {
  const ids = new Set(ELEMENT_REGISTRY.map(e => e.id));
  expect(ids.size).toBe(ELEMENT_REGISTRY.length);
  for (const element of ELEMENT_REGISTRY) {
    const { id, page, area, min, max, default: rect } = element;
    expect(PAGE_MAP[page]).toContain(area);
    expect(id.startsWith(`${page}.${area}.`)).toBe(true);
    expect(element.fixed && element.hideable).toBe(false);
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    for (const dimension of ["w", "h"] as const) {
      expect(min[dimension]).toBeGreaterThan(0);
      expect(rect[dimension]).toBeGreaterThanOrEqual(min[dimension]);
      expect(rect[dimension]).toBeLessThanOrEqual(max[dimension]);
    }
  }
  for (const area of ["settings.rail", "work.routines", "work.room", "windows.record",
    "surfaces.page", "surfaces.browser", "surfaces.computer"]) {
    expect([...ids].some(id => id.startsWith(`${area}.`))).toBe(true);
  }
});

it("keeps each live component's identity, label and customization rules", () => {
  const migrated = new Map(ELEMENT_REGISTRY.filter(e => e.legacyId).map(e => [e.legacyId, e]));
  for (const zone of ZONE_IDS) {
    for (const component of ZONE_REGISTRY[zone].components) {
      const key = `${zone}.${component.id}`;
      expect(migrated.get(key)).toMatchObject({ ...component, id: elementId(zone, component.id) });
      migrated.delete(key);
    }
  }
  expect(migrated.size).toBe(0);
});
