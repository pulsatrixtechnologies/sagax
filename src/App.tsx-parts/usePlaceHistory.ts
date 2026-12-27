import { useCallback, useEffect, useRef } from "react";
import { historyStepFor } from "@/lib/layout-chords";
import { answerPageBack, openPlace, placeBeforeThread, placeExists, placeKey } from "@/lib/place-history";
import { useShowThreads } from "@/lib/thread-preferences";
import { navigate } from "@/lib/view-transitions";
import { NO_VISITS, stepVisit, visit } from "@/lib/visit-history";
import { useStoreDispatch, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import type { AppState } from "@/state/store";
import { MODAL, SIDE_PANEL } from "./layout-chord-modal";

/** Connect apps, a place though it is drawn as a dialog. */
const CONNECT_APPS = '[data-tour="apps-panel"]';

/** The side panels that stand beside the page. A dialog inside one of them
 * is a page of that panel, not a window over the chat. */
const PANEL_ROOT = ".app-docked-panel, [data-dots-profile-card]";

/** The name and label fields save when they lose focus, the way a click on
 * another conversation does. A history step leaves them the same way. */
function commitInlineEdit(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.matches("[data-inline-edit=input]")) active.blur();
}

/** A window over the page holds the keyboard: back and forward wait until it
 * closes. A side panel does not, nor a page pushed inside it, unless that
 * page still has text the person has not saved. */
function coversThePage(element: Element): boolean {
  if (element.matches(`${CONNECT_APPS}, ${SIDE_PANEL}`)) return false;
  const panel = element.closest(PANEL_ROOT);
  const insidePanel = panel !== null && panel !== element;
  if (!insidePanel || element.getAttribute("aria-modal") === "true" || element.getAttribute("role") === "alertdialog") return true;
  // Leaving would drop the routine draft. The keys wait until it is saved or discarded.
  return element.matches("[data-routine-editor-presentation]") && element.querySelector("[data-editor-dirty]") !== null;
}

function windowHolds(state: AppState): boolean {
  return state.appSettingsOpen || state.botCatalogOpen || Boolean(state.botWizard) ||
    (state.pluginsOpen && state.activeView !== "apps") ||
    Array.from(document.querySelectorAll(MODAL)).some(coversThePage);
}

/** Back and forward under a window over the page: the window may have a step of
 * its own for the key (a bot's page in Browse Bots). When nothing answered, the
 * key is consumed all the same, or the web version would go back in the
 * browser's own history behind the window (#10559). Each press puts the
 * listener after every other one of the window's, so it is asked last. A native
 * dialog (Keyboard shortcuts) may stop the key on its way up and has no step of
 * its own: it is consumed there. */
function useConsumedUnderWindow(holds: () => boolean): void {
  useEffect(() => {
    const consume = (event: KeyboardEvent) => event.preventDefault();
    let asked: EventTarget = window;
    const arm = (event: KeyboardEvent) => {
      asked.removeEventListener("keydown", consume as EventListener);
      if (!historyStepFor(event) || !holds()) return;
      asked = (event.target instanceof Element && event.target.closest("dialog[open]")) || window;
      asked.addEventListener("keydown", consume as EventListener);
    };
    window.addEventListener("keydown", arm, true);
    return () => {
      window.removeEventListener("keydown", arm, true);
      asked.removeEventListener("keydown", consume as EventListener);
    };
  }, [holds]);
}

/** The window's one history, for back and forward, in the window's memory
 * alone (src/lib/visit-history.ts). The grok layout keeps the conversations
 * visited, as before (#8697); every other layout keeps each conversation,
 * thread and page (#9858, src/lib/place-history.ts). */
export function usePlaceHistory({ chords, arrows, setDrawerOpen }: {
  arrows: boolean;
  chords: "sagax" | "grok" | "dots";
  setDrawerOpen: (open: boolean) => void;
}): {
  /** One step, for the grok layout, which reads its chords in its own list. */
  move: (delta: -1 | 1) => void;
  /** Cmd/Ctrl+[ and ] in every other layout: true when the key press is one. */
  answer: (event: KeyboardEvent) => boolean;
  /** A window over the page holds the keys: they move nothing. */
  underWindow: () => boolean;
} {
  const grok = chords === "grok";
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const threads = useShowThreads();
  const here = useStoreSelector((current) => grok ? current.selectedId : placeKey(current, threads));
  const visits = useRef(NO_VISITS);
  // a step's thread still on its way: what its conversation shows until then
  const beforeThread = useRef("");
  useEffect(() => {
    if (here && here === beforeThread.current) return;
    beforeThread.current = "";
    visits.current = visit(visits.current, here);
  }, [here]);

  // Do not rerender the shell on every message just to enable an arrow.
  const bots = useStoreSelector((current) => arrows ? current.bots : null,
    (a, b) => a === b || Boolean(a && b && a.length === b.length && a.every((bot, i) => bot.id === b[i]?.id && bot.hidden === b[i]?.hidden)));
  const groups = useStoreSelector((current) => arrows ? current.groups : null,
    (a, b) => a === b || Boolean(a && b && a.length === b.length && a.every((group, i) => group.id === b[i]?.id)));
  const destination = useCallback((delta: -1 | 1) => {
    const current = getState();
    return stepVisit(visits.current, delta, (id) => grok
      ? current.bots.some((bot) => bot.id === id && !bot.hidden) || current.groups.some((group) => group.id === id)
      : placeExists(current, id));
  }, [getState, grok]);

  const move = useCallback((delta: -1 | 1) => {
    commitInlineEdit();
    const step = destination(delta);
    if (!step) return;
    visits.current = step.history;
    beforeThread.current = grok ? "" : placeBeforeThread(getState(), step.id, threads);
    setDrawerOpen(false);
    navigate(() => {
      if (grok) dispatch({ type: "select", id: step.id });
      // the action reads the state at the time it runs: take it then
      else openPlace(dispatch, getState(), step.id, threads);
    }, delta === 1 ? "forward" : "back");
  }, [dispatch, getState, destination, setDrawerOpen, grok, threads]);

  // The desktop header and Places sidebar share the active layout’s history.
  useEffect(() => {
    if (!arrows) return;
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
  }, [arrows, move, destination, here, bots, groups]);

  // a page's own Cmd/Ctrl+[ gives way to the history (src/lib/place-history.ts)
  useEffect(() => {
    if (grok) return;
    return answerPageBack((event) => {
      if (historyStepFor(event) !== -1 || windowHolds(getState()) || !destination(-1)) return false;
      move(-1);
      return true;
    });
  }, [grok, getState, destination, move]);

  const underWindow = useCallback(() => {
    const current = getState();
    // in the grok layout Connect apps is no place of the history, and a side
    // panel holds the keys too: windows
    return windowHolds(current) || (grok && (current.pluginsOpen || document.querySelector(MODAL) !== null));
  }, [getState, grok]);
  useConsumedUnderWindow(underWindow);

  const answer = useCallback((event: KeyboardEvent): boolean => {
    const delta = historyStepFor(event);
    if (!delta || windowHolds(getState())) return false;
    // Connect apps takes back itself: its own pages first, then the history
    if (delta === -1 && document.querySelector(CONNECT_APPS)) return false;
    // answered at an end too: the web's own history must not take over
    event.preventDefault();
    move(delta);
    return true;
  }, [getState, move]);

  return { move, answer, underWindow };
}
