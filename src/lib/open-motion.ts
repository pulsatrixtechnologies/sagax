// Opening a bot (#6319, D-20261204-019): the bot panel slides in from the
// right on a light spring, as an iOS sheet, and the bot page fades in from a
// 98 % zoom; then the content rises a few pixels in a quick cascade (the
// mascot and the name, the tabs, then each card), all in place by about
// 350 ms. One motion for both surfaces: the keyframes and the cascade live in
// src/styles.css (`data-open-motion`, `data-open-motion-cascade`), and this
// hook says when the surface is opening. It sets the attribute on the
// surface's root at its first render and drops it once the opening's
// animations have ended, so a tab opened afterwards (each tab's body mounts
// anew) never plays the entrance again. Reduced motion (the system setting
// or :root[data-reduced-motion]) runs no animation, so the attribute goes at
// once.
import { useEffect, useState, type RefObject } from "react";

/** `sheet`: the bot panel beside the chat. `page`: the bot's full page. */
export type OpenMotionKind = "sheet" | "page";

/** The keyframes' prefix in src/styles.css. */
const OPEN_MOTION_PREFIX = "open-motion";

/** The opening's CSS animations under `root`, its own included. */
export function openMotionAnimations(root: Element): Animation[] {
  if (typeof root.getAnimations !== "function") return [];
  return root.getAnimations({ subtree: true }).filter((animation) => {
    const name = (animation as Animation & { animationName?: unknown }).animationName;
    return typeof name === "string" && name.startsWith(OPEN_MOTION_PREFIX);
  });
}

/** The root's attribute while the surface plays its opening. `opening` false
 * (a panel that only changes bot while it stays open, #5228) plays nothing. */
export function useOpenMotion(ref: RefObject<HTMLElement | null>, kind: OpenMotionKind, opening = true): { "data-open-motion"?: OpenMotionKind } {
  const [playing, setPlaying] = useState(opening);
  useEffect(() => {
    if (!playing) return;
    let live = true;
    const done = () => { if (live) setPlaying(false); };
    const root = ref.current;
    const motions = root ? openMotionAnimations(root) : [];
    // none: reduced motion, or no Web Animations API to wait on
    if (motions.length === 0) done();
    else void Promise.allSettled(motions.map((motion) => motion.finished)).then(done);
    return () => { live = false; };
  }, [playing, ref]);
  return playing ? { "data-open-motion": kind } : {};
}
