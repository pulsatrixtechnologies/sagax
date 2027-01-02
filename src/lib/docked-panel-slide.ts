// The conversation follows the bot panel's edge. In the layout inspired by
// Grok Bot the docked panel takes its room, and gives it back, over the same
// moment (`enter`, the two-way curve) instead of one frame: its margins move,
// so the column beside it changes width on every frame and no wrapper stands
// between the two. Opening, the panel keeps its own spring over that
// (D-20261204-019, src/lib/open-motion.ts): it stands at its place and the
// conversation's edge reaches it. Closing, it leaves by the window's edge with
// the conversation right behind it. At phone width, where it covers the
// conversation, it only slides out. Nothing plays under reduced motion.
//
// BotPanelHost.tsx says when the panel slides and when it is leaving.
import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from "react";

import { EASE, MOTION_MS, prefersReducedMotion } from "@/lib/motion";

/** How long the panel takes its room, and how long a leaving one stays mounted. */
export const PANEL_SLIDE_MS = MOTION_MS.enter;

export interface PanelSlide {
  /** The layout slides its panel, and no other panel takes or leaves the same place. */
  slides: boolean;
  /** Closed, and playing its way out: a picture of a panel, no longer one. */
  leaving: boolean;
}
export const PanelSlideContext = createContext<PanelSlide>({ slides: false, leaving: false });

interface Margins { marginLeft: string; marginRight: string }
const marginsOf = (element: Element): Margins => {
  const { marginLeft, marginRight } = getComputedStyle(element);
  return { marginLeft, marginRight };
};
const px = (value: string) => Number.parseFloat(value) || 0;

/** Plays the slide on `ref`. `entrance` false (an open panel that only changes
 * bot, #5228) takes its room at once. Returns whether the panel is leaving. */
export function useDockedPanelSlide(ref: RefObject<HTMLElement | null>, entrance: boolean): boolean {
  const { slides, leaving } = useContext(PanelSlideContext);
  const playing = useRef<Animation | null>(null);
  const left = useRef(false);

  useLayoutEffect(() => {
    const panel = ref.current;
    const back = left.current && !leaving;
    left.current = leaving;
    if (!panel || !slides || !(leaving || back || entrance)) return;
    if (prefersReducedMotion() || typeof panel.animate !== "function") return;
    // a press that turns the slide around starts from where it stands
    const from = marginsOf(panel);
    playing.current?.cancel();
    const rest = marginsOf(panel);
    const width = panel.offsetWidth;
    const timing = { duration: PANEL_SLIDE_MS, easing: EASE.standard } as const;
    if (getComputedStyle(panel).position === "absolute") {
      playing.current = leaving ? panel.animate([{ transform: "none" }, { transform: "translateX(100%)" }], { ...timing, fill: "forwards" }) : null;
    } else if (leaving) {
      playing.current = panel.animate([{ ...from }, { marginLeft: rest.marginLeft, marginRight: `${-(width + px(rest.marginLeft))}px` }], { ...timing, fill: "forwards" });
    } else {
      playing.current = panel.animate([back ? { ...from } : { ...rest, marginLeft: `${-(width + px(rest.marginRight))}px` }, { ...rest }], timing);
    }
    // `slides` and `entrance` are read as the panel opens or leaves, never in between
  }, [leaving, ref]);

  return leaving;
}
