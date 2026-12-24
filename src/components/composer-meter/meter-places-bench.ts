// The bench for the places of the context's ring and the plan's (#10385,
// M-20261220-058): sequences of real gestures, each followed by a reading of
// the places in the rendered message box, in the four layouts. Test support
// only; the two files that run it mock the store around the real Composer.
//
// Gestures go through the person's own paths: the Customize mode's handlers
// (arrows, drop, drop above or under the box, eye, show), the Settings rows
// (up, down, eye) and the appearance presets. Places are read from the DOM.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";

import { seatedZone } from "@/lib/composer-meter-seats";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { applyInterfacePreset } from "@/lib/interface-presets";
import { defaultUiLayout, getUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
import { composerBarIds, type ZoneLayout } from "@/lib/ui-layout/types";
import type { Bot } from "@/state/store";

import { Composer } from "../Composer";
import { useComposerCustomize, type ComposerCustomizeApi } from "../Composer.tsx-parts/ComposerCustomize";
import { ConfirmProvider } from "../ConfirmProvider";
import { messageBarItems } from "../settings/PanelLayoutSettings";
import { UiCustomizeProvider, useUiCustomize, type UiCustomizeApi } from "../ui-customize/UiCustomizeMode";

export const LAYOUTS = ["sagax", "claude", "grok", "dots"] as const;
export type Layout = (typeof LAYOUTS)[number];

export type Gesture =
  | { via: "customize"; kind: "left" | "right" | "hide" | "show" | "above" | "below"; id: string }
  | { via: "customize"; kind: "drop"; id: string; on: string }
  | { via: "settings"; kind: "up" | "down" | "eye"; id: string }
  | { via: "preset" };

/** One visit: the gestures made in layout `made` before it is closed. Two
 * gestures of the Customize mode can share a visit, saved by one Done. */
export interface Move { made: Layout; gestures: Gesture[] }

export const say = ({ made, gestures }: Move) => `${made}: ${gestures.map((gesture) =>
  gesture.via === "preset" ? "preset" : `${gesture.via} ${gesture.kind} ${gesture.id}${gesture.via === "customize" && gesture.kind === "drop" ? ` on ${gesture.on}` : ""}`).join(", then ")}`;

/** The button a gesture moves or hides. The presets write the model chip. */
const targetOf = (gesture: Gesture) => (gesture.via === "preset" ? "model" : gesture.id);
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
    if (kind === "left" || kind === "right") customize.onItemKeyDown(item, { key: kind === "left" ? "ArrowLeft" : "ArrowRight", preventDefault() {} } as never);
    else if (kind === "hide") customize.hideItem?.(item);
    else if (kind === "show") ui.restore("composerBar", id);
    else if (kind === "drop") customize.dragProps(gesture.on as typeof item).onDrop(event(id));
    else customize.dropZoneProps(kind).onDrop(event(id));
  });
}

/** Runs `gestures` in one visit from `zone` and gives what is then stored. */
function visit(zone: ZoneLayout, made: Layout, gestures: Gesture[]): ZoneLayout {
  flushSync(() => { interfaceLayoutChoice.set(made); store(zone); });
  const { composer } = INTERFACE_LAYOUTS[made];
  const [first] = gestures;
  if (first!.via === "preset") flushSync(() => applyInterfacePreset(made));
  else if (first!.via === "settings") {
    const { kind, id } = first as Extract<Gesture, { via: "settings" }>;
    flushSync(() => {
      const row = messageBarItems(getUiLayout(), composer).find((entry) => entry.id === id);
      if (kind === "eye") row?.toggle();
      else (kind === "up" ? row?.up : row?.down)?.();
    });
  } else {
    flushSync(() => ui.begin());
    // as the message box does where its + menu offers Research
    if (composer.plus === "connections") flushSync(() => ui.ensureComposerResearch());
    for (const gesture of gestures) customizeGesture(gesture as Extract<Gesture, { via: "customize" }>);
    flushSync(() => ui.save());
  }
  return structuredClone(stored());
}

/** Every gesture layout `made` offers on the bar `zone`. */
export function offered(zone: ZoneLayout, made: Layout): Gesture[] {
  const { composer } = INTERFACE_LAYOUTS[made];
  const ids = composerBarIds(composer);
  const view = seatedZone(zone, composer.meter);
  const shown = view.order.filter((id) => ids.includes(id));
  const out: Gesture[] = [{ via: "preset" }];
  for (const id of ids) {
    if (view.hidden.includes(id)) {
      out.push({ via: "customize", kind: "show", id }, { via: "settings", kind: "eye", id });
      continue;
    }
    if (!shown.includes(id) && id !== "research") continue;
    for (const kind of ["left", "right", "hide"] as const) out.push({ via: "customize", kind, id });
    for (const on of shown) if (on !== id) out.push({ via: "customize", kind: "drop", id, on });
    for (const kind of ["up", "down", "eye"] as const) out.push({ via: "settings", kind, id });
    if (id === "usage") out.push({ via: "customize", kind: "above", id }, { via: "customize", kind: "below", id });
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
  return Object.values(ROWS).map((row) => [...host.querySelectorAll<HTMLElement>(`${row} [data-ui-movable]`)].map((node) => {
    const id = node.dataset.uiMovable!;
    return isRing(id) && !node.querySelector("[data-composer-meter]") ? `${id}~` : id;
  }));
}

const has = (view: View, token: string) => view.some((row) => row.includes(token));
/** The plan is in the context's ring: one ring for both. */
export const folded = (view: View) => has(view, "usage~") && has(view, "context");

const line = (rows: View) => rows.map((ids, at) => (ids.length ? `${Object.keys(ROWS)[at]}: ${ids.join(" ")}` : "")).filter(Boolean).join(" | ");

/** What is seen: the rings drawn, the two as one where the plan is folded. */
const seen = (view: View): View => view.map((ids) => ids.filter((id) => !id.endsWith("~")).map((id) => (id === "context" && folded(view) ? "context+usage" : id)));

/** What is seen, the button `aside` left out. */
export const without = (view: View, aside: string) => line(seen(view).map((ids) => ids.filter((id) => id !== aside)));
/** Where ring `id` is seen, the other ring `aside` left out. */
const placeOf = (view: View, id: string, aside: string) => line(seen(view).map((ids) => ids.map((entry) => (entry === "context+usage" ? id : entry)).filter((entry) => entry !== aside)));
/** The seat kept for ring `id`, drawn or not, the other ring `aside` left out. */
const seatOf = (view: View, aside: string) => line(view.map((ids) => ids.map((id) => id.replace("~", "")).filter((id) => id !== aside)));
const shows = (view: View, id: string) => has(view, id) || (id === "usage" && folded(view));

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
  view(zone: ZoneLayout, layout: Layout): View;
  after(zone: ZoneLayout, move: Move): ZoneLayout;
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
  const moves = new Map<string, ZoneLayout>();

  const view = (zone: ZoneLayout, layout: Layout): View => {
    const key = `${layout} ${keyOf(zone)}`;
    let out = views.get(key);
    if (!out) {
      flushSync(() => { interfaceLayoutChoice.set(layout); store(zone); });
      views.set(key, out = read(host));
    }
    return out;
  };

  const after = (zone: ZoneLayout, move: Move): ZoneLayout => {
    const key = `${say(move)} ${keyOf(zone)}`;
    let out = moves.get(key);
    if (!out) moves.set(key, out = visit(zone, move.made, move.gestures));
    return out;
  };

  /** A gesture on another button: the two are seen exactly where they were.
   * A gesture on one of the two: the other is too. The exception, only in a
   * layout with one ring, where the two share a place:
   * - the gesture may part them, or join them into one ring: the other keeps
   *   its seat (`shared`);
   * - with the plan above or under the box, the context goes there with it
   *   while they are one ring, and comes back once they are not (`along`). */
  function judge(before: ZoneLayout, next: ZoneLayout, target: string): Verdict {
    const verdict: Verdict = { shared: 0, along: 0, failures: [] };
    for (const layout of LAYOUTS) {
      const was = view(before, layout);
      const now = view(next, layout);
      const fail = (from: string, to: string) => verdict.failures.push(`seen in ${layout}: [${from}] => [${to}]`);
      if (!isRing(target)) {
        const from = without(was, target);
        const to = without(now, target);
        if (from !== to) fail(from, to);
        continue;
      }
      const other = target === "usage" ? "context" : "usage";
      if (shows(was, other) !== shows(now, other)) { fail(`${other} shown ${shows(was, other)}`, `${other} shown ${shows(now, other)}`); continue; }
      if (!shows(was, other)) continue;
      const from = placeOf(was, other, target);
      const to = placeOf(now, other, target);
      if (from === to) continue;
      const one = INTERFACE_LAYOUTS[layout].composer.meter === "one";
      if (one && (folded(was) || folded(now)) && seatOf(was, target) === seatOf(now, target)) verdict.shared++;
      else if (one && other === "context" && ((folded(was) && out(before)) || (folded(now) && out(next)))) verdict.along++;
      else fail(from, to);
    }
    return verdict;
  }

  // the same step is met by many sequences: judged once
  const verdicts = new Map<string, Verdict>();
  const judged = (before: ZoneLayout, next: ZoneLayout, target: string) => {
    const key = `${target} ${keyOf(before)} ${keyOf(next)}`;
    let verdict = verdicts.get(key);
    if (!verdict) verdicts.set(key, verdict = judge(before, next, target));
    return verdict;
  };

  const run = (start: ZoneLayout, sequence: Move[], tally: Tally): ZoneLayout => {
    let zone = start;
    tally.sequences++;
    for (const [at, move] of sequence.entries()) {
      let before = zone;
      for (let count = 1; count <= move.gestures.length; count++) {
        const next = after(zone, { made: move.made, gestures: move.gestures.slice(0, count) });
        const verdict = judged(before, next, targetOf(move.gestures[count - 1]!));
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
      zone = before;
    }
    return zone;
  };

  return {
    run, view, after,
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
  const gestureIn = (zone: ZoneLayout, made: Layout): Gesture => {
    const all = offered(zone, made);
    const rings = all.filter((gesture) => isRing(targetOf(gesture)));
    return pick(random() < 0.5 && rings.length ? rings : all);
  };
  const start = pick(STARTS);
  let zone = start;
  const moves: Move[] = [];
  for (let visits = 4 + Math.floor(random() * 5); visits > 0; visits--) {
    const made = pick(LAYOUTS);
    const move: Move = { made, gestures: [gestureIn(zone, made)] };
    if (move.gestures[0]!.via === "customize" && random() < 0.25) {
      const second = gestureIn(bench.after(zone, move), made);
      if (second.via === "customize") move.gestures.push(second);
    }
    moves.push(move);
    zone = bench.after(zone, move);
  }
  return { start, moves };
}

/** Every sequence of two gestures from `start`, each made in any layout. */
export function everyPair(bench: Bench, start: ZoneLayout, tally: Tally, keep: (at: number) => boolean = () => true): void {
  let at = 0;
  for (const made of LAYOUTS) for (const gesture of offered(start, made)) {
    const first: Move = { made, gestures: [gesture] };
    const zone = bench.after(start, first);
    for (const then of LAYOUTS) for (const next of offered(zone, then)) {
      if (keep(at++)) bench.run(start, [first, { made: then, gestures: [next] }], tally);
    }
    // the same two in one visit, saved by one Done
    if (gesture.via === "customize") for (const next of offered(zone, made)) {
      if (next.via === "customize" && keep(at++)) bench.run(start, [{ made, gestures: [gesture, next] }], tally);
    }
  }
}
