// The small live mascots' frames (#7154). The sidebar's mascots (#5404) draw
// thirty times a second on the engine's shared clock. Handing the clock a wait
// (a number of seconds) kept it waking on every display frame to see whether
// one was due, so the page rendered a frame that drew nothing in between: one
// in two at 60 Hz, three in four at 120 Hz. With this cadence a small mascot
// rests on the clock between its frames (its draw returns false), and one
// timer for all of them wakes the clock when their next frame is due: the
// page renders only the frames that draw. They all draw on the same frames,
// one grid decided once per tick, carried while on time like the engine's own
// waits, so the motion and its rate do not change.

// Wake early enough to request the next display frame. Subtracting this
// margin from every interval instead makes the clock run at 34 Hz (#10874).
export const SMALL_FRAME_S = 1 / 30;
const WAKE_LEAD_S = 0.004;

export interface SmallCadence {
  /** Whether the small mascots draw on the clock's tick at `time`: the first of them the tick reaches decides for all. */
  draws(time: number, now: number): boolean;
  /** Whether they wait at `now` (the measure before a tick's draws). */
  waits(now: number): boolean;
  /** One drew at `now` off the grid (its first frame, a React draw): a grid that had stopped starts there. */
  drew(now: number): void;
  /** Rest until the next frame: one timer for all of them wakes the clock then. */
  rest(): void;
}

export interface SmallCadenceClock {
  /** The time in seconds, the clock `draws` and `waits` are given. */
  now(): number;
  /** Wake the engine's shared clock for its next display frame. */
  wake(): void;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
}

export function createSmallCadence(frameS: number, earlyS: number, clock: SmallCadenceClock): SmallCadence {
  /** When the next frame is due (seconds). */
  let due = 0;
  /** The tick (the clock's `time`) that decided last, and what it decided. */
  let tick = { time: Number.NaN, draws: false };
  let wake: { at: number; timer: unknown } | null = null;
  // a clock that went back (a test's) starts again; never past one frame ahead otherwise
  const back = (now: number) => {
    if (due - now <= frameS + earlyS) return;
    due = 0;
    tick = { time: Number.NaN, draws: false };
  };
  return {
    draws(time, now) {
      back(now);
      if (time === tick.time) return tick.draws;
      const draws = now >= due - earlyS;
      if (draws) due = (now - due < frameS ? due : now) + frameS;
      tick = { time, draws };
      return draws;
    },
    waits(now) {
      back(now);
      return now < due - earlyS;
    },
    drew(now) {
      back(now);
      if (now >= due - earlyS) due = now + frameS;
    },
    rest() {
      if (wake && wake.at <= due) return;
      if (wake) clock.clearTimer(wake.timer);
      const at = due;
      wake = {
        at,
        timer: clock.setTimer(() => {
          wake = null;
          clock.wake();
        }, Math.max(0, (at - WAKE_LEAD_S - clock.now()) * 1000)),
      };
    },
  };
}
