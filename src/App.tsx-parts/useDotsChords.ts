import { useCallback } from "react";
import { currentCall } from "@/lib/call";
import { DOTS_RENAME_CHAT, dotsChordFor } from "@/lib/layout-chords";
import { useStoreDispatch, useStoreGetter } from "@/state/store-selector";

/** The app-wide chords of the layout inspired by Dots (src/lib/layout-chords.ts
 * `dotsChordFor`, #8717), for useLayoutChords. True when the key press is
 * this list's: Sagax's own chord on the same keys then stays quiet (search
 * everything, quote the selection, a new group). Each chord does what a
 * control already on screen does: the browser's address, a chat that is not
 * remembered, the open chat's Pin, Archive and Mark as Unread, the bar's Call. */
export function useDotsChords(): (event: KeyboardEvent) => boolean {
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  return useCallback((event: KeyboardEvent): boolean => {
    const chord = dotsChordFor(event);
    if (!chord) return false;
    if (chord === "none") return true;
    // the desktop app's menu holds Cmd/Ctrl+Comma on every platform (electron/menu.mjs)
    if (chord === "settings" && window.ogb?.onOpenAppSettings) return false;
    if (chord === "browser-address") {
      const address = document.querySelector<HTMLInputElement>("input[data-browser-address]");
      if (!address) return true;
      event.preventDefault();
      address.focus();
      address.select();
      return true;
    }
    // a held key answers once
    if (event.repeat) return true;
    if (chord === "settings") {
      event.preventDefault();
      dispatch({ type: "toggleAppSettings", open: true });
      return true;
    }
    const current = getState();
    const bot = current.bots.find((entry) => entry.id === current.selectedId);
    // a room, or a window over the conversation: the chord waits
    if (!bot || document.querySelector("dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]")) return true;
    event.preventDefault();
    if (chord === "private-chat") dispatch({ type: "newTask", botId: bot.id, confidential: true });
    else if (chord === "mark-unread") dispatch({ type: "markUnread", botId: bot.id });
    else if (chord === "start-voice") {
      if (currentCall() !== bot.id) document.querySelector<HTMLButtonElement>("[data-dots-call] button")?.click();
    } else {
      const task = bot.tasks?.find((entry) => entry.threadId === bot.threadId);
      if (!task) return true;
      if (chord === "rename-chat") {
        window.dispatchEvent(new CustomEvent(DOTS_RENAME_CHAT, { detail: task.threadId }));
        return true;
      }
      const patch = chord === "pin-chat" ? { pinned: task.pinned !== true } : { archivedAt: task.archivedAt === undefined ? Date.now() : null };
      dispatch({ type: "updateTask", botId: bot.id, threadId: task.threadId, patch });
    }
    return true;
  }, [dispatch, getState]);
}
