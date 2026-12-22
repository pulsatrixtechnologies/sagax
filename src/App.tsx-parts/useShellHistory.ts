import { useCallback, useEffect, useRef } from "react";
import { isMacPlatform } from "@/lib/keyboard-shortcuts";
import { isProfilePage, legacyProfileView } from "@/lib/profile-views";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { mainConversation } from "@/lib/main-view";
import { navigate } from "@/lib/view-transitions";
import { openBot, type Action } from "@/state/store";
import { useStoreDispatch, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import type { AppState } from "@/state/store";

/** Back and forward through the conversations and pages visited in this
 * window, with Cmd/Ctrl+[ and ] (#9858): a browser's history over what the
 * person opened. The grok layout already wears its own history (#8697,
 * useLayoutChords) and keeps it. The history lives in the window's memory
 * alone, as the grok layout's does (src/lib/visit-history.ts).
 * Kept apart from useShellNavigation, which is at its size pin. */

/** Where one visit stands: the conversation shown, or a page's name. */
interface Place {
  readonly conversation?: string;
  readonly page?: string;
}

/** The page a state shows: one key per page, null over a conversation.
 * Connect apps names the tab it was on; the profile's frame keeps its view
 * (its own name), so a page still opens the way it opened. */
function pageOf(state: AppState): string | null {
  const page = state.activeView;
  if (page === "chat") return null;
  if (page === "apps") return `apps:${state.pluginsPage ?? "catalog"}`;
  if (isProfilePage(page)) return `view:${legacyProfileView({ ...state, activeView: page })}`;
  return page;
}

/** The conversation a state shows, by the main-view rule, or null. */
function conversationOf(state: AppState): string | null {
  const main = mainConversation(state.bots, state.groups, state.selectedId, state.sidebarHiddenKeys);
  if (main.group) return `group:${main.group.id}`;
  if (main.bot) return `bot:${main.bot.id}`;
  return null;
}

/** Where a state stands: a conversation, or a page over the chat. Null when
 * nothing can be revisited (a conversation not open yet, no page showing).
 * By conversation and page only, as the grok layout's history is
 * (src/lib/visit-history.ts): a thread is revisited through its conversation. */
function placeOf(state: AppState): Place | null {
  const conversation = state.activeView === "chat" ? conversationOf(state) : null;
  if (conversation) return { conversation };
  const page = pageOf(state);
  return page ? { page } : null;
}

function same(a: Place, b: Place): boolean {
  return a.conversation === b.conversation && a.page === b.page;
}

/** The action that opens a page again, or null when it no longer can. */
function openAction(page: string, state: AppState): Action | null {
  const [family, name] = page.split(":");
  // a page outside the profile's frame has its own action, no colon in it
  if (!name) {
    if (page === "code") return { type: "showCode" };
    if (page === "pages") return { type: "showPublishedPages" };
    if (page === "projects") return { type: "showProjects" };
    return null;
  }
  if (family === "view") {
    switch (name) {
      case "code": return { type: "showCode" };
      case "pages": return { type: "showPublishedPages" };
      case "projects": return { type: "showProjects" };
      case "routines": return { type: "showRoutines" };
      case "routines-calendar": return { type: "showRoutines", view: "calendar" };
      case "routines-logs": return { type: "showRoutines", section: "logs" };
      case "routines-webhooks": return { type: "showRoutines", section: "webhooks" };
      case "routine-detail": return state.routinesFocus.routineId || state.routinesFocus.editRoutineId ? { type: "showRoutines", routineId: state.routinesFocus.routineId ?? state.routinesFocus.editRoutineId } : null;
      case "team-map": return { type: "showTeamMap" };
      case "achievements": return state.achievementsFocus.category === "settings" ? { type: "showAchievements", category: "settings" } : { type: "showAchievements" };
      case "profile-edit": return { type: "showAchievements", category: "settings" };
      case "memory": return { type: "toggleMemoryManager", open: true };
      case "memory-map": case "memory-tags": case "memory-quality": case "memory-note": return { type: "toggleMemoryManager", open: true };
      case "remote": case "remote-sessions": return { type: "showRemoteSessions" };
      case "browse-bots": return { type: "showProfile", view: "browse-bots" };
      case "profile": return { type: "showProfile", view: "profile" };
      default: return null;
    }
  }
  if (family === "apps" && state.activeView === "apps") return { type: "togglePlugins", open: true };
  return null;
}

/** Does the place still open? A conversation is still listed and shown; a
 * page still has the action that opens it. */
function openable(state: AppState, place: Place): boolean {
  if (place.page) return openAction(place.page, state) !== null;
  const [kind, id] = (place.conversation ?? "").split(":");
  if (kind === "group") return state.groups.some((group) => group.id === id);
  return state.bots.some((bot) => bot.id === id && !bot.hidden);
}

/** Open the place again, the way its own link opens it. */
function openPlace(dispatch: (action: Action) => void, state: AppState, place: Place): void {
  if (place.page) {
    const action = openAction(place.page, state);
    if (action) dispatch(action);
    return;
  }
  const [kind, id] = (place.conversation ?? "").split(":");
  if (kind === "group") {
    dispatch({ type: "select", id });
    return;
  }
  const bot = state.bots.find((candidate) => candidate.id === id && !candidate.hidden);
  if (bot) openBot(dispatch, bot, true);
}

const MAX_PLACES = 100;

/** The next entry that is another place and still opens, or null at an end. */
function step(entries: readonly Place[], index: number, delta: -1 | 1, state: AppState): { index: number; place: Place } | null {
  const here = placeOf(state);
  for (let at = index + delta; at >= 0 && at < entries.length; at += delta) {
    const place = entries[at]!;
    if (here && same(here, place)) continue;
    if (!openable(state, place)) continue;
    return { index: at, place };
  }
  return null;
}

/** The shell's history chords. Returns the handler the shell's key listener
 * calls: true when the key press is back or forward, so the shell's own
 * chords leave it alone. */
export function useShellHistory(): (event: KeyboardEvent) => boolean {
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const chords = useInterfaceLayout().chords;
  const selectedId = useStoreSelector((current) => current.selectedId);
  const activeView = useStoreSelector((current) => current.activeView);
  const trail = useRef<{ entries: readonly Place[]; index: number }>({ entries: [], index: -1 });

  useEffect(() => {
    if (chords === "grok") return;
    const place = placeOf(getState());
    if (!place) return;
    const at = trail.current.entries[trail.current.index];
    // the same place again (a step that landed here, a message): nothing
    if (at && same(at, place)) return;
    const entries = [...trail.current.entries.slice(0, trail.current.index + 1), place].slice(-MAX_PLACES);
    trail.current = { entries, index: entries.length - 1 };
    // the history pair at the conversation's head follows this window
    const back = step(trail.current.entries, trail.current.index, -1, getState());
    const forward = step(trail.current.entries, trail.current.index, 1, getState());
    window.dispatchEvent(new CustomEvent("conversation-history", {
      detail: { back: Boolean(back), forward: Boolean(forward) },
    }));
  }, [chords, selectedId, activeView, getState]);

  const move = useCallback((delta: -1 | 1) => {
    const state = getState();
    const at = step(trail.current.entries, trail.current.index, delta, state);
    if (!at) return;
    trail.current = { entries: trail.current.entries, index: at.index };
    // the action reads the state at the time it runs: take it then
    navigate(() => openPlace(dispatch, getState(), at.place), delta === 1 ? "forward" : "back");
  }, [dispatch, getState]);

  useEffect(() => {
    if (chords === "grok") return;
    const back = () => move(-1);
    const forward = () => move(1);
    window.addEventListener("conversation-back", back);
    window.addEventListener("conversation-forward", forward);
    return () => {
      window.removeEventListener("conversation-back", back);
      window.removeEventListener("conversation-forward", forward);
    };
  }, [chords, move]);

  return useCallback((event: KeyboardEvent): boolean => {
    // the grok layout answers the chords through its own list
    if (chords === "grok") return false;
    // the same reading as the grok list's history chord: Cmd on macOS, Ctrl
    // elsewhere, the physical bracket when a modifier or the layout changed
    // what it types
    const mod = isMacPlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (!mod || event.altKey || event.isComposing || event.defaultPrevented) return false;
    const code = event.code === "BracketLeft" || event.code === "BracketRight" ? event.code.slice(3).toLowerCase() : event.key;
    if (code !== "[" && code !== "]") return false;
    // ⌘⇧[ and ⌘⇧] stay the previous and next bot (the sagax list's own)
    if (event.shiftKey) return false;
    // a window over the chat holds the keyboard, as elsewhere: the chord
    // waits until it closes (the grok list's own rule)
    const current = getState();
    if (current.settingsOpen || current.computerOpen || current.inspectorOpen || current.activityOpen ||
      current.appSettingsOpen || current.artifactPanel !== null || current.personaEditor !== null ||
      current.botWizard || current.botCatalogOpen || current.pluginsOpen || current.memoryManagerOpen) return false;
    if (document.querySelector("dialog[open], [role=dialog]")) return false;
    event.preventDefault();
    move(code === "]" ? 1 : -1);
    return true;
  }, [chords, getState, move]);
}