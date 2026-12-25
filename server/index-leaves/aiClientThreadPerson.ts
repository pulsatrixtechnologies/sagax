// @ts-nocheck
/** aiClientThreadPerson (#1388). Pure move from server/index.ts. */
import { aiClientPrompt, applicationPrompt } from "../system-prompt.ts";
export type Host = Record<string, any>;

export function createAiClientThreadPerson(getHost: () => Host): any {
function aiClientThreadPerson(bot: BotRecord, threadId: string, commsDepth: number, message: Message) {
  const host = getHost();
  const { isAgentConversation } = host;

  if (commsDepth > 0 || message.role !== "user" || message.peerAsk) return "";
  // #9826: an application the person authorized is not their client
  if (message.application) return applicationPrompt(message.application, message.sender?.name ?? "");
  const task = host.store.taskByThread(bot.id, threadId);
  if (!task || host.store.isConfidentialThread(threadId)) return "";
  if (!isAgentConversation(task) && (task.hidden !== true || task.openedBy?.botId)) return "";
  const sender = message.sender?.id?.trim().toLowerCase();
  if (!sender || !task.ownerPrincipalId || task.ownerPrincipalId.trim().toLowerCase() !== sender) return "";
  const own = aiClientPrompt(message.sender?.name ?? "");
  // it may go on in a conversation an application wrote in too
  return host.store.messagesFor(threadId).some((line: Message) => line.application) ? `${own} The lines marked as sent by an application are that application's, not theirs.` : own;

}
  return aiClientThreadPerson;
}
