import type { WireMessage as Message, TaskOpenedBy } from "../../shared/wire.ts";
import type { InternalBotChatBot, InternalBotChatTask, SendStatusDeps } from "./internal-bot-chat-types.ts";
import { sendReceiptMessage, sendStatusView, type SendNode } from "../team/send-receipts.ts";

export function createSendStatusView({ store, coordinator, resultWithheld }: SendStatusDeps, reader: { botId: string; threadId: string }) {
  return (bot: InternalBotChatBot, task: InternalBotChatTask & { openedBy: TaskOpenedBy }) => {
    const id = task.openedBy.delegationId!;
    const node = coordinator.node(id) as SendNode | null | undefined;
    const receipt = node ? undefined : sendReceiptMessage(store.messagesFor(task.openedBy.threadId!) as readonly Message[], id)?.sendReceipt;
    return sendStatusView({
      threadId: task.threadId, botId: bot.id, botName: bot.name, title: task.title, opener: task.openedBy,
      node: node ?? undefined, receipt, thread: store.messagesFor(task.threadId) as readonly Message[],
      withheld: resultWithheld?.(id, reader),
    });
  };
}
