// Two fingers on the pad over the floating mascot carry it, as a drag does
// (#11701). The scroll keeps going to this window while the character leaves
// the pointer behind, so the window stays clickable until the fingers are off.
import { useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import type { MascotInput } from "./behavior";
import type { FloatingMover } from "./floating-view-types";
import { SCROLL_END_MS, scrollMove } from "./hover-controls";
import type { DragState } from "./use-mascot-life";

/** The id a scroll carries the character under (a pointer's is never negative here). */
export const SCROLL_ID = -1;
const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

interface MascotScroll {
  stageRef: RefObject<HTMLDivElement | null>;
  drag: MutableRefObject<DragState | null>;
  hovering: MutableRefObject<boolean>;
  overOwl: (event: { clientX: number; clientY: number }) => boolean;
  mover: FloatingMover;
  dispatch: (input: MascotInput) => void;
  interactive?: (on: boolean) => void;
}

/** Carries the character with a scroll that starts over it; returns what puts it down at once (a press). */
export function useMascotScroll({ stageRef, drag, hovering, overOwl, mover, dispatch, interactive }: MascotScroll): () => void {
  const ending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const end = () => {
    clearTimeout(ending.current);
    if (drag.current?.id !== SCROLL_ID) return;
    drag.current = null;
    mover.moved();
    dispatch({ type: "drag", now: now(), on: false });
    if (!hovering.current) interactive?.(false);
  };
  const onScroll = (event: WheelEvent) => {
    const carrying = drag.current?.id === SCROLL_ID;
    const move = scrollMove(event);
    if (!move || (drag.current && !carrying)) return;
    if (!carrying) {
      if (!(event.target instanceof Element) || !event.target.closest(".fb-art") || !overOwl(event)) return;
      drag.current = { x: 0, y: 0, moved: true, id: SCROLL_ID };
      interactive?.(true);
      dispatch({ type: "drag", now: now(), on: true });
    }
    event.preventDefault();
    mover.moveBy(move.dx, move.dy);
    clearTimeout(ending.current);
    ending.current = setTimeout(end, SCROLL_END_MS);
  };
  const latest = useRef(onScroll);
  latest.current = onScroll;
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    // not React's: its wheel listener cannot keep the page under the in-app mascot from scrolling too
    const listener = (event: WheelEvent) => latest.current(event);
    stage.addEventListener("wheel", listener, { passive: false });
    return () => {
      stage.removeEventListener("wheel", listener);
      clearTimeout(ending.current);
    };
  }, [stageRef]);
  return end;
}
