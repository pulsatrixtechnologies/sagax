// @ts-nocheck
/** requestEmailDraftSend (#1388). Pure move from server/index.ts. */
import { emailSendCard } from "../mail/email-draft-send.ts";
import { checkEmailSender, emailSenderOptions } from "../mail/gmail-senders.ts";
import { mcpDisabledTools } from "../config.ts";
import { emailDraftKey, emailDraftsEnabled, emailSendSummary, normalizeDraftForSend, senderOfDraft } from "../../shared/email-draft-send.ts";
export type Host = Record<string, any>;

export function createRequestEmailDraftSend(getHost: () => Host): any {
async function requestEmailDraftSend(auth: RequestAuth, threadId: string, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const host = getHost();
  const { DATA_DIR, appendDecision, store } = host;
  const target = host.emailDraftBot(auth, threadId, body.botId);
  if (!("bot" in target)) return target;
  const { bot } = target;
  if (!emailDraftsEnabled(bot)) {
    return { status: 409, body: { error: "Email drafts are turned off for this bot.", code: "email_drafts_off" } };
  }
  const selecting = body.action === "senderOptions" || body.action === "changeSender";
  const previous = selecting && typeof body.requestId === "string" ? host.emailSendMessage(threadId, body.requestId) : undefined;
  const prior = previous?.card?.emailSendRequest;
  const stillOpen = () => {
    const current = host.emailSendMessage(threadId, body.requestId)?.card;
    return current?.emailSendRequest?.status === "pending" && !current.answered && !current.dismissed && !current.expired;
  };
  const closed = { status: 409, body: { error: "The request is no longer open." } };
  if (selecting && (!prior || previous.from?.botId !== bot.id || !stillOpen())) return closed;
  // Only From may change. Keep the original draft identity for reloads.
  const normalized = prior ? { draft: prior.draft } : normalizeDraftForSend(body.draft);
  if ("problems" in normalized) return { status: 400, body: { error: normalized.problems.join("; "), code: "invalid_draft" } };
  // a room's people read its cards and messages: a Bcc there is not blind
  if (normalized.draft.bcc.length && host.store.groupByThread(threadId)) {
    return { status: 400, body: { error: "Bcc is not available in a room: everyone in it would see the hidden recipients.", code: "bcc_in_room" } };
  }
  const connectors = host.emailConnectorsFor(bot, host.languageOfRequest(auth));
  const wanted = prior ? prior.connector : body.connector && typeof body.connector === "object" ? body.connector as { kind?: unknown; id?: unknown } : undefined;
  const connector = wanted
    ? connectors.find((candidate) => candidate.kind === wanted.kind && (candidate.id ?? null) === (typeof wanted.id === "string" ? wanted.id : null))
    : connectors[0];
  if (!connector) {
    return { status: 409, body: { error: "No mail connector can send this: connect Microsoft 365, Outlook or Gmail to this bot, or set up the server's mail.", code: "no_mail_connector" } };
  }
  const { from: original, ...draft } = normalized.draft;
  const wantedFrom = prior ? body.from : original;
  if (connector.kind === "bot") {
    const person = host.actorPrincipalId(auth);
    await host.refreshMcpOAuth(bot, person);
    const input = { connector, servers: host.engineMcpServers(bot, undefined, person), disabled: mcpDisabledTools(host.cfg) };
    if (body.action === "senderOptions") {
      const options = await emailSenderOptions(input);
      return { status: 200, body: { addresses: options?.addresses ?? [], ...(options === null ? { unchecked: true } : {}) } };
    }
    if (prior && (typeof wantedFrom !== "string" || !wantedFrom)) return { status: 400, body: { error: "Missing sender" } };
    const sender = await checkEmailSender({ ...input, from: wantedFrom ?? "" });
    if ("error" in sender) return { status: 400, body: sender };
    if (sender.from) draft.from = sender.from;
  }
  if (prior && (!draft.from || !stillOpen())) return closed;
  const draftKey = prior ? prior.draftKey : typeof body.draftKey === "string" && /^[\w-]{1,64}$/.test(body.draftKey) ? body.draftKey : emailDraftKey(normalized.draft);
  // a retry of the very same draft skips who already received it
  const sameDraft = JSON.stringify(draft);
  const earlier = [...store.messagesFor(threadId)].reverse()
    .find((row) => row.card?.emailSendRequest?.draftKey === draftKey && JSON.stringify(row.card.emailSendRequest.draft) === sameDraft)?.card?.emailSendRequest;
  const sentTo = prior ? prior.sentTo : earlier?.status === "failed" && earlier.sentTo?.length && earlier.connector.kind === connector.kind ? earlier.sentTo : undefined;
  // A retry still belongs to the sender on the original written draft.
  // This field is for lookup only. It never selects the outgoing address.
  const sourceFrom = typeof body.sourceFrom === "string" ? senderOfDraft(body.sourceFrom) : original ?? "";
  const request = { ...emailSendCard({ draft, draftKey, connector, by: host.actorPrincipalId(auth) }), sender: prior ? prior.sender : sourceFrom, ...(sentTo ? { sentTo } : {}) };
  if (prior) request.senderRevision = (prior.senderRevision ?? 0) + 1;
  const summary = emailSendSummary(draft, connector, host.languageOfRequest(auth));
  // the card's arguments never list Bcc addresses, only how many
  const toolInput = JSON.stringify({
    ...(draft.from ? { from: draft.from } : {}),
    to: draft.to, cc: draft.cc,
    ...(draft.bcc.length ? { bccCount: draft.bcc.length } : {}),
    subject: draft.subject, connector: connector.label,
    ...(sentTo ? { alreadySentTo: sentTo } : {})
  }, null, 2);
  const card = {
    title: "Approval needed",
    subtitle: summary,
    options: ["Allow", "Deny"],
    requestId: request.id,
    // full-access: send
    requestType: "permission",
    tool: "send_email_draft",
    toolInput,
    plain: { title: summary, line: summary, risk: "write" },
    emailSendRequest: request
  };
  // A new request id invalidates every outstanding answer for the old From.
  if (prior) store.patchMessage(threadId, previous.id, { card });
  // the email draft card: its send is then answered in request.opened
  // (emailDraftApproved, and Full before the outbound guard); full-access: send
  const message = previous ?? host.store.appendMessage(threadId, {
    role: "bot",
    kind: "options",
    from: { botId: bot.id, name: bot.name, color: bot.color },
    card,
  });
  appendDecision(DATA_DIR, {
    threadId, requestId: request.id, botId: bot.id, botName: bot.name,
    tool: "send_email_draft", summary, decision: "card-shown", source: "email-draft-approval"
  });
  return { status: prior ? 200 : 201, body: { from: draft.from, requestId: request.id, messageId: message.id, status: request.status, connector } };

}
  return requestEmailDraftSend;
}
