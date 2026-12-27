import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { EASE, MOTION_MS, prefersReducedMotion } from "@/lib/motion";

/** The canvas padding (p-3, both sides) around the drawing and the band. */
export const CANVAS_PADDING_PX = 24;
/** The band a diagram holds while it has not drawn (aspect-[640/280]). */
const BAND_RATIO = 280 / 640;

/** The source of the diagram whose band is on screen. Module wide: a reply
 * that settles replaces its live bubble, so the drawing often lands in another
 * component than the one that showed the band. A source still being written is
 * the start of the one that draws. */
let bandSource: string | null = null;
/** The glide under way, so a remount in its middle carries it on. */
let glide: { code: string; from: number; to: number; at: number } | null = null;

/** A diagram that lands where its band was on screen eases from the band's
 * height to its own, so the rows around it glide instead of jumping (#10178).
 * A diagram drawn before any band was painted does not move at all. Both
 * heights come from numbers already known: reading the layout here would let
 * the browser move the scroll before the first frame of the glide. */
export function useDiagramReveal({ canvas, code, waiting, width, height }: {
  canvas: RefObject<HTMLElement | null>;
  code: string;
  /** The band stands in for the drawing. */
  waiting: boolean;
  width: number | undefined;
  height: number | undefined;
}): void {
  const latest = useRef(code);
  latest.current = code;
  useEffect(() => {
    if (!waiting || typeof requestAnimationFrame !== "function") return;
    // counted only once a frame has shown it
    const frame = requestAnimationFrame(() => { bandSource = latest.current || null; });
    return () => cancelAnimationFrame(frame);
  }, [waiting]);

  useLayoutEffect(() => {
    const box = canvas.current;
    if (!box || !width || height === undefined) return;
    const now = performance.now();
    if (bandSource !== null && code.startsWith(bandSource)) {
      bandSource = null;
      const from = Math.round((width - CANVAS_PADDING_PX) * BAND_RATIO) + CANVAS_PADDING_PX;
      glide = { code, from, to: height + CANVAS_PADDING_PX, at: now };
    }
    if (!glide || glide.code !== code || now - glide.at >= MOTION_MS.enter || glide.from === glide.to) return;
    if (prefersReducedMotion() || typeof box.animate !== "function") return;
    box.animate([{ height: `${glide.from}px` }, { height: `${glide.to}px` }], {
      duration: MOTION_MS.enter,
      easing: EASE.standard,
      delay: glide.at - now,
    });
  }, [canvas, width, height, code]);
}

// The live bubble unmounts in the commit that mounts its stored replacement.
// Carry only that commit's reservations across, including multiple diagrams.
// Reopening the conversation later uses each drawing's natural height.
const leaving = new Set<string>();

export function useDiagramReservation(code: string, streaming: boolean): boolean {
  const [inherited, setInherited] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!streaming) {
      if (leaving.has(code)) setInherited(code);
      return;
    }
    return () => {
      leaving.add(code);
      queueMicrotask(() => leaving.delete(code));
    };
  }, [code, streaming]);
  return streaming || inherited === code;
}
