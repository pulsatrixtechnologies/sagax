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
// The context has two places of its own until the person gives it one: before
// the plan with one ring, by the model with two. So a move of the plan that
// must keep the first writes it in the order and notes that the second still
// holds (`ringPins.contextByModel`).
import type { InterfaceLayout } from "./interface-layout";
import type { RingPins, UiLayoutV1, ZoneLayout } from "./ui-layout/types";
import { usagePillInBar } from "./usage-pill-preferences";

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

/** The saved order holds the context, or its hiding. */
const written = (zone: ZoneLayout) => zone.order.includes("context") || zone.hidden.includes("context");

/** The person gave the context its place, or hid it: true in every layout. */
const placed = (zone: ZoneLayout) => written(zone) && (!zone.ringPins?.contextByModel || zone.hidden.includes("context"));

type Seen = Required<Omit<RingPins, "contextByModel">>;

/** What the saved order alone says of the two, beyond their places in it.
 * `start`: the plan is drawn against the field, which decides what stands by
 * the model in a layout with two rings. */
function read(zone: ZoneLayout, start?: boolean, byModel = zone.ringPins?.contextByModel): Seen {
  const planStart = !written(zone) && zone.order.includes("usage") && planAtDefault(zone);
  if (!written(zone)) return { planStart, contextUnder: true, joined: true };
  const drawn = (start ?? planStart) && zone.order.includes("usage") ? planToStart(zone) : zone;
  return { planStart, contextUnder: Boolean(byModel) || meterSeats(sidesOf(drawn)).byModel !== null, joined: meterSeats(sidesOf(zone)).paired };
}

/** The same, with what a past edit noted: what the person sees. */
const seenAs = (zone: ZoneLayout): Seen & RingPins => ({ ...read(zone, zone.ringPins?.planStart), ...zone.ringPins });

/** The plan is drawn against the field, away from its place in the order. */
const startsPlan = (zone: ZoneLayout) => zone.order.includes("usage") && seenAs(zone).planStart;

/** The zone noting what of `keep` its order no longer says, and nothing else.
 * A note that goes is cleared, not left out: a zone merged over the stored one
 * keeps every field it omits (shared/ui-layout.ts). */
function pinned(zone: ZoneLayout, keep: RingPins): ZoneLayout {
  const { contextByModel, ...views } = keep;
  const now = read(zone, keep.planStart, Boolean(contextByModel));
  const notes = Object.fromEntries(Object.entries(views).filter(([key, value]) => now[key as keyof Seen] !== value)) as RingPins;
  if (contextByModel && zone.order.includes("context")) notes.contextByModel = true;
  if (Object.keys(notes).length) return { ...zone, ringPins: notes };
  return zone.ringPins ? { ...zone, ringPins: null } : zone;
}

/** The zone with the context at its place, and the plan at the start where it shows there. */
export function seatedZone(zone: ZoneLayout, meter: Meter): ZoneLayout {
  const start = meter === "two" && startsPlan(zone);
  if (written(zone)) {
    const drawn = start ? planToStart(zone) : zone;
    return meter === "two" && !placed(zone) ? contextByModel(take(drawn, "context")) : drawn;
  }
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
const isRing = (id: string) => id === "context" || id === "usage";

const withoutContext = (zone: ZoneLayout): ZoneLayout => ({ ...take(zone, "context"), hidden: zone.hidden.filter((id) => id !== "context") });

/** `next` with `ring` where `like` has it: on its side of the field and
 * between the same buttons, those in `aside` left out. Among the places that
 * answer, the one that still reads as a default place of the plan, else the
 * first. */
function putBack(next: ZoneLayout, like: ZoneLayout, ring: string, aside: readonly string[]): ZoneLayout {
  if (!like.order.includes(ring)) return next;
  const without = take(next, ring);
  const left = without.left ?? 0;
  const at = like.order.indexOf(ring);
  const onLeft = at < (like.left ?? 0);
  const before = new Set(like.order.slice(0, at));
  const kept = (entry: string) => !aside.includes(entry) && like.order.includes(entry);
  // the side of the field comes first: a neighbour that crossed it never takes this one along
  const [low, high] = onLeft ? [0, left] : [left, without.order.length];
  const past = without.order.reduce((from, entry, index) => (kept(entry) && before.has(entry) ? index + 1 : from), low);
  const first = Math.min(high, Math.max(low, past));
  const after = without.order.findIndex((entry) => kept(entry) && !before.has(entry));
  const last = Math.max(first, Math.min(after < 0 ? high : after, high));
  const places = Array.from({ length: last - first + 1 }, (_, step) => insert(without, ring, first + step, onLeft ? "left" : "right"));
  return places.find(planAtDefault) ?? places[0]!;
}

/** The plan of `view` (moved, hidden or shown there), in an order that keeps
 * the context where `zone` has it. */
function planFrom(zone: ZoneLayout, view: ZoneLayout): ZoneLayout {
  const moved = { ...zone, usagePlacement: view.usagePlacement };
  const hidden = zone.hidden.filter((id) => id !== "usage");
  if (view.hidden.includes("usage")) return { ...take(moved, "usage"), hidden: [...hidden, "usage"] };
  return putBack({ ...moved, hidden }, view, "usage", ["context"]);
}

/** The plan shows above or under the box: one ring for both takes the context there. */
const outOfBar = (zone: ZoneLayout) => (zone.usagePlacement ?? "inBar") !== "inBar" && !zone.hidden.includes("usage");

/** The bar after a gesture on the context or the plan (`bar`, as the layout
 * of the gesture draws it). The one the person did not touch stays where each
 * layout showed it. */
function ringEdit(saved: ZoneLayout, meter: Meter, id: string, bar: ZoneLayout): ZoneLayout {
  // `bar` keeps the stored notes' field, so that a note that goes is cleared
  const seen = seenAs(saved);
  // the person places the context: its place is now the same everywhere. A
  // plan drawn at the start goes back to its place in the saved order.
  if (id === "context") {
    return pinned(meter === "two" && startsPlan(saved) ? putBack(bar, saved, "usage", ["context"]) : bar, { planStart: seen.planStart, contextByModel: false });
  }
  // the context by the model is not where a layout with one ring has it
  const byModel = !placed(saved);
  let next = byModel && meter === "two" ? planFrom(seatedZone(saved, "one"), bar) : bar;
  // out of the bar the one ring stands for both, as the view draws it
  // (meterSeats reads what the layout draws): only there does the plan take
  // the context along, and only there does a context never placed come back
  // by the model when the plan is hidden (#10518 A, B). Elsewhere, and with
  // the plan switched off, the context keeps the seat it had.
  const foldedOut = meter === "one" && usagePillInBar.get() === "on"
    && meterSeats(sidesOf(seatedZone(saved, meter)), saved.ringPins).paired;
  if (byModel && next.hidden.includes("usage") && outOfBar(saved) && foldedOut) next = contextByModel(withoutContext(next));
  // what seating added goes again while the order reads the same without it,
  // and while the two stand together out of the bar: never placed, the
  // context goes on with the plan there
  const bare = withoutContext(next);
  const unnoted = { ...bare, ringPins: null };
  const along = seen.joined && outOfBar(saved) && outOfBar(next) && foldedOut;
  if (byModel && (along || (same(seatedZone(unnoted, "one"), next) && (meter === "one" || same(seatedZone(unnoted, meter), bar))))) {
    return pinned(bare, { contextUnder: seen.contextUnder, contextByModel: false });
  }
  return pinned(next, { contextUnder: seen.contextUnder, contextByModel: byModel });
}

/** The bar is drawn as `from` drew it (`drawn`: after the gesture, in its
 * layout), and `from` shows the one not touched where it is seen now. */
function undoes(from: ZoneLayout, saved: ZoneLayout, meter: Meter, id: string, drawn: ZoneLayout): boolean {
  const other = (zone: ZoneLayout, view: Meter) => take(seatedZone(zone, view), id);
  return same(seatedZone(from, meter), drawn)
    && (["one", "two"] as const).every((view) => same(other(from, view), other(saved, view)))
    && (id === "context" || seenAs(from).contextUnder === seenAs(saved).contextUnder);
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
  // one step further, past what this view does not draw at its place
  const further = () => {
    const next = change(withBar(layout, bar)).zones.composerBar;
    if (same(next, bar)) return false;
    bar = next;
    return true;
  };
  if (isRing(id)) {
    // the context under the box is no landmark for a move of the plan
    const under = id === "usage" && meter === "two" && seen.contextUnder;
    while (under && same(take(bar, "context"), take(shown, "context"))) if (!further()) return layout;
    const next = ringEdit(saved, meter, id, bar);
    const from = origin?.zones.composerBar;
    if (from && undoes(from, saved, meter, id, seatedZone(next, meter))) {
      const { ringPins: _noted, ...rest } = bar;
      return withBar(layout, { ...rest, ...from, usagePlacement: bar.usagePlacement });
    }
    return withBar(layout, next);
  }
  // what stands elsewhere than in the bar's order: a press must not spend itself on it
  const drawn = (zone: ZoneLayout) => {
    let view = written(saved) ? zone : withoutContext(zone);
    if (meter === "two" && seen.contextUnder) view = take(view, "context");
    if (start || (meter === "one" && written(saved) && seen.joined)) view = take(view, "usage");
    return view;
  };
  while (same(drawn(bar), drawn(shown))) if (!further()) return layout;
  let next = written(saved) ? bar : withoutContext(bar);
  // drawn by the model, the context goes back to where the order had it
  if (meter === "two" && written(saved) && !placed(saved)) {
    next = putBack(putBack(take(next, "usage"), saved, "context", [id, "usage"]), saved, "usage", [id]);
  } else if (start) {
    next = putBack(next, saved, "usage", [id]);
  }
  return withBar(layout, pinned(next, seen));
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
