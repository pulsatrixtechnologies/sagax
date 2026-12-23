// Where the message bar draws the context ("context") and the plan's limits
// ("usage"), #10385. Until then one pill held both, so a layout saved before
// has no place for the context: this file gives it one, and nothing the person
// chose is lost.
//  - Hidden pill: both hidden, as the pill was.
//  - Pill moved: the plan stays there, and the context right before it (one
//    ring for both); a layout with two rings keeps its context beside the model.
//  - Pill never moved: the layout's own seats. One ring after the model, or,
//    with two, the plan at the start of the box and the context by the model.
// A layout with one saved order serves every interface layout, so the two
// seats are written to it only once the person moved or hid one of them:
// `seated` gives them their place in what a surface draws or edits, and
// `unseated` takes them out again before a save while they stand at their
// default place.
import type { InterfaceLayout } from "./interface-layout";
import type { UiLayoutV1, ZoneLayout } from "./ui-layout/types";

type Meter = InterfaceLayout["composer"]["meter"];

/** The split of the bar once `from` moves out, or a new item is put in at `to`. */
function insert(zone: ZoneLayout, id: string, to: number, side: "left" | "right"): ZoneLayout {
  const order = [...zone.order];
  order.splice(to, 0, id);
  return { ...zone, order, left: (zone.left ?? 0) + (side === "left" ? 1 : 0) };
}

function take(zone: ZoneLayout, id: string): ZoneLayout {
  const at = zone.order.indexOf(id);
  if (at < 0) return zone;
  const left = zone.left ?? 0;
  return { ...zone, order: zone.order.filter((entry) => entry !== id), left: at < left ? left - 1 : left };
}

const sideOf = (zone: ZoneLayout, at: number) => (at < (zone.left ?? 0) ? "left" : "right");

/** The plan where every saved order starts with it: the first of the right
 * side, the model aside. */
function planAtDefault(zone: ZoneLayout): boolean {
  const at = zone.order.indexOf("usage");
  const left = zone.left ?? 0;
  return at >= left && (zone.usagePlacement ?? "inBar") === "inBar" && zone.order.slice(left, at).every((id) => id === "model");
}

function planToStart(zone: ZoneLayout): ZoneLayout {
  const without = take(zone, "usage");
  const left = without.left ?? 0;
  const plus = without.order.indexOf("plus");
  const at = plus >= 0 && plus < left ? plus + 1 : left;
  return insert(without, "usage", without.order[at] === "research" && at < left ? at + 1 : at, "left");
}

function planToDefault(zone: ZoneLayout): ZoneLayout {
  const without = take(zone, "usage");
  const left = without.left ?? 0;
  return insert(without, "usage", without.order[left] === "model" ? left + 1 : left, "right");
}

/** The zone with the context at its place. */
export function seatedZone(zone: ZoneLayout, meter: Meter): ZoneLayout {
  if (zone.order.includes("context") || zone.hidden.includes("context")) return zone;
  if (zone.hidden.includes("usage")) return { ...zone, hidden: [...zone.hidden, "context"] };
  if (meter === "one") {
    const at = zone.order.indexOf("usage");
    return insert(zone, "context", at, sideOf(zone, at));
  }
  const placed = planAtDefault(zone) ? planToStart(zone) : zone;
  const model = placed.order.indexOf("model");
  return model < 0
    ? insert(placed, "context", placed.left ?? 0, "right")
    : insert(placed, "context", model + 1, sideOf(placed, model));
}

const same = (a: ZoneLayout, b: ZoneLayout) =>
  (a.left ?? 0) === (b.left ?? 0) && a.order.join() === b.order.join() && [...a.hidden].sort().join() === [...b.hidden].sort().join();

/** The zone without what `seatedZone` would add back as it stands. */
export function unseatedZone(zone: ZoneLayout, meter: Meter): ZoneLayout {
  if (!zone.order.includes("context") && !zone.hidden.includes("context")) return zone;
  const bare = { ...take(zone, "context"), hidden: zone.hidden.filter((id) => id !== "context") };
  const plain = meter === "two" && bare.order.includes("usage") ? [planToDefault(bare), bare] : [bare];
  return plain.find((candidate) => same(seatedZone(candidate, meter), zone)) ?? zone;
}

const withBar = (layout: UiLayoutV1, bar: ZoneLayout): UiLayoutV1 =>
  bar === layout.zones.composerBar ? layout : { ...layout, zones: { ...layout.zones, composerBar: bar } };

export const seated = (layout: UiLayoutV1, meter: Meter): UiLayoutV1 => withBar(layout, seatedZone(layout.zones.composerBar, meter));
export const unseated = (layout: UiLayoutV1, meter: Meter): UiLayoutV1 => withBar(layout, unseatedZone(layout.zones.composerBar, meter));

export interface MeterSeats {
  /** The plan and the context stand side by side: a layout with one ring draws them as one. */
  paired: boolean;
  /** The context stands beside the model, on its side: a layout that draws the
   * model under the box draws it there too, before or after it. */
  byModel: "before" | "after" | null;
}

/** How the two stand among the items a layout draws (`sides`: left and right of the field). */
export function meterSeats(sides: ReadonlyArray<readonly string[]>): MeterSeats {
  const side = sides.find((ids) => ids.includes("context")) ?? [];
  const at = side.indexOf("context");
  const drawn = side.filter((id) => id !== "model" && id !== "research");
  const near = (ids: readonly string[], id: string) => ids.includes(id) && Math.abs(ids.indexOf(id) - ids.indexOf("context")) === 1;
  const known = sides.some((ids) => ids.includes("model"));
  return {
    paired: near(drawn, "usage"),
    byModel: at < 0 ? null : near(side, "model") ? (side.indexOf("model") < at ? "after" : "before")
      : !known && side === sides[1] && at === 0 ? "after" : null,
  };
}
