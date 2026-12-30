// #7154. The small live mascots' frames: the clock wakes only for the frames
// they draw, all of them on the same ticks, and never once they stop.
import { describe, expect, it } from "vitest";
import { createSmallCadence, SMALL_FRAME_S } from "./shape-small-cadence";

/** A display at `hz` and the engine's clock: a wake asks for the next display frame; a tick runs every mascot once. */
function display(hz: number, mascots: number) {
  let now = 0;
  let pending: number | null = null;
  const timers: Array<{ at: number; run: () => void }> = [];
  const ticks: number[] = [];
  const drawn: number[][] = Array.from({ length: mascots }, () => []);
  let shown = true;
  const vsync = (at: number) => Math.ceil(at * hz - 1e-9) / hz;
  const cadence = createSmallCadence(SMALL_FRAME_S, 0.002, {
    now: () => now,
    wake: () => { pending ??= vsync(now + 1e-6); },
    setTimer: (run, ms) => { const timer = { at: now + ms / 1000, run }; timers.push(timer); return timer; },
    clearTimer: (timer) => { timers.splice(timers.indexOf(timer as (typeof timers)[number]), 1); },
  });
  const tick = (time: number) => {
    ticks.push(time);
    for (const frames of drawn) {
      // what ShapeMascot's draw does for a small mascot at rest
      if (!shown) continue;
      if (!cadence.draws(time, now)) { cadence.rest(); continue; }
      frames.push(time);
      cadence.drew(now);
      cadence.rest();
    }
  };
  const run = (until: number) => {
    for (;;) {
      const timer = timers.reduce<(typeof timers)[number] | null>((first, next) => (!first || next.at < first.at ? next : first), null);
      const next = Math.min(timer?.at ?? Infinity, pending ?? Infinity);
      if (next > until) { now = until; return; }
      now = next;
      if (timer && timer.at === next) { timers.splice(timers.indexOf(timer), 1); timer.run(); continue; }
      pending = null;
      tick(now);
    }
  };
  return { cadence, run, ticks, drawn, timers, hide: () => { shown = false; }, start: () => tick(0) };
}

describe("small mascot cadence", () => {
  it.each([60, 120])("wakes the clock at %i Hz only for the frames the mascots draw", (hz) => {
    const page = display(hz, 3);
    page.start();
    page.run(2);
    // One interval every two display frames at 60 Hz, every four at 120 Hz.
    for (const frames of page.drawn) expect(frames.length).toBeGreaterThanOrEqual(58);
    for (const frames of page.drawn) {
      expect(frames.length).toBeLessThanOrEqual(61);
      for (let i = 1; i < frames.length; i++) expect(frames[i]! - frames[i - 1]!).toBeCloseTo(1 / 30, 6);
    }
    // every tick draws, and all the mascots draw on the same ticks
    expect(page.ticks).toEqual(page.drawn[0]);
    expect(page.drawn[1]).toEqual(page.drawn[0]);
    expect(page.drawn[2]).toEqual(page.drawn[0]);
  });

  it("leaves no timer once the mascots stop drawing (hidden, off screen)", () => {
    const page = display(60, 2);
    page.start();
    page.run(0.5);
    const ticks = page.ticks.length;
    page.hide();
    page.run(0.6);
    expect(page.timers).toHaveLength(0);
    page.run(5);
    // at most the tick a timer already set asked for
    expect(page.ticks.length).toBeLessThanOrEqual(ticks + 1);
  });

  it("decides once per tick for every mascot", () => {
    const page = display(60, 1);
    expect(page.cadence.draws(1, 1)).toBe(true);
    expect(page.cadence.draws(1, 1.001)).toBe(true);
    expect(page.cadence.draws(1.01, 1.01)).toBe(false);
    expect(page.cadence.waits(1.01)).toBe(true);
    expect(page.cadence.draws(1.04, 1.04)).toBe(true);
  });

  it("starts again when the clock goes back", () => {
    const page = display(60, 1);
    expect(page.cadence.draws(10, 10)).toBe(true);
    expect(page.cadence.waits(0)).toBe(false);
    expect(page.cadence.draws(0, 0)).toBe(true);
  });
});
