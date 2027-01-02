// The moves of the Customize mode: one step, or a drop on another element.
// The message bar has two of its own (the side of the field, and the plan's
// place above or below the box); every other zone follows its order.
import type { UsagePlacement } from "@/lib/ui-layout/types";
import { canMove, drawnIds, type MovableSpec } from "./movable-elements";
import type { UiCustomizeApi } from "./UiCustomizeMode";

/** The ids an element steps among, in their order on the page. */
export function neighbours(api: UiCustomizeApi, spec: MovableSpec): readonly string[] {
  const named = spec.slot ?? spec.list;
  if (named) return named;
  const drawn = new Set([...drawnIds(spec.zoneId).filter((id) => id !== "title"), spec.id]);
  return api.draft.zones[spec.zoneId].order.filter((id) => drawn.has(id));
}

const PLACES: readonly UsagePlacement[] = ["above", "inBar", "below"];
const placeOf = (api: UiCustomizeApi) => PLACES.indexOf(api.draft.zones.composerBar.usagePlacement ?? "inBar");
const isPlan = (spec: MovableSpec) => spec.zoneId === "composerBar" && spec.id === "usage";

/** Up (-1) or down (+1) to the next place the plan can take around the box. */
export function stepPlace(api: UiCustomizeApi, spec: MovableSpec, delta: -1 | 1): boolean {
  if (!isPlan(spec)) return false;
  const next = PLACES[placeOf(api) + delta];
  if (next) api.setPlacement(next);
  return true;
}

export function canStep(api: UiCustomizeApi, spec: MovableSpec, delta: -1 | 1): boolean {
  if (!canMove(spec)) return false;
  if (isPlan(spec) && PLACES[placeOf(api) + delta]) return true;
  const list = neighbours(api, spec);
  const at = list.indexOf(spec.id);
  if (spec.zoneId === "composerBar" && placeOf(api) === 1) {
    // The message field counts as a neighbour: a lone button can change side.
    const { order, left = 0 } = api.draft.zones.composerBar;
    if (delta < 0 ? order.indexOf(spec.id) >= left : order.indexOf(spec.id) < left) return true;
  }
  return at >= 0 && list[at + delta] !== undefined;
}

/** One step. `along`: an arrow that runs along the row, never the plan's change of place. */
export function stepElement(api: UiCustomizeApi, spec: MovableSpec, delta: -1 | 1, along = false): void {
  if (!canMove(spec)) return;
  if (isPlan(spec) && !along) {
    // Up and down first go along the bar; from its ends, or out of it, they change its place.
    const list = neighbours(api, spec);
    if (placeOf(api) !== 1 || list[list.indexOf(spec.id) + delta] === undefined) {
      stepPlace(api, spec, delta);
      return;
    }
  }
  if (spec.zoneId === "composerBar" || api.draft.zones[spec.zoneId].order.indexOf(spec.id) < 0) api.nudge(spec.zoneId, spec.id, delta);
  else api.step(spec.zoneId, spec.id, delta, neighbours(api, spec));
}

/** The element a drop on `path` (the innermost first) lands on. A drop on an
 * element of the dragged one's own list ends there. One on an element inside
 * another block goes to that block, which holds the dragged one in its list. */
export function dropTarget(from: MovableSpec, path: readonly MovableSpec[]): MovableSpec | null {
  let found: MovableSpec | null = null;
  for (const onto of path) {
    if (onto.zoneId !== from.zoneId) continue;
    if (onto.id === from.id) return found;
    if (onto.slot && !onto.slot.includes(from.id)) continue;
    found = onto;
    if ((onto.slot ?? onto.list)?.includes(from.id)) return onto;
  }
  return found;
}

/** The dragged element takes the place of the one it is dropped on. */
export function dropElement(api: UiCustomizeApi, from: MovableSpec, onto: MovableSpec): void {
  const zone = api.draft.zones[from.zoneId];
  const toIndex = zone.order.indexOf(onto.id);
  if (toIndex < 0) return;
  api.move(from.zoneId, from.id, toIndex);
  if (from.zoneId !== "composerBar") return;
  const left = (id: string) => zone.order.indexOf(id) < (zone.left ?? 0);
  if (left(onto.id) !== left(from.id)) api.setSide(from.id, left(onto.id) ? "left" : "right");
  if (from.id === "usage") api.setPlacement("inBar");
}
