// Where the pointer is, for the floating mascots' eyes (floating-bot-window.mjs,
// #11701). A mascot's window hears the pointer only over itself and Electron
// announces no pointer move elsewhere, so main reads it: one timer for every
// mascot, and a message only when what a mascot sees has changed. A still
// pointer sends nothing, and with no mascot watching there is no timer.

/** Between two readings while the pointer moves near a mascot, ms. */
export const POINTER_MS = 50;
/** ...and while it is still or far, ms. */
export const POINTER_REST_MS = 200;
/** Past this distance the eyes are turned all the way: only the side they turn to still counts, px. */
export const POINTER_REACH = 640;
/** A pointer that stops is read quickly this much longer, so a slow hand does not switch the pace back and forth, ms. */
export const POINTER_SETTLE_MS = 300;
/** A far pointer is told again when it has gone this far around the mascot (sixteen directions), and once where it stops. */
const FAR_STEP = Math.PI / 8;

/** One name per far direction: to the left the angle is a half turn either way, and both are the same side. */
const farSide = ({ x, y }) => (Math.round(Math.atan2(y, x) / FAR_STEP) + 16) % 16;

/** The pointer from the middle of the character, as the page reckons it (src/components/floating-bots/pilot.ts). */
const offsetFrom = (bounds, point) => ({ x: point.x - (bounds.x + bounds.width / 2), y: point.y - (bounds.y + bounds.height * 0.6) });

/** The pointer on the screen; null when the system does not say (the mascot then looks ahead). */
export function pointerOn(screen) {
  try {
    const point = screen.getCursorScreenPoint?.();
    return Number.isFinite(point?.x) && Number.isFinite(point?.y) ? { x: point.x, y: point.y } : null;
  } catch {
    return null;
  }
}

/**
 * @template T
 * @param {object} deps
 * @param {() => ({ x: number, y: number } | null)} deps.pointer
 * @param {(entry: T) => ({ x: number, y: number, width: number, height: number } | null)} deps.bounds  the mascot's window, null once it is gone
 * @param {(entry: T) => void} deps.tell  send this mascot where the pointer and itself are
 */
export function createPointerWatch({ pointer, bounds, tell }) {
  /** mascot -> what it was last told of */
  const watched = new Map();
  let timer = null;
  let last = null;
  let movedAt = -Infinity;

  const read = () => {
    timer = null;
    const now = Date.now();
    const point = pointer();
    if (point && last && (point.x !== last.x || point.y !== last.y)) movedAt = now;
    last = point;
    let near = false;
    for (const [entry, told] of watched) {
      const at = bounds(entry);
      if (!at) {
        watched.delete(entry);
        continue;
      }
      const from = point ? offsetFrom(at, point) : null;
      const close = from !== null && Math.hypot(from.x, from.y) <= POINTER_REACH;
      near ||= close;
      const far = from !== null && !close;
      const sees = !from ? "none" : close ? `${point.x},${point.y}` : `far ${farSide(from)}`;
      const next = `${sees} ${at.x},${at.y},${at.width},${at.height}`;
      // A far pointer that has come to rest is told once more, exactly: inside one direction the eyes
      // would otherwise keep the height of the place where it entered that direction.
      const place = far ? `${point.x},${point.y}` : null;
      const rested = far && now - movedAt >= POINTER_SETTLE_MS;
      if (told && told.sees === next && (!rested || told.place === place)) continue;
      watched.set(entry, { sees: next, place });
      tell(entry);
    }
    if (watched.size) timer = setTimeout(read, near && now - movedAt < POINTER_SETTLE_MS ? POINTER_MS : POINTER_REST_MS);
  };

  return {
    /** Start or stop telling this mascot; it is told at once as it starts, or starts over. */
    watch(entry, on) {
      if (!on) watched.delete(entry);
      else {
        watched.set(entry, null);
        clearTimeout(timer);
        read();
      }
      if (watched.size) return;
      clearTimeout(timer);
      timer = null;
      last = null;
    },
    /** The room around the mascots changed (a display, the character's box): tell them at the next reading. */
    again() {
      for (const entry of watched.keys()) watched.set(entry, null);
    },
  };
}
