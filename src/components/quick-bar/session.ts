import { botOpensTo, openBotThread, visibleMessages, type Action, type Bot } from "@/state/store";
import { isViewersPrimaryBot, viewerOwnsBot } from "@/lib/primary-bot";
import { holdPicks, withPicks, type HeldPick } from "./picks";
import type { PickNote, QuickAction, QuickView } from "./protocol";

export interface Session {
  viewer: string;
  botId: string;
  threadId: string;
  first?: string;
  error?: string;
  /** What the person picked in other apps for the next message, and why the last pick gave nothing. */
  picks?: HeldPick[];
  note?: PickNote;
}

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
  if (action.kind === "pickAt") return current;
  if (!current || current.viewer !== viewer || current.botId !== action.botId) return current;
  const bot = mine.find(b => b.id === current.botId);
  if (!bot) return null;
  const { threadId } = current;
  if (action.kind === "open") {
    openBotThread(dispatch, bot, threadId, showThreads);
  } else if (action.kind === "send" && typeof action.text === "string" && action.text.trim()) {
    // The first normal send carries the divider through optimistic reconciliation and reload.
    const newExchange = !current.first || current.first === current.error;
    const sendId = (newExchange ? "quick-bar-" : "") + crypto.randomUUID();
    const first = newExchange ? sendId : current.first ?? sendId;
    if (bot.threadId !== threadId) dispatch({ type: "switchTask", botId: bot.id, threadId });
    const busy = bot.tasks?.find(t => t.threadId === threadId)?.busy ?? bot.busy;
    dispatch({ type: "send", busyMode: busy ? "auto" : undefined, botId: bot.id, threadId, text: withPicks(action.text.trim(), current.picks), sendId,
      onError: () => failed(first, sendId) });
    try { localStorage.setItem(key, bot.id); } catch { /* remember in this panel only */ }
    return { ...current, first, error: undefined, picks: undefined, note: undefined };
  }
  return current;
}

export function quickAnswer(bot: Bot, session: Session, stream?: string): QuickView["answer"] {
  if (!session.first) return;
  const messages = bot.threadId === session.threadId ? visibleMessages(bot) : [];
  const at = messages.findIndex(m => m.sendId === session.first);
  const lines = at < 0 ? [] : messages.slice(at).flatMap(m =>
    m.kind === "text" && (m.role === "user" || m.role === "bot") && m.text
      ? [{ id: m.id, user: m.role === "user", text: m.text }] : []);
  if (stream && at >= 0) lines.push({ id: "stream", user: false, text: stream });
  const task = bot.tasks?.find(t => t.threadId === session.threadId);
  return { lines, busy: Boolean(task?.busy ?? bot.busy), waiting: (task?.activity ?? bot.activity) === "waiting-on-you", error: Boolean(session.error) };
}
