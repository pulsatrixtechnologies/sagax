import { readLatestMessageText } from "../messages/message-db.ts";
import type { Store } from "../store.ts";

const clear = { followUpMinutes: undefined, followUpSetAt: undefined };

export function createThreadFollowUps(store: Store, language: (owner?: string) => string = () => "en") {
  // Cancel on the write, even if the thread reopens or the reply is removed
  // before the next minute tick. Activity events are not replies.
  let posting: string | undefined;
  store.onChange(change => {
    if (change.type === "message" && change.message.kind === "text" && change.threadId !== posting) {
      const bot = store.botByThread(change.threadId);
      if (bot && store.taskByThread(bot.id, change.threadId)?.followUpMinutes) {
        store.patchTask(bot.id, change.threadId, clear);
      }
    } else if (change.type === "bot") {
      for (const task of store.bot(change.botId)?.tasks ?? []) {
        if (task.followUpMinutes && (task.closedBy || task.archivedAt !== undefined)) {
          store.patchTask(change.botId, task.threadId, clear, { announce: false });
        }
      }
    }
  });

  return function sweep() {
    const now = Date.now();
    for (const bot of store.bots) {
      for (const task of bot.tasks ?? []) {
        const { threadId, followUpMinutes, followUpSetAt } = task;
        if (!followUpMinutes || followUpSetAt === undefined) continue;
        if (now < followUpSetAt + followUpMinutes * 60_000) continue;
        // A restart can land between the message commit and the task save.
        if (task.closedBy || task.archivedAt !== undefined || (readLatestMessageText(threadId)?.at ?? 0) > followUpSetAt) {
          store.patchTask(bot.id, threadId, clear);
          continue;
        }
        const text = language(bot.ownerUserId) === "fr"
          ? "Tu voulais que je fasse un suivi ici. As-tu du nouveau?"
          : "You asked me to follow up here. Any updates?";
        posting = threadId;
        try {
          store.appendMessage(threadId, { role: "bot", kind: "text", text });
          store.patchTask(bot.id, threadId, { ...clear, unread: true });
        } finally {
          posting = undefined;
        }
      }
    }
  };
}
