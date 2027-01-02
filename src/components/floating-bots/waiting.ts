// What waits on the person in a floated bot's conversations, kept while the
// mascot's activity card is closed: the count on the mascot and the card's
// approvals are this one list. The conversation on screen is read from the
// store as it changes; another conversation that waits is asked for its page,
// again when it changes and every few seconds while it waits.
import { useEffect, useRef, useState } from "react";
import { api, type Bot } from "@/state/store";
import { pendingApprovals, type Pending } from "@/components/PendingApproval";
import { readInChat } from "@/lib/request-review";
import type { FloatingWaiting } from "./protocol";
import type { TrayApproval } from "./tray";

const REFRESH_MS = 4000;
/** ...and this many of them at a time: the longest unread first, so each has its turn and none is left out of the count. */
const READ_AT_ONCE = 4;
/** A request's words on the mascot are cut to this length. */
const WORDS_MAX = 60;

/** A tray row with its message: the shared rule reads the question off it. The row still shows `detail`. */
function trayApproval(threadId: string, pending: Pending): TrayApproval {
  const card = pending.message.card;
  return { threadId, requestId: pending.requestId, tool: pending.tool, detail: pending.detail ?? "", message: pending.message, readInChat: (shows) => readInChat(card, shows), ...(card?.wholeText !== undefined ? { wholeText: card.wholeText } : {}) };
}

type WaitingBot = Pick<Bot, "id" | "threadId" | "messages" | "activity" | "tasks">;

const onScreen = (bot: WaitingBot) => pendingApprovals(bot.messages);

/** The conversations that wait on the person and whose requests the store does not hold. */
export function threadsToAsk(bot: WaitingBot): string[] {
  const waiting = (bot.tasks ?? []).filter((task) => task.activity === "waiting-on-you").map((task) => task.threadId);
  if (bot.activity === "waiting-on-you" && !waiting.length) waiting.push(bot.threadId);
  return waiting.filter((threadId) => threadId !== bot.threadId || bot.messages.length === 0);
}

const raisedAt = (approval: TrayApproval) => {
  const at = Number((approval.message as { at?: unknown } | undefined)?.at);
  return Number.isFinite(at) ? at : 0;
};

/** The count and the newest request in words; null when nothing waits. */
export function waitingOf(approvals: readonly TrayApproval[]): FloatingWaiting | null {
  if (!approvals.length) return null;
  const newest = approvals.reduce((best, approval) => (raisedAt(approval) >= raisedAt(best) ? approval : best));
  const card = (newest.message as { card?: { title?: string; plain?: { title?: string } } } | undefined)?.card;
  const words = (card?.plain?.title || card?.title || newest.tool).replace(/\s+/g, " ").trim();
  return { count: approvals.length, latest: words.length > WORDS_MAX ? `${words.slice(0, WORDS_MAX - 1)}…` : words, at: raisedAt(newest) };
}

/** Every open approval of these bots' conversations, by bot id. */
export function useWaitingApprovals(bots: readonly WaitingBot[]): Record<string, TrayApproval[]> {
  const [pages, setPages] = useState<Record<string, TrayApproval[]>>({});
  const asked = bots.flatMap(threadsToAsk);
  const askedRef = useRef(asked);
  askedRef.current = asked;
  const versions = bots.flatMap((bot) => threadsToAsk(bot).map((threadId) => `${threadId}:${bot.tasks?.find((task) => task.threadId === threadId)?.updatedAt ?? 0}`));
  const key = versions.join("|");
  const versionsRef = useRef(versions);
  versionsRef.current = versions;
  // when each was last read, by conversation and by its last change: one that changed counts as unread
  const readAt = useRef(new Map<string, number>());
  useEffect(() => {
    if (!key) {
      setPages((current) => (Object.keys(current).length ? {} : current));
      return;
    }
    let alive = true;
    const load = async () => {
      const turn = versionsRef.current
        .map((version, index) => ({ version, threadId: askedRef.current[index]!, at: readAt.current.get(version) ?? 0 }))
        .sort((a, b) => a.at - b.at)
        .slice(0, READ_AT_ONCE);
      readAt.current = new Map(versionsRef.current.map((version) => [version, readAt.current.get(version) ?? 0]));
      for (const { version } of turn) readAt.current.set(version, Date.now());
      const read = await Promise.all(turn.map(({ threadId }) => api<{ messages?: Parameters<typeof pendingApprovals>[0] }>(`/api/threads/${encodeURIComponent(threadId)}/messages?limit=60`).then(
        (page) => [threadId, pendingApprovals(page.messages ?? []).map((pending) => trayApproval(threadId, pending))] as const,
        () => null,
      )));
      // a page that could not be read keeps what was known of it
      if (alive) setPages((current) => Object.fromEntries(askedRef.current.flatMap((threadId) => {
        const rows = read.find((entry) => entry?.[0] === threadId)?.[1] ?? current[threadId];
        return rows ? [[threadId, rows]] : [];
      })));
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [key]);
  return Object.fromEntries(bots.map((bot) => [bot.id, [
    ...onScreen(bot).map((pending) => trayApproval(bot.threadId, pending)),
    ...threadsToAsk(bot).flatMap((threadId) => pages[threadId] ?? []),
  ]]));
}
