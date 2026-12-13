// The round 36px control the reference design uses for every top-bar action (search, new,
// "...", gear, close, panel), measured in the owner's configuration (#4163): the
// reference's elevated fill (`circle`), a 1px ring of the ink at 6% dark or 8% light
// (`circle-ring`), the glyph in the ink at 90% dark or 92% light (`circle-glyph`,
// CIRCLE_ICON), and on hover a 6% wash of the ink over the fill.
// Pressed (D-20261207-071): scale 0.98 on the `micro` token, the app's curve.
// Both reduced-motion preferences turn off the press scale and transitions.
export const CIRCLE_BUTTON =
  "ui-circle-button flex size-9 shrink-0 items-center justify-center rounded-full border border-circle-ring bg-circle text-circle-glyph hover:bg-circle-hover";

// CIRCLE_BUTTON as a round close control: the same disc, plus the accent focus ring.
// Its glyph is X at 18px, strokeWidth 1.75 (CIRCLE_ICON), like every other X of a header:
// lucide's 24-unit glyphs drawn at 18px span the 13 to 14px the reference's 16px glyphs
// fill, with a stroke of about 1.3px, so every round control's glyph uses CIRCLE_ICON.
export const CIRCLE_CLOSE_BUTTON = `${CIRCLE_BUTTON} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60`;
export const CIRCLE_ICON = { size: 18, strokeWidth: 1.75 } as const;

// A labelled indicator on the same 36px surface (the docked browser's holder
// chip and its page tabs): CIRCLE_BUTTON's height, ring and fill, widened for
// a label in the app's 13px control type (ui-button, PillTabs, the fields,
// M-20261127-179), no hover since it does nothing on click.
export const CIRCLE_LABEL =
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-circle-ring bg-circle px-3 text-[13px] font-medium leading-[18px] text-ink";

// CIRCLE_LABEL as a button of a top bar (the docked browser's Take control):
// the same pill, with a hover and the accent focus ring.
export const CIRCLE_LABEL_BUTTON = `${CIRCLE_LABEL} transition-colors hover:bg-circle-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 motion-reduce:transition-none`;

// The same 36px circle for a control that sits on the sidebar rail (the
// head's search and New buttons). It paints from the rail's own tokens
// (sidebar-circle, its ring and glyph, from the rail's ink), never the
// content frame's: on Pulsatrix Light the rail is navy while the frame is
// light, and CIRCLE_BUTTON there draws a light disc with a dark glyph.
// On every other skin the rail's ink is the frame's, so the result is the
// same pixels as CIRCLE_BUTTON (#4163: the reference draws them alike, the
// glyph in the primary ink, no dimmer grey). The geometry (size-9,
// rounded-full, a 1px border) stays CIRCLE_BUTTON's so the two rows line up.
export const SIDEBAR_CIRCLE_BUTTON =
  "ui-circle-button flex size-9 shrink-0 items-center justify-center rounded-full border border-sidebar-circle-ring bg-sidebar-circle text-sidebar-circle-glyph hover:bg-sidebar-circle-hover";

// The rail's foot at a narrow / icons width (M-20261130-140): a bare glyph
// with no disc, no ring and no fill. Search and the sidebar toggle leave the
// rail at this width; New and Connect apps keep this bare hit target.
export const SIDEBAR_RAIL_BARE_BUTTON =
  "flex size-9 shrink-0 items-center justify-center rounded-md text-sidebar-ink-secondary outline-none transition-colors duration-micro ease-out-quint hover:text-sidebar-ink focus-visible:ring-2 focus-visible:ring-accent/60";

// The small round Stop beside a working line: a parallel task's row, and the
// activity line above the chat bar (D-20261204-015). A 20px disc, its 9px
// filled square in the tertiary ink, a danger wash on hover; the accent ring
// on keyboard focus.
export const SMALL_STOP_BUTTON =
  "flex size-5 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
export const SMALL_STOP_ICON = 9;
