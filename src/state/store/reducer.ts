// Root client-store reducer: domain slices plus the panelOwner cleanup.
import type { Action, AppState } from "./model";
import { bumpThreadUpdatedAt } from "./model";
import { reconcileClosedChoice } from "./choice-continuing";
import { reduceHydrate } from "./reduce-hydrate";
import { reduceViews } from "./reduce-views";
import { followToolsPageView, reduceProfile } from "./reduce-profile";
import { reduceRoutines } from "./reduce-routines";
import { reduceGroups } from "./reduce-groups";
import { reduceConfig } from "./reduce-config";
import { reduceBots } from "./reduce-bots";
import { reduceMessages, syncSkillReceipt } from "./reduce-messages";
import { reduceUi } from "./reduce-ui";
import { reduceTasks } from "./reduce-tasks";

export type ReduceFn = (state: AppState, action: Action) => AppState;

function reduce(state: AppState, action: Action): AppState {
  // A task can be off screen while its linked approval is visible.
  // Deliver its receipt before buffering the task's own transcript frame.
  if (action.type === "messagePatched" || action.type === "cardSettled") {
    const card = action.type === "messagePatched" ? action.message.card : action.patch;
    if (card?.answered && (card.skillRequest?.batch?.length ?? 0) > 1) {
      state = syncSkillReceipt(state, card);
    }
  }
  if (action.type === "messageAdded" || action.type === "messagePatched" || action.type === "messageRemoved" || action.type === "threadActive" || action.type === "optimisticMessageRemoved") {
    const owner = state.bots.find((bot) => (bot.threadId !== action.threadId || bot.awaitingThreadSnapshot) && bot.tasks?.some((task) => task.threadId === action.threadId));
    if (owner) {
      // ponytail: a bounded race buffer, not a second transcript store. The
      // server supplies complete history whenever this thread is reopened.
      const frames = [...(state.backgroundThreadEvents[action.threadId] ?? []), action].slice(-256);
      const buffered = { ...state, backgroundThreadEvents: { ...state.backgroundThreadEvents, [action.threadId]: frames } };
      return action.type === "messageAdded"
        ? bumpThreadUpdatedAt(buffered, action.threadId, action.message.at)
        : buffered;
    }
  }
  const fold: ReduceFn = (s, a) => reducer(s, a);
  return (
    reduceHydrate(state, action, fold) ??
    reduceProfile(state, action, fold) ??
    reduceViews(state, action, fold) ??
    reduceRoutines(state, action, fold) ??
    reduceGroups(state, action, fold) ??
    reduceConfig(state, action, fold) ??
    reduceBots(state, action, fold) ??
    reduceMessages(state, action, fold) ??
    reduceUi(state, action, fold) ??
    reduceTasks(state, action, fold) ??
    state
  );
}

export function reducer(state: AppState, action: Action): AppState {
  let next = reduce(state, action);
  if (action.type === "dismissCard" && !action.groupId) {
    const threadId = state.bots.find(bot => bot.id === action.botId)?.threadId;
    if (threadId) next = reconcileClosedChoice(state, next, threadId);
  } else if (action.type === "cardSettled" || action.type === "messagePatched" || action.type === "messageRemoved") {
    next = reconcileClosedChoice(state, next, action.threadId);
  }
  // My profile (#6129): a Tools page opened by its own action names the view it opened.
  next = followToolsPageView(state, next, action, reduce);
  // The bot profile page fills the main panel (#2136): navigating anywhere
  // else from the sidebar (another bot, the chat, a view, memory, plugins)
  // leaves it.
  if (state.personaEditor && next.personaEditor === state.personaEditor && leavesProfile(state, next, action)) {
    // Closing the page lands on its bot's chat: the right panel comes back
    // as it was (#2271). Any other destination keeps the panel it set.
    const back = action.type === "select" && action.id === state.personaEditor.botId ? state.personaEditor.panel : undefined;
    next = { ...next, ...back, personaEditor: null };
  }
  // #4420, #4470: Connect apps open while the profile page is open is a
  // window over that page; the page closing (X, Escape, another bot) closes it too,
  // unless this action opened Connect apps elsewhere.
  if (state.personaEditor && state.pluginsOpen && !next.personaEditor && next.pluginsOpen && action.type !== "togglePlugins") {
    next = { ...next, pluginsOpen: false, pluginsBotId: null, pluginsPage: null, pluginsFocusApps: null, activeView: next.activeView === "apps" ? "chat" : next.activeView };
  }
  // A section's panel lasts as long as the panel: closed, it is gone.
  return next.panelOwner && !next.settingsOpen && !next.computerOpen ? { ...next, panelOwner: null } : next;
}

function leavesProfile(state: AppState, next: AppState, action: Action): boolean {
  return (
    action.type === "select" ||
    action.type === "showChat" ||
    next.activeView !== state.activeView ||
    next.selectedId !== state.selectedId ||
    (next.memoryManagerOpen && !state.memoryManagerOpen) ||
    // #4420, #4470: Connect apps opened from the profile page opens over it
    (next.pluginsOpen && !state.pluginsOpen && !(action.type === "togglePlugins" && action.inProfile))
  );
}
