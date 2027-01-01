import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import type { Message } from "@/state/store";
import { composerShouldRefocus, replyTargetTakesFocus } from "@/lib/composer-attachments";
import { DESKTOP_WINDOW_FOCUS_EVENT, focusComposerAutomatically } from "@/lib/composer-focus";
import { refreshComposerChrome } from "./composer-chrome";
import type { ComposerModelMenuControl } from "../ModelPicker";

export function useComposerFocus({
  draftId,
  focusOnOpen,
  replyTo,
}: {
  draftId: string;
  focusOnOpen: boolean;
  replyTo?: Message | null;
}) {
  const [dismissedAt, setDismissedAt] = useState<number | null>(null); // Esc'd this @
  const [dismissedSlashAt, setDismissedSlashAt] = useState<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const draftIdRef = useRef(draftId);
  draftIdRef.current = draftId;
  // The caret lives on the ref. Writing it into state rendered the shell on
  // every key, including keys that do not move a menu.
  const caretRef = useRef(0);
  const setCaret = useCallback((next: SetStateAction<number>) => {
    caretRef.current = typeof next === "function" ? next(caretRef.current) : next;
    refreshComposerChrome(draftId);
  }, [draftId]);
  /** Returns keyboard focus to the draft, keeping the caret where it was. */
  const refocusInput = useCallback(() => {
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input || input.disabled || !composerShouldRefocus(document.activeElement, input)) return;
      const at = Math.min(caretRef.current, input.value.length);
      // A plain focus() counts as keyboard focus, so after a send the field
      // matches :focus-visible and draws the keyboard ring (#4526).
      input.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
      input.setSelectionRange(at, at);
    });
  }, []);
  const focusOnOpenRef = useRef(focusOnOpen);
  focusOnOpenRef.current = focusOnOpen;
  const frameRef = useRef<number | null>(null);
  const queueFocus = useCallback((fromWindow: boolean) => {
    if (frameRef.current !== null) {
      if (fromWindow) return;
      cancelAnimationFrame(frameRef.current);
    }
    // Tab can bring the window back into focus just before the browser
    // lands on the first sidebar control. Keep that new destination.
    const previous = fromWindow ? document.activeElement : null;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      if (fromWindow && document.activeElement !== previous) return;
      const input = inputRef.current;
      if (input) focusComposerAutomatically(input, fromWindow);
    });
  }, []);
  useEffect(() => {
    if (focusOnOpenRef.current) queueFocus(false);
    const onWindowFocus = () => queueFocus(true);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener(DESKTOP_WINDOW_FOCUS_EVENT, onWindowFocus);
    return () => {
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener(DESKTOP_WINDOW_FOCUS_EVENT, onWindowFocus);
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [draftId, queueFocus]);

  // A restored reply belongs to the open effect. A new reply target shares
  // the same focus path so the person can type as soon as they choose Reply.
  const replyToId = replyTo?.id ?? null;
  const focusedReplyRef = useRef({ draftId, replyToId });
  useEffect(() => {
    const previous = focusedReplyRef.current;
    focusedReplyRef.current = { draftId, replyToId };
    if (previous.draftId === draftId && replyTargetTakesFocus(previous.replyToId, replyToId)) queueFocus(false);
  }, [draftId, queueFocus, replyToId]);
  const mentionListRef = useRef<HTMLDivElement>(null);
  const commandListRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // A headless model picker stays mounted here: the desktop mascot's model
  // chip opens it (the + menu has no Model row, as in the reference design).
  const modelMenu = useRef<ComposerModelMenuControl | null>(null);
  const composerRowRef = useRef<HTMLDivElement>(null);

  return {
    caret: caretRef.current, setCaret,
    dismissedAt, setDismissedAt,
    dismissedSlashAt, setDismissedSlashAt,
    inputRef, draftIdRef, caretRef, refocusInput,
    mentionListRef, commandListRef, fileInput, modelMenu, composerRowRef,
  };
}
