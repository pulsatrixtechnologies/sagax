// @ts-nocheck
/** emailDraftStatus (#1388). Pure move from server/index.ts. */
import { senderOfDraft } from "../../shared/email-draft-send.ts";
export type Host = Record<string, any>;

export function createEmailDraftStatus(getHost: () => Host): any {
function emailDraftStatus(auth: RequestAuth, threadId: string, draftKey: string, from?: string | null): { status: number; body: Record<string, unknown> } {
  const host = getHost();
  const { store } = host;

  const owner = host.store.botByThread(threadId);
  const group = host.store.groupByThread(threadId);
  if (!owner && !group) return { status: 404, body: { error: "no such conversation" } };
  // the key never counts From, so a send asked from another sender, or from
  // none, is another send; an older record with no sender kept (and a caller
  // naming none) still matches
  const sender = typeof from === "string" ? senderOfDraft(from).toLowerCase() : null;
  const message = [...store.messagesFor(threadId)].reverse().find((row) => {
    const request = row.card?.emailSendRequest;
    return request?.draftKey === draftKey && (sender === null || request.sender === undefined || request.sender.toLowerCase() === sender);
  });
  // the same check as asking to send: the conversation, then the bot's owner
  const target = host.emailDraftBot(auth, threadId, message?.from?.botId ?? owner?.id);
  if (!("bot" in target)) return target.status === 400 ? { status: 404, body: { error: "no such conversation" } } : target;
  const request = message?.card?.emailSendRequest;
  if (!message || !request) return { status: 200, body: { send: null } };
  let status = request.status;
  let error = request.error;
  if (message.card?.answered === "deny" && status === "pending") status = "denied";
  if (status === "handed-off" && !host.emailSendPasses.waiting(threadId, request.id)) {
    status = "failed";
    error = host.languageOfRequest(auth).toLowerCase().startsWith("fr")
      ? "Le robot n'a pas envoyé ce courriel à temps. Réessaie."
      : "The bot did not send this email in time. Try again.";
  }
  return { status: 200, body: { send: { requestId: request.id, from: request.draft.from, status, ...(error ? { error } : {}), connector: request.connector, at: request.at } } };

}
  return emailDraftStatus;
}
