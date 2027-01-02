// The desktop mascot under the pointer and its click, as pure rules (tested in
// hover-controls.test.ts): when the prompt field comes out under the character
// (#11704), and what a plain click on the character does (it opens the chat
// balloon, never a call).

/** The field comes out this long after the pointer comes over the character (a pointer passing by shows nothing). */
export const HOVER_IN_MS = 150;
/** ...and stay this long after it leaves, so the pointer can reach the field. */
export const HOVER_OUT_MS = 400;

export interface HoverControlsInput {
  /** The pointer (or the keyboard's focus) is over the character, its count or the field, or the field is in use (focused, or holding text). */
  over: boolean;
  /** When `over` last changed. */
  since: number;
  now: number;
  /** Whether it shows now. */
  shown: boolean;
  /** A drag, the away badge, an open menu the activity card, or a field just put away: never shown. */
  blocked: boolean;
}

/**
 * Whether the field shows, and in how many ms to ask again (null:
 * nothing will change by itself). It comes HOVER_IN_MS after the pointer
 * arrives and goes HOVER_OUT_MS after it leaves; a drag hides it at once.
 */
export function hoverControlsShown({ over, since, now, shown, blocked }: HoverControlsInput): { shown: boolean; recheckIn: number | null } {
  if (blocked) return { shown: false, recheckIn: null };
  const elapsed = Math.max(0, now - since);
  if (over) {
    if (shown) return { shown: true, recheckIn: null };
    return elapsed >= HOVER_IN_MS ? { shown: true, recheckIn: null } : { shown: false, recheckIn: HOVER_IN_MS - elapsed };
  }
  if (!shown) return { shown: false, recheckIn: null };
  return elapsed >= HOVER_OUT_MS ? { shown: false, recheckIn: null } : { shown: true, recheckIn: HOVER_OUT_MS - elapsed };
}

/** The character under the pointer is drawn this much larger, at once and with no delay, and back when it leaves (#11690). */
export const HOVER_GROWTH = 1.2;
/** ...and gives a little under a press or while carried: this share of the size it has then. */
export const PRESS_GIVE = 0.95;

/**
 * Whether the character is drawn grown: the pointer is over it and it stands
 * in its place. Parked away it is a badge; the ogre's stomp (its dance)
 * crosses the stage from side to side, and grown it would pass the window's
 * edge, so it does that one at its own size.
 */
export function grownUnderPointer({ over, away, character, activity }: { over: boolean; away: boolean; character: string | undefined; activity: string }): boolean {
  return over && !away && !(character === "ogre" && activity === "dance");
}

/**
 * Where a point of the character at rest is drawn while it is grown about
 * the centre of `box` (its box as drawn now, `restSize` px wide at rest).
 * Growing moves the outline, so a pointer that came over the tip of an ear
 * may find nothing painted under it once grown: asked here too, the
 * character keeps the pointer instead of growing and shrinking under it.
 */
export function grownPoint(point: { x: number; y: number }, box: { left: number; top: number; width: number; height: number }, restSize: number): { x: number; y: number } {
  const scale = restSize > 0 && box.width > 0 ? box.width / restSize : 1;
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  return { x: x + (point.x - x) * scale, y: y + (point.y - y) * scale };
}

/** Whether a point lies on a circle (the round area around the character that answers the pointer, stage-size.ts HIT_CIRCLE). */
export const onCircle = (point: { x: number; y: number }, circle: { x: number; y: number; r: number }) => Math.hypot(point.x - circle.x, point.y - circle.y) <= circle.r;

/** A two-finger scroll over the character carries it; the fingers off the pad this long, it is put down, ms. */
export const SCROLL_END_MS = 160;

/** How far a scroll carries the character: with the fingers. Null for a pinch, a line-by-line wheel and nothing at all. */
export function scrollMove(event: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey">): { dx: number; dy: number } | null {
  if (event.ctrlKey || event.deltaMode !== 0 || (!event.deltaX && !event.deltaY)) return null;
  return { dx: 0 - event.deltaX, dy: 0 - event.deltaY };
}

/** How far the pointer must travel before a press on the character becomes a drag (FloatingBotView's slop). */
export const DRAG_SLOP = 4;

/** Whether a press that went this far is a drag. */
export const isDrag = (dx: number, dy: number, slop = DRAG_SLOP) => Math.hypot(dx, dy) >= slop;

export type MascotClick =
  /** cut the bot's voice (a click while it speaks, as in the app's call) */
  | "interrupt"
  /** open or close the chat bubble */
  | "chat"
  /** the second click of a double click: the app on this bot's thread */
  | "open"
  /** nothing: a drag, a long press that opened the menu, a click on a call */
  | "none";

/**
 * What a press released on the character does. A drag moves it and a long
 * press opens the menu (slice 1); a plain click on the idle character opens
 * the chat bubble and never starts a call (the field's voice button and the
 * hotkey do); on a call a click only cuts the bot's voice while it speaks and never ends anything
 * (the pill's red button does). A double click still opens the app.
 */
export function mascotClick({ moved, menu, onCall, botAudible, gesture }: {
  moved: boolean;
  menu: boolean;
  onCall: boolean;
  botAudible: boolean;
  gesture: "single" | "double";
}): MascotClick {
  if (moved || menu) return "none";
  if (onCall) return botAudible ? "interrupt" : gesture === "double" ? "open" : "none";
  if (gesture === "double") return "open";
  return "chat";
}
