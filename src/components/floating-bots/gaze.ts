// How often the desktop mascot asks where the pointer is (#11701). Its window
// only hears the pointer over itself, so it has to ask main: every GAZE_MS
// while the pointer moves near it, so the eyes glide after it instead of
// stepping, and every GAZE_REST_MS, as before, while the pointer is still or
// far. The mascot at rest asks no more than it did.

/** While the pointer moves near the mascot, ms. */
export const GAZE_MS = 50;
/** While it is still, far or unknown, ms; the startle, the greeting and the room around are read at this pace too. */
export const GAZE_REST_MS = 200;
/** Past this distance the eyes are turned all the way: px. */
export const GAZE_REACH = 640;
/** A pointer that stops is followed this much longer, so a slow hand does not switch the pace back and forth, ms. */
export const GAZE_SETTLE_MS = 300;

/** When to ask next, from when the pointer last moved and how far it is. */
export function gazeDelay({ now, movedAt, distance }: { now: number; movedAt: number; distance: number | null }): number {
  return distance !== null && distance <= GAZE_REACH && now - movedAt < GAZE_SETTLE_MS ? GAZE_MS : GAZE_REST_MS;
}
