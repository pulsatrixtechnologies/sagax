import { botOpensTo, openBotThread, visibleMessages, type Action, type Bot } from "@/state/store";
import { isViewersPrimaryBot, viewerOwnsBot } from "@/lib/primary-bot";
import { holdPicks, withPicks } from "./picks";
import type { QuickAction, QuickView } from "./protocol";
import type { Session } from "./session-state";

export function ownBots(bots: Bot[], viewer: string) {
  return bots.filter(bot => !bot.hidden && viewerOwnsBot(bot, viewer));
}

export function handleQuickAction(
  action: QuickAction, current: Session | null, bots: Bot[], viewer: string,
  showThreads: boolean, dispatch: (action: Action) => void, failed: (first: string, sendId: string) => void,
) {
  if (action.kind === "close") return null;
  const mine = ownBots(bots, viewer);
  const key = "sagax.quickBar.bot." + viewer;
  if (action.kind === "start" || action.kind === "choose") {
    if (action.kind === "start" && action.dot) {
      const dot = mine.find(b => b.id === action.botId);
      return dot ? { viewer, botId: dot.id, threadId: botOpensTo(dot, showThreads), dot: true } : null;
    }
    let id = action.botId;
    try { id ??= localStorage.getItem(key) ?? undefined; } catch { /* storage unavailable */ }
    const bot = mine.find(b => b.id === id) ?? mine.find(b => isViewersPrimaryBot(b, viewer)) ?? mine[0];
    if (!bot) return null;
    if (current?.viewer === viewer && current.botId === bot.id) return current;
    return { viewer, botId: bot.id, threadId: botOpensTo(bot, showThreads) };
  }
  if (action.kind === "picked" || action.kind === "pickEnd" || action.kind === "unpick") {
    return current && holdPicks(current, action, viewer);
  }
  if (action.kind === "pickAt" || action.kind === "typing") return current;
  if (!current || current.viewer !== viewer || current.botId !== action.botId) return current;
  const bot = mine.find(b => b.id === current.botId);
  if (!bot) return null;
  const { threadId } = current;
  if (action.kind === "read" && current.dot) {
    if (bot.threadId !== threadId) dispatch({ type: "switchTask", botId: bot.id, threadId });
    return { ...current, reading: true };
  }
  if (action.kind === "open") {
    openBotThread(dispatch, bot, threadId, showThreads);
  } else if (action.kind === "send" && typeof action.text === "string" && action.text.trim()) {
    // The first normal send carries the divider through optimistic reconciliation and reload.
    const newExchange = !current.first || current.first === current.error;
    const sendId = (newExchange ? "quick-bar-" : "") + crypto.randomUUID();
    const first = newExchange ? sendId : current.first ?? sendId;
    if (bot.threadId !== threadId) dispatch({ type: "switchTask", botId: bot.id, threadId });
    const busy = bot.tasks?.find(t => t.threadId === threadId)?.busy ?? bot.busy;
    dispatch({ type: "send", busyMode: busy ? "auto" : undefined, botId: bot.id, threadId, text: withPicks(action.text.trim(), current.picks), sendId, typed: true,
      onError: () => failed(first, sendId) });
    try { localStorage.setItem(key, bot.id); } catch { /* remember in this panel only */ }
    return { ...current, first, error: undefined, picks: undefined, note: undefined };
  }
  return current;
}

export function quickAnswer(bot: Bot, session: Session, stream?: string): QuickView["answer"] {
  if (!session.first && !session.reading) return;
  const messages = bot.threadId === session.threadId ? visibleMessages(bot) : [];
  const at = session.reading ? 0 : messages.findIndex(m => m.sendId === session.first);
  const lines = at < 0 ? [] : messages.slice(at).flatMap(m =>
    m.kind === "text" && (m.role === "user" || m.role === "bot") && m.text
      ? [{ id: m.id, user: m.role === "user", text: m.text }] : []);
  if (stream && at >= 0) lines.push({ id: "stream", user: false, text: stream });
  const task = bot.tasks?.find(t => t.threadId === session.threadId);
  return { lines, busy: Boolean(task?.busy ?? bot.busy), waiting: (task?.activity ?? bot.activity) === "waiting-on-you", error: Boolean(session.error) };
}
