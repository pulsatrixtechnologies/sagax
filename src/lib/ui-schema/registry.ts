import { ZONE_REGISTRY } from "../ui-layout/registry";
import { ZONE_IDS } from "../ui-layout/types";
import { boxes, type Box } from "./geometry";
import { inventory } from "./inventory";
import { PAGE_MAP, ZONE_AREAS, type Area, type Page } from "./pages";

type Size = { w: number; h: number };
export type Rect = Size & { mode: "px"; x: number; y: number };
export type ElementSpec = {
  id: string;
  page: Page;
  area: string;
  labelKey: string;
  fixed: boolean;
  hideable: boolean;
  default: Rect;
  min: Size;
  max: Size;
  legacyId?: string;
};

function spec(areaId: Area, id: string, labelKey: string, box: Box, fixed = false, hideable = !fixed): ElementSpec {
  const [page, area] = areaId.split(".") as [Page, string];
  const [x, y, w, h] = box;
  // The reference viewport bounds flexible content. Fixed chrome keeps its measured size.
  return {
    id: `${areaId}.${id}`, page, area, labelKey, fixed, hideable,
    default: { mode: "px", x, y, w, h },
    min: fixed ? { w, h } : { w: Math.min(w, 28), h: Math.min(h, 28) },
    max: fixed ? { w, h } : { w: 1440, h: 900 },
  };
}

export const ELEMENT_REGISTRY: readonly ElementSpec[] = [
  ...ZONE_IDS.flatMap(zone => {
    const geometry: Record<string, Box> = boxes[zone];
    return ZONE_REGISTRY[zone].components.map(c => {
      const box = geometry[c.id];
      if (!box) throw new Error(`Missing geometry for ${zone}.${c.id}`);
      return { ...spec(ZONE_AREAS[zone], c.id, c.labelKey, box, c.fixed, c.hideable), legacyId: `${zone}.${c.id}` };
    });
  }),
  ...Object.entries(inventory).flatMap(([area, items]) =>
    items.map(item => spec(area as Area, ...item))),
];

export const UI_SCHEMA = { pages: PAGE_MAP, elements: ELEMENT_REGISTRY, zones: ZONE_REGISTRY };
