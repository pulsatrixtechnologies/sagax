// The person answered a choice. The turn is working again, the same
// activity the server sets once the answer is in (request.resolved).
// Set here so the working line shows at the click, not on the next frame.
import { waitingOnText } from "../../../shared/waiting-on-text";
import type { WaitingItem } from "../../../shared/waiting-items";
import type { AppState, Bot } from "./model";
import { updateBot, withMascotMotion } from "./model";

export function rememberWaitingRequests(state: AppState, botId: string, items: WaitingItem[]): AppState {
  const waitingRequests = items
    .filter(item => item.botId === botId && (item.kind === "question" || item.kind === "approval"))
    .map(({ threadId, messageId, title, at }) => ({ threadId, messageId, title, at }));
  return updateBot(state, botId, bot => refreshWaitingCard({ ...bot, waitingRequests }));
}

function withActivity(bot: Bot, threadId: string | undefined, activity: "working" | "waiting-on-you" | "idle", busy = activity !== "idle"): Bot {
  const where = threadId || bot.threadId;
  const now = Date.now();
  const tasks = bot.tasks?.map((task) => {
    if (task.threadId !== where) return task;
    return {
      ...task,
      activity,
      busy,
      ...(activity === "working" ? { turnStartedAt: task.turnStartedAt ?? now } : {}),
    };
  });
  const here = where === bot.threadId;
  return {
    ...bot,
    ...(tasks ? { tasks } : {}),
    ...(here
      ? {
          activity,
          busy,
          ...(activity === "working" ? { turnStartedAt: bot.turnStartedAt ?? now } : {}),
        }
      : {}),
  };
}

function openRequest(message: Bot["messages"][number]) {
  const card = message.card;
  return card?.requestId && !card.answered && !card.dismissed && !card.expired;
}

/** The sidebar label and jump must move together when the named card closes.
 * A late list cannot reopen a card already settled in the transcript. */
export function refreshWaitingCard(bot: Bot): Bot {
  const { waitingOn, threadId, messages } = bot;
  if (bot.activity !== "waiting-on-you" || waitingOn?.threadId !== threadId) return bot;
  const named = messages.find(message => message.id === waitingOn.messageId);
  if (!named || openRequest(named)) return bot;
  const loaded = messages.findLast(openRequest);
  if (loaded?.card) return { ...bot, waitingOn: { threadId, messageId: loaded.id, text: waitingOnText(loaded.card) } };
  const older = bot.hasMore && bot.waitingRequests?.filter(item => item.threadId === threadId && item.messageId &&
    !messages.some(message => message.id === item.messageId)).sort((a, b) => b.at - a.at)[0];
  return older && older.messageId ? { ...bot, waitingOn: { threadId, messageId: older.messageId, text: older.title } } : bot;
}

function missingWait(bot: Bot, threadId?: string) {
  if (!bot.hasMore) return false;
  // waitingOn names only the newest card, often the one just answered.
  const loaded = new Set(bot.messages.map(message => message.id));
  return (bot.waitingOn && bot.waitingOn.threadId === threadId && !loaded.has(bot.waitingOn.messageId)) ||
    bot.waitingRequests?.some(item => item.threadId === threadId && item.messageId && !loaded.has(item.messageId));
}

/** The bot picked the work back up after the choice. */
export function choiceContinuing(state: AppState, botId: string, threadId?: string, requestId?: string): AppState {
  if (requestId) {
    const bot = state.bots.find(row => row.id === botId && row.threadId === threadId);
    if (bot?.activity === "waiting-on-you" && (missingWait(bot, threadId) || bot.messages.some(m => openRequest(m) && m.card?.requestId !== requestId))) return state;
  }
  return updateBot(withMascotMotion(state, botId, "working"), botId, (bot) => withActivity(bot, threadId, "working"));
}

/** The answer did not reach the bot: the card is open again, so the turn waits. */
export function choiceWaitingAgain(state: AppState, botId: string, threadId?: string, busy = true, activity: "idle" | "waiting-on-you" = "waiting-on-you"): AppState {
  return updateBot(state, botId, (bot) => withActivity(bot, threadId, activity, busy));
}

/** The bot that owns a thread (its main thread or one of its tasks). */
export function threadOwnerId(state: AppState, threadId: string): string | undefined {
  return state.bots.find((bot) => bot.threadId === threadId || bot.tasks?.some((task) => task.threadId === threadId))?.id;
}

/** A refusal restores the waiting activity locally. Clear it only on the
 * transition from an open request to none, never on a partial transcript. */
export function reconcileClosedChoice(before: AppState, after: AppState, threadId: string): AppState {
  const bot = after.bots.find(row => row.threadId === threadId);
  if (bot?.activity !== "waiting-on-you") return after;
  const previous = before.bots.find(row => row.id === bot.id);
  if (!previous || previous.messages === bot.messages) return after;
  if (!previous.messages.some(openRequest)) return after;
  if (bot.messages.some(openRequest) || missingWait(bot, threadId)) return updateBot(after, bot.id, refreshWaitingCard);
  if (bot.waitingApprovals?.some(row => row.threadId === threadId)) return after;
  return updateBot(after, bot.id, current => {
    const next = withActivity(current, threadId, "idle");
    const other = next.tasks?.find(task => task.activity === "waiting-on-you")
      ?? next.tasks?.find(task => task.activity === "working");
    return {
      ...next,
      ...(other ? { activity: other.activity, busy: true } : {}),
      waitingOn: current.waitingOn?.threadId === threadId ? undefined : current.waitingOn,
    };
  });
}
