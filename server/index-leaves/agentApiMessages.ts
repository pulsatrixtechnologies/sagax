/** agentApiMessages: a conversation's lines as the agent API reads them
 * (AgentApiDeps.messages, server/agent-api.ts). Moved from server/index.ts. */
import { dirname } from "node:path";
import type { StoredMessage } from "../agent-api.ts";
import type { Message } from "../store.ts";
import { ATTACHMENTS_DIR } from "../attachments/attachments.ts";
import { messageAttachmentTags } from "../messages/message-file.ts";
import { isPersistentQuestionCard } from "../../shared/ask-question.ts";
import { isOutsideLine, lineAuthorName, OUTSIDE_VIA } from "../../shared/outside-line.ts";
import { cardAnswerIds } from "./agentPendingApproval.ts";

export function agentApiMessages(rows: readonly Message[]): StoredMessage[] {
  // #2922: only a line answering a card of its own turn (the card after the
  // turn's prompt) is part of the turn it unblocked; a quote-reply to an
  // older card is a new prompt
  const cardIds = cardAnswerIds(rows);
  return rows.map((message) => ({
    id: message.id,
    role: message.role,
    kind: message.kind,
    text: message.text,
    at: message.at,
    ...(message.queueId ? { queueId: message.queueId } : {}),
    // #6089: the cause of a refused sign-in the composer reported, kept on
    // the prompt; the request line of a delegation; the bot that asked
    requestSignInFailure: message.requestSignInFailure,
    roomRequest: message.roomRequest,
    peerBotId: message.peerAsk?.botId,
    ...(message.role === "user" && message.replyToId && cardIds.has(message.id) ? { replyToId: message.replyToId } : {}),
    // #3007: an answered question card; the reply is what follows it
    ...(message.kind === "options" && message.card?.requestId && isPersistentQuestionCard(message.card)
      ? { question: { answered: Boolean(message.card.answered && message.card.answered !== "unavailable"), late: String(message.card.requestId).startsWith("ask-choice-") } }
      : {}),
    ...(isOutsideLine(message) ? { via: OUTSIDE_VIA } : {}),
    sender: message.from?.name ?? message.peerAsk?.name ?? lineAuthorName(message) ?? null,
    tool: message.tool ? { name: message.tool.name, ok: message.tool.ok, limitFailover: message.tool.limitFailover } : null,
    turnSucceeded: message.turnSucceeded,
    attachments: [
      ...(message.attachments ?? []).map((file) => ({
        name: file.kind === "file" ? file.name : undefined, path: file.path,
        ...(file.kind === "image" && dirname(file.path) === ATTACHMENTS_DIR ? { image: true } : {}),
      })),
      // #3203: a composer image travels as a tag in the person's text
      ...(message.role === "user" ? messageAttachmentTags(message.text ?? "") : [])
        .filter((tag) => tag.kind === "image" && dirname(tag.path) === ATTACHMENTS_DIR)
        .map((tag) => ({ name: tag.name, path: tag.path, image: true, inline: true })),
    ],
  }));
}
