import type { LocaleKey } from "@/locales";
import { MOTION_MS } from "@/lib/motion";
import type { PickFrame, QuickView } from "./protocol";

// The layer shown while the person points at another app (PickOverlay.tsx):
// which of its six looks it wears, what its guide line says, where the tag
// over the outline goes and what the tag calls the element. Values measured
// on the reference design (#7748, D-20261215-017).

export type PointState = "rest" | "hover" | "picked" | "several" | "listening" | "sending";

/** What the layer last saw of a send: for which bot, whether the call thinks or the answer runs, and whether
 * the send running now was made from this layer. */
export type SendSeen = { bot: string; thinking: boolean; busy: boolean; mine: boolean };

/** A send is the layer's own only when the layer saw it start, for the bot it shows: the call turned to
 * thinking or the answer turned busy while the layer was up (the bar is hidden then, so the send came from
 * the layer). An answer already running when the layer opened, or one of the bot Tab turned to, is not; the
 * flag drops once that send is over. */
export function sendSeen(before: SendSeen | undefined, view: Pick<QuickView, "selected" | "voice" | "answer">): SendSeen {
  const thinking = view.voice?.call?.phase === "thinking";
  const busy = Boolean(view.answer?.busy);
  const bot = view.selected;
  if (!before || before.bot !== bot) return { bot, thinking, busy, mine: false };
  const started = (thinking && !before.thinking) || (busy && !before.busy);
  return { bot, thinking, busy, mine: started || (before.mine && (thinking || busy)) };
}

/** A send made from this layer (`mine`, from sendSeen) wins over what is under the pointer; then a call;
 * then what was picked; then the outline. */
export function pointState(view: Pick<QuickView, "picking" | "voice" | "answer">, mine: boolean): PointState {
  const call = view.voice?.call;
  if (mine && (call?.phase === "thinking" || (!call && view.answer?.busy))) return "sending";
  // A live call, or the mic dictating: the bar listens and the picked outlines stay.
  if (call || (view.voice?.dictation && view.voice.dictation.phase !== "idle")) return "listening";
  const picked = view.picking?.picked?.length ?? 0;
  if (picked > 1) return "several";
  if (picked === 1) return "picked";
  return view.picking?.frame ? "hover" : "rest";
}

// The guide lines are gone (M-20261216-001): the bar is the person's field, and no key hint is drawn.
/** On send the picks fly into the bar (the CSS `ui` step), then fade (the CSS `micro` step); "Asking {bot}"
 * fades in and stays at least 1500 ms. */
export const SEND_FLIGHT_MS = MOTION_MS.ui;
export const SEND_FADE_MS = MOTION_MS.micro;
export const SEND_WAIT_MS = 1500;

/** Where a picked outline flies on send: onto the bar's top edge by its line (as mockup A draws it, 11 px above
 * the edge, at 48 % of the bar), ending as a 60 x 14 stroke that then fades into the bar. */
export function flightTo(frame: PickFrame, bar: { left: number; top: number; width: number; height: number }) {
  const x = bar.left + bar.width * 0.48 - (frame.x + frame.width / 2);
  const y = bar.top - 11 - (frame.y + frame.height / 2);
  return { x: Math.round(x), y: Math.round(y), sx: 60 / Math.max(frame.width, 1), sy: 14 / Math.max(frame.height, 1) };
}

/** How long the pill that says what to do stays by the pointer once the layer opens. */
export const NAME_HOLD_MS = 2500;

/** The mascot beside the pointer (point-overlay.css .point-mascot): how far from the arrow's tip, and how wide, px. */
const MASCOT_AT = 18;
const MASCOT_SIZE = 32;
/** ...and where its name starts past it, with the name's own height. */
const NAME_AT = 56;
/** ...or how far it ends before the arrow's tip, where the screen's right edge would cut it (.point-cursor[data-flip]). */
const FLIP_AT = 8;

/** Whether the pill at the pointer goes on its left: the screen's right edge would cut it. */
export const pillFlips = (x: number, pill: number, screen: number, mascot: boolean) => pill > 0 && x + (mascot ? NAME_AT : 22) + pill > screen && x - FLIP_AT - pill >= 0;

/** The pointer goes this far before the mascot turns to where it is going, px: a trembling hand turns nothing. */
const HEADING_TRAVEL = 12;
/** ...and a new heading this close to the one it holds is the same one. */
const HEADING_SAME = 0.25;
/** How far the mascot leans toward where it goes, degrees. */
export const MASCOT_LEAN = 10;

/** Where the pointer is heading (-1..1 per axis), from where it last was read: null while it has not gone far
 * enough, and `turned` false when it keeps the heading the mascot already holds (nothing to draw). */
export function pointerHeading(from: { x: number; y: number }, to: { x: number; y: number }, held: { x: number; y: number } | null): { x: number; y: number; turned: boolean } | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const far = Math.hypot(dx, dy);
  if (far < HEADING_TRAVEL) return null;
  const x = dx / far;
  const y = dy / far;
  return { x, y, turned: !held || Math.hypot(x - held.x, y - held.y) > HEADING_SAME };
}

/** Whether the mascot beside the pointer, with its name when that shows, would be drawn over the bar: it steps aside, the bar's buttons are under it. A name on the pointer's left (`flipped`) reaches that way. */
export function overBar(at: { x: number; y: number }, bar: { left: number; top: number; right: number; bottom: number }, nameWidth = 0, flipped = false): boolean {
  const right = at.x + (nameWidth > 0 && !flipped ? NAME_AT + nameWidth : MASCOT_AT + MASCOT_SIZE);
  const left = at.x + (nameWidth > 0 && flipped ? -FLIP_AT - nameWidth : MASCOT_AT);
  return left < bar.right && right > bar.left && at.y + MASCOT_AT < bar.bottom && at.y + MASCOT_AT + MASCOT_SIZE > bar.top;
}

const BAR_MIN = 280;
/** The bar's widest size, which it also takes when something hangs under it in the Quick bar's window. */
export const BAR_MAX = 440;
const BAR_STEP = 24;

/** The bar's width for what it holds: 280 px, then up in 24 px steps, never past 440 (the reference's fitWidth). */
export function barWidth(content: number): number {
  if (!(content > BAR_MIN)) return BAR_MIN;
  return Math.min(BAR_MAX, BAR_MIN + Math.ceil((content - BAR_MIN) / BAR_STEP) * BAR_STEP);
}

const TAG_HEIGHT = 36;
const TAG_GAP = 9;
const TAG_ROOM = 45;
const TAG_INSET = 6;

/** The tag sits 9 px above the outline; with less than 45 px above, inside its top left corner. */
export function tagPlace(frame: PickFrame): { left: number; top: number; inside: boolean } {
  if (frame.y < TAG_ROOM) return { left: frame.x + TAG_INSET, top: frame.y + TAG_INSET, inside: true };
  return { left: frame.x, top: frame.y - TAG_GAP - TAG_HEIGHT, inside: false };
}

const roles: Record<string, LocaleKey> = {
  AXButton: "quickBar.pick.role.button",
  AXMenuButton: "quickBar.pick.role.button",
  AXPopUpButton: "quickBar.pick.role.button",
  AXLink: "quickBar.pick.role.link",
  AXStaticText: "quickBar.pick.role.text",
  AXHeading: "quickBar.pick.role.text",
  AXTextArea: "quickBar.pick.role.field",
  AXTextField: "quickBar.pick.role.field",
  AXComboBox: "quickBar.pick.role.field",
  AXImage: "quickBar.pick.role.image",
  AXRow: "quickBar.pick.role.row",
  AXCell: "quickBar.pick.role.row",
  AXTable: "quickBar.pick.role.table",
  AXOutline: "quickBar.pick.role.table",
  AXList: "quickBar.pick.role.list",
  AXWebArea: "quickBar.pick.role.page",
};

/** What the tag calls the element under the pointer, from the system's role for it. */
export function roleKey(role: string | undefined): LocaleKey {
  return (role && roles[role]) || "quickBar.pick.role.item";
}
