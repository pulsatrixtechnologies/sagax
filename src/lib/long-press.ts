// The app's one long press on a touch screen (#5765): every surface that
// answers a finger held down (a message's actions, a link's preview card, the
// Customize menu) waits the same beat and forgives the same small drift, so the
// gesture feels the same wherever it lands.

/** How long a finger stays down before the press counts as a long one: the
 * platform's own beat, short enough to answer before the person lifts. */
export const LONG_PRESS_MS = 450;

/** A finger that travels further than this is a scroll or a drag, not a press. */
export const LONG_PRESS_SLOP_PX = 10;
