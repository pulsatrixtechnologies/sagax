// One mode of an open page at a time, held beside the viewer so that file
// stays under its line pin (D-20261210-029). Entering holds the scroll and
// the selection. Leaving puts them back. Escape leaves a text field of the
// mode first, then the action row, then the mode, then the page. A key
// inside the preview never reaches this window: the frame posts mode exit,
// kept only when it comes from the active preview. Full screen can also
// end from the OS: that path drops the mode only after it was really on,
// and it does not clear the viewer's sent flag.
import { useCallback, useEffect, useRef, type RefObject } from "react";

import { pagePlace, rememberPagePlace } from "@/lib/open-page";
import { pageSelectionRequest } from "../../../shared/page-selection";
import { pageHandlesEscape } from "../PageHeader";
import {
  enterPageMode,
  isPageModeField,
  pageModeFullscreen,
  pageScrollCommand,
  stepPageMode,
  type PageMode,
  type PageReadingPlace,
} from "../page-toolbar-mode";

export function usePageToolbarMode({
  pageId,
  mode,
  setMode,
  actionsOpen,
  setActionsOpen,
  selectionRef,
  innerFrame,
  fullscreen,
  setFullscreen,
  rootRef,
  onClose,
  onApplied,
  onLeft,
}: {
  pageId: string;
  mode: PageMode | null;
  setMode(mode: PageMode | null): void;
  actionsOpen: boolean;
  setActionsOpen(open: boolean): void;
  selectionRef: RefObject<PageReadingPlace["selection"]>;
  innerFrame(): Window | null;
  fullscreen: boolean;
  setFullscreen(on: boolean): void;
  rootRef: { readonly current: HTMLElement | null };
  onClose(): void;
  /** After a mode is asked for: the viewer's sent flag and its notes. */
  onApplied(next: PageMode): void;
  /** After Done or Escape leaves the mode. Not when the OS ends full screen. */
  onLeft(): void;
}): { applyMode(next: PageMode): void; leaveMode(): void; restoreFramePlace(): void } {
  const placeRef = useRef<PageReadingPlace | null>(null);
  const sawFullscreen = useRef(false);
  const pendingPlace = useRef<{ pageId: string; place: PageReadingPlace } | null>(null);
  const onAppliedRef = useRef(onApplied);
  onAppliedRef.current = onApplied;
  const onLeftRef = useRef(onLeft);
  onLeftRef.current = onLeft;

  const livePlace = useCallback((): PageReadingPlace => ({ y: pagePlace(pageId), selection: selectionRef.current }), [pageId, selectionRef]);
  const postPlace = useCallback((frame: Window, place: PageReadingPlace) => {
    const scroll = pageScrollCommand(place.y);
    if (scroll) frame.postMessage(scroll, "*");
    frame.postMessage(pageSelectionRequest(place.selection), "*");
  }, []);

  const restorePlace = useCallback((place: PageReadingPlace, reloadsPreview = false) => {
    rememberPagePlace(pageId, place.y);
    selectionRef.current = place.selection;
    const frame = innerFrame();
    if (reloadsPreview || pendingPlace.current?.pageId === pageId || !frame) {
      pendingPlace.current = { pageId, place };
    } else {
      postPlace(frame, place);
    }
  }, [innerFrame, pageId, postPlace, selectionRef]);

  const restoreFramePlace = useCallback(() => {
    const pending = pendingPlace.current;
    const frame = innerFrame();
    if (!pending || !frame) return;
    pendingPlace.current = null;
    if (pending.pageId === pageId) postPlace(frame, pending.place);
  }, [innerFrame, pageId, postPlace]);

  // One mode at a time. Entering holds the place; leaving puts it back.
  const commitMode = useCallback((next: PageMode | null) => {
    const step = stepPageMode(mode, next, placeRef.current, livePlace());
    // Crossing the annotation mode changes the preview URL.
    if (step.restore) restorePlace(step.restore, (mode === "annotate") !== (step.mode === "annotate"));
    placeRef.current = step.held;
    setMode(step.mode);
    const want = pageModeFullscreen(step.mode);
    if (want !== fullscreen) setFullscreen(want);
  }, [mode, fullscreen, livePlace, restorePlace, setFullscreen, setMode]);

  const applyMode = useCallback((next: PageMode) => {
    setActionsOpen(false);
    commitMode(enterPageMode(mode, next));
    onAppliedRef.current(next);
  }, [commitMode, mode, setActionsOpen]);

  const leaveMode = useCallback(() => {
    commitMode(null);
    onLeftRef.current();
  }, [commitMode]);

  // Full screen can end from the OS. Drop the mode only after it was really on,
  // so asking for it does not clear itself before the window has entered.
  useEffect(() => {
    if (fullscreen) { sawFullscreen.current = true; return; }
    if (!sawFullscreen.current || (mode !== "fullscreen" && mode !== "present")) return;
    sawFullscreen.current = false;
    const step = stepPageMode(mode, null, placeRef.current, livePlace());
    if (step.restore) restorePlace(step.restore);
    placeRef.current = step.held;
    setMode(null);
  }, [fullscreen, mode, livePlace, restorePlace, setMode]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (rootRef.current?.closest("[inert]")) return;
      if (isPageModeField(event.target)) {
        if (event.target instanceof HTMLElement) event.target.blur();
        event.preventDefault();
        return;
      }
      if (actionsOpen) { setActionsOpen(false); event.preventDefault(); return; }
      if (mode) { leaveMode(); event.preventDefault(); return; }
      if (fullscreen || !pageHandlesEscape(event)) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, fullscreen, mode, actionsOpen, leaveMode, rootRef, setActionsOpen]);

  return { applyMode, leaveMode, restoreFramePlace };
}
