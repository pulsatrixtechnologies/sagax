// Domain slice of the client store reduce(messages).
// Returns the next state when it handles the action, otherwise undefined.
import { choiceContinuing, choiceWaitingAgain, refreshWaitingCard } from "./choice-continuing";
import type {Action, AppState, Bot} from "./model";
import {bumpThreadUpdatedAt, optimisticMessageId, rewindThreadUpdatedAt, updateBot, withMascotMotion, type Message} from "./model";

export type ReduceFn = (state: AppState, action: Action) => AppState;

// A mirror has a different outer request id. Keep its routing fields intact
// and match the original thread and request together across loaded views.
export function syncSkillReceipt(state: AppState, patch: Partial<NonNullable<Message["card"]>>): AppState {
  const { skillRequest, title, subtitle, answered, dismissed } = patch;
  if (!skillRequest) return state;
  const sync = <T extends { threadId: string; messages: Message[] }>(view: T): T => {
    let changed = false;
    const messages = view.messages.map(message => {
      const card = message.card;
      if (!card) return message;
      const origin = card.approvalOrigin;
      if ((origin?.threadId ?? card.skillRequest?.threadId ?? view.threadId) !== skillRequest.threadId ||
          (origin?.requestId ?? card.requestId) !== skillRequest.requestId) return message;
      changed = true;
      return { ...message, card: { ...card, title: title ?? card.title, subtitle: subtitle ?? card.subtitle,
        answered, dismissed, skillRequest } };
    });
    return changed ? { ...view, messages } : view;
  };
  return { ...state, bots: state.bots.map(sync), groups: state.groups.map(sync) };
}

export function reduceMessages(state: AppState, action: Action, _reduce: ReduceFn): AppState | undefined {
  switch (action.type) {
    case "messageAdded": {
      const bot = state.bots.find((b) => b.threadId === action.threadId);
      if (!bot) {
        // room thread — plain linear append, no branching/mascot machinery.
        // A message for a channel task that is not the one on screen still
        // moves that row; it must not be appended to the visible transcript.
        const group = state.groups.find((g) => g.threadId === action.threadId || g.tasks?.some((task) => task.threadId === action.threadId));
        if (!group) return state;
        if (group.threadId === action.threadId && group.messages.some((m) => m.id === action.message.id)) return state;
        const stamped = bumpThreadUpdatedAt(state, action.threadId, action.message.at);
        if (group.threadId !== action.threadId) return stamped;
        const optimisticIndex = action.message.sendId
          ? group.messages.findIndex(
              (message) => message.id === optimisticMessageId(action.message.sendId!),
            )
          : -1;
        return {
          ...stamped,
          groups: stamped.groups.map((g) =>
            g.id === group.id
              ? {
                  ...g,
                  messages: optimisticIndex >= 0
                    ? g.messages.map((message, index) =>
                        index === optimisticIndex ? action.message : message
                      )
                    : [...g.messages, action.message],
                }
              : g,
          ),
        };
      }
      // The POST response and the canonical SSE frame may arrive in either
      // order. A repeated message is already folded; moving the active leaf
      // back to it can hide a newer assistant reply that won the race.
      if (bot.messages.some((message) => message.id === action.message.id)) return state;
      const stamped = bumpThreadUpdatedAt(state, action.threadId, action.message.at);
      const optimisticId = action.message.sendId
        ? optimisticMessageId(action.message.sendId)
        : null;
      const optimisticIndex = optimisticId
        ? bot.messages.findIndex((message) => message.id === optimisticId)
        : -1;
      if (optimisticIndex >= 0) {
        return updateBot(stamped, bot.id, (current) => ({
          ...current,
          messages: current.messages.map((message, index) =>
            index === optimisticIndex ? action.message : message
          ),
          activeLeafId: current.activeLeafId === optimisticId
            ? action.message.id
            : current.activeLeafId,
        }));
      }
      // every server-side append chains onto (and becomes) the active leaf
      const next = updateBot(stamped, bot.id, (b) => {
        // A message chains onto the leaf → it becomes the leaf (the normal
        // append). A message parented elsewhere is a chain-insert of a late
        // turn artifact (settle-time screenshot) — the leaf must stay put,
        // or the follow-up send it raced would fall off the active branch.
        const adoptsLeaf = (action.message.parentId ?? null) === (b.activeLeafId ?? null);
        return { ...b, messages: [...b.messages, action.message], activeLeafId: adoptsLeaf ? action.message.id : b.activeLeafId };
      });
      const motion =
        action.message.role === "user" && action.message.kind === "text" && Boolean(action.message.queueId)
          ? "working"
          : action.message.kind === "options"
          ? "thinking"
          : action.message.kind === "activity"
            ? action.message.tool?.ok === false
              ? "failure"
              : action.message.tool?.ok === true
                ? "success"
                : "working"
            : action.message.role === "bot" && action.message.kind === "text"
              ? "blink"
              : null;
      const animated = motion ? withMascotMotion(next, bot.id, motion) : next;
      return animated;
    }
    case "optimisticMessageRemoved":
      return withoutMessage(state, action.threadId, optimisticMessageId(action.sendId), action.restoreLeafId);
    // #4039: the server took a message out for good (store.removeMessage)
    case "messageRemoved":
      return withoutMessage(state, action.threadId, action.messageId);
    case "cardSettled": {
      type LocalMessage = Message & { waitBeforeAnswer?: Pick<Bot, "waitingOn" | "busy" | "activity"> };
      const settle = (m: LocalMessage): LocalMessage => m.card?.requestId === action.requestId
        ? { ...m, card: { ...m.card, ...action.patch } } : m;
      const group = state.groups.find((g) => g.threadId === action.threadId);
      if (group) return { ...state, groups: state.groups.map((g) => (g.id === group.id ? { ...g, messages: g.messages.map(settle) } : g)) };
      const bot = state.bots.find((b) => b.threadId === action.threadId);
      if (!bot) return state;
      // A routine card may never have paused a turn. Only undo a wait
      // that this request actually replaced, including its sidebar preview.
      let resumes = false;
      let restore: LocalMessage["waitBeforeAnswer"];
      const messages = bot.messages.map((message: LocalMessage) => {
        const next = settle(message);
        if (next === message) return message;
        if (message.waitBeforeAnswer && !next.card?.answered && !next.card?.dismissed && !next.card?.expired) {
          restore = message.waitBeforeAnswer;
          delete next.waitBeforeAnswer;
        } else if (action.patch.answered && !message.card?.answered &&
          (bot.activity === "waiting-on-you" || (bot.activity === "idle" && !bot.busy && message.card?.tool))) {
          next.waitBeforeAnswer = { waitingOn: bot.waitingOn, busy: bot.busy, activity: bot.activity };
          resumes = Boolean(bot.busy && message.card?.questionRequest &&
            (action.patch.skipped || action.patch.answeredText !== undefined));
        }
        return next;
      });
      const next = updateBot(state, bot.id, current => refreshWaitingCard({ ...current, messages, ...restore }));
      if (restore) return choiceWaitingAgain(next, bot.id, action.threadId, Boolean(restore.busy), restore.activity === "idle" ? "idle" : "waiting-on-you");
      return resumes ? choiceContinuing(next, bot.id, action.threadId, action.requestId) : next;
    }
    case "messagePatched": {
      const replace = (current: Message) => {
        if (current.id !== action.message.id) return current;
        // An older waiting frame can arrive after the HTTP receipt. Settlement
        // is final for this request, but dismissal and later receipts still win.
        const card = current.card;
        const incoming = action.message.card;
        if (card?.answered && (card.skillRequest?.batch?.length ?? 0) > 1 &&
            incoming?.skillRequest && incoming.requestId === card.requestId &&
            !incoming.answered && !incoming.dismissed) return current;
        return action.message;
      };
      const bot = state.bots.find((b) => b.threadId === action.threadId);
      if (!bot) {
        const group = state.groups.find((g) => g.threadId === action.threadId);
        if (!group) return state;
        return {
          ...state,
          groups: state.groups.map((g) =>
            g.id === group.id
              ? { ...g, messages: g.messages.map(replace) }
              : g,
          ),
        };
      }
      const motion =
        action.message.kind === "activity"
          ? action.message.tool?.ok === false
            ? "failure"
            : action.message.tool?.ok === true
              ? "success"
              : "working"
          : null;
      const next = motion ? withMascotMotion(state, bot.id, motion) : state;
      return updateBot(next, bot.id, (b) => ({
        ...b,
        messages: b.messages.map(replace),
      }));
    }
  }
  return undefined;
}

/** One row out of a held transcript (a bot's or a room's): a branch that
 * ended on it ends on its parent (or `restoreLeafId`), and the thread's row
 * time goes back to what is left. */
function withoutMessage(state: AppState, threadId: string, id: string, restoreLeafId?: string | null): AppState {
  const bot = state.bots.find((candidate) => candidate.threadId === threadId);
  if (bot) {
    const gone = bot.messages.find((message) => message.id === id);
    if (!gone) return state;
    const cleared = updateBot(state, bot.id, (current) => ({
      ...current,
      messages: current.messages.filter((message) => message.id !== id),
      activeLeafId: current.activeLeafId === id
        ? (restoreLeafId !== undefined ? restoreLeafId : (gone.parentId ?? null))
        : current.activeLeafId,
    }));
    const task = bot.tasks?.find((candidate) => candidate.threadId === threadId);
    const kept = cleared.bots.find((candidate) => candidate.id === bot.id)?.messages ?? [];
    return rewindThreadUpdatedAt(cleared, threadId, kept, task?.createdAt ?? 0);
  }
  const group = state.groups.find((candidate) => candidate.threadId === threadId);
  if (!group || !group.messages.some((message) => message.id === id)) return state;
  const cleared = {
    ...state,
    groups: state.groups.map((candidate) => candidate.id === group.id
      ? { ...candidate, messages: candidate.messages.filter((message) => message.id !== id) }
      : candidate),
  };
  const task = group.tasks?.find((candidate) => candidate.threadId === threadId);
  const kept = cleared.groups.find((candidate) => candidate.id === group.id)?.messages ?? [];
  return rewindThreadUpdatedAt(cleared, threadId, kept, task?.createdAt ?? group.createdAt);
}
