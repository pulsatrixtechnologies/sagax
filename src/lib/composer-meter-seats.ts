// Where the message bar draws the context ("context") and the plan's limits
// ("usage"), #10385. Until then one pill held both, so a layout saved before
// has no place for the context: this file gives it one, and nothing the person
// chose is lost.
//  - Hidden pill: both hidden, as the pill was.
//  - Pill moved: the plan stays there, and the context right before it (one
//    ring for both); a layout with two rings keeps its context beside the model.
//  - Pill never moved: the layout's own seats. One ring after the model, or,
//    with two, the plan at the start of the box and the context by the model.
// One saved order serves every interface layout, so the seats are a way to
// READ it (`seatedZone`), never something to save. The Customize mode and
// Settings keep the saved order itself and change it through `editMessageBar`
// alone: the context and the plan are written only by an edit of one of the
// two (`touchesMeter`); an edit of another button moves that button, and
// leaves the plan where the saved order had it and the context unwritten.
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

/** The plan where no person put it, by the saved order alone: beside the
 * model on the right side, as every order starts, or first there. */
function planAtDefault(zone: ZoneLayout): boolean {
  const at = zone.order.indexOf("usage");
  const left = zone.left ?? 0;
  return at >= left && (zone.usagePlacement ?? "inBar") === "inBar" && (at === left || zone.order[at - 1] === "model");
}

function planToStart(zone: ZoneLayout): ZoneLayout {
  const without = take(zone, "usage");
  const left = without.left ?? 0;
  const plus = without.order.indexOf("plus");
  const at = plus >= 0 && plus < left ? plus + 1 : left;
  return insert(without, "usage", without.order[at] === "research" && at < left ? at + 1 : at, "left");
}

function contextByModel(zone: ZoneLayout): ZoneLayout {
  const model = zone.order.indexOf("model");
  return insert(zone, "context", model < 0 ? zone.left ?? 0 : model + 1, model < 0 ? "right" : sideOf(zone, model));
}

/** The zone with the context at its place. */
export function seatedZone(zone: ZoneLayout, meter: Meter): ZoneLayout {
  if (zone.order.includes("context") || zone.hidden.includes("context")) return zone;
  if (zone.hidden.includes("usage")) return { ...zone, hidden: [...zone.hidden, "context"] };
  if (meter === "one") {
    const at = zone.order.indexOf("usage");
    return insert(zone, "context", at, sideOf(zone, at));
  }
  return contextByModel(planAtDefault(zone) ? planToStart(zone) : zone);
}

const sidesOf = ({ order, left = 0 }: ZoneLayout) => [order.slice(0, left), order.slice(left)];

const same = (a: ZoneLayout, b: ZoneLayout) =>
  (a.left ?? 0) === (b.left ?? 0) && a.order.join() === b.order.join() && [...a.hidden].sort().join() === [...b.hidden].sort().join();

const withBar = (layout: UiLayoutV1, bar: ZoneLayout): UiLayoutV1 =>
  bar === layout.zones.composerBar ? layout : { ...layout, zones: { ...layout.zones, composerBar: bar } };

/** The layout as a surface draws and lists it: both at their place. */
export const seated = (layout: UiLayoutV1, meter: Meter): UiLayoutV1 => withBar(layout, seatedZone(layout.zones.composerBar, meter));

/** The one answer to "did the person move or hide the context or the plan?". */
const touchesMeter = (id: string) => id === "context" || id === "usage";

const withoutContext = (zone: ZoneLayout): ZoneLayout => ({ ...take(zone, "context"), hidden: zone.hidden.filter((id) => id !== "context") });

/** The other buttons as they now stand, with the plan the layout seats back
 * after the button the saved order had it after, still read as unplaced. */
function withPlanKept(others: ZoneLayout, saved: ZoneLayout): ZoneLayout {
  const left = others.left ?? 0;
  const after = (id: string | undefined) => insert(others, "usage", Math.max(left, id === undefined ? left : others.order.indexOf(id) + 1), "right");
  const kept = after(saved.order.slice(saved.left ?? 0, saved.order.indexOf("usage")).findLast((id) => others.order.indexOf(id) >= left));
  return planAtDefault(kept) ? kept : after("model");
}

/** One change of the message bar in the SAVED layout, as the person makes it
 * on the seated one (`change`: a step, a drop, a side, hide or show of `id`).
 * An edit of the context or the plan writes both where they then stand. Any
 * other edit steps over the seats and saves only the button it moved; once
 * alone, a plan the person HAD placed can stand where an unplaced one would:
 * there too both are written, so it stays put.
 * `origin`: the layout this run of edits began with; back where it had them,
 * the two are not moved. */
export function editMessageBar(layout: UiLayoutV1, meter: Meter, id: string, change: (seated: UiLayoutV1) => UiLayoutV1, origin?: UiLayoutV1): UiLayoutV1 {
  const saved = layout.zones.composerBar;
  const view = seated(layout, meter);
  let bar = change(view).zones.composerBar;
  if (same(bar, view.zones.composerBar)) return layout;
  if (touchesMeter(id)) {
    if (origin && same(seatedZone(origin.zones.composerBar, meter), bar)) return withBar(layout, { ...bar, ...origin.zones.composerBar, usagePlacement: bar.usagePlacement });
    // side by side in a layout with one ring: the plan's place says it all
    const bare = withoutContext(bar);
    return withBar(layout, meter === "one" && same(seatedZone(bare, meter), bar) ? bare : bar);
  }
  if (view === layout) return withBar(layout, bar);
  const free = meter === "two" && planAtDefault(saved);
  const others = (zone: ZoneLayout) => (free ? take(withoutContext(zone), "usage") : withoutContext(zone));
  while (same(others(bar), others(view.zones.composerBar))) {
    const further = change(withBar(layout, bar)).zones.composerBar;
    if (same(further, bar)) return layout;
    bar = further;
  }
  const kept = others(bar);
  if (free) return withBar(layout, withPlanKept(kept, saved));
  const placed = contextByModel(kept);
  return withBar(layout, meter === "two" && planAtDefault(kept) && meterSeats(sidesOf(placed)).paired ? placed : kept);
}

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
