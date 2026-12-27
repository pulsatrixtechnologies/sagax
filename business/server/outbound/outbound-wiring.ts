// SPDX-License-Identifier: LicenseRef-Sagax-Public-1.0
// Copyright 2026 Pulsatrix Technologies inc. See business/LICENSE.
// R13 wiring (parité the reference design V4, 59, 83), kept out of server/index.ts: the
// phone call cards (business/server/outbound/outbound-calls.ts) and the purchase cards of the
// payment vault (server/vault/credential-vault.ts) in the conversation, the
// person's answer routes, the Primary Bot's pending list, and the wake-up
// that tells the bot what the person answered.
//
// A card row is an ordinary bot row with `outbound` (shared/wire.ts) and a
// plain `text` for clients that do not draw it. It never holds a card
// number, a security code, or an id in its words.
import { randomBytes } from "node:crypto";

import { formatPhone, ownerCallToPlaceArgs, PHONE_CALL_OWNER_TOOL, PLACE_PHONE_CALL_TOOL } from "../../../shared/outbound-call.ts";
import type { OutboundLayerHooks } from "../../../server/outbound-features.ts";
import { lineVerifies } from "../../../server/reach-me/sms.ts";
import { dedupeLiveLines } from "../../../shared/phone-call-live.ts";
import { PHONE_CALL_CONSENT_APPROVE, PHONE_CALL_CONSENT_DECLINE } from "../../../shared/phone-call-consent.ts";
import { purchaseContents } from "../../../shared/payment-vault.ts";
import { walletName } from "../../../shared/single-use-card.ts";
import { trackingLine } from "../../../shared/order-tracking.ts";
import type { OutboundCallResult, OutboundCard } from "../../../shared/wire.ts";
import type { PurchaseListing } from "../../../server/vault/credential-vault.ts";
import {
  applyResult, callAnswerNote, callCard, callCardText, callResultNote, callWords, OutboundCalls, placePhoneCall,
  type IncomingCallResult, type OutboundCallRecord, type PlaceCallDeps,
  type PlacedCall,
} from "./outbound-calls.ts";
import { hangUpLiveCall, sendDtmfLiveCall, takeOverLiveCall, type LiveCallPatch } from "../phone-call-control.ts";
import { PhoneCallConsentStore } from "../../../server/phone/phone-call-consent.ts";
import type { PrimaryCard, PrimaryDecision } from "../../../server/approvals/primary-approvals.ts";
import { ORG_ALWAYS_ALLOW_OFF, standingGrantsAllowed } from "../../../server/rules/custom-rules-org.ts";
import { createOutboundCallRoutes, type OutboundCallRouteDeps } from "../outbound-calls-routes.ts";
import type { InternalRouteHandler } from "../../../server/routes/internal-route.ts";
import { PASS, type RouteHandler } from "../../../server/routes/table.ts";
import type { Message } from "../../../server/store.ts";

export interface OutboundWiringDeps {
  dataDir: string;
  store: {
    messagesFor(threadId: string): Message[];
    appendMessage(threadId: string, message: Omit<Message, "id" | "at">): Message;
    patchMessage(threadId: string, messageId: string, patch: Partial<Message>): Message | null;
  };
  botName(botId: string): string;
  personName(botId: string, threadId: string): string;
  language(): "fr" | "en";
  twilio(turn: { threadId: string; generation: string; botId: string }, args: Record<string, unknown>): ReturnType<NonNullable<PlaceCallDeps["voice"]>>;
  /** #4304: twilio_api_write as the person outside any running turn (a
   * short-lived connection on their own access): the person's End call on
   * the card, and a bot's hang up when its turn holds no connection. */
  personTwilio?(principalId: string, botId: string, args: Record<string, unknown>): ReturnType<NonNullable<PlaceCallDeps["voice"]>>;
  /** Perspicax voice_call as the person outside any running turn (their own
   * access, a short-lived connection): the person's Take over on the card,
   * and a bot's transfer when its turn holds no connection. */
  personVoice?(principalId: string, botId: string, args: Record<string, unknown>): ReturnType<NonNullable<PlaceCallDeps["voice"]>>;
  /** Run `fn` after `ms` (tests pass their own clock). */
  /** Perspicax voice_call as the person who speaks in the turn (their own
   * line and key). Absent: no Perspicax on this server. */
  voice?(turn: { threadId: string; generation: string; botId: string }, args: Record<string, unknown>): ReturnType<NonNullable<PlaceCallDeps["voice"]>>;
  /** A call is said to be made on behalf of the person who asked for it:
   * their name (else personName). */
  principalName?(principalId: string): string | undefined;
  /** The person's Perspicax id (the `sub` Perspicax signs), or null. */
  principalSub?(principalId: string): string | null;
  /** Start the bot's next turn with this note (index.ts dispatchSecretResume). */
  wake(botId: string, threadId: string, messageId: string, prompt: string, /** the number talked with, when the note holds what was said */ called?: string): void;
  now?: () => number;
  /** Server log line (never a number or a key). */
  log?(line: string): void;
  /** Person's approval level for this turn: Auto may skip the per-call card. */
  approvalMode?(botId: string, threadId: string): string | undefined;
  /** Asks the person about a call of a turn something from outside woke, before it leaves (server/outbound-features.ts). */
  asksCall?: OutboundLayerHooks["asksCall"];
  /** phone_call_owner (#2194): the person's Reach me SMS number for this bot. */
  ownerSmsNumber?(principalId: string, botId: string): string | undefined;
  /** phone_call_owner: read voice_line as the person (turn already mounted). */
  voiceLine?(turn: { threadId: string; generation: string; botId: string }): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
}

/** The purchase card as the conversation draws it. */
export function purchaseOutboundCard(listing: PurchaseListing, botName: string): OutboundCard {
  const status: OutboundCard["status"] = listing.status === "pending" ? "pending"
    : listing.status === "denied" ? "denied"
      : listing.doneAt ? "done" : "approved";
  return {
    kind: "purchase",
    id: listing.id,
    status,
    botName,
    merchant: listing.merchant,
    amount: listing.amount,
    currency: listing.currency,
    cardLabel: listing.wallet ? walletName(listing.wallet) : `${listing.cardBrand.charAt(0).toUpperCase()}${listing.cardBrand.slice(1)} •••• ${listing.cardLast4}`,
    ...(listing.items?.length ? { items: listing.items } : {}),
    ...(listing.flights?.length ? { flights: listing.flights } : {}),
    ...(listing.orderRef ? { orderRef: listing.orderRef } : {}),
    ...(listing.receipt ? { declared: true } : {}),
    ...(listing.mismatch && listing.receipt?.total ? { mismatchTotal: listing.receipt.total } : {}),
    ...(listing.via ? { via: listing.via } : {}),
    ...(listing.tracking ? { tracking: listing.tracking } : {}),
  };
}

export function purchaseCardFallback(listing: PurchaseListing): string {
  const contents = purchaseContents(listing);
  if (listing.doneAt) return `Purchased${contents ? ` ${contents}` : ""} at ${listing.merchant}, ${listing.amount} ${listing.currency}${listing.orderRef ? `, order ${listing.orderRef}` : ""}.${listing.tracking ? ` ${trackingLine(listing.tracking)}.` : ""}`;
  if (listing.status === "denied") return `Purchase at ${listing.merchant} declined.`;
  if (listing.status === "pending") return `${listing.title} ${listing.line}`;
  return `Purchase at ${listing.merchant}, ${listing.amount} ${listing.currency}: allowed.`;
}

/** What a Primary Bot's answer means on a phone call or a purchase card:
 * this once, always (#2091: a purchase keeps the site in the bot's
 * allowance, a call keeps the number), or no. 2026-11-06 (the maintainer: the Primary
 * Bot does everything on the person's behalf, no human click exception): a
 * call is allowed by the Primary Bot like the person, the number it
 * confirms being the card's own (`number`). An organization rule Refuser /
 * Demander d'abord, the person's Ask/Deny rules and holds still gate the
 * place_phone_call tool before any card; "Toujours permettre" off keeps
 * Always out. */
export function primaryOutboundDecision(kind: "call" | "purchase", body: { behavior?: unknown; always?: unknown; rule?: unknown }, number?: string): { decision: string; confirmedTo?: string; confirmed?: true } | { refused: string } {
  if (body.behavior === "deny") return { decision: "deny" };
  if (body.behavior !== "allow") return { refused: "Answer allow or deny." };
  const always = body.always === true || body.rule === "allow";
  if (kind === "purchase") return { decision: always ? "always" : "once" };
  if (!number) return { refused: "This call card is no longer waiting. Call action list." };
  if (always && !standingGrantsAllowed()) return { refused: ORG_ALWAYS_ALLOW_OFF.error };
  return { decision: always ? "always" : "call", confirmedTo: number, confirmed: true };
}

/** A purchase waiting on the person, in the Primary Bot's list: allow this
 * once, always on this site, or deny. */
export function primaryPurchaseCard(purchase: PurchaseListing, botName: string, needsKey: boolean): PrimaryCard {
  return {
    threadId: purchase.threadId,
    requestId: purchase.id,
    botId: purchase.botId,
    botName,
    at: purchase.createdAt,
    title: purchase.title,
    line: purchase.line,
    kind: "permission",
    needsKey,
    options: ["allow", "always_allow", "deny"],
    always: "rule",
    alwaysScope: `purchases at ${purchase.domain} by this bot`,
  };
}

/** The card's line once the person is on the call (their own part is never
 * transcribed), in the call's language. */
export function onTheCallLine(language: "fr" | "en"): string {
  return language === "fr" ? "Tu es sur l'appel." : "You're on the call.";
}

/** The bot's mid-call controls (DTMF, take over, hang up) and the person's
 * End call and Take over on the live card. */
function liveCallControls(
  deps: OutboundWiringDeps,
  calls: OutboundCalls,
  patchLive: (row: OutboundCallRecord, change: LiveCallPatch) => void,
  phaseOf: (row: OutboundCallRecord) => OutboundCard["phase"],
) {
  /** #4304: a live call is reached through the turn's connection when it
   * holds one, else on the person's own access outside any turn (the call
   * runs on after the turn that placed it ended). */
  const twilioFor = (turn: { threadId: string; generation: string; botId: string }, principalId: string) =>
    async (callArgs: Record<string, unknown>) => {
      const answer = await deps.twilio(turn, callArgs);
      if (answer.ok || answer.code !== "profile_not_mounted" || !deps.personTwilio) return answer;
      return deps.personTwilio(principalId, turn.botId, callArgs);
    };
  /** The same reach for voice_call (the take over). */
  const voiceFor = (turn: { threadId: string; generation: string; botId: string }, principalId: string) =>
    async (callArgs: Record<string, unknown>) => {
      const answer = deps.voice
        ? await deps.voice(turn, callArgs)
        : { ok: false as const, code: "profile_not_mounted", error: "Perspicax is not linked on this server" };
      if (answer.ok || answer.code !== "profile_not_mounted" || !deps.personVoice) return answer;
      return deps.personVoice(principalId, turn.botId, callArgs);
    };
  return {
    async sendDtmf(context: { principalId: string | null; botId: string; threadId: string; generation: string }, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }> {
      if (!context.principalId) return { text: "No person on this conversation.", isError: true };
      const turn = { threadId: context.threadId, generation: context.generation, botId: context.botId };
      return sendDtmfLiveCall({
        calls,
        twilio: twilioFor(turn, context.principalId),
        patchLive,
        now: deps.now,
      }, { principalId: context.principalId, botId: context.botId, threadId: context.threadId, digits: args.digits, callId: typeof args.call_id === "string" ? args.call_id : undefined });
    },

    /** The bot's `transfer` (live call card lot 4): the same Perspicax
     * take over as the person's button, to the person's own verified
     * number. A refusal is said to the bot and shown on the card; the call
     * stays with the bot. */
    async transfer(context: { principalId: string | null; botId: string; threadId: string; generation: string }, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }> {
      if (!context.principalId) return { text: "No person on this conversation.", isError: true };
      const turn = { threadId: context.threadId, generation: context.generation, botId: context.botId };
      const callId = typeof args.call_id === "string" ? args.call_id : undefined;
      const asked = typeof args.to === "string" ? args.to : undefined;
      const outcome = await takeOverLiveCall({
        calls,
        voice: voiceFor(turn, context.principalId),
        patchLive,
        now: deps.now,
        log: deps.log,
      }, {
        principalId: context.principalId, botId: context.botId, threadId: context.threadId, callId,
        takeOverTo: asked ?? deps.ownerSmsNumber?.(context.principalId, context.botId),
      });
      const row = calls.liveFor({ principalId: context.principalId, botId: context.botId, threadId: context.threadId, callId });
      if (outcome.isError) {
        if (row && outcome.code !== "not_live") patchLive(row, { appendLines: [{ speaker: "system", text: outcome.text, at: (deps.now ?? Date.now)() }] });
        return { text: `${outcome.text} The call stays with your voice. Tell the person.`, isError: true };
      }
      return { text: outcome.text };
    },

    async hangUp(context: { principalId: string | null; botId: string; threadId: string; generation: string }, args: Record<string, unknown> = {}): Promise<{ text: string; isError?: boolean }> {
      if (!context.principalId) return { text: "No person on this conversation.", isError: true };
      const turn = { threadId: context.threadId, generation: context.generation, botId: context.botId };
      return hangUpLiveCall({
        calls,
        twilio: twilioFor(turn, context.principalId),
        patchLive,
        now: deps.now,
      }, { principalId: context.principalId, botId: context.botId, threadId: context.threadId, callId: typeof args.call_id === "string" ? args.call_id : undefined });
    },

    /** Person End call on the live card. #4304: a call not placed yet is
     * not live (the card offers no End call then); a call already over (its
     * result in, or its card ended) is left alone, nothing is attempted;
     * the person's own access reaches the call outside any turn; a failure
     * reads as one plain sentence, never a connection's internal words. */
    async personHangUp(principalId: string, callId: string): Promise<{ ok: true } | { error: string; status: number; code: string }> {
      const row = calls.get(callId);
      if (!row || row.principalId !== principalId) return { error: "No such call", status: 404, code: "unknown_call" };
      if (row.request.mode !== "conversation") return { error: "This call is not live.", status: 409, code: "not_live" };
      if (row.status === "approved" || row.status === "placing") return { error: "This call is not live yet.", status: 409, code: "not_live" };
      if (row.status !== "placed" || row.result || phaseOf(row) === "ended") return { ok: true };
      const turn = { threadId: row.threadId, generation: "person-hangup", botId: row.botId };
      const outcome = await hangUpLiveCall({
        calls,
        twilio: deps.personTwilio ? (callArgs) => deps.personTwilio!(principalId, row.botId, callArgs) : twilioFor(turn, principalId),
        patchLive,
        now: deps.now,
        log: deps.log,
      }, { principalId, botId: row.botId, threadId: row.threadId, callId });
      if (outcome.isError) {
        deps.log?.(`outbound person hang_up ${row.id} failed: ${outcome.text}`);
        return { error: "The call could not be ended. Try again in a moment.", status: 502, code: "hangup_failed" };
      }
      return { ok: true };
    },

    /** Person Take over on the live card (live call card lot 4): only the
     * person who asked for the call (else 404, as End call); their own
     * phone rings at once, their "Reach me" number when it is verified on
     * the line. A refusal reads as one plain sentence; the bot keeps
     * talking. */
    async personTakeOver(principalId: string, callId: string): Promise<{ ok: true; to?: string } | { error: string; status: number; code: string }> {
      const row = calls.get(callId);
      if (!row || row.principalId !== principalId) return { error: "No such call", status: 404, code: "unknown_call" };
      if (row.request.mode !== "conversation" || row.status !== "placed" || row.result || phaseOf(row) === "ended") {
        return { error: "This call is not under way.", status: 409, code: "not_live" };
      }
      const turn = { threadId: row.threadId, generation: "person-takeover", botId: row.botId };
      const outcome = await takeOverLiveCall({
        calls,
        voice: deps.personVoice ? (callArgs) => deps.personVoice!(principalId, row.botId, callArgs) : voiceFor(turn, principalId),
        patchLive,
        now: deps.now,
        log: deps.log,
      }, { principalId, botId: row.botId, threadId: row.threadId, callId, takeOverTo: deps.ownerSmsNumber?.(principalId, row.botId) });
      if (outcome.isError) {
        deps.log?.(`outbound person take_over ${row.id} failed: ${outcome.code ?? "error"}`);
        if (outcome.code === "not_live") return { error: "This call is not under way with the bot yet. Try again once it answers.", status: 409, code: "not_live" };
        if (outcome.code === "taken_over") return { error: "This call is already being transferred to you.", status: 409, code: "taken_over" };
        if (outcome.code === "no_take_over_number") return { error: "No verified number of yours to ring. Verify one on your Perspicax Voice line.", status: 409, code: "no_take_over_number" };
        return { error: "The call could not be transferred. The bot stays on the call.", status: 502, code: "takeover_failed" };
      }
      return { ok: true, ...(outcome.to ? { to: outcome.to } : {}) };
    },
  };
}

export function outboundWiring(deps: OutboundWiringDeps) {
  const calls = new OutboundCalls(deps.dataDir, deps.now);
  const consent = new PhoneCallConsentStore(deps.dataDir, deps.now);

  function rowOf(threadId: string, id: string, messageId?: string): Message | undefined {
    const rows = deps.store.messagesFor(threadId);
    return (messageId ? rows.find((row) => row.id === messageId && row.outbound?.id === id) : undefined)
      ?? rows.find((row) => row.outbound?.id === id);
  }

  /** Write or update the card row; its id. */
  function upsert(threadId: string, card: OutboundCard, text: string, messageId?: string): string | undefined {
    const existing = rowOf(threadId, card.id, messageId);
    if (existing) {
      deps.store.patchMessage(threadId, existing.id, { outbound: card, text });
      return existing.id;
    }
    try {
      return deps.store.appendMessage(threadId, { role: "bot", kind: "text", text, outbound: card }).id;
    } catch {
      // the thread is gone: the record stands, Settings and the Primary Bot still see it
      return undefined;
    }
  }

  function callRow(row: OutboundCallRecord, messageId?: string, result?: OutboundCallResult, live?: Partial<OutboundCard>): string | undefined {
    const existing = rowOf(row.threadId, row.id, messageId);
    const prior = existing?.outbound;
    const mergedLive: Partial<OutboundCard> = {
      ...(prior?.phase ? { phase: prior.phase } : {}),
      ...(prior?.liveStartedAt ? { liveStartedAt: prior.liveStartedAt } : {}),
      ...(prior?.liveAnsweredAt ? { liveAnsweredAt: prior.liveAnsweredAt } : {}),
      ...(prior?.liveTranscript ? { liveTranscript: prior.liveTranscript } : {}),
      ...(prior?.liveEvents ? { liveEvents: prior.liveEvents } : {}),
      ...(prior?.calleeName ? { calleeName: prior.calleeName } : {}),
      ...(prior?.recordingUrl ? { recordingUrl: prior.recordingUrl } : {}),
      ...(prior?.takeOver ? { takeOver: prior.takeOver } : {}),
      ...live,
    };
    const card = callCard(row, deps.botName(row.botId), mergedLive);
    const withResult = result ? { ...card, result, phase: "ended" as const } : card;
    return upsert(row.threadId, withResult, callCardText(row), messageId);
  }

  function patchLive(row: OutboundCallRecord, change: LiveCallPatch): void {
    const existing = rowOf(row.threadId, row.id, row.messageId);
    if (!existing?.outbound) return;
    const { takeOver: _prior, ...kept } = existing.outbound;
    const takeOver = change.takeOver === null ? undefined : change.takeOver ?? existing.outbound.takeOver;
    const lines = change.appendLines?.length
      ? dedupeLiveLines([...(change.liveTranscript ?? existing.outbound.liveTranscript ?? []), ...change.appendLines]).slice(-200)
      : change.liveTranscript;
    const outbound: OutboundCard = {
      ...kept,
      ...(takeOver ? { takeOver } : {}),
      ...(change.phase ? { phase: change.phase } : {}),
      ...(change.liveStartedAt ? { liveStartedAt: change.liveStartedAt } : {}),
      ...(change.liveAnsweredAt ? { liveAnsweredAt: change.liveAnsweredAt } : {}),
      ...(change.calleeName ? { calleeName: change.calleeName } : {}),
      ...(change.recordingUrl ? { recordingUrl: change.recordingUrl } : {}),
      ...(lines ? { liveTranscript: lines } : {}),
      ...(change.liveEvents ? { liveEvents: change.liveEvents } : {}),
    };
    deps.store.patchMessage(row.threadId, existing.id, { outbound, text: callCardText(row) });
  }

  function stageConsentCard(_principalId: string, botId: string, threadId: string): string {
    const requestId = `pcc_${randomBytes(8).toString("hex")}`;
    const data = consent.pendingCard({ requestId, botId, threadId });
    const fr = deps.language() === "fr";
    const approve = fr ? PHONE_CALL_CONSENT_APPROVE[1] : PHONE_CALL_CONSENT_APPROVE[0];
    const decline = fr ? PHONE_CALL_CONSENT_DECLINE[1] : PHONE_CALL_CONSENT_DECLINE[0];
    try {
      // a one-time consent that turns phone calls on for the person's bots:
      // a setting, never an approval of one call; full-access: exempt
      deps.store.appendMessage(threadId, {
        role: "bot",
        kind: "options",
        text: "Phone calls need your consent once before a bot may place them.",
        card: {
          requestId,
          title: fr ? "Autoriser les appels téléphoniques pour tes bots" : "Allow phone calls for your bots",
          subtitle: fr
            ? "Avant que tes bots puissent placer des appels pour toi, confirme que tu acceptes ces règles."
            : "Before your bots can place calls for you, confirm you accept these rules.",
          options: [approve, decline],
          phoneCallConsent: data,
        },
      } as Omit<Message, "id" | "at">);
    } catch {
      // thread gone
    }
    return "Sagax showed the person a one-time consent card for phone calls (lawful use, people who agreed, no marketing or emergency lines, they stay responsible). End your turn now; when they Accept, call place_phone_call again with the same arguments.";
  }

  /** A conversation's transcript past its 30 days leaves the card; the
   * summary stays, with a line saying the transcript expired. */
  function dropTranscript(row: OutboundCallRecord): void {
    const message = rowOf(row.threadId, row.id, row.messageId);
    const result = message?.outbound?.result;
    if (!message || !result) return;
    const { transcript: _dropped, truncated: _cut, ...kept } = result;
    deps.store.patchMessage(row.threadId, message.id, { outbound: { ...message.outbound!, result: { ...kept, transcriptExpired: true } } });
  }

  const api = {
    calls,
    ownsCall(id: string, scope: { principalId: string; botId: string; threadId: string }) {
      const row = calls.get(id);
      return !!row?.result && row.principalId === scope.principalId && row.botId === scope.botId && row.threadId === scope.threadId;
    },

    /** place_phone_call / place_call from the internal route. */
    async placeCall(context: { principalId: string | null; botId: string; threadId: string; generation: string; room: boolean }, args: unknown, tool = PLACE_PHONE_CALL_TOOL): Promise<PlacedCall> {
      if (context.room) return { text: "A phone call is placed from a direct conversation, not a room. Nothing was placed.", isError: true };
      if (!context.principalId) return { text: "This conversation has no person to approve a call. Nothing was placed.", isError: true };
      const turn = { threadId: context.threadId, generation: context.generation, botId: context.botId };
      const voice = deps.voice;
      const allows = consent.allows(context.principalId);
      const mode = deps.approvalMode?.(context.botId, context.threadId);
      return placePhoneCall({
        calls,
        ...(voice ? { voice: (callArgs: Record<string, unknown>) => voice(turn, callArgs) } : {}),
        // the person's "Reach me" number rings on a take over when verified
        ...(deps.ownerSmsNumber?.(context.principalId, context.botId) ? { takeOverTo: deps.ownerSmsNumber(context.principalId, context.botId) } : {}),
        names: {
          botName: deps.botName(context.botId),
          // every call is a conversation made on behalf of the person who
          // asked for it (their own line, #4193), else the thread's person
          personName: deps.principalName?.(context.principalId) || deps.personName(context.botId, context.threadId) || "",
        },
        language: deps.language(),
        card: (row, messageId, live) => callRow(row, messageId, undefined, live),
        consentAllows: allows,
        stageConsent: () => stageConsentCard(context.principalId!, context.botId, context.threadId),
        autoPlace: mode === "auto" || mode === "full",
        ...(deps.asksCall ? { asksFirst: (call, unasked) => deps.asksCall!(turn, { tool, ...call }, unasked) } : {}),
        ...(deps.now ? { now: deps.now } : {}),
      }, { principalId: context.principalId, botId: context.botId, threadId: context.threadId }, args);
    },

    /** phone_call_owner (#2194): call the person on their verified number
     * with structured questions, via place_phone_call conversation mode. */
    async placeOwnerCall(context: { principalId: string | null; botId: string; threadId: string; generation: string; room: boolean }, args: unknown): Promise<PlacedCall> {
      if (context.room) return { text: "phone_call_owner is placed from a direct conversation, not a room. Nothing was placed.", isError: true };
      if (!context.principalId) return { text: "This conversation has no person to call. Nothing was placed.", isError: true };
      if (!deps.voice) return { text: "Perspicax Voice is not linked on this server. Nothing was placed.", isError: true };
      const parsed = ownerCallToPlaceArgs(args, deps.language());
      if (typeof parsed === "string") return { text: parsed, isError: true };
      let to = parsed.to;
      if (!to) {
        const smsNumber = deps.ownerSmsNumber?.(context.principalId, context.botId)?.trim();
        if (!smsNumber) {
          return {
            text: "phone_call_owner needs the person's own verified number: pass to, or set their Reach me SMS number and verify it on their Perspicax Voice line (voice_number confirm).",
            isError: true,
          };
        }
        if (!deps.voiceLine) {
          return { text: "phone_call_owner could not read voice_line on this turn. Pass to explicitly.", isError: true };
        }
        const turn = { threadId: context.threadId, generation: context.generation, botId: context.botId };
        const line = await deps.voiceLine(turn);
        if (!line.ok) return { text: `Perspicax Voice unavailable (${line.error.slice(0, 120)}). Nothing was placed.`, isError: true };
        const view = (line.value && typeof line.value === "object" ? (line.value as { line?: unknown }).line : null) as { active?: unknown; callers?: unknown } | null;
        if (!view) return { text: "The person has no Perspicax Voice line yet (voice_number sets one up). Nothing was placed.", isError: true };
        if (view.active !== true) return { text: "The person's Perspicax Voice line does not serve now. Nothing was placed.", isError: true };
        if (!lineVerifies(view, smsNumber)) {
          return { text: `${formatPhone(smsNumber)} is not one of the line's verified numbers. Verify it with voice_number, or pass to. Nothing was placed.`, isError: true };
        }
        to = smsNumber;
      }
      return api.placeCall(context, { ...parsed, to }, PHONE_CALL_OWNER_TOOL);
    },

    ...liveCallControls(deps, calls, patchLive, (row) => rowOf(row.threadId, row.id, row.messageId)?.outbound?.phase),

    /** Accept or decline the one-time phone-call consent card. */
    resolveConsent(input: { principalId: string; botId: string; threadId: string; requestId: string; allow: boolean }): void {
      const rows = deps.store.messagesFor(input.threadId);
      const message = rows.find((row) => row.card?.requestId === input.requestId && row.card.phoneCallConsent);
      if (!message?.card?.phoneCallConsent) return;
      if (input.allow) {
        const record = consent.accept(input.principalId, input.botId);
        deps.store.patchMessage(input.threadId, message.id, {
          card: {
            ...message.card,
            answered: PHONE_CALL_CONSENT_APPROVE[0],
            phoneCallConsent: { ...message.card.phoneCallConsent, status: "accepted", acceptedAt: record.acceptedAt },
          },
        });
      } else {
        deps.store.patchMessage(input.threadId, message.id, {
          card: {
            ...message.card,
            answered: PHONE_CALL_CONSENT_DECLINE[0],
            phoneCallConsent: { ...message.card.phoneCallConsent, status: "declined" },
          },
        });
      }
    },

    consentStore: consent,

    /** POST /api/internal/phone-call (place_phone_call), behind the turn's
     * capability; the conversation must be the bot's own. Also mid-call
     * controls under /api/internal/phone-call/{dtmf,transfer,hangup}. */
    internalRoutes(context: {
      ownsThread(botId: string, threadId: string): boolean;
      principalForThread(threadId: string): string | null;
      inRoom(threadId: string): boolean;
    }): InternalRouteHandler {
      return async ({ res, path, method, json, capability, readBody }) => {
        const turn = {
          principalId: context.principalForThread(capability.threadId),
          botId: capability.botId,
          threadId: capability.threadId,
          generation: capability.generation,
        };
        if (path === "/api/internal/phone-call" || path === "/api/internal/place-call") {
          if (method !== "POST") return json(res, 405, { error: "POST only" });
          if (!context.ownsThread(capability.botId, capability.threadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
          const placed = await api.placeCall({ ...turn, room: context.inRoom(capability.threadId) }, await readBody());
          return json(res, placed.refused?.status ?? 200, placed.refused?.body ?? placed);
        }
        if (path === "/api/internal/phone-call/owner") {
          if (method !== "POST") return json(res, 405, { error: "POST only" });
          if (!context.ownsThread(capability.botId, capability.threadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
          const placed = await api.placeOwnerCall({ ...turn, room: context.inRoom(capability.threadId) }, await readBody());
          return json(res, placed.refused?.status ?? 200, placed.refused?.body ?? placed);
        }
        if (path === "/api/internal/phone-call/dtmf" || path === "/api/internal/send-dtmf") {
          if (method !== "POST") return json(res, 405, { error: "POST only" });
          if (!context.ownsThread(capability.botId, capability.threadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
          return json(res, 200, await api.sendDtmf(turn, await readBody() as Record<string, unknown>));
        }
        if (path === "/api/internal/phone-call/transfer" || path === "/api/internal/transfer") {
          if (method !== "POST") return json(res, 405, { error: "POST only" });
          if (!context.ownsThread(capability.botId, capability.threadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
          return json(res, 200, await api.transfer(turn, await readBody() as Record<string, unknown>));
        }
        if (path === "/api/internal/phone-call/hangup" || path === "/api/internal/hang-up") {
          if (method !== "POST") return json(res, 405, { error: "POST only" });
          if (!context.ownsThread(capability.botId, capability.threadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
          return json(res, 200, await api.hangUp(turn, await readBody() as Record<string, unknown>));
        }
        return PASS;
      };
    },

    routes(routeDeps: Omit<OutboundCallRouteDeps, "calls" | "answered">): RouteHandler {
      return createOutboundCallRoutes({
        ...routeDeps,
        calls,
        answered: (row) => {
          const messageId = callRow(row, row.messageId);
          deps.wake(row.botId, row.threadId, messageId ?? row.id, callAnswerNote(row));
        },
        hangUp: async (principalId, callId) => api.personHangUp(principalId, callId),
        takeOver: async (principalId, callId) => api.personTakeOver(principalId, callId),
      });
    },

    /** Perspicax's call_result for a conversation call (the telephony
     * route checked the signed assertion; `sub` is the line's owner). The
     * card becomes the result card and the bot gets the result. */
    callResult(input: { sub: string; result: IncomingCallResult }): "applied" | "unknown" | "not_yours" | "already" {
      const outcome = applyResult(calls, {
        result: input.result,
        sub: input.sub,
        subOf: (principalId) => deps.principalSub?.(principalId) ?? null,
        now: (deps.now ?? Date.now)(),
      });
      if (!outcome.applied) return outcome.reason;
      const botName = deps.botName(outcome.row.botId);
      // #4304: a conversation call is not recorded (Perspicax places it
      // without Record) and call_result names no recording: no player
      const messageId = callRow(outcome.row, outcome.row.messageId, outcome.result, {
        phase: "ended",
        ...(outcome.result.transcript?.length
          ? { liveTranscript: outcome.result.transcript.map((line) => ({ speaker: line.speaker, text: line.text })) }
          : {}),
      });
      deps.wake(outcome.row.botId, outcome.row.threadId, messageId ?? outcome.row.id, callResultNote(outcome.row, outcome.result, botName),
        ...(callWords(outcome.result) ? [outcome.row.request.to] as const : []));
      return "applied";
    },

    /** Mid-call progress from Perspicax (event call_progress). */
    callProgress(input: {
      sub: string;
      ref: string;
      callSid?: string;
      phase?: LiveCallPatch["phase"];
      calleeName?: string;
      personAnswered?: boolean;
      personAnsweredAt?: number;
      lines?: NonNullable<LiveCallPatch["liveTranscript"]>;
      events?: NonNullable<LiveCallPatch["liveEvents"]>;
    }): "applied" | "unknown" | "not_yours" {
      const row = calls.get(input.ref);
      if (!row || row.request.mode !== "conversation" || row.status !== "placed" || row.result) return "unknown";
      const sub = deps.principalSub?.(row.principalId) ?? null;
      if (!sub || sub !== input.sub) return "not_yours";
      if (input.callSid && row.callSid && row.callSid !== input.callSid) return "not_yours";
      const existing = rowOf(row.threadId, row.id, row.messageId)?.outbound;
      // a take over: Perspicax says the person's phone rings (transferred),
      // or that nobody answered and the bot resumed (in_call)
      const takeOverStarts = input.phase === "transferred" && !existing?.takeOver;
      const takeOverBack = input.phase === "in_call" && Boolean(existing?.takeOver);
      // Perspicax says the person picked up: the card is on the call from
      // that event (no guess from a timer)
      const answered = input.phase === "transferred" && input.personAnswered === true;
      const startedAt = existing?.takeOver?.at ?? input.personAnsweredAt ?? (deps.now ?? Date.now)();
      const alreadyAnswered = existing?.takeOver?.state === "answered";
      patchLive(row, {
        ...(answered
          ? { takeOver: { state: "answered" as const, at: startedAt } }
          : takeOverStarts ? { takeOver: { state: "transferring" as const, at: (deps.now ?? Date.now)() } } : {}),
        ...(answered && !alreadyAnswered
          ? { appendLines: [{ speaker: "system" as const, text: onTheCallLine(row.request.language), at: input.personAnsweredAt ?? (deps.now ?? Date.now)() }] }
          : {}),
        ...(takeOverBack ? { takeOver: null } : {}),
        ...(input.phase ? { phase: input.phase } : {}),
        ...(input.calleeName ? { calleeName: input.calleeName } : {}),
        ...(input.lines?.length
          ? { liveTranscript: dedupeLiveLines([...(existing?.liveTranscript ?? []), ...input.lines]).slice(-200) }
          : {}),
        ...(input.events?.length
          ? { liveEvents: [...(existing?.liveEvents ?? []), ...input.events].slice(-50) }
          : {}),
        ...(!existing?.liveStartedAt ? { liveStartedAt: (deps.now ?? Date.now)() } : {}),
        // the timer counts from the pickup: the first in-call phase, or the
        // first line spoken when no phase said so
        ...(!existing?.liveAnsweredAt && (input.phase === "in_call" || (!input.phase && input.lines?.length && (!existing?.phase || existing.phase === "dialing" || existing.phase === "ringing")))
          ? { liveAnsweredAt: (deps.now ?? Date.now)() } : {}),
      });
      return "applied";
    },

    /** Drop the transcripts past their 30 days (run on a timer). */
    sweepTranscripts(): number {
      const due = calls.takeExpiredTranscripts();
      for (const row of due) dropTranscript(row);
      return due.length;
    },

    /** The Primary Bot's list: Call this once, Always call this number, or
     * Do not call, as the person has on the card (2026-11-06). Always only
     * while the organization keeps "Toujours permettre" on. */
    primaryPending(principalId: string, needsKey: boolean): PrimaryCard[] {
      const always = standingGrantsAllowed();
      return calls.pending(principalId).map((row) => ({
        threadId: row.threadId,
        requestId: row.id,
        botId: row.botId,
        botName: deps.botName(row.botId),
        at: row.createdAt,
        title: `Call ${formatPhone(row.request.to)}?`,
        // the call's goal, never a text to read (#4193)
        line: (row.request.mode === "conversation"
          ? `Conversation, ${row.request.maxMinutes ?? 5} min max. Objective: ${row.request.purpose}`
          : `Objective: ${row.request.purpose}`).slice(0, 240),
        kind: "permission" as const,
        needsKey,
        options: always ? ["allow", "always_allow", "deny"] as PrimaryDecision[] : ["allow", "deny"] as PrimaryDecision[],
        ...(always ? { always: "rule" as const, alwaysScope: `calls to ${formatPhone(row.request.to)}` } : {}),
      }));
    },

    /** request_purchase and record_purchase: the card in the conversation. */
    purchaseCard(listing: PurchaseListing): void {
      upsert(listing.threadId, purchaseOutboundCard(listing, deps.botName(listing.botId)), purchaseCardFallback(listing));
    },

    /** An order's follow-up is due (server/order-follow-ups.ts): the card is
     * brought up to date and the bot is asked to check the parcel. */
    orderFollowUp(listing: PurchaseListing, note: string): void {
      const messageId = upsert(listing.threadId, purchaseOutboundCard(listing, deps.botName(listing.botId)), purchaseCardFallback(listing));
      deps.wake(listing.botId, listing.threadId, messageId ?? listing.id, note);
    },

    /** The person answered a purchase: the card says so, the bot is told. */
    purchaseAnswered(listing: PurchaseListing, note: string): void {
      const messageId = upsert(listing.threadId, purchaseOutboundCard(listing, deps.botName(listing.botId)), purchaseCardFallback(listing));
      deps.wake(listing.botId, listing.threadId, messageId ?? listing.id, note);
    },
  };
  return api;
}
