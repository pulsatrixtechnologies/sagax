// SPDX-License-Identifier: LicenseRef-Sagax-Public-1.0
// Copyright 2026 Pulsatrix Technologies inc. See business/LICENSE.
// The entry of the organization's outbound calls (#6270). The core loads
// this file when business/ is present (server/outbound-features.ts looks
// beside and inside the server root) and hands it the seams it holds.
// What comes back is the one set the core reads: the call cards, the
// telephony route's results, the purchase cards, the Primary Bot's pending
// calls and the person's and the bot's routes.
import { outboundWiring, primaryOutboundDecision, primaryPurchaseCard, type OutboundWiringDeps } from "./outbound-wiring.ts";
import type {
  OutboundFeatures, OutboundLayerHooks, OutboundRouteDeps,
} from "../../../server/outbound-features.ts";

/** Build the calls of this server from the hooks the core hands over. */
export function registerOutboundFeatures(hooks: OutboundLayerHooks): OutboundFeatures {
  const { dataDir, store, botName, personName, language, perspicaxCallTool, personCallTool, principalName, principalSub, wake, approvalMode, asksCall, ownerSmsNumber, voiceLine, log } = hooks;
  const wiring = outboundWiring({
    dataDir,
    store,
    botName,
    personName,
    language,
    twilio: (turn, args) => perspicaxCallTool("twilio_api_write", turn, args),
    // #4304: a live call outlives the turn that placed it: End call and a
    // later hang up reach it on the person's own access
    personTwilio: (principalId, botId, args) => personCallTool("twilio_api_write", principalId, botId, args),
    // live call card lot 4: the person's Take over (and a bot's transfer once
    // its turn ended) reaches voice_call on their own access, like End call
    personVoice: (principalId, botId, args) => personCallTool("voice_call", principalId, botId, args),
    // 2026-10-28: a conversation call, from the person's own Perspicax Voice
    // line and Twilio key (the turn's speaker, never another member's key)
    voice: (turn, args) => perspicaxCallTool("voice_call", turn, args),
    principalName,
    principalSub,
    wake,
    log,
    approvalMode,
    ...(asksCall ? { asksCall } : {}),
    ownerSmsNumber,
    voiceLine,
  } satisfies OutboundWiringDeps);

  return {
    placeCall: (context, args) => wiring.placeCall(context, args),
    callResult: (input) => wiring.callResult(input),
    callProgress: (input) => wiring.callProgress(input),
    primaryPending: (principalId, needsKey) => wiring.primaryPending(principalId, needsKey),
    primaryPurchaseCard: (purchase, botName, needsKey) => primaryPurchaseCard(purchase, botName, needsKey),
    ownsCall: wiring.ownsCall,
    callNumber: (requestId) => wiring.calls.get(requestId)?.request.to,
    primaryDecision: (kind, body, number) => primaryOutboundDecision(kind, body, number),
    purchaseCard: (listing) => wiring.purchaseCard(listing),
    purchaseAnswered: (listing, note) => wiring.purchaseAnswered(listing, note),
    orderFollowUp: (listing, note) => wiring.orderFollowUp(listing, note),
    forgetPerson: (principalId) => wiring.calls.forgetPerson(principalId),
    sweepTranscripts: () => wiring.sweepTranscripts(),
    resolveConsent: (input) => wiring.resolveConsent(input),
    callSettings: () => wiring.calls.settings(),
    routes: (routeDeps: OutboundRouteDeps) => wiring.routes(routeDeps),
    internalRoutes: (context) => wiring.internalRoutes(context),
  };
}

export { primaryPurchaseCard };