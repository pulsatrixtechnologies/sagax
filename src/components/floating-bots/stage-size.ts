// The floating mascot's stage size: shared by the view, its decor and the
// desktop window so the character's box and transparent room stay aligned.
import { DESKTOP_MASCOT_INK, mascotInkSpan } from "../../../shared/mascot-ink";
import { mascotStage } from "./fit";

/** The owl's own box. */
export const OWL_SIZE = 120;
/** The stage around it: big enough that no spin, flip, jump or spread wing is ever cut off (fit.ts). */
export const STAGE = mascotStage(OWL_SIZE);
export const MASCOT_SIZE = { width: STAGE.width, height: STAGE.height } as const;
/** The character's own box in the stage: the balloon may come right up to it, and main keeps it on screen. */
export const OWL_BOX = { left: STAGE.left, top: STAGE.top, size: OWL_SIZE } as const;
/** The stage around the character (fit.ts). */
export const MASCOT_STAGE = STAGE;
/** The reference's mascot is 56 px wide and answers on a circle of 80 px around it (#11701). */
const HIT_SHARE = 80 / 56;
/** The circle around the character that answers the pointer, in the stage's coordinates: every silhouette has the same size and centre (shared/mascot-ink.ts). */
export const HIT_CIRCLE = {
  x: STAGE.left + OWL_SIZE * DESKTOP_MASCOT_INK.shape.cx,
  y: STAGE.top + OWL_SIZE * DESKTOP_MASCOT_INK.shape.cy,
  r: (OWL_SIZE * mascotInkSpan(DESKTOP_MASCOT_INK.shape) * HIT_SHARE) / 2,
} as const;
