import { useCallback, useRef } from "react";
import { currentCall } from "@/lib/call";
import { openPastChatSearch } from "@/lib/command-palette-open";
import { isMacPlatform } from "@/lib/is-mac-platform";
import { DOTS_RENAME_CHAT, dotsChordFor, shortcutGroupsForChords } from "@/lib/layout-chords";
import { chordOfEvent, chordUsedBy, pastChatsChord } from "@/lib/past-chats-chord";
import { MODAL, SIDE_PANEL } from "./layout-chord-modal";
import { DOTS_GO_TO_LINE_EVENT, DOTS_WORK_REVIEW_EVENT } from "@/lib/dots-events";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { useStoreDispatch, useStoreGetter } from "@/state/store-selector";

/** A window over the conversation; the bot panel and the profile card stand beside it. */
const windowOver = () => Array.from(document.querySelectorAll(MODAL)).some((element) => !element.matches(SIDE_PANEL));

/** The app-wide chords of the layout inspired by Dots (src/lib/layout-chords.ts
 * `dotsChordFor`, #8717), for useLayoutChords. True when the key press is
 * this list's: Sagax's own chord on the same keys then stays quiet (search
 * everything, quote the selection, a new group). Each chord does what a
 * control already on screen does: a line of the conversation, the work
 * review, a chat that is not remembered, the open chat's Pin, Archive and
 * Mark as Unread, the bar's Call. The next layout's chord leaves this list
 * behind, so `worn` says whether it is still the layout's: the repeats of
 * that press, still held, are answered here and never reach the next
 * layout's own chord on the same keys. */
export function useDotsChords(): (event: KeyboardEvent, worn: boolean) => boolean {
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const layoutStepHeld = useRef(false);
  return useCallback((event: KeyboardEvent, worn: boolean): boolean => {
    const chord = dotsChordFor(event);
    const step = chord === "next-layout";
    if (step && event.repeat && layoutStepHeld.current) {
      event.preventDefault();
      return true;
    }
    if (step) layoutStepHeld.current = false;
    if (!worn) return false;
    // the chord the person assigned to searching past chats, never one another row uses
    const assigned = pastChatsChord.get();
    if (assigned && !event.defaultPrevented && !event.isComposing && chordOfEvent(event, isMacPlatform()) === assigned
      && !chordUsedBy(assigned, shortcutGroupsForChords("enter", "dots"), isMacPlatform())) {
      if (event.repeat || windowOver()) return true;
      event.preventDefault();
      openPastChatSearch();
      return true;
    }
    if (!chord) return false;
    if (chord === "none") return true;
    // a held key answers once
    if (event.repeat) return true;
    // the work review sheet opens and closes on its chord, itself a window
    // over the conversation (#8717): its chord answers over it alone
    if (chord === "work-review") {
      const sheet = document.querySelector("[data-work-review]");
      if (sheet) {
        event.preventDefault();
        (sheet.querySelector<HTMLElement>("[data-work-review-close]") ?? sheet).dispatchEvent(new MouseEvent("click", { bubbles: true }));
        return true;
      }
      if (document.querySelector(MODAL)) return true;
      if (!document.querySelector("[data-chat-bubbles]")) return true;
      event.preventDefault();
      window.dispatchEvent(new Event(DOTS_WORK_REVIEW_EVENT));
      return true;
    }
    // a window over the conversation: the chord waits, its key already answered elsewhere
    if (chord !== "settings" && (chord === "next-layout" ? windowOver() : document.querySelector(MODAL) !== null)) return true;
    // the desktop app's menu holds Cmd/Ctrl+Comma on every platform (electron/menu.mjs)
    if (chord === "settings" && window.ogb?.onOpenAppSettings) return false;
    // Cmd/Ctrl+L goes to a line: the find bar's own field when the bar is
    // open, else the bar opens on the conversation's lines (#8717)
    if (chord === "go-to-line") {
      const field = document.querySelector<HTMLInputElement>("[data-chat-find] input");
      if (field) {
        event.preventDefault();
        field.focus();
        return true;
      }
      if (!document.querySelector("[data-chat-bubbles]")) return true;
      event.preventDefault();
      window.dispatchEvent(new Event(DOTS_GO_TO_LINE_EVENT));
      return true;
    }
    if (chord === "next-layout") {
      event.preventDefault();
      const ids = INTERFACE_LAYOUT_IDS;
      layoutStepHeld.current = true;
      interfaceLayoutChoice.set(ids[(ids.indexOf(interfaceLayoutChoice.get()) + 1) % ids.length]!);
      return true;
    }
    if (chord === "settings") {
      event.preventDefault();
      dispatch({ type: "toggleAppSettings", open: true });
      return true;
    }
    const current = getState();
    const bot = current.bots.find((entry) => entry.id === current.selectedId);
    // a room: the chord waits
    if (!bot) return true;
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
