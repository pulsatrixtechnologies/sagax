import type { TurnSpeaker } from "../engines/engine-access.ts";
import { deliverInChat } from "../mcp/background-task.ts";
import type { StartTurnHost } from "../turns/start-turn-types.ts";

export function createDeliverMcpResult(chat: {
  exists(bot: string, thread: string): boolean;
  busy(bot: string, thread: string): boolean;
  startTurn(bot: string, text: string, options: {
    threadId: string;
    cardContinuation: true;
    speaker?: TurnSpeaker;
    routineRunId?: string;
  }): Promise<unknown>;
}): NonNullable<StartTurnHost["deliverMcpResult"]> {
  // `routineRunId`: the run the turn that launched the tool was started
  // with, bound by that turn's own dispatch (turn-routine-run.ts).
  return (botId, threadId, speaker, routineRunId, text) => {
    deliverInChat(botId, threadId, text, {
      exists: chat.exists,
      busy: chat.busy,
      resume: (bot, thread, result) => chat.startTurn(bot, result, {
        threadId: thread, cardContinuation: true, ...(speaker ? { speaker } : {}), ...(routineRunId ? { routineRunId } : {}),
      }),
    });
  };
}
