// Where the message bar draws the context ("context") and the plan's limits
// ("usage"), #10385. Until then one pill held both, so a layout saved before
// has no place for the context: this file gives it one, and nothing the person
// chose is lost.
//  - Hidden pill: both hidden, as the pill was.
//  - Pill moved: the plan stays there, and the context right before it (one
//    ring for both); a layout with two rings keeps its context beside the model.
//  - Pill never moved: the layout's own seats. One ring after the model, or,
//    with two, the plan at the end of the left side and the context by the model.
// One saved order serves every interface layout, so the seats are a way to
// READ it (`seatedZone`), never something to save. The Customize mode and
// Settings keep the saved order itself and change it through `editMessageBar`
// alone. What the person sees of a ring they did not touch never changes, in
// any layout: an edit of another button moves that button only, and where the
// new order would read differently for one of the two (the plan no longer at
// a default place, the context no longer beside the model, the two no longer
// side by side), what was seen is noted beside the order (`ringPins`).
import type { InterfaceLayout } from "./interface-layout";
import type { RingPins, UiLayoutV1, ZoneLayout } from "./ui-layout/types";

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
  // against the field: no move of another button can then pass it
  const without = take(zone, "usage");
  return insert(without, "usage", without.left ?? 0, "left");
}

function contextByModel(zone: ZoneLayout): ZoneLayout {
  const model = zone.order.indexOf("model");
  return insert(zone, "context", model < 0 ? zone.left ?? 0 : model + 1, model < 0 ? "right" : sideOf(zone, model));
}

const sidesOf = ({ order, left = 0 }: ZoneLayout) => [order.slice(0, left), order.slice(left)];

/** The saved order has the context's own place, or its hiding. */
const written = (zone: ZoneLayout) => zone.order.includes("context") || zone.hidden.includes("context");

/** What the saved order alone says of the two, beyond their places in it.
 * `start`: the plan is drawn against the field, which decides what stands by
 * the model in a layout with two rings. */
function read(zone: ZoneLayout, start?: boolean): Required<RingPins> {
  const planStart = !written(zone) && zone.order.includes("usage") && planAtDefault(zone);
  if (!written(zone)) return { planStart, contextUnder: true, joined: true };
  const drawn = (start ?? planStart) && zone.order.includes("usage") ? planToStart(zone) : zone;
  return { planStart, contextUnder: meterSeats(sidesOf(drawn)).byModel !== null, joined: meterSeats(sidesOf(zone)).paired };
}

/** The same, with what a past edit noted: what the person sees. */
const seenAs = (zone: ZoneLayout): Required<RingPins> => ({ ...read(zone, zone.ringPins?.planStart), ...zone.ringPins });

/** The plan is drawn against the field, away from its place in the order. */
const startsPlan = (zone: ZoneLayout) => zone.order.includes("usage") && seenAs(zone).planStart;

/** The zone noting what of `keep` its order no longer says, and nothing else.
 * A note that goes is cleared, not left out: a zone merged over the stored one
 * keeps every field it omits (shared/ui-layout.ts). */
function pinned(zone: ZoneLayout, keep: RingPins): ZoneLayout {
  const now = read(zone, keep.planStart);
  const notes = Object.fromEntries(Object.entries(keep).filter(([key, value]) => now[key as keyof RingPins] !== value)) as RingPins;
  if (Object.keys(notes).length) return { ...zone, ringPins: notes };
  return zone.ringPins ? { ...zone, ringPins: null } : zone;
}

/** The zone with the context at its place, and the plan at the start where it shows there. */
export function seatedZone(zone: ZoneLayout, meter: Meter): ZoneLayout {
  const start = meter === "two" && startsPlan(zone);
  if (written(zone)) return start ? planToStart(zone) : zone;
  if (zone.hidden.includes("usage")) return { ...zone, hidden: [...zone.hidden, "context"] };
  if (meter === "one") {
    const at = zone.order.indexOf("usage");
    return insert(zone, "context", at, sideOf(zone, at));
  }
  return contextByModel(start ? planToStart(zone) : zone);
}

const same = (a: ZoneLayout, b: ZoneLayout) =>
  (a.left ?? 0) === (b.left ?? 0) && a.order.join() === b.order.join() && [...a.hidden].sort().join() === [...b.hidden].sort().join();

const withBar = (layout: UiLayoutV1, bar: ZoneLayout): UiLayoutV1 =>
  bar === layout.zones.composerBar ? layout : { ...layout, zones: { ...layout.zones, composerBar: bar } };

/** The layout as a surface draws and lists it: both at their place. */
export const seated = (layout: UiLayoutV1, meter: Meter): UiLayoutV1 => withBar(layout, seatedZone(layout.zones.composerBar, meter));

/** The one answer to "did the person move or hide the context or the plan?". */
const touchesMeter = (id: string) => id === "context" || id === "usage";

const withoutContext = (zone: ZoneLayout): ZoneLayout => ({ ...take(zone, "context"), hidden: zone.hidden.filter((id) => id !== "context") });

/** `next`, edited from a view that drew the plan at the start, with the plan
 * back at its place in the saved order: on its side of the field and between
 * the same buttons, the one edited (`id`) aside. Among the places that answer,
 * the one that still reads as a default place, else the first. */
function planBack(next: ZoneLayout, saved: ZoneLayout, id: string): ZoneLayout {
  const without = take(next, "usage");
  const left = without.left ?? 0;
  const at = saved.order.indexOf("usage");
  const onLeft = at < (saved.left ?? 0);
  const before = new Set(saved.order.slice(0, at));
  const kept = (entry: string) => entry !== id && saved.order.includes(entry);
  const first = without.order.reduce((from, entry, index) => (kept(entry) && before.has(entry) ? index + 1 : from), onLeft ? 0 : left);
  const after = without.order.findIndex((entry) => kept(entry) && !before.has(entry));
  const last = Math.max(first, Math.min(after < 0 ? without.order.length : after, onLeft ? left : without.order.length));
  const places = Array.from({ length: last - first + 1 }, (_, step) => insert(without, "usage", first + step, onLeft ? "left" : "right"));
  return places.find(planAtDefault) ?? places[0]!;
}

/** One change of the message bar in the SAVED layout, as the person makes it
 * on the seated one (`change`: a step, a drop, a side, hide or show of `id`).
 * An edit of the context or the plan writes where they then stand; the one the
 * person did not touch keeps what they saw of it. Any other edit steps over
 * what the view does not draw at its place, and saves the button it moved:
 * never a place of the two.
 * `origin`: the layout this run of edits began with; back where it had them,
 * the two are not moved. */
export function editMessageBar(layout: UiLayoutV1, meter: Meter, id: string, change: (seated: UiLayoutV1) => UiLayoutV1, origin?: UiLayoutV1): UiLayoutV1 {
  const saved = layout.zones.composerBar;
  const shown = seatedZone(saved, meter);
  let bar = change(withBar(layout, shown)).zones.composerBar;
  if (same(bar, shown)) return layout;
  const seen = seenAs(saved);
  const start = meter === "two" && startsPlan(saved);
  if (touchesMeter(id)) {
    const from = origin?.zones.composerBar;
    if (from && same(seatedZone(from, meter), bar)) {
      const { ringPins: _noted, ...rest } = bar;
      return withBar(layout, { ...rest, ...from, usagePlacement: bar.usagePlacement });
    }
    // side by side in a layout with one ring: the plan's place says it all
    const bare = withoutContext(bar);
    const next = meter === "one" && same(seatedZone(bare, meter), bar) ? bare : bar;
    if (id === "usage") return withBar(layout, pinned(next, { contextUnder: seen.contextUnder }));
    return withBar(layout, pinned(start ? planBack(next, saved, id) : next, { planStart: seen.planStart }));
  }
  // what stands elsewhere than in the bar's order: a press must not spend itself on it
  const drawn = (zone: ZoneLayout) => {
    let view = written(saved) ? zone : withoutContext(zone);
    if (meter === "two" && seen.contextUnder) view = take(view, "context");
    if (start || (meter === "one" && written(saved) && seen.joined)) view = take(view, "usage");
    return view;
  };
  while (same(drawn(bar), drawn(shown))) {
    const further = change(withBar(layout, bar)).zones.composerBar;
    if (same(further, bar)) return layout;
    bar = further;
  }
  const next = written(saved) ? bar : withoutContext(bar);
  return withBar(layout, pinned(start ? planBack(next, saved, id) : next, seen));
}

export interface MeterSeats {
  /** The plan and the context stand side by side: a layout with one ring draws them as one. */
  paired: boolean;
  /** The context stands beside the model, on its side: a layout that draws the
   * model under the box draws it there too, before or after it. */
  byModel: "before" | "after" | null;
}

/** How the two stand among the items a layout draws (`sides`: left and right
 * of the field), with what an edit of another button noted (`pins`). */
export function meterSeats(sides: ReadonlyArray<readonly string[]>, pins?: RingPins | null): MeterSeats {
  const side = sides.find((ids) => ids.includes("context")) ?? [];
  const at = side.indexOf("context");
  const drawn = side.filter((id) => id !== "model" && id !== "research");
  const near = (ids: readonly string[], id: string) => ids.includes(id) && Math.abs(ids.indexOf(id) - ids.indexOf("context")) === 1;
  const known = sides.some((ids) => ids.includes("model"));
  const line = sides.flat();
  const paired = near(drawn, "usage");
  const byModel = at < 0 ? null : near(side, "model") ? (side.indexOf("model") < at ? "after" : "before")
    : !known && side === sides[1] && at === 0 ? "after" : null;
  return {
    paired: pins?.joined === undefined ? paired : pins.joined && line.includes("context") && line.includes("usage"),
    byModel: pins?.contextUnder === undefined || at < 0 ? byModel : !pins.contextUnder ? null
      : byModel ?? (line.indexOf("model") > line.indexOf("context") ? "before" : "after"),
  };
}
