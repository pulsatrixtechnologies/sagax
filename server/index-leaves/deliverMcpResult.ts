import type { SetOffBy } from "./botmailConfined.ts";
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
  }): Promise<unknown>;
  /** What a confined turn left at work comes back confined (botmailConfined.ts). */
  setOff(by: SetOffBy, into: string): unknown;
}): NonNullable<StartTurnHost["deliverMcpResult"]> {
  return (botId, threadId, speaker, confined, text) => {
    deliverInChat(botId, threadId, text, {
      exists: chat.exists,
      busy: chat.busy,
      resume: (bot, thread, result) => {
        chat.setOff({ confined }, thread);
        return chat.startTurn(bot, result, { threadId: thread, cardContinuation: true, ...(speaker ? { speaker } : {}) });
      },
    });
  };
}
