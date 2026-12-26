// @ts-nocheck
/** The mail and telephony inbound zone of server/index.ts (issue #5799, lot L3):
 * the bot mail addresses and their read route, the inbound mail route, the SMS
 * conversation, the phone-line conversation, the public reception and the
 * inbound telephony route. Pure move from server/index.ts (one zone, one
 * factory, host through getHost like the leaves). */
import { mailIsCalendarInvite } from "../../shared/direct-triggers.ts";
import { listedRoutine } from "../routines/routine-lookup.ts";
import { normalizePhone } from "../../shared/allowed-recipients.ts";
import { personLanguageCode } from "../people/person-words.ts";
import { unprovenSourceOf } from "../messages/written-by.ts";
import { personActive } from "../index-leaves/botMailOwner.ts";
import { createBotInboundMailReadRoutes } from "../routes/bot-inbound-mail.ts";
import { BOT_MAIL_ASSERTION_ACTORS, botmailEvent, botmailTaggedPrompt, createBotInboundMailRoute, senderDomain } from "./bot-inbound-mail.ts";
import { TELEPHONY_ASSERTION_ACTORS, createBotInboundTelephonyRoute } from "../bots/bot-inbound-telephony.ts";
import { PublicReceptionTurns, drawServerCard } from "../bots/public-reception.ts";
import { SmsConversation } from "../sms-conversation.ts";
import { BotMailAddresses } from "./bot-mail-addresses.ts";
import type { MemberPerson } from "../org/org-member-routes.ts";
import type { AgentCaller } from "../agent-api.ts";
import type { HarnessChoice } from "../index-leaves/harnessChoice.ts";

export type Host = Record<string, any>;

export function createMailInboundArea(getHost: () => Host): any {
  const host = getHost;
// 2026-10-21 (B21 / iOS CO5): the bots' own email addresses, from the
// Perspicax relay (server/mail/bot-mail-addresses.ts, contract B), and the
// delivery route (server/mail/bot-inbound-mail.ts, contract A, wired before the
// session gate with the member API).
const botMailAddresses = new BotMailAddresses({
  link: () => (host().IDENTITY.kind === "perspicax" ? host().perspicaxDirectory : null),
  bots: () => host().store.bots.map((bot) => ({ id: bot.id, name: bot.name, ownerSub: host().botMailOwner(bot.id)?.sub ?? null }))
});
host().ROUTES.push(createBotInboundMailReadRoutes({
  bot: (id) => host().store.bot(id),
  organization: () => host().IDENTITY.kind === "perspicax" && Boolean(host().perspicaxDirectory),
  address: (botId) => botMailAddresses.forBot(botId),
  // v2 (decision 4): the person acting owns the bot; their Perspicax id
  ownerSub: (auth, botId) => {
    const owner = host().botMailOwner(botId);
    const acting = auth.kind === "session" ? auth.session.principalId?.trim().toLowerCase() : host().localPrincipalId();
    return owner?.sub && acting && acting === owner.principalId ? owner.sub : null;
  },
  setLocalPart: (botId, sub, localPart) => botMailAddresses.setLocalPart(botId, sub, localPart),
  record: (auth, row) => host().appendAdminAction(host().DATA_DIR, {
    category: "bot",
    action: "bot-mail.address-changed",
    target: { kind: "bot", id: row.botId, name: host().store.bot(row.botId)?.name ?? "" },
    after: { address: row.address },
    actor: host().orgAuditActor(auth)
  })
}));

/** v2 (S3): a bot deleted or given to another owner: Perspicax's list follows. */
function botMailResync(): void {
  try {
    void botMailAddresses.resync().catch(host().reportBackgroundError);
  } catch {
    /* before start-up finished: the first read syncs */
  }
}
/** Bot email keeps the trigger's tool confinement except when the current
 * owner explicitly runs their own configured routine at confirmed Full.
 * The inbound email remains untrusted in either case. */
const inboundMail = createBotInboundMailRoute({
  identity: () => host().IDENTITY.kind,
  publicOrigin: () => (host().IDENTITY.kind === "perspicax" ? host().IDENTITY.publicOrigin.replace(/\/+$/, "") : null),
  linkServerId: () => host().perspicaxDirectory?.serverId() ?? null,
  verify: (token, audience, serverId) => {
    if (!host().oidcRp) throw new Error("This server has no identity provider configured.");
    return host().oidcRp.verifyConsoleAssertion(token, audience, serverId, BOT_MAIL_ASSERTION_ACTORS);
  },
  bot: (id) => {
    const bot = host().store.bot(id);
    return bot ? { id: bot.id, name: bot.name } : null;
  },
  owner: (id) => host().botMailOwner(id),
  triggers: (botId) => host().webhooks.list().filter((hook) => hook.enabled && hook.botId === botId && hook.source?.type === "botmail").map((hook) => hook.id),
  ingest: (id, event, key) => host().webhooks.ingest(id, event, key),
  // Plus-tag routing: name+tag@ wakes only the routine(s)
  // of this bot with that mailAlias. Untagged mail keeps botmail triggers.
  routines: (botId) => (host().routines?.listRoutines() ?? [])
    .filter((routine) => routine.botId === botId)
    .map((routine) => ({
      id: routine.id,
      botId: routine.botId,
      name: routine.name,
      enabled: routine.enabled,
      suspended: Boolean(routine.suspended),
      ...(routine.mailAlias ? { mailAlias: routine.mailAlias } : {})
    })),
  wakeRoutine: (routineId, event, dedupeKey) => {
    const routine = listedRoutine(host().routines, routineId);
    if (!routine || !routine.enabled || routine.suspended) return null;
    const now = Date.now();
    // Synthetic webhook id: missing from the trigger list, so S2 confinement
    // treats the run as a mail-woken one (botmailRunConfined fail-closed).
    const webhookId = `mail-tag:${routine.id}`;
    const prior = host().routines!.webhookRunReceipt(webhookId, dedupeKey);
    const run = host().routines!.enqueueWebhook({
      webhookId,
      webhookName: routine.name,
      prompt: botmailTaggedPrompt(routine.prompt, event, now, dedupeKey), own: routine.prompt,
      botId: routine.botId,
      runOn: routine.runOn,
      deliveryId: dedupeKey,
      receivedAt: now,
      routineId: routine.id
    });
    return { runId: run.id, deliveryId: dedupeKey, duplicate: Boolean(prior) };
  },
  // 2026-10-30: an email no routine took wakes the bot (its proactive
  // mode), confined like a mail-woken run
  unhandled: (botId, mail) => {
    const event = botmailEvent(mail);
    const domain = senderDomain(mail.from.address);
    // 2026-11-08 (#2691): an invitation by email wakes the calendar trigger
    const invite = mailIsCalendarInvite(mail.attachments);
    host().offerProactive({
      botId, source: invite ? "calendar" : "mail", key: `mail:${mail.dedupeKey}`, confined: true,
      from: mail.from.address,
      label: invite ? `Invitation from ${domain || "an unknown domain"}` : `Email from ${domain || "an unknown domain"}`,
      summary: `${mail.from.address}: ${mail.subject.trim() || "(no subject)"}`,
      detail: `Subject: ${mail.subject.trim() || "(no subject)"}\n${event.text ?? ""}`,
      hops: 0
    });
  },
  record: (row) => host().appendAdminAction(host().DATA_DIR, {
    category: "webhook",
    action: "bot-mail.delivered",
    target: { kind: "bot", id: row.botId, name: row.botName },
    after: { triggers: row.triggers, delivered: row.delivered, duplicate: row.duplicate, ignored: row.ignored, sender: row.sender },
    actor: { kind: "person", principalId: row.ownerPrincipalId, via: "perspicax-mail" }
  })
});
// 2026-10-26 (Perspicax Voice, phase 2): a text or a call on the owner's
// phone line wakes the chosen bot's Bot phone triggers
// (server/bots/bot-inbound-telephony.ts), wired before the session gate with the
// member API and bot email. Same owner rule as bot email.
/** The bot's words after a line of the person's, as one text: its own text
 * replies only (no tool row, no other bot's line). */
const smsConversation = new SmsConversation({
  send: async ({ person, sub, botId, from, text, label, via, proven }) => {
    const bot = host().store.bot(botId);
    if (!bot) return { ok: false, error: "no such bot" };
    const directoryName = host().personDisplayName(host().principals.byId(person)) || "";
    // Prefer the telephony human label so the message never falls through to
    // "AI client (Perspicax)" when the directory name is empty.
    const member: MemberPerson = { principalId: person, sub, name: label.trim() || directoryName, admin: false, actor: "perspicax-voice" };
    // the bot's one conversation with the person (#1586), started when they have none
    const threadId = host().conversationOrStart(bot, person);
    if (!threadId) return { ok: false, error: "no conversation" };
    if (host().store.isConfidentialThread(threadId)) return { ok: false, error: "confidential conversation" };
    const sent = await host().performAsMember(member, { method: "POST", path: `/api/bots/${encodeURIComponent(botId)}/messages`, // a proven person wrote it; a line known by the number shown alone never says so (server/messages/written-by.ts)
      body: { text, threadId, ...(proven ? { typed: true } : { unproven: via, unprovenBy: unprovenSourceOf(from, via) }) } });
    if (sent.status >= 300) return { ok: false, error: String((sent.body as { error?: unknown })?.error ?? `refused (${sent.status})`) };
    const message = (sent.body as { message?: { id?: unknown; sender?: { id?: unknown; name?: unknown } } })?.message;
    const messageId = message?.id;
    if (typeof messageId === "string") {
      const existingId = typeof message?.sender?.id === "string" ? message.sender.id : person;
      const viaLabel = via === "call" ? "via call" : "via text message";
      host().store.patchMessage(threadId, messageId, {
        via,
        sender: { name: label.trim() || directoryName || viaLabel, id: existingId },
      });
    }
    // #4046: the route says how it took the words (steered into the running
    // turn, queued behind it, or a turn of their own)
    const receipt = sent.body as { steered?: unknown; queued?: unknown };
    const delivery = receipt?.steered === true ? "steered" : receipt?.queued === true ? "queued" : "started";
    return { ok: true, threadId, messageId: typeof messageId === "string" ? messageId : "", delivery };
  },
  state: (botId, threadId) => host().agentTurnState(botId, threadId),
  replyAfter: host().smsReplyAfter,
  receivedAt: (messageId) => host().handoffs.receivedAt(messageId),
  textBack: async ({ person, botId, to, body }) => {
    const answer = await host().reachMeVoice(person, botId, "voice_sms", { to, body });
    return answer.ok;
  },
  language: (person) => host().reachMeLanguage(person)
});
/** #4241: the person's own conversation with a bot a phone event writes
 * in (started when they have none); null when it is confidential. */
function phoneLineConversation(botId: string, person: string): string | null {
  const bot = host().store.bot(botId);
  if (!bot) return null;
  const threadId = host().conversationOrStart(bot, person);
  return threadId && !host().store.isConfidentialThread(threadId) ? threadId : null;
}
/** #4241: a message left at the line's public reception, one turn of the
 * line's bot in its owner's conversation (server/bots/public-reception.ts).
 * Its card takes the keyed form of a turn the person did not start (#4238,
 * the ask_choice route below), recorded in the same ledger. The caller is
 * anyone: the turn is confined like an email's (D-20261222-003), from its row
 * to the answer to its card, until the person writes there themselves
 * (server/index-leaves/botmailConfined.ts). */
const publicReception = new PublicReceptionTurns({
  conversation: phoneLineConversation,
  // the caller's words: a button pressed under them answers a confined turn's row; the key of their card says whose it is
  append: (threadId, row, key) => host().store.appendMessage(threadId, { role: "bot", kind: "text", text: row.text, via: "call", confinedTurn: true, receptionKey: key, ...(row.callerData ? { callerData: true } : {}) })?.id ?? null,
  remove: (threadId, messageId) => { host().store.removeMessage(threadId, messageId); },
  busy: host().threadBusy,
  start: async ({ botId, threadId, person, prompt, settled }) => {
    let refused = false;
    await host().startTurn(botId, prompt, {
      threadId, cardContinuation: true, publicReception: true, provenance: "unproven", ...host().botmailConfined.setOff({ confined: true }, threadId), speaker: { origin: "person", principalId: person },
      onDispatchError: () => { refused = true; },
      onTurnSettled: settled,
    });
    return !refused;
  },
  taken: (threadId) => host().peerOutcomeLedger.take(threadId),
  raise: ({ botId, threadId, person, card, at }) => {
    const bot = host().store.bot(botId);
    if (!bot) return false;
    return drawServerCard(at, {
      // no turn drew it (it could not start, or the conversation stayed busy): the answer is confined all the same
      confine: (from) => { host().botmailConfined.setOff({ confined: true }, threadId, from); },
      draw: () => {
        let raised: { messageId?: string } | null = null;
        const { ok } = host().createAgentCard({
          store: host().store, bot, threadId, input: card,
          approvalLevel: host().sourceApprovalMode(bot.id, threadId),
          personLanguage: host().languageOfPerson(person),
          raiseQuestion: (choice: HarnessChoice) => (raised = host().raiseHarnessQuestion(threadId, choice, "output")),
          askKeys: host().askKeysFor(bot, threadId, threadId),
          peerOutcome: { record: () => {}, answered: (key: string) => host().answeredItemCard(bot, threadId, key) },
        });
        const row = ok && raised?.messageId ? host().store.messageById(threadId, raised.messageId) : null;
        return row ? { id: row.id, at: row.at } : ok;
      },
      date: (messageId, to) => { host().store.patchMessage(threadId, messageId, { at: to }); },
    });
  },
  language: (person) => personLanguageCode(host().languageOfPerson(person)),
  log: (line) => console.info(line),
});
const inboundTelephony = createBotInboundTelephonyRoute({
  identity: () => host().IDENTITY.kind,
  publicOrigin: () => (host().IDENTITY.kind === "perspicax" ? host().IDENTITY.publicOrigin.replace(/\/+$/, "") : null),
  linkServerId: () => host().perspicaxDirectory?.serverId() ?? null,
  verify: (token, audience, serverId) => {
    if (!host().oidcRp) throw new Error("This server has no identity provider configured.");
    return host().oidcRp.verifyConsoleAssertion(token, audience, serverId, TELEPHONY_ASSERTION_ACTORS);
  },
  bot: (id) => {
    const bot = host().store.bot(id);
    return bot ? { id: bot.id, name: bot.name } : null;
  },
  owner: (id) => host().botMailOwner(id),
  triggers: (botId) => host().webhooks.list().filter((hook) => hook.enabled && hook.botId === botId && hook.source?.type === "telephony").map((hook) => hook.id),
  ingest: (id, event, key, delivery) => host().webhooks.ingest(id, event, key, delivery),
  callResult: (input) => {
    const outcome = host().outbound.callResult(input);
    // a finished call's commitments wait for the next capture (lot 4); a
    // result delivered again ("already") is not remembered twice
    if (outcome === "applied") host().lotFour.remember(input.sub, input.result, input.botId);
    return outcome;
  },
  callProgress: (input) => host().outbound.callProgress({
    sub: input.sub,
    ref: input.progress.ref,
    callSid: input.progress.callSid,
    phase: input.progress.phase,
    calleeName: input.progress.calleeName,
    personAnswered: input.progress.personAnswered,
    personAnsweredAt: input.progress.personAnsweredAt,
    lines: input.progress.lines,
    events: input.progress.events,
  }),
  // 2026-10-29 / #2194: the person texting or speaking to their own bot
  // (server/sms-conversation.ts) lands in the unified chat.
  ownText: (input) => smsConversation.start({
    person: input.ownerPrincipalId.trim().toLowerCase(),
    sub: input.sub,
    botId: input.botId,
    from: input.from,
    text: input.text,
    label: input.label,
    via: input.via,
    proven: input.proven,
  }),
  // #2194: allowlisted SMS contact persona + owner notices in the unified chat.
  allowlistedContact: (ownerPrincipalId, from) => {
    const number = normalizePhone(from);
    return number ? host().phoneLineContacts.get(ownerPrincipalId, number) : null;
  },
  noticeUnknown: (ownerPrincipalId) => host().phoneLineContacts.settings(ownerPrincipalId).noticeUnknown,
  // 2026-11-08 (#2691): a text no Bot phone trigger took wakes the bot
  // through its direct text trigger, confined like a mail wake
  unhandled: ({ botId, ownerPrincipalId, key, from, label, text }) => {
    host().offerProactive({
      botId, source: "sms", key, confined: true, from, runAs: ownerPrincipalId,
      label, summary: text.slice(0, 140), detail: text, hops: 0
    });
  },
  // #4241: a message left at the line's public reception
  publicReception: ({ ownerPrincipalId, botId, message }) => publicReception.deliver({ botId, person: ownerPrincipalId, message }),
  ownerNotice: ({ ownerPrincipalId, botId, text, via, callerData }) => {
    try {
      const threadId = phoneLineConversation(botId, ownerPrincipalId);
      if (!threadId) return false;
      host().store.appendMessage(threadId, { role: "bot", kind: "text", text, ...(via ? { via } : {}), ...(callerData ? { callerData: true } : {}) });
      return true;
    } catch (error) {
      console.warn(`[telephony-inbound] owner notice failed (${error instanceof Error ? error.name : "error"})`);
      return false;
    }
  },
  // #4236: on a handed call, the person on the call reaches the bot under
  // the list_agents rule (own or shared), active and not turned off.
  reaches: async (sub, botId) => {
    if (host().IDENTITY.kind !== "perspicax") return null;
    const person = host().principals.bySubject(host().IDENTITY.issuer, sub);
    if (!person) return null;
    const caller: AgentCaller = { kind: "person", id: person.id, name: host().adminPerson(person.id).name, sub, admin: person.orgRole === "admin", scopes: new Set(), via: "perspicax-voice" };
    const reached = (await host().agentsReachedBy(caller)).some((agent: { id: string }) => agent.id === botId);
    if (!reached) return null;
    return { principalId: person.id, active: personActive(host().perspicaxDirectory?.directory(), person, sub) };
  },
  record: (row) => host().appendAdminAction(host().DATA_DIR, {
    category: "webhook",
    action: row.notice ? "bot-phone.notice" : "bot-phone.delivered",
    target: { kind: "bot", id: row.botId, name: row.botName },
    after: { event: row.event, caller: row.caller, authenticated: row.authenticated, triggers: row.triggers, delivered: row.delivered, duplicate: row.duplicate, ignored: row.ignored },
    actor: { kind: "person", principalId: row.ownerPrincipalId, via: "perspicax-voice" }
  })
});

  return { botMailAddresses, botMailResync, inboundMail, smsConversation, phoneLineConversation, publicReception, inboundTelephony };
}
