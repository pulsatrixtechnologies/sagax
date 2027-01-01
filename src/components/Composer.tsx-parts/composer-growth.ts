// The message box grows and shrinks in one travel (#11695): one line to
// several, a line more, a sent draft cleared. The box's own edge moves from the
// height it shows to its new one, the controls stay at its foot, the field
// slides to its new start and its new lines show as the edge makes room.
//
// The layout is final from the first frame: a margin holds what the height has
// not taken yet, so the dock keeps one size during the travel and the
// transcript above is measured and padded once, never on every frame. The
// field and the controls move by transform and clip only.
import { useLayoutEffect, type RefObject } from "react";
import { EASE, MOTION_MS, prefersReducedMotion } from "@/lib/motion";

export interface GrowthFrames {
  box: Keyframe[];
  /** Everything in the row but the field: held at the box's foot. */
  controls: Keyframe[];
  field: Keyframe[];
}

/** What of the field the box does not show yet: its new lines, and the width
 * the controls beside it held. */
export interface FieldCut { bottom: number; right: number }

/** The travel from a box `from` px tall to one `to` px tall. `slide` is how far
 * the field's start moved, `cut` what it uncovers on the way (the line being
 * typed is never covered), `growsDown` a box held by its top (a new
 * conversation's home) rather than by its foot. */
export function growthFrames({ from, to, slide, cut, growsDown }: { from: number; to: number; slide: number; cut: FieldCut; growsDown: boolean }): GrowthFrames {
  const missing = to - from;
  const margin = growsDown ? "marginBottom" : "marginTop";
  return {
    box: [{ height: `${from}px`, [margin]: `${missing}px` }, { height: `${to}px`, [margin]: "0px" }],
    controls: [{ transform: `translateY(${-missing}px)` }, { transform: "translateY(0px)" }],
    // the sides stay open: a focus ring or a glyph's edge is never cut
    field: [
      { transform: `translateX(${slide}px)`, clipPath: `inset(-8px ${cut.right || -8}px ${cut.bottom}px -8px)` },
      { transform: "translateX(0px)", clipPath: "inset(-8px -8px 0px -8px)" },
    ],
  };
}

/** Under this the eye sees no travel, and a rounded line height is not a change. */
const LEAST_PX = 2;

/** Plays the box's change of height. `draftId`: another draft is another
 * message, which appears at its own height. */
export function useComposerGrowth(boxRef: RefObject<HTMLElement | null>, rowRef: RefObject<HTMLElement | null>, draftId: string): void {
  useLayoutEffect(() => {
    const box = boxRef.current;
    const row = rowRef.current;
    if (!box || !row || typeof ResizeObserver === "undefined" || typeof box.animate !== "function") return;
    let running: Animation[] = [];
    let cut: FieldCut = { bottom: 0, right: 0 };
    let slide = 0;
    type Field = { left: number; right: number; height: number };
    let last: { height: number; width: number; top: number; field: Field } | null = null;
    // the draft's own size settles over the first frames: nothing travels then
    let settled = false;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => { settled = true; });
    });
    const field = () => row.querySelector<HTMLElement>(":scope > .order-first");
    const place = (): Field => {
      const bounds = field()?.getBoundingClientRect();
      return { left: bounds?.left ?? 0, right: bounds?.right ?? 0, height: bounds?.height ?? 0 };
    };
    /** The box and the field mid-travel, without what is still covered. The
     * field is already laid out at its next size: its last one, and what is
     * left of the travel, say where it shows. */
    const showing = (at: Field) => {
      const left = 1 - (running[0]?.effect?.getComputedTiming().progress ?? 1);
      const shift = slide * left;
      return { height: box.getBoundingClientRect().height, field: { left: at.left + shift, right: at.right + shift - cut.right * left, height: at.height - cut.bottom * left } };
    };
    const stop = () => {
      for (const animation of running) animation.cancel();
      running = [];
    };
    const change = () => {
      // where the eye left it: mid-travel, the box and the field as they show
      const moving = running.some(({ playState }) => playState === "running" || playState === "paused");
      const shown = moving && last ? showing(last.field) : last;
      stop();
      const bounds = box.getBoundingClientRect();
      const next = { height: bounds.height, width: bounds.width, top: bounds.top, field: place() };
      const before = last;
      last = next;
      if (!settled || !before || !shown || prefersReducedMotion()) return;
      // a resized window is not a draft that grows
      if (Math.abs(before.width - next.width) > 0.5 || Math.abs(shown.height - next.height) < LEAST_PX) return;
      slide = shown.field.left - next.field.left;
      cut = {
        bottom: Math.max(0, Math.min(next.height - shown.height, next.field.height - shown.field.height)),
        right: Math.max(0, next.field.right + slide - shown.field.right),
      };
      const frames = growthFrames({ from: shown.height, to: next.height, slide, cut, growsDown: Math.abs(before.top - next.top) < 0.5 });
      const timing = { duration: MOTION_MS.enter, easing: EASE.outQuint };
      running = [box.animate(frames.box, timing)];
      for (const child of row.children) {
        if (child instanceof HTMLInputElement) continue;
        running.push(child.animate(child === field() ? frames.field : frames.controls, timing));
      }
    };
    const observer = new ResizeObserver(change);
    observer.observe(row);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      stop();
    };
  }, [boxRef, rowRef, draftId]);
}
