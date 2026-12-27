// One line per finished turn in the bot's daily log (server/recent-work.ts):
// what it said last, the tools it used, whether the turn failed. What a bot
// did in one conversation was invisible from every other; the log is where
// session_search finds it later, and it is never loaded whole into a
// prompt. In a room the reply names its speaker; a room turn that never
// replied has no one to credit and leaves no line.
import type { RuntimeEvent } from "../contracts.ts";
import { journalTurnWrite } from "../memory/memory-journal.ts";
import { turnOutcomeLine } from "../recent-work.ts";
import type { Store } from "../store.ts";
import { appendMemoryLog, memoryLogPath, memorySourceLabel } from "../workspace/workspace.ts";

export interface DailyLogLineDeps {
  store: Pick<Store, "messagesFor" | "botByThread" | "bot" | "isConfidentialThread" | "groupByThread" | "taskByThread">;
  roomFeedsBot(room: unknown, bot: unknown): boolean;
  turnFailureCause(event: { threadId: string; turnId?: string; ok: boolean; stopReason?: string | null }): string | undefined;
}

export function writeDailyLogLine({ store, roomFeedsBot, turnFailureCause }: DailyLogLineDeps, event: RuntimeEvent): void {
  if (event.type !== "turn.completed" || !event.turnId) return;
  try {
    const messages = store.messagesFor(event.threadId);
    const reply = messages.findLast((message) => message.role === "bot" && message.kind === "text" && message.turnId === event.turnId);
    const bot = store.botByThread(event.threadId) ?? (reply?.from ? store.bot(reply.from.botId) : undefined);
    if (!bot || bot.memoryEnabled === false) return;
    // A confidential thread leaves no line in the daily log.
    if (store.isConfidentialThread(event.threadId)) return;
    const tools = messages
      .filter((message) => message.kind === "activity" && message.turnId === event.turnId && message.tool?.name)
      .map((message) => message.tool!.name);
    // what a confined turn says is not kept without the person's yes [D-20261222-022]
    const line = turnOutcomeLine({ ok: event.ok, reply: reply?.confinedTurn ? undefined : reply?.text, stopReason: turnFailureCause(event), tools });
    if (!line) return;
    // A room fewer people can see than this bot leaves no line in its log:
    // session_search would hand it back in a chat anyone who sees the bot has.
    const room = store.groupByThread(event.threadId);
    if (room && !roomFeedsBot(room, bot)) return;
    // The line lands after this turn's journal diff (endMemoryTurn), so it
    // is journaled here as the turn's own, not left for the next turn's
    // start to credit to the person.
    const now = new Date();
    journalTurnWrite(bot.id, memoryLogPath(now), event.threadId, () => appendMemoryLog(bot.id, line, {
      now,
      source: memorySourceLabel({
        room,
        task: store.taskByThread(bot.id, event.threadId),
        threadId: event.threadId,
      }),
    }));
  } catch {
    // a missing note never fails a turn
  }
}
