import type { GroupRecord, Store } from "../store.ts";
import { ESCALATE_WINDOW_MS } from "../rooms/room-post-budget.ts";

export function createLastHumanRoomMessageAt(getHost: () => Record<string, any>) {
  return function lastHumanRoomMessageAt(group: Pick<GroupRecord, "threadId" | "tasks">) {
    const store: Pick<Store, "messagesFor"> = getHost().store;
    const latest = (threadId: string) => {
      const messages = store.messagesFor(threadId);
      if (threadId !== group.threadId && !messages[0]?.peerPost) return undefined;
      return messages.findLast((m) => m.role === "user" && m.kind === "text" && !m.via)?.at;
    };
    let at = latest(group.threadId);
    // A person can answer a post without switching the current conversation.
    const cutoff = Date.now() - ESCALATE_WINDOW_MS;
    for (const task of group.tasks ?? []) {
      if (task.threadId === group.threadId || (task.updatedAt ?? task.createdAt) <= cutoff) continue;
      const reply = latest(task.threadId);
      if (reply !== undefined && (at === undefined || reply > at)) at = reply;
    }
    return at;
  };
}
