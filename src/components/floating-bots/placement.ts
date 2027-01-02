// Where things go around the desktop mascot, as pure rules (tested in
// placement.test.ts): which side of the character its chat opens on, how
// much room the chat may take on that display, and on which side the
// effects (reactions, signs, hearts) are drawn so they never cover it.
//
// The character may stand anywhere, right up to a screen's edge or corner
// (main keeps only its own box on screen, electron/floating-bot-window.mjs).
// Its window holds the chat's room on the side that has space, so the chat
// opens in place and is never cut by the screen's edge.

import { BALLOON_GAP } from "./Balloon";
import type { BalloonSide } from "./Balloon";
import { CHAT_BALLOON, type OwlBox, type Rect, type Size } from "./window-frame";
/** How far past the stage's side the docked balloon's edge lines up, px: the root's side padding. */
const BALLOON_OVERHANG = 6;
/** The chat never takes more than this share of its display's height. */
export const BALLOON_SCREEN_SHARE = 0.6;
/** The least room a chat is given, px (it scrolls inside). */
export const BALLOON_MIN_ROOM = { w: 280, h: 160 } as const;

/** A side must leave the quick chat this much more than its size to be chosen (a chat flush against an edge reads as cut). */
const NEED_SLACK = 24;

export { homeBody, ROOT_PAD, type OwlBox, type Rect } from "./window-frame";

export interface ChatPlacement {
  side: BalloonSide;
  /** The room the chat may take on its display, px (it scrolls past it). */
  room: { w: number; h: number };
  /** How far to slide the chat sideways so it stays on its display when the stage hangs off the edge, px. */
  shift: number;
}

/**
 * Which side the chat opens on, from where the character stands on its
 * display: above and to the left by default; below when the room above is
 * short and there is more below; to the right when the room to the left is
 * short and there is more to the right. The room is what that side leaves
 * on the same display, capped at 60 % of its height.
 */
export function placeChat({ body, workArea, stage, owl, need = { w: CHAT_BALLOON.w + NEED_SLACK, h: CHAT_BALLOON.h + NEED_SLACK }, force = {} }: {
  /** The character's box on the screen. */
  body: Rect;
  workArea: Rect;
  stage: Size;
  owl: OwlBox;
  need?: { w: number; h: number };
  /** A side imposed from outside (the window may not reach that way, see sideWithin). */
  force?: Partial<BalloonSide>;
}): ChatPlacement {
  const stageLeft = body.x - owl.left;
  const stageTop = body.y - owl.top;
  const stageRight = stageLeft + stage.width;
  const stageBottom = stageTop + stage.height;
  const areaRight = workArea.x + workArea.width;
  const areaBottom = workArea.y + workArea.height;
  // the chat's edge that lines up with the stage, kept on the display
  const leftEdge = Math.min(Math.max(stageLeft - BALLOON_OVERHANG, workArea.x), areaRight);
  const rightEdge = Math.max(Math.min(stageRight + BALLOON_OVERHANG, areaRight), workArea.x);
  const spaceAbove = Math.max(0, Math.min(stageTop, areaBottom) - BALLOON_GAP - workArea.y);
  const spaceBelow = Math.max(0, areaBottom - Math.max(stageBottom, workArea.y) - BALLOON_GAP);
  const spaceLeft = Math.max(0, rightEdge - workArea.x);
  const spaceRight = Math.max(0, areaRight - leftEdge);
  const below = force.below ?? (spaceAbove < need.h && spaceBelow > spaceAbove);
  const right = force.right ?? (spaceLeft < need.w && spaceRight > spaceLeft);
  const capH = Math.round(workArea.height * BALLOON_SCREEN_SHARE);
  return {
    side: { below, right },
    room: {
      w: Math.max(BALLOON_MIN_ROOM.w, Math.floor(right ? spaceRight : spaceLeft)),
      h: Math.max(BALLOON_MIN_ROOM.h, Math.floor(Math.min(capH, below ? spaceBelow : spaceAbove))),
    },
    shift: Math.round(right ? leftEdge - (stageLeft - BALLOON_OVERHANG) : rightEdge - (stageRight + BALLOON_OVERHANG)),
  };
}

export type EffectSide = "left" | "right" | "above";

/** How wide the lane beside the character is, px: inside the stage's own transparent margin. */
export const EFFECT_LANE = 46;

/**
 * Where the effects go: beside the character, never over it. On the side
 * away from the chat when it fits on the screen, else the other side, else
 * above its head (the stage's top room).
 */
export function effectSide({ body, workArea, lane = EFFECT_LANE, chatSide }: { body: Rect; workArea: Rect; lane?: number; chatSide?: BalloonSide | null }): EffectSide {
  const roomRight = workArea.x + workArea.width - (body.x + body.width);
  const roomLeft = body.x - workArea.x;
  const order: EffectSide[] = chatSide?.right ? ["left", "right"] : ["right", "left"];
  for (const side of order) if ((side === "right" ? roomRight : roomLeft) >= lane) return side;
  return "above";
}

/** The lane's box in the stage's coordinates, for a side. */
export function effectLane(side: EffectSide, owl: OwlBox, lane = EFFECT_LANE): Rect {
  if (side === "right") return { x: owl.left + owl.size + 2, y: owl.top, width: lane, height: owl.size };
  if (side === "left") return { x: owl.left - 2 - lane, y: owl.top, width: lane, height: owl.size };
  const height = Math.max(24, owl.top - 2);
  return { x: owl.left, y: owl.top - height - 2, width: owl.size, height };
}

/** How far the window may reach on each side (screen coordinates; absent: as far as it likes). Main sends it on macOS, next to a neighbouring display. */
export interface WindowLimits {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

/**
 * The chat's side, turned away from a limit the window would pass: next to
 * a neighbouring display (macOS undoes a window that reaches too far onto
 * one), the window's room must open the other way, so the character itself
 * can come right up to the seam.
 */
export function sideWithin({ side, body, homeBody: home, size, limits }: {
  side: BalloonSide;
  body: Rect;
  /** Where the character stands in a home window, for a side. */
  homeBody: (side: BalloonSide) => Rect;
  size: Size;
  limits?: WindowLimits | null;
}): Partial<BalloonSide> {
  if (!limits) return {};
  // `pinned`: the window touching a limit counts as stopped by it (main held the character there)
  const fits = (candidate: BalloonSide, pinned = 0) => {
    const box = home(candidate);
    const x = body.x - box.x;
    const y = body.y - box.y;
    return {
      x: (limits.left === undefined || x >= limits.left + pinned) && (limits.right === undefined || x + size.width <= limits.right - pinned),
      y: (limits.top === undefined || y >= limits.top + pinned) && (limits.bottom === undefined || y + size.height <= limits.bottom - pinned),
    };
  };
  const now = fits(side, 2);
  const force: Partial<BalloonSide> = {};
  if (!now.x && fits({ ...side, right: !side.right }).x) force.right = !side.right;
  if (!now.y && fits({ ...side, below: !side.below }).y) force.below = !side.below;
  return force;
}

/** Where the activity card opens: right above the mascot's head, or covering its place. One constant decides it (#11704: above the head). */
export type CardPlace = "over" | "head";
export const CARD_PLACE: CardPlace = "head";
/** The middle of the count on the character's shoulder, from its box's top and from the box's side it stands on, px (floating-bots.css .fb-badge). */
export const BADGE_AT = { top: 39, side: 33 } as const;
/** The gap the root keeps between the card and the stage, px (floating-bots.css .fb-root). */
const ROOT_GAP = 8;

/**
 * The card's margin that puts it in its place, and the point it grows from
 * (the count on the mascot's shoulder). Above the head it leaves the whole
 * mascot in sight; with no room above it opens under the feet. Covering the
 * mascot, its edge lines up with the character's box: the feet when it opens
 * above, the head when it opens below. `overlap` is how far a card above the
 * head comes into the stage's empty room, `under` how far one below the feet
 * does. `shift` slides it sideways onto its display when the stage hangs off
 * an edge (placeChat).
 */
export function cardPlacement({ place, side, stage, owl, overlap, under = 0, shift = 0 }: { place: CardPlace; side: BalloonSide; stage: Size; owl: OwlBox; overlap: number; under?: number; shift?: number }): { marginTop?: number; marginBottom?: number; translate?: string; transformOrigin: string } {
  const badgeY = owl.top + BADGE_AT.top;
  // the count stays where it is while the card slides
  const x = side.right ? `${owl.left + BADGE_AT.side - shift}px` : `calc(100% - ${stage.width - owl.left - owl.size + BADGE_AT.side + shift}px)`;
  const slide = shift ? { translate: `${shift}px 0` } : {};
  if (side.below) {
    const marginTop = place === "over" ? owl.top - stage.height - ROOT_GAP : 0 - under;
    return { marginTop, ...slide, transformOrigin: `${x} ${badgeY - (stage.height + ROOT_GAP + marginTop)}px` };
  }
  const down = place === "over" ? owl.top + owl.size + ROOT_GAP : overlap;
  return { marginBottom: -down, ...slide, transformOrigin: `${x} calc(100% + ${badgeY - (down - ROOT_GAP)}px)` };
}

/** What the card's header and paddings take of its height, px (MascotControls.tsx MascotTray). */
const CARD_HEAD = 46;
/** The card's list is never lower than this, px: one request and its buttons. */
const CARD_LIST_MIN = 96;

/**
 * The tallest the card's list may be on this display, px (it scrolls past
 * it): what the chat's side leaves, and what the card takes of the stage's
 * empty room, so a screen's edge never cuts the card.
 */
export const cardListRoom = (room: number, intoStage: number): number => Math.max(CARD_LIST_MIN, Math.floor(room + intoStage - CARD_HEAD));

/**
 * How far the field under the pointer slides sideways so it stays on its
 * display when the character stands against an edge, px: the mascot never
 * moves for a hover. `shift` is what the chat slides by there (placeChat),
 * measured from the stage's side and the chat's overhang.
 */
export function fieldShift(shift: number, stageWidth: number, width: number): number {
  const inside = Math.max(0, (stageWidth - width) / 2) + BALLOON_OVERHANG;
  return Math.sign(shift) * Math.max(0, Math.abs(shift) - inside) || 0;
}

/** How far the words over the head reach past the character's box, grown under the pointer, px (floating-bots.css .fb-badge). */
const WORDS_REACH = 24;

/** How far the words over the head slide sideways so a screen's edge never cuts them, px. */
export function wordsShift(shift: number, stageWidth: number, owl: OwlBox): number {
  // what the stage's empty margin leaves between the character's box and the edge it hangs off
  const free = (shift > 0 ? owl.left : stageWidth - owl.left - owl.size) - Math.max(0, Math.abs(shift) - BALLOON_OVERHANG);
  return shift === 0 ? 0 : Math.sign(shift) * Math.max(0, WORDS_REACH - free) || 0;
}

/** The pill under the character's feet (the quick input, or the call's): its height and its gap to the character, px. */
export const PILL = { height: 36, gap: 2 } as const;

export type PillSide = "below" | "above";

/**
 * Where the pill goes: under the character's feet, unless that would reach
 * past the bottom of its display's work area (under the macOS Dock or the
 * Windows taskbar); then over its head, when the work area has room there.
 * Main keeps the whole cluster on screen whichever side it lands on.
 */
export function pillSide({ body, workArea, pill = PILL }: { body: Rect; workArea: Rect; pill?: { height: number; gap: number } }): PillSide {
  const below = body.y + body.height + pill.gap + pill.height;
  if (below <= workArea.y + workArea.height) return "below";
  const above = body.y - pill.gap - pill.height;
  return above >= workArea.y ? "above" : "below";
}

/** The pill's top in the stage's coordinates, for a side. */
export function pillTop(side: PillSide, owl: OwlBox, pill = PILL): number {
  return side === "above" ? owl.top - pill.gap - pill.height : owl.top + owl.size + pill.gap;
}
