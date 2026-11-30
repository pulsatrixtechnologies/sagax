/**
 * The one size rule for mascots (M-20261129-041): a bot wearing a shape, a
 * character, a skin, a generated shape or its own picture is shown the same
 * size. What is sized is the silhouette the person sees, never the transparent
 * canvas drawn around it, and never the soft glow a skin or a shadow throws.
 *
 * The shape's own body is the reference, because the app already lays a shape
 * out so its body fills the box it is shown in (the sidebar tile draws a shape
 * 1.6 times its portrait, `SHAPE_FILL_SCALE`, src/components/Avatar.tsx). So a
 * shape's drawing is never moved or resized by this rule: every other type is
 * laid out at the size that gives it the shape's silhouette, on the same point.
 *
 * The table below is measured in Chrome, not guessed: for every type and every
 * box the app draws it in, the pixels a drawing adds to its box are boxed
 * against the same box with the mascot hidden, with the shadows off
 * (scripts/capture/mascot-one-size.mjs). `scripts/testing/mascot-one-size.e2e.test.ts`
 * measures a character and a shape in a real browser and fails if they stop
 * matching, so a drawing that changes its art fails there and the numbers get
 * re-measured, never quietly drifted.
 */
import type { MascotCharacter } from "./mascot-look";

/** A type's silhouette inside the frame it is drawn in, as shares of that
 * frame: 0 is the frame's left or top edge, 1 the far edge. `w` and `h` are the
 * silhouette's width and height; `cx` and `cy` where its centre lands. A
 * drawing may spill past its frame (`overflow: visible`), so a share can exceed 1. */
export interface MascotInk {
  w: number;
  h: number;
  cx: number;
  cy: number;
}

/** The widest a silhouette ever is, so one scale fits it whole. */
export const mascotInkSpan = (ink: MascotInk): number => Math.max(ink.w, ink.h);

/** At this many pixels drawn and under, the Mastery characters give up the
 * whole body for a bust (src/components/shiba-art.ts `shibaViewBox`, grump,
 * ogre, frog, crab). A bust is a different silhouette, so it has its own numbers. */
export const MASCOT_BUST_MAX_PX = 48;

/** A shape's body: the geometry's unit 40 of the box's half 50, drawn in a
 * frame 84% of the avatar (`src/components/ShapeMascot.tsx`), measured 0.633
 * of what it is laid out at. Every shape reads against this one number: a
 * star's spikes or a cloud's lobes are the art's own business, as today. */
export const SHAPE_INK: MascotInk = { w: 0.633, h: 0.633, cx: 0.5, cy: 0.5 };

/** A shape laid out larger than its portrait (the sidebar's and the bot
 * panel's fill) keeps the portrait's detail, whose rim adds a hair: measured
 * 0.64 of the frame it is laid out at there. The reference where a box fills. */
export const SHAPE_FILLED_INK: MascotInk = { w: 0.64, h: 0.64, cx: 0.5, cy: 0.5 };

/** The shape's silhouette under a surface's own rule: grown to fill, or not. */
export const shapeInkFor = (fillScale: number): MascotInk => (fillScale > 1 ? SHAPE_FILLED_INK : SHAPE_INK);

/** A person's own picture has no canvas around it: the crop is the silhouette,
 * the whole box, centred. */
export const PICTURE_INK: MascotInk = { w: 1, h: 1, cx: 0.5, cy: 0.5 };
/** The key a bot wearing a picture is measured by (`bot.avatarUrl` set). */
export const MASCOT_PICTURE = "picture" as const;

/** Full body, and the bust under `MASCOT_BUST_MAX_PX`. A type whose art does
 * not crop stays in `full` at every size. */
export interface MascotInkEntry {
  full: MascotInk;
  /** Absent when the art never crops to a bust. */
  bust?: MascotInk;
}

export const MASCOT_INK: Record<MascotCharacter | typeof MASCOT_PICTURE, MascotInkEntry> = {
  // the reference: never moved by the rule
  shape: { full: SHAPE_INK },
  picture: { full: PICTURE_INK },
  owl: { full: { w: 0.702, h: 0.965, cx: 0.498, cy: 0.5 } },
  bunbu: { full: { w: 0.739, h: 0.931, cx: 0.497, cy: 0.496 } },
  shiba: {
    full: { w: 0.625, h: 0.825, cx: 0.498, cy: 0.569 },
    bust: { w: 0.795, h: 0.878, cx: 0.39, cy: 0.562 },
  },
  grump: {
    full: { w: 0.83, h: 0.821, cx: 0.509, cy: 0.594 },
    bust: { w: 1.063, h: 1.088, cx: 0.492, cy: 0.588 },
  },
  ogre: {
    full: { w: 0.917, h: 0.859, cx: 0.498, cy: 0.571 },
    bust: { w: 1.048, h: 0.976, cx: 0.494, cy: 0.5 },
  },
  frog: {
    full: { w: 0.795, h: 0.821, cx: 0.498, cy: 0.604 },
    bust: { w: 1.048, h: 1.071, cx: 0.494, cy: 0.595 },
  },
  crab: {
    full: { w: 0.958, h: 0.64, cx: 0.498, cy: 0.68 },
    bust: { w: 0.955, h: 0.645, cx: 0.492, cy: 0.578 },
  },
  trombi: { full: { w: 0.735, h: 0.814, cx: 0.5, cy: 0.571 } },
};

/** The ink entry the art uses when drawn at `drawnPx`: the bust at 48 px and
 * under, as the art itself crops (`size <= SHIBA_BUST_MAX` and the others). */
export function mascotInkAt(type: MascotCharacter | typeof MASCOT_PICTURE, drawnPx: number): MascotInk {
  const entry = MASCOT_INK[type] ?? MASCOT_INK.shape;
  return drawnPx <= MASCOT_BUST_MAX_PX && entry.bust ? entry.bust : entry.full;
}

/** The point a filled mascot's body sits on: the fill grows the drawing from
 * 50% across and 38% down the portrait (#5404), which puts a shape's body
 * centre there. Every type is centred on that same point. */
export const SHAPE_FILL_ORIGIN = [0.5, 0.38] as const;

/** Where a mascot's silhouette centre lands in a box of `box`, for the
 * surface's own rule `fillScale`: the grown drawing's own middle. */
export function mascotSilhouetteCentre(box: number, fillScale: number): { x: number; y: number } {
  const at = (origin: number) => box * origin * (1 - fillScale) + box * fillScale * 0.5;
  return { x: at(SHAPE_FILL_ORIGIN[0]), y: at(SHAPE_FILL_ORIGIN[1]) };
}

export interface MascotFit {
  /** The size the type's art is laid out and painted at. */
  drawn: number;
  /** Where that drawing sits, from the corner of the box it was asked for. */
  left: number;
  top: number;
  /** `drawn` over the box, 1 when nothing moves. */
  scale: number;
}

/**
 * The one rule: in a box of `box`, with the surface's own rule for a shape
 * `fillScale` (1.6 where the mascot fills its box, 1 elsewhere), where is a
 * type of mascot laid out so its silhouette is the shape's silhouette, centred
 * on the shape's point?
 *
 * A shape answers with exactly what the app does today (`box * fillScale`, the
 * 50%/38% point), which is the point of the rule: nothing about a shape moves.
 */
export function mascotFit(type: MascotCharacter | typeof MASCOT_PICTURE, box: number, fillScale: number): MascotFit {
  const shape = shapeInkFor(fillScale);
  const reference = mascotInkSpan(shape);
  const inkOf = (drawnPx: number) => (type === "shape" ? shape : mascotInkAt(type, drawnPx));
  // the art's crop follows the size it ends up drawn at: solve with the crop the
  // size the shape's rule would use, then again with the crop the answer uses
  let ink = inkOf(box * fillScale);
  let scale = fillScale * (reference / mascotInkSpan(ink));
  const next = inkOf(box * scale);
  if (next !== ink) {
    ink = next;
    scale = fillScale * (reference / mascotInkSpan(ink));
  }
  const drawn = box * scale;
  const centre = mascotSilhouetteCentre(box, fillScale);
  // no rounding: a shape's own ratio is exactly 1, so its fill stays the number
  // the app has always laid it out at, to the last decimal
  return { drawn, left: centre.x - drawn * ink.cx, top: centre.y - drawn * ink.cy, scale };
}

/** The floating window (src/components/floating-bots): the companion draws
 * each type its own way in its box of `OWL_SIZE` (a shape in 80% of it,
 * standing on the box's floor, a crab at 60%, the owl edge to edge, each with
 * its own desktop rig), so its silhouettes are measured there, as shares of
 * that box (scripts/capture/mascot-one-size.mjs --only desktop). The shape's
 * is its body in that 80% frame: `SHAPE_INK` at 0.8, centred 60% down. */
export const DESKTOP_MASCOT_INK: Record<MascotCharacter, MascotInk> = {
  shape: { w: SHAPE_INK.w * 0.8, h: SHAPE_INK.h * 0.8, cx: 0.5, cy: 0.6 },
  owl: { w: 0.7, h: 0.963, cx: 0.5, cy: 0.498 },
  crab: { w: 0.554, h: 0.379, cx: 0.477, cy: 0.81 },
  trombi: { w: 0.775, h: 0.85, cx: 0.496, cy: 0.538 },
  bunbu: { w: 0.633, h: 0.796, cx: 0.496, cy: 0.573 },
  shiba: { w: 0.571, h: 0.738, cx: 0.498, cy: 0.607 },
  grump: { w: 0.713, h: 0.708, cx: 0.51, cy: 0.63 },
  ogre: { w: 0.825, h: 0.771, cx: 0.5, cy: 0.611 },
  frog: { w: 0.917, h: 0.833, cx: 0.5, cy: 0.688 },
};

/** The one rule in the floating window: the size a type's companion is laid
 * out at in its box of `box`, and where, so its silhouette is the shape's, on
 * the shape's point. A shape answers with the box itself: it never moves. */
export function desktopMascotFit(type: MascotCharacter, box: number): MascotFit {
  const reference = DESKTOP_MASCOT_INK.shape;
  const ink = DESKTOP_MASCOT_INK[type] ?? reference;
  if (ink === reference) return { drawn: box, left: 0, top: 0, scale: 1 };
  const scale = mascotInkSpan(reference) / mascotInkSpan(ink);
  const drawn = box * scale;
  return { drawn, left: box * reference.cx - drawn * ink.cx, top: box * reference.cy - drawn * ink.cy, scale };
}
