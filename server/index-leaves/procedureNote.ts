// A successful procedure becomes a short note in memory/procedures.md (server/memory/memory-procedures.ts).
// The file is the record. No model is retrained from it.
import type { RuntimeEvent } from "../contracts.ts";
import { procedureSignal, recordProcedure } from "../memory/memory-procedures.ts";
import { upkeepEnabled } from "../memory/memory-upkeep.ts";
import type { Store } from "../store.ts";
import { memoryDate, memorySourceLabel } from "../workspace/workspace.ts";

export interface ProcedureNoteDeps {
  store: Pick<Store, "messagesFor" | "botByThread" | "isConfidentialThread" | "groupByThread" | "taskByThread">;
  botmailConfined(threadId: string): boolean;
}

export function writeProcedureNote({ store, botmailConfined }: ProcedureNoteDeps, event: RuntimeEvent): void {
  if (store.isConfidentialThread(event.threadId)) return;
  const signal = procedureSignal(event);
  if (!signal) return;
  try {
    const bot = store.botByThread(event.threadId);
    if (!bot || !upkeepEnabled(bot)) return;
    // what a confined turn did is not kept without the person's yes [D-20261222-022]; its run may be over already
    if (botmailConfined(event.threadId) || store.messagesFor(event.threadId).some((message) => message.confinedTurn && message.turnId !== undefined && message.turnId === event.turnId)) return;
    recordProcedure(bot.id, {
      date: memoryDate(),
      source: memorySourceLabel({ room: store.groupByThread(event.threadId), task: store.taskByThread(bot.id, event.threadId), threadId: event.threadId }),
      kind: signal.kind,
      what: signal.what,
    });
  } catch (error) {
    console.error(`memory procedures: ${error instanceof Error ? error.message : error}`);
  }
}
