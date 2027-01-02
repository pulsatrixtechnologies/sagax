// The places a person visits in this window, for back and forward with
// Cmd/Ctrl+[ and ] (#9858): a conversation (and the thread it shows), a bot's
// profile page, or a page of the main column. Each is one key of the visit
// history (src/lib/visit-history.ts) and opens again the way its own link
// opens it, so a step lands on the key it came from.
import { mainConversation } from "@/lib/main-view";
import type { ProfileTab } from "@/lib/my-profile";
import { isProfilePage, type ProfileViewName } from "@/lib/profile-views";
import { isStreamSegment } from "@/lib/single-stream";
import { openBot, openBotThread, type Action, type AppState, type Bot } from "@/state/store";
import { currentProfileView } from "@/state/store/reduce-profile";
import type { PluginsPage } from "@/state/store/plugins-page";

type Place =
  | { at: "chat"; id: string; thread?: string }
  | { at: "bot-profile"; id: string }
  | { at: "view"; view: ProfileViewName; tab?: ProfileTab; person?: string; note?: string }
  | { at: "apps"; page?: PluginsPage; bot?: string; surface?: AppState["pluginsSurface"] }
  | { at: "projects"; bot?: string; project?: string }
  | { at: "inbox" }
  | { at: "code" }
  | { at: "pages" };

/** The thread a bot's conversation shows, when it is a place of its own: with
 * threads shown, any of them; with one conversation, only a thread that stands
 * outside it (a confidential chat, a project's conversation). */
function botThread(bot: Bot, threads: boolean): string | undefined {
  const shown = bot.switchingTo ?? bot.threadId;
  if (!shown || threads) return shown || undefined;
  const task = bot.tasks?.find((entry) => entry.threadId === shown);
  return task && !isStreamSegment({ ...task, createdAt: task.createdAt ?? 0 }) ? shown : undefined;
}

function chatPlace(state: AppState, id: string, threads: boolean): Place | null {
  const main = mainConversation(state.bots, state.groups, id, state.sidebarHiddenKeys);
  if (main.group) return { at: "chat", id: main.group.id, thread: threads ? main.group.threadId : undefined };
  if (main.bot) return { at: "chat", id: main.bot.id, thread: botThread(main.bot, threads) };
  return null;
}

function placeOf(state: AppState, threads: boolean): Place | null {
  // the bot's profile page fills the main column in place of the chat
  if (state.personaEditor) return { at: "bot-profile", id: state.personaEditor.botId };
  const page = state.activeView;
  if (page === "chat") return chatPlace(state, state.selectedId, threads);
  if (page === "apps") {
    const surface = state.pluginsSurface === "apps" ? undefined : state.pluginsSurface;
    return { at: "apps", page: state.pluginsPage ?? undefined, bot: state.pluginsBotId ?? undefined, surface };
  }
  if (isProfilePage(page)) {
    const view = currentProfileView(state)!;
    return {
      at: "view",
      view,
      tab: view === "profile" ? state.profileView.tab : undefined,
      person: view === "profile" ? state.profileView.personId : undefined,
      note: view === "memory-note" ? state.profileView.noteId : undefined,
    };
  }
  if (page === "projects") return { at: "projects", bot: state.projectsFocus?.botId, project: state.projectsFocus?.projectId };
  if (page === "code" || page === "pages" || page === "inbox") return { at: page };
  return null;
}

/** The key of where a state stands; "" when there is nothing to come back to. */
export function placeKey(state: AppState, threads: boolean): string {
  const place = placeOf(state, threads);
  return place ? JSON.stringify(place) : "";
}

function read(key: string): Place | null {
  // an entry of the grok layout's history is a bare conversation id
  return key.startsWith("{") ? (JSON.parse(key) as Place) : null;
}

/** Whether the place still opens: its bot, room or thread is still there. */
export function placeExists(state: AppState, key: string): boolean {
  const place = read(key);
  if (!place) return false;
  if (place.at === "bot-profile") return state.bots.some((bot) => bot.id === place.id);
  if (place.at === "projects") return !place.bot || state.bots.some((bot) => bot.id === place.bot);
  if (place.at !== "chat") return true;
  const owner = state.groups.find((group) => group.id === place.id)
    ?? state.bots.find((bot) => bot.id === place.id && !bot.hidden);
  if (!owner) return false;
  return !place.thread || owner.threadId === place.thread
    || Boolean(owner.tasks?.some((task) => task.threadId === place.thread));
}

/** What a conversation shows until a step's thread arrives: a room, and a bot
 * not selected yet, still hold the thread they were on. "" when nothing is on
 * its way. */
export function placeBeforeThread(state: AppState, key: string, threads: boolean): string {
  const place = read(key);
  if (place?.at !== "chat" || !place.thread) return "";
  const before = chatPlace(state, place.id, threads);
  const now = before ? JSON.stringify(before) : "";
  return now === key ? "" : now;
}

export function openPlace(dispatch: (action: Action) => void, state: AppState, key: string, threads: boolean): void {
  const place = read(key);
  if (!place) return;
  switch (place.at) {
    case "bot-profile":
      dispatch({ type: "openPersonaEditor", botId: place.id });
      return;
    case "view":
      dispatch({ type: "showProfile", view: place.view, tab: place.tab, personId: place.person, noteId: place.note });
      return;
    case "apps":
      dispatch({ type: "togglePlugins", open: true, page: place.page, botId: place.bot ?? null, surface: place.surface ?? "apps" });
      return;
    case "projects":
      dispatch({ type: "showProjects", botId: place.bot, projectId: place.project });
      return;
    case "inbox":
      dispatch({ type: "showInbox" });
      return;
    case "code":
      dispatch({ type: "showCode" });
      return;
    case "pages":
      dispatch({ type: "showPublishedPages" });
      return;
  }
  const group = state.groups.find((candidate) => candidate.id === place.id);
  if (group) {
    dispatch({ type: "select", id: group.id });
    if (place.thread && place.thread !== group.threadId) dispatch({ type: "switchGroupTask", groupId: group.id, threadId: place.thread });
    return;
  }
  const bot = state.bots.find((candidate) => candidate.id === place.id);
  if (!bot) return;
  if (!place.thread) openBot(dispatch, bot, threads, { landing: false });
  else if (place.thread === (bot.switchingTo ?? bot.threadId)) dispatch({ type: "select", id: bot.id });
  else openBotThread(dispatch, bot, place.thread, threads);
}

type PageKey = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

let windowBack: ((event: PageKey) => boolean) | null = null;

/** The window's history registers its back step for the pages; returns the
 * undo. */
export function answerPageBack(handler: (event: PageKey) => boolean): () => void {
  windowBack = handler;
  return () => {
    if (windowBack === handler) windowBack = null;
  };
}

/** For a page with its own Cmd/Ctrl+[ step to its parent: true when the
 * window's history took the key, because there is a place to go back to. A
 * step inside the page (an open detail, a menu) stays the page's and is asked
 * first. */
export function historyTakesBack(event: PageKey): boolean {
  return windowBack?.(event) ?? false;
}
