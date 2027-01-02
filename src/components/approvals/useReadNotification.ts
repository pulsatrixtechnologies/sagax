// Reading a notification acknowledges it (#11389, M-20261230-087; J-113): the
// conversation of the request on screen is read, so its dot leaves the
// sidebar. The bell still counts the request until it is answered.
import { useEffect, useMemo, useSyncExternalStore } from "react";

import type { InboxApproval } from "../../../shared/approvals-inbox";
import { botReadPoster } from "@/lib/bot-read-post";
import { api, threadsReadOnScreen, type Bot, type Group } from "@/state/store";
import { useStoreFields } from "@/state/store-selector";

type Owner = { bots: readonly Bot[]; groups: readonly Group[] };
export interface UnreadTarget { kind: "bot" | "group"; id: string; threadId: string }

/** The unread threads the request's conversation shows: the one its card
 * stands in, and with one conversation per bot what that conversation holds
 * besides it (threadsReadOnScreen, the chat's own rule). */
export function unreadOfRequest(entry: Pick<InboxApproval, "threadId" | "chatTarget">, { bots, groups }: Owner): UnreadTarget[] {
  const found = new Map<string, UnreadTarget>();
  for (const threadId of new Set([entry.chatTarget?.threadId ?? entry.threadId, entry.threadId])) {
    const group = groups.find((each) => each.threadId === threadId || each.tasks?.some((task) => task.threadId === threadId));
    if (group) {
      if (group.unread) found.set(group.id, { kind: "group", id: group.id, threadId });
      continue;
    }
    const bot = bots.find((each) => each.threadId === threadId || each.tasks?.some((task) => task.threadId === threadId));
    if (!bot) continue;
    if (!bot.tasks?.length) {
      if (bot.unread) found.set(threadId, { kind: "bot", id: bot.id, threadId });
      continue;
    }
    const shown = new Set(threadsReadOnScreen(bot, threadId));
    for (const task of bot.tasks) if (task.unread && shown.has(task.threadId)) found.set(task.threadId, { kind: "bot", id: bot.id, threadId: task.threadId });
  }
  return [...found.values()];
}

function onVisibility(listener: () => void): () => void {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}
const seen = () => document.visibilityState !== "hidden";

/** Reads the conversation of `entry`, the request open on screen; null reads
 * nothing. Never while the window is hidden: nobody saw it. */
export function useReadNotification(entry: InboxApproval | null): void {
  const owners = useStoreFields("bots", "groups");
  const visible = useSyncExternalStore(onVisibility, seen, seen);
  const targets = useMemo(() => (entry && visible ? unreadOfRequest(entry, owners) : []), [entry, visible, owners]);
  // one read per change of what is unread: the server's own frame clears the dot everywhere
  const signature = JSON.stringify(targets);
  useEffect(() => {
    for (const target of JSON.parse(signature) as UnreadTarget[]) {
      if (target.kind === "bot") botReadPoster.read(target.id, target.threadId);
      else api(`/api/groups/${target.id}/read`, { method: "POST", body: JSON.stringify({ threadId: target.threadId }) }).catch(() => {});
    }
  }, [signature]);
}
