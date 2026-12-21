import { useCallback, useEffect, useRef } from "react";
import { botPillActions } from "@/components/BotHeaderPill";
import { openBotSearch } from "@/lib/command-palette-open";
import { COMPOSER_INPUT_SELECTOR } from "@/lib/composer-focus";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { currentCall } from "@/lib/call";
import { activeChords, isDuetCall, grokChordFor, isOwnSwitchBotChord, type LayoutChord } from "@/lib/layout-chords";
import { navigate } from "@/lib/view-transitions";
import { NO_VISITS, stepVisit, visit } from "@/lib/visit-history";
import { useStoreDispatch, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import { useDotsChords } from "./useDotsChords";

/** A window over the conversation holds the keyboard: the chords that act
 * on the conversation under it wait until it closes. */
const MODAL = "dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]";

/** Press the main conversation's Send, as a click on it does; false when
 * it has nothing to send. */
function sendFromAnywhere(doc: Document = document): boolean {
  const boxes = Array.from(doc.querySelectorAll<HTMLTextAreaElement>(COMPOSER_INPUT_SELECTOR));
  const box = boxes.find((input) => !input.closest("[data-side-chat]")) ?? boxes[0];
  const send = box?.closest('[data-tour="composer"]')?.querySelector<HTMLButtonElement>("[data-composer-send]:not([disabled])");
  if (!send) return false;
  send.click();
  return true;
}

/** The app-wide chords of a layout whose `chords` slot is not Sagax's own
 * (src/lib/layout-chords.ts, #8697). Returns the handler the shell's key
 * listener calls first: true when the key press is this list's, so the
 * shell's own chords leave it alone. In Sagax's own layout it is always
 * false and nothing changes. */
export function useLayoutChords({ stepBot, setDrawerOpen }: {
  stepBot: (delta: -1 | 1) => boolean;
  setDrawerOpen: (open: boolean) => void;
}): (event: KeyboardEvent) => boolean {
  const chords = useInterfaceLayout().chords;
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const selectedId = useStoreSelector((current) => current.selectedId);
  // the conversations visited in this window, for back and forward
  const visits = useRef(NO_VISITS);
  useEffect(() => {
    visits.current = visit(visits.current, selectedId);
  }, [selectedId]);

  // Do not rerender the shell on every message just to enable an arrow.
  const bots = useStoreSelector((current) => chords === "grok" ? current.bots : null,
    (a, b) => a === b || Boolean(a && b && a.length === b.length && a.every((bot, i) => bot.id === b[i]?.id && bot.hidden === b[i]?.hidden)));
  const groups = useStoreSelector((current) => chords === "grok" ? current.groups : null,
    (a, b) => a === b || Boolean(a && b && a.length === b.length && a.every((group, i) => group.id === b[i]?.id)));
  const destination = useCallback((delta: -1 | 1) => {
    const current = getState();
    return stepVisit(visits.current, delta, (id) =>
      current.bots.some((bot) => bot.id === id && !bot.hidden) || current.groups.some((group) => group.id === id));
  }, [getState]);

  const move = useCallback((delta: -1 | 1) => {
    const step = destination(delta);
    if (!step) return;
    visits.current = step.history;
    setDrawerOpen(false);
    navigate(() => dispatch({ type: "select", id: step.id }), delta === 1 ? "forward" : "back");
  }, [dispatch, destination, setDrawerOpen]);
  useEffect(() => {
    if (chords !== "grok") return;
    const publish = () => window.dispatchEvent(new CustomEvent("conversation-history", {
      detail: { back: Boolean(destination(-1)), forward: Boolean(destination(1)) },
    }));
    publish();
    window.addEventListener("conversation-history-request", publish);
    const back = () => move(-1);
    const forward = () => move(1);
    window.addEventListener("conversation-back", back);
    window.addEventListener("conversation-forward", forward);
    return () => {
      window.removeEventListener("conversation-history-request", publish);
      window.removeEventListener("conversation-back", back);
      window.removeEventListener("conversation-forward", forward);
    };
  }, [chords, move, destination, selectedId, bots, groups]);

  // the Dots layout's own list (#8717)
  const dotsChord = useDotsChords();

  return useCallback((event: KeyboardEvent): boolean => {
    // A phone preset keeps its Mac shortcut even when the wide layout falls back.
    if (isDuetCall(event) && activeChords() === "duet") {
      if (event.repeat || document.querySelector(MODAL) || currentCall()) return true;
      const call = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-composer-shell] [data-call-target]:not([aria-expanded]):not(:disabled)"))
        .find((button) => button.dataset.callTarget === selectedId && !button.closest("[data-side-chat]"));
      if (!call) return false;
      event.preventDefault();
      call.click();
      return true;
    }
    if (chords === "dots") return dotsChord(event);
    if (chords !== "grok") return false;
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
      if (stepBot(chord === "next-bot" ? 1 : -1)) event.preventDefault();
      return true;
    }
    if (chord === "history-back" || chord === "history-forward") {
      // a window with pages keeps its own back step (src/lib/back-shortcut.ts)
      const current = getState();
      if (modal || current.pluginsOpen || current.botCatalogOpen || current.botWizard) return false;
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
  }, [selectedId, chords, dispatch, getState, stepBot, move, dotsChord]);
}
