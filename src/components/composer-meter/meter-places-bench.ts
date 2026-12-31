// The bench for the places of the context's ring and the plan's (#10385,
// M-20261220-058, #10518): sequences of real gestures, each followed by a
// reading of the places in the rendered message box, in the four layouts. Test
// support only; the two files that run it mock the store around the real
// Composer.
//
// Gestures go through the person's own paths: the Customize mode's handlers
// (arrows left, right, up and down, drop, drop above or under the box, eye,
// show), the Settings rows (up, down, eye), the plan's limits switch, the
// placement row and the appearance presets. Places are read from the DOM.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";

import { seatedZone } from "@/lib/composer-meter-seats";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { applyInterfacePreset } from "@/lib/interface-presets";
import { defaultUiLayout, getUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
import type { UsagePlacement } from "@/lib/ui-layout/types";
import { composerBarIds, type ZoneLayout } from "@/lib/ui-layout/types";
import { usagePillInBar, usagePillPlacement } from "@/lib/usage-pill-preferences";
import type { Bot } from "@/state/store";

import { Composer } from "../Composer";
import { useComposerCustomize, type ComposerCustomizeApi } from "../Composer.tsx-parts/ComposerCustomize";
import { ConfirmProvider } from "../ConfirmProvider";
import { messageBarItems } from "../settings/PanelLayoutSettings";
import { UiCustomizeProvider, useUiCustomize, type UiCustomizeApi } from "../ui-customize/UiCustomizeMode";

export const LAYOUTS = ["sagax", "claude", "grok", "dots"] as const;
export type Layout = (typeof LAYOUTS)[number];

export type Gesture =
  | { via: "customize"; kind: "left" | "right" | "up" | "down" | "hide" | "show" | "above" | "below"; id: string }
  | { via: "customize"; kind: "drop"; id: string; on: string }
  | { via: "settings"; kind: "up" | "down" | "eye"; id: string }
  /** The plan's limits switch (Settings > Appearance): the plan draws no ring,
   * the saved layout does not change. */
  | { via: "settings"; kind: "switch" }
  /** The placement row (Settings > Appearance), shown while the switch is on. */
  | { via: "settings"; kind: "place"; to: UsagePlacement }
  | { via: "preset" };

/** The plan's limits switch, apart from the saved layout. */
export type Limits = "on" | "off";

/** What a sequence carries between its visits: the saved bar and the switch. */
export interface State { zone: ZoneLayout; limits: Limits }

/** One visit: the gestures made in layout `made` before it is closed. Two
 * gestures of the Customize mode can share a visit, saved by one Done. */
export interface Move { made: Layout; gestures: Gesture[] }

export const say = ({ made, gestures }: Move) => `${made}: ${gestures.map((gesture) =>
  gesture.via === "preset" ? "preset"
    : gesture.via === "settings" && gesture.kind === "switch" ? "settings switch"
    : gesture.via === "settings" && gesture.kind === "place" ? `settings place ${gesture.to}`
    : `${gesture.via} ${gesture.kind} ${gesture.id}${gesture.via === "customize" && gesture.kind === "drop" ? ` on ${gesture.on}` : ""}`).join(", then ")}`;

/** The button a gesture moves or hides. The presets write the model chip; the
 * switch and the placement row write the plan. */
const targetOf = (gesture: Gesture) =>
  (gesture.via === "preset" ? "model"
    : gesture.via === "settings" && (gesture.kind === "switch" || gesture.kind === "place") ? "usage"
    : gesture.id);
/** The switch is the one gesture that turns the plan's ring off and on. */
const togglesPlan = (gesture: Gesture) => gesture.via === "settings" && gesture.kind === "switch";
const isRing = (id: string) => id === "context" || id === "usage";
/** The plan stands above or under the box: one ring for both takes the context there. */
const out = ({ usagePlacement, hidden }: ZoneLayout) => (usagePlacement ?? "inBar") !== "inBar" && !hidden.includes("usage");

export const barOf = (over: Partial<ZoneLayout> = {}): ZoneLayout => ({ ...defaultUiLayout().zones.composerBar, ...over });

// every note counts, in one order, so that two bars never share a key
const keyOf = ({ order, hidden, left, usagePlacement, ringPins }: ZoneLayout) =>
  JSON.stringify([order, hidden, left ?? 0, usagePlacement ?? "inBar", ringPins ? Object.entries(ringPins).sort() : null]);

/** The stored bar becomes `zone`, every field said (a write merges over). */
function store(zone: ZoneLayout): void {
  const layout = getUiLayout();
  setUiLayout({ ...layout, zones: { ...layout.zones, composerBar: { ...zone, ringPins: zone.ringPins ?? null } } });
}
const stored = () => getUiLayout().zones.composerBar;

// ── the gestures ────────────────────────────────────────────────────────

let ui: UiCustomizeApi;
let customize: ComposerCustomizeApi;
function Probe() {
  ui = useUiCustomize();
  customize = useComposerCustomize();
  return null;
}

const event = (from?: string) => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { getData: () => from ?? "" } }) as never;

function customizeGesture(gesture: Extract<Gesture, { via: "customize" }>): void {
  const { kind, id } = gesture;
  const item = id as Parameters<ComposerCustomizeApi["dragProps"]>[0];
  flushSync(() => {
    if (kind === "left" || kind === "right" || kind === "up" || kind === "down") {
      const key = { left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown" }[kind];
      customize.onItemKeyDown(item, { key, preventDefault() {} } as never);
    } else if (kind === "hide") customize.hideItem?.(item);
    else if (kind === "show") ui.restore("composerBar", id);
    else if (kind === "drop") customize.dragProps(gesture.on as typeof item).onDrop(event(id));
    else customize.dropZoneProps(kind).onDrop(event(id));
  });
}

/** Runs `gestures` in one visit from `state` and gives what is then stored,
 * the switch as the gestures left it. */
function visit(state: State, made: Layout, gestures: Gesture[]): State {
  let limits = state.limits;
  flushSync(() => { interfaceLayoutChoice.set(made); usagePillInBar.set(limits); store(state.zone); });
  const { composer } = INTERFACE_LAYOUTS[made];
  const [first] = gestures;
  if (first!.via === "preset") flushSync(() => applyInterfacePreset(made));
  else if (first!.via === "settings") {
    const setting = first as Extract<Gesture, { via: "settings" }>;
    flushSync(() => {
      if (setting.kind === "switch") {
        limits = limits === "on" ? "off" : "on";
        usagePillInBar.set(limits);
        return;
      }
      if (setting.kind === "place") return usagePillPlacement.set(setting.to);
      const row = messageBarItems(getUiLayout(), composer).find((entry) => entry.id === setting.id);
      if (setting.kind === "eye") row?.toggle();
      else (setting.kind === "up" ? row?.up : row?.down)?.();
    });
  } else {
    flushSync(() => ui.begin());
    // as the message box does where its + menu offers Research
    if (composer.plus === "connections") flushSync(() => ui.ensureComposerResearch());
    for (const gesture of gestures) customizeGesture(gesture as Extract<Gesture, { via: "customize" }>);
    flushSync(() => ui.save());
  }
  return { zone: structuredClone(stored()), limits };
}

/** Every gesture layout `made` offers on the bar `zone`, the switch as it is.
 * The placement row shows while the switch is on (Settings > Appearance). */
export function offered(state: State, made: Layout): Gesture[] {
  const { zone, limits } = state;
  const { composer } = INTERFACE_LAYOUTS[made];
  const ids = composerBarIds(composer);
  const view = seatedZone(zone, composer.meter);
  const shown = view.order.filter((id) => ids.includes(id));
  const out: Gesture[] = [{ via: "preset" }, { via: "settings", kind: "switch" }];
  if (limits === "on") for (const to of ["inBar", "above", "below"] as const) {
    if ((zone.usagePlacement ?? "inBar") !== to) out.push({ via: "settings", kind: "place", to });
  }
  for (const id of ids) {
    if (view.hidden.includes(id)) {
      out.push({ via: "customize", kind: "show", id }, { via: "settings", kind: "eye", id });
      continue;
    }
    if (!shown.includes(id) && id !== "research") continue;
    // switched off, the plan draws no seat: its Customize gestures have no
    // element to act on (the Settings rows stay)
    const seatless = id === "usage" && limits === "off";
    if (!seatless) {
      for (const kind of ["left", "right", "hide"] as const) out.push({ via: "customize", kind, id });
      for (const on of shown) if (on !== id) out.push({ via: "customize", kind: "drop", id, on });
    }
    for (const kind of ["up", "down", "eye"] as const) out.push({ via: "settings", kind, id });
    if (id === "usage" && !seatless) {
      out.push({ via: "customize", kind: "above", id }, { via: "customize", kind: "below", id });
      // the up and down arrows cycle the plan above, in and under the bar
      out.push({ via: "customize", kind: "up", id }, { via: "customize", kind: "down", id });
    }
  }
  return out;
}

// ── the places, as drawn ────────────────────────────────────────────────

const ROWS = {
  above: "[data-composer-above-row]",
  left: "[data-composer-row] .composer-band:not([data-composer-actions])",
  right: "[data-composer-actions]",
  under: "[data-composer-under-row]",
} as const;

/** One layout's message box: for each row, every button's seat in order. A
 * ring's seat without its ring ends in "~". */
export type View = string[][];

function read(host: HTMLElement): View {
  return Object.values(ROWS).map((row) => [...host.querySelectorAll<HTMLElement>(`${row} [data-ui-zone="composerBar"][data-ui-movable]`)].map((node) => {
    const id = node.dataset.uiMovable!;
    return isRing(id) && !node.querySelector("[data-composer-meter]") ? `${id}~` : id;
  }));
}

const has = (view: View, token: string) => view.some((row) => row.includes(token));
/** The plan is in the context's ring: one ring for both. */
export const folded = (view: View) => has(view, "usage~") && has(view, "context");
/** The ring `id` is drawn: on its own, or folded into the one ring (the plan's
 * seat stands for both there). */
const showsRing = (view: View, id: string) => has(view, id) || (id === "usage" && folded(view));

const line = (rows: View) => rows.map((ids, at) => (ids.length ? `${Object.keys(ROWS)[at]}: ${ids.join(" ")}` : "")).filter(Boolean).join(" | ");

/** What is seen: the rings drawn, the two as one where the plan is folded. */
const seen = (view: View): View => view.map((ids) => ids.filter((id) => !id.endsWith("~")).map((id) => (id === "context" && folded(view) ? "context+usage" : id)));

/** What is seen, the button `aside` left out. */
export const without = (view: View, aside: string) => line(seen(view).map((ids) => ids.filter((id) => id !== aside)));
/** What is seen of the buttons that are neither ring `target` nor ring `other`
 * nor the one ring folded of the two: the rest of the bar. */
const othersOf = (view: View, target: string, other: string) =>
  line(seen(view).map((ids) => ids.filter((id) => id !== target && id !== other && id !== "context+usage")));
/** Where ring `id` is seen, the other ring `aside` left out. */
const placeOf = (view: View, id: string, aside: string) => line(seen(view).map((ids) => ids.map((entry) => (entry === "context+usage" ? id : entry)).filter((entry) => entry !== aside)));
/** The seat kept for ring `id`, drawn or not, the other ring `aside` left out. */
const seatOf = (view: View, aside: string) => line(view.map((ids) => ids.map((id) => id.replace("~", "")).filter((id) => id !== aside)));

// ── the world ───────────────────────────────────────────────────────────

/** What one step did, in the four layouts. */
interface Verdict { shared: number; along: number; failures: string[] }

export interface Tally {
  sequences: number;
  gestures: number;
  comparisons: number;
  /** The two sides of the exception, see `judge`. */
  shared: number;
  along: number;
  failures: string[];
}

export const emptyTally = (): Tally => ({ sequences: 0, gestures: 0, comparisons: 0, shared: 0, along: 0, failures: [] });

export interface Bench {
  run(start: ZoneLayout, moves: Move[], tally: Tally): ZoneLayout;
  view(zone: ZoneLayout, limits: Limits, layout: Layout): View;
  /** The rows out of the bar, as drawn: the plan's row above the box, and a
   * seat in the row under it. An empty band above or under the box is a
   * defect the seats cannot see (#10552 review 2). */
  bands(zone: ZoneLayout, limits: Limits, layout: Layout): { above: boolean; under: boolean };
  after(state: State, move: Move): State;
  unmount(): void;
}

/** The real message box for the reading, and the real Customize provider for the gestures. */
export function mountBench(bot: Bot): Bench {
  const host = document.createElement("div");
  const gestures = document.createElement("div");
  document.body.append(host, gestures);
  const box: Root = createRoot(host);
  const probe: Root = createRoot(gestures);
  flushSync(() => probe.render(createElement(ConfirmProvider, null, createElement(UiCustomizeProvider, null, createElement(Probe)))));
  flushSync(() => box.render(createElement(Composer, { bot })));

  const views = new Map<string, View>();
  const moves = new Map<string, State>();

  const view = (zone: ZoneLayout, limits: Limits, layout: Layout): View => {
    const key = `${layout} ${limits} ${keyOf(zone)}`;
    let out = views.get(key);
    if (!out) {
      flushSync(() => { usagePillInBar.set(limits); interfaceLayoutChoice.set(layout); store(zone); });
      views.set(key, out = read(host));
    }
    return out;
  };

  const bands = (zone: ZoneLayout, limits: Limits, layout: Layout) => {
    // drawn anew, not from the view cache: a cached view leaves the last
    // drawn rows in the DOM, and the bands asked of belong to this zone
    flushSync(() => { usagePillInBar.set(limits); interfaceLayoutChoice.set(layout); store(zone); });
    return {
      above: Boolean(host.querySelector(ROWS.above)),
      under: Boolean(host.querySelector(`${ROWS.under} [data-ui-movable]`)),
    };
  };

  const after = (state: State, move: Move): State => {
    const key = `${say(move)} ${keyOf(state.zone)} ${state.limits}`;
    let out = moves.get(key);
    if (!out) moves.set(key, out = visit(state, move.made, move.gestures));
    return out;
  };

  /** A gesture on another button: the two are seen exactly where they were.
   * A gesture on one of the two: the other is too, and the rest of the bar is
   * too, drawn or not. The exception, only in a layout with one ring, where
   * the two share a place:
   * - the gesture may part them, or join them into one ring: the other keeps
   *   its seat (`shared`);
   * - with the plan above or under the box, the context goes there with it
   *   while they are one ring, and comes back once they are not (`along`).
   * The switch is the gesture on the plan's own showing: it turns the ring off
   * and on, and nothing else may move. */
  function judge(before: State, next: State, gesture: Gesture): Verdict {
    const verdict: Verdict = { shared: 0, along: 0, failures: [] };
    const target = targetOf(gesture);
    const toggles = togglesPlan(gesture);
    for (const layout of LAYOUTS) {
      const was = view(before.zone, before.limits, layout);
      const now = view(next.zone, next.limits, layout);
      const fail = (from: string, to: string) => verdict.failures.push(`seen in ${layout}: [${from}] => [${to}]`);
      if (!isRing(target)) {
        const from = without(was, target);
        const to = without(now, target);
        if (from !== to) fail(from, to);
        continue;
      }
      const other = target === "usage" ? "context" : "usage";
      // the rest of the bar holds its place through a ring's gesture, drawn or not
      const fromOthers = othersOf(was, target, other);
      const toOthers = othersOf(now, target, other);
      if (fromOthers !== toOthers) fail(fromOthers, toOthers);
      if (!toggles && showsRing(was, other) !== showsRing(now, other)) { fail(`${other} shown ${showsRing(was, other)}`, `${other} shown ${showsRing(now, other)}`); continue; }
      if (!showsRing(was, other) || !showsRing(now, other)) continue;
      const from = placeOf(was, other, target);
      const to = placeOf(now, other, target);
      if (from === to) continue;
      const one = INTERFACE_LAYOUTS[layout].composer.meter === "one";
      if (one && (folded(was) || folded(now)) && seatOf(was, target) === seatOf(now, target)) verdict.shared++;
      else if (one && other === "context" && ((folded(was) && out(before.zone)) || (folded(now) && out(next.zone)))) verdict.along++;
      else fail(from, to);
    }
    return verdict;
  }

  // the same step is met by many sequences: judged once
  const verdicts = new Map<string, Verdict>();
  const judged = (before: State, next: State, gesture: Gesture) => {
    const key = `${targetOf(gesture)} ${before.limits} ${keyOf(before.zone)} ${next.limits} ${keyOf(next.zone)}`;
    let verdict = verdicts.get(key);
    if (!verdict) verdicts.set(key, verdict = judge(before, next, gesture));
    return verdict;
  };

  const run = (start: ZoneLayout, sequence: Move[], tally: Tally): ZoneLayout => {
    let state: State = { zone: start, limits: "on" };
    tally.sequences++;
    for (const [at, move] of sequence.entries()) {
      let before = state;
      for (let count = 1; count <= move.gestures.length; count++) {
        const next = after(state, { made: move.made, gestures: move.gestures.slice(0, count) });
        const verdict = judged(before, next, move.gestures[count - 1]!);
        tally.gestures++;
        tally.comparisons += LAYOUTS.length;
        tally.shared += verdict.shared;
        tally.along += verdict.along;
        for (const failure of verdict.failures) {
          const told = `from [${keyOf(start)}] after ${sequence.slice(0, at).map(say).join(" ; ")} ; then ${say({ made: move.made, gestures: move.gestures.slice(0, count) })}`;
          tally.failures.push(`${told} ; ${failure}`);
        }
        before = next;
      }
      state = before;
    }
    return state.zone;
  };

  return {
    run, view, bands, after,
    unmount() {
      flushSync(() => { box.unmount(); probe.unmount(); });
      host.remove();
      gestures.remove();
    },
  };
}

// ── the draws ───────────────────────────────────────────────────────────

/** A seeded generator (mulberry32): a draw is the same on every run. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The bars a draw starts from: the default, and what was saved for the pill
 * that held both, at each place it could have. */
export const STARTS: ZoneLayout[] = [
  barOf(),
  barOf({ order: ["usage", "plus", "model", "voice"], left: 2 }),
  barOf({ order: ["plus", "usage", "model", "voice"], left: 2 }),
  barOf({ order: ["plus", "usage", "model", "voice"], left: 1 }),
  barOf({ order: ["plus", "model", "voice", "usage"], left: 1 }),
  barOf({ order: ["plus", "model", "voice", "usage"], left: 2 }),
  barOf({ order: ["plus", "model", "voice"], hidden: ["usage"], left: 1 }),
  barOf({ usagePlacement: "above" }),
  barOf({ usagePlacement: "below" }),
];

/** One drawn sequence: four to eight visits, the two rings' own gestures as
 * likely as the other buttons', and now and then two in one visit. */
export function draw(bench: Bench, random: () => number): { start: ZoneLayout; moves: Move[] } {
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const gestureIn = (state: State, made: Layout): Gesture => {
    const all = offered(state, made);
    const rings = all.filter((gesture) => isRing(targetOf(gesture)));
    return pick(random() < 0.5 && rings.length ? rings : all);
  };
  const start = pick(STARTS);
  let state: State = { zone: start, limits: "on" };
  const moves: Move[] = [];
  for (let visits = 4 + Math.floor(random() * 5); visits > 0; visits--) {
    const made = pick(LAYOUTS);
    const move: Move = { made, gestures: [gestureIn(state, made)] };
    if (move.gestures[0]!.via === "customize" && random() < 0.25) {
      const second = gestureIn(bench.after(state, move), made);
      if (second.via === "customize") move.gestures.push(second);
    }
    moves.push(move);
    state = bench.after(state, move);
  }
  return { start, moves };
}

/** Lets what React and the page scheduled run, and be freed: a draw that
 * never yields keeps all of it until the test ends. */
export const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Every sequence of two gestures from `start`, each made in any layout. It
 * yields as it goes: in one synchronous run its 47,000 sequences held 2.9 GB,
 * and the test worker ran out of memory on a macOS runner (#11354). */
export async function everyPair(bench: Bench, start: ZoneLayout, tally: Tally, keep: (at: number) => boolean = () => true): Promise<void> {
  let at = 0;
  const run = async (moves: Move[]) => {
    bench.run(start, moves, tally);
    if (tally.sequences % 50 === 0) await breathe();
  };
  for (const made of LAYOUTS) for (const gesture of offered({ zone: start, limits: "on" }, made)) {
    const first: Move = { made, gestures: [gesture] };
    const state = bench.after({ zone: start, limits: "on" }, first);
    for (const then of LAYOUTS) for (const next of offered(state, then)) {
      if (keep(at++)) await run([first, { made: then, gestures: [next] }]);
    }
    // the same two in one visit, saved by one Done
    if (gesture.via === "customize") for (const next of offered(state, made)) {
      if (next.via === "customize" && keep(at++)) await run([{ made, gestures: [gesture, next] }]);
    }
  }
}
