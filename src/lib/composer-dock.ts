import { useLayoutEffect, useState, type RefObject } from "react";

/** Same as Tailwind `gap-3` on the transcript stack. The last bubble sits
 * this far above the composer when the pane is scrolled to the end. */
export const TRANSCRIPT_GAP = "0.75rem";

/** Empty one-line pill (~44px) plus the dock's `pb-3`. ResizeObserver
 * replaces this as soon as the real composer mounts. */
const FALLBACK_COMPOSER_PX = 64;

/** `floatingPx`: the waiting card the composer floats over the transcript
 * (the strip's own height, src/components/Composer.tsx-parts/
 * ComposerWaitingOverlay.tsx). The transcript leaves room for it too, so a
 * card at the bottom of the conversation sits above the strip, readable and
 * answerable, never under it. */
export function transcriptEndPad(composerHeightPx: number, floatingPx = 0): string {
  const height = Number.isFinite(composerHeightPx)
    ? Math.max(0, Math.ceil(composerHeightPx))
    : FALLBACK_COMPOSER_PX;
  const floating = Number.isFinite(floatingPx) ? Math.max(0, Math.ceil(floatingPx)) : 0;
  return floating > 0 ? `calc(${height}px + ${floating}px + ${TRANSCRIPT_GAP})` : `calc(${height}px + ${TRANSCRIPT_GAP})`;
}

/** Pad the transcript so rest-at-bottom leaves one inter-bubble gap of
 * black above the docked composer. Tracks composer resizes (multiline,
 * queued chip, approval takeover). */
export function useComposerDockPad(ref: RefObject<HTMLElement | null>, mount?: unknown) {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => setHeight(el.getBoundingClientRect().height);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
    // `mount`: the caller moved the dock to another element (ChatView's
    // stage composer on an open page and back); observe the new one.
  }, [ref, mount]);
  const measured = height > 0 ? height : FALLBACK_COMPOSER_PX;
  return { pad: transcriptEndPad(measured), height: measured };
}

/** Pixel height of an optional overlay. Zero while `active` is false, so a
 * card that is not part of the composer dock can still clear other overlays
 * without changing the transcript pad. */
export function useMeasuredHeight(ref: RefObject<HTMLElement | null>, active: boolean): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = active ? ref.current : null;
    if (!el) {
      setHeight((current) => (current === 0 ? current : 0));
      return;
    }
    const apply = () => {
      const next = Math.ceil(el.getBoundingClientRect().height);
      setHeight((current) => (current === next ? current : next));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, active]);
  return height;
}
