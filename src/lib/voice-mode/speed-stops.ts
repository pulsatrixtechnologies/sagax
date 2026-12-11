// Call speed is a row of stops the provider announces, not a free slider.
// Arrow keys and a pointer both land on one stop (the call settings panel).

/** The stop closest to `value`. An exact tie keeps the lower stop. */
export function nearestSpeedStop(stops: readonly number[], value: number): number {
  const sorted = [...stops].sort((a, b) => a - b);
  return sorted.reduce((best, stop) => (Math.abs(stop - value) < Math.abs(best - value) ? stop : best));
}

/** The next stop in `direction` (+1 higher, -1 lower). A value that sits
 * between stops moves to that neighbour. The ends stay put. */
export function adjacentSpeedStop(stops: readonly number[], value: number, direction: 1 | -1): number {
  const sorted = [...stops].sort((a, b) => a - b);
  if (direction > 0) return sorted.find((stop) => stop > value + 1e-6) ?? sorted[sorted.length - 1]!;
  return [...sorted].reverse().find((stop) => stop < value - 1e-6) ?? sorted[0]!;
}

/** 0 at the first stop, 1 at the last. A speed past either end stays on the end. */
export function speedStopShare(stops: readonly number[], value: number): number {
  const sorted = [...stops].sort((a, b) => a - b);
  const min = sorted[0]!;
  const max = sorted[sorted.length - 1]!;
  if (max === min) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

/** Half the thumb, in px. The thumb center sits on the stop, inset by this much. */
export const SPEED_STOP_PAD = 12;

/** The stop under a pointer, from the track's box. `rtl` mirrors the track. */
export function speedStopAtPointer(
  stops: readonly number[],
  clientX: number,
  rect: { left: number; width: number },
  rtl = false,
): number {
  const sorted = [...stops].sort((a, b) => a - b);
  const span = Math.max(1, rect.width - SPEED_STOP_PAD * 2);
  let share = (clientX - rect.left - SPEED_STOP_PAD) / span;
  share = Math.max(0, Math.min(1, share));
  if (rtl) share = 1 - share;
  const min = sorted[0]!;
  const max = sorted[sorted.length - 1]!;
  return nearestSpeedStop(sorted, min + share * (max - min));
}
