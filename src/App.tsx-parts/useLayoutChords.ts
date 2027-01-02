import { useCallback } from "react";
import { botPillActions } from "@/components/BotHeaderPill";
import { openBotSearch } from "@/lib/command-palette-open";
import { COMPOSER_INPUT_SELECTOR } from "@/lib/composer-focus";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { grokChordFor, isClaudeModelChord, isOwnSwitchBotChord, type LayoutChord } from "@/lib/layout-chords";
import { useStoreDispatch, useStoreGetter } from "@/state/store-selector";
import { useDotsChords } from "./useDotsChords";
import { usePlaceHistory } from "./usePlaceHistory";
import { MODAL, sidewaysChordHeld, windowOver } from "./layout-chord-modal";

/** A window over the conversation holds the keyboard: the chords that act
 * on the conversation under it wait until it closes. */

/** The main conversation's message box. */
function mainInput(): HTMLTextAreaElement | undefined {
  const boxes = Array.from(document.querySelectorAll<HTMLTextAreaElement>(COMPOSER_INPUT_SELECTOR));
  return boxes.find((input) => !input.closest("[data-side-chat]")) ?? boxes[0];
}

/** Press the main conversation's model chip, as a click on it does. */
function pressModelChip(): void {
  mainInput()?.closest("[data-composer-shell]")?.querySelector<HTMLButtonElement>("button[data-tour=model]:not(:disabled)")?.click();
}

/** Press the main conversation's Send, as a click on it does; false when
 * it has nothing to send. */
function sendFromAnywhere(): boolean {
  const send = mainInput()?.closest('[data-tour="composer"]')?.querySelector<HTMLButtonElement>("[data-composer-send]:not([disabled])");
  if (!send) return false;
  send.click();
  return true;
}

/** The app-wide chords of a layout whose `chords` slot is not Sagax's own
 * (src/lib/layout-chords.ts, #8697), and back and forward in every layout.
 * Returns the handler the shell's key listener calls first: true when the key
 * press is this list's, so the shell's own chords leave it alone. In Sagax's
 * own layout only Cmd/Ctrl+[ and ] are answered here. */
export function useLayoutChords({ stepBot, setDrawerOpen }: {
  stepBot: (delta: -1 | 1) => boolean;
  setDrawerOpen: (open: boolean) => void;
}): (event: KeyboardEvent) => boolean {
  const { chords, left } = useInterfaceLayout();
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  // back and forward (#8697, #9858): one history for every layout
  const { move, answer: historyChord, underWindow } = usePlaceHistory({ chords, arrows: chords === "grok" || left === "places", setDrawerOpen });

  // the Dots layout's own list (#8717)
  const dotsChord = useDotsChords();

  return useCallback((event: KeyboardEvent): boolean => {
    if (dotsChord(event, chords === "dots")) return true;
    if (chords === "claude" && isClaudeModelChord(event)) {
      event.preventDefault();
      // a window over the conversation holds the keyboard; a held key answers once
      if (!event.repeat && !windowOver()) pressModelChip();
      return true;
    }
    if (chords !== "grok") return historyChord(event);
    // ⌘⇧[ and ⌘⇧] are not in this list: nothing answers them here
    if (isOwnSwitchBotChord(event)) return true;
    const chord: LayoutChord | null = grokChordFor(event);
    if (!chord) return false;
    if (chord === "search-bots") {
      event.preventDefault();
      openBotSearch();
      return true;
    }
    const modal = document.querySelector(MODAL) !== null;
    if (chord === "previous-bot" || chord === "next-bot") {
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && sidewaysChordHeld(event.target)) return false;
      if (stepBot(chord === "next-bot" ? 1 : -1)) event.preventDefault();
      return true;
    }
    if (chord === "history-back" || chord === "history-forward") {
      // a window with pages keeps its own back step (src/lib/back-shortcut.ts);
      // the key it leaves is consumed after it (usePlaceHistory)
      if (underWindow()) return false;
      const delta = chord === "history-forward" ? 1 : -1;
      event.preventDefault();
      move(delta);
      return true;
    }
    // the desktop app's menu holds Cmd/Ctrl+Comma on every platform (electron/menu.mjs)
    if (chord === "settings" && window.ogb?.onOpenAppSettings) return false;
    // a held key answers once
    if (event.repeat) return true;
    if (chord === "send") {
      // the message box sends its own (useComposerKeyDown); a field of a
      // window over the conversation keeps the chord
      if (modal) return false;
      if (sendFromAnywhere()) event.preventDefault();
      return true;
    }
    event.preventDefault();
    const current = getState();
    if (chord === "settings") dispatch({ type: "toggleAppSettings", open: true });
    else if (chord === "connect-apps") dispatch({ type: "togglePlugins", open: !current.pluginsOpen });
    else if (current.panelOwner) dispatch({ type: "toggleSettings", open: true, owner: null });
    else for (const action of botPillActions((current.settingsOpen || current.computerOpen) && !current.panelOwner)) dispatch(action);
    return true;
  }, [chords, dispatch, getState, stepBot, move, historyChord, underWindow, dotsChord]);
}
