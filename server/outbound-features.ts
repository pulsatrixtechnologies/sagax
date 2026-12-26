// The organization's outbound phone calls (#6270): a business feature
// (business/server/outbound/, under business/LICENSE) that the core reaches
// through this one registration point, the way it reaches the enterprise
// layer (server/enterprise.ts). The core never imports business/ statically;
// the business folder is loaded only when it is present (its source in a
// checkout, a compiled bundle in an image), and when it is absent every seam
// keeps its "not available" behaviour: a bot's voice_call answers that
// nothing can be placed, the person's call routes decline, the Primary
// Bot's list holds no call, and the pilot reads off.
//
// The wiring itself (the call cards in the conversation, the telephony
// route's callResult and callProgress, the purchase cards of the payment
// vault, the answer routes behind the turn's capability) is registered
// through registerOutboundFeatures(); the core keeps the shapes below, so it
// typechecks and boots without the folder, like without the enterprise
// layer.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { CallProgressBody, CallResultBody } from "./bots/bot-inbound-telephony.ts";
import type { Message } from "./store.ts";

/** What a Perspicax tool call answers (the same shape business/'s wiring reads). */
export type OutboundToolAnswer = { ok: true; isError: boolean; value: unknown } | { ok: false; code: string; error: string };
import type { PrimaryCard } from "./approvals/primary-approvals.ts";
import type { RequestAuth } from "./auth/request-auth.ts";
import type { InternalRouteHandler } from "./routes/internal-route.ts";
import { PASS, type RouteHandler } from "./routes/table.ts";
import type { PurchaseListing } from "./vault/credential-vault.ts";

/** What the pilot form reads and writes. */
export interface PhoneCallPilotSettings {
  enabled: boolean;
  callbackNumber?: string;
  doNotCall: string[];
}

/** What a route answers for a call the person was asked about first and that was not placed, or not yet. */
export interface CallRefusal { status: number; body: { error: string; code: string } }

/** What a Primary Bot's answer means on a call or a purchase card. */
export type PrimaryOutboundDecision =
  | { decision: string; confirmedTo?: string; confirmed?: true }
  | { refused: string };

/** The calls of one server: what the core reads of business/'s wiring.
 * Every method is present whether the folder is there or not. */
export interface OutboundFeatures {
  /** One call: place, answer, place for real (never in a room). */
  placeCall(context: { principalId: string; botId: string; threadId: string; generation: string; room: boolean }, args: unknown): Promise<{ text: string; isError?: boolean; refused?: CallRefusal }>;
  /** Perspicax's call_result for a conversation call. */
  callResult(input: { sub: string; result: CallResultBody }): "applied" | "unknown" | "not_yours" | "already";
  /** Mid-call progress from Perspicax. */
  callProgress(input: { sub: string; ref: string; callSid?: string; phase?: CallProgressBody["phase"]; calleeName?: string; personAnswered?: boolean; personAnsweredAt?: number; lines?: NonNullable<CallProgressBody["lines"]>; events?: NonNullable<CallProgressBody["events"]> }): "applied" | "unknown" | "not_yours";
  /** The calls waiting on the person, in the Primary Bot's list. */
  primaryPending(principalId: string, needsKey: boolean): PrimaryCard[];
  /** A purchase waiting on the person, in the Primary Bot's list. */
  primaryPurchaseCard(purchase: PurchaseListing, botName: string, needsKey: boolean): PrimaryCard;
  /** Whether a finished call belongs to this conversation and account. */
  ownsCall(id: string, scope: { principalId: string; botId: string; threadId: string }): boolean;
  /** The number a call card asked for (the card's own). */
  callNumber(requestId: string): string | undefined;
  /** What a Primary Bot's answer means on a call or a purchase card. */
  primaryDecision(kind: "call" | "purchase", body: { behavior?: unknown; always?: unknown; rule?: unknown }, number?: string): PrimaryOutboundDecision;
  /** The conversation card of a purchase the vault approved or recorded. */
  purchaseCard(listing: PurchaseListing): void;
  /** A purchase card the person answered: the card says so, the bot is told. */
  purchaseAnswered(listing: PurchaseListing, note: string): void;
  /** An order's follow-up is due: the card is brought up to date. */
  orderFollowUp(listing: PurchaseListing, note: string): void;
  /** Account deletion: every call of this person and their number lists. */
  forgetPerson(principalId: string): void;
  /** Drop the transcripts past their retention (run on a timer). */
  sweepTranscripts(): number;
  /** The person's one-time consent (Accept or Decline on the card). */
  resolveConsent(input: { principalId: string; botId: string; threadId: string; requestId: string; allow: boolean }): void;
  /** The pilot's current settings. */
  callSettings(): PhoneCallPilotSettings;
  /** The person's routes (answers, hang up, take over, the pilot, the
   * Primary Bot's answers). */
  routes(routeDeps: OutboundRouteDeps): RouteHandler;
  /** The bot's routes (place, phone_call_owner, dtmf, transfer, hang up),
   * behind the turn's capability. */
  internalRoutes(context: {
    ownsThread(botId: string, threadId: string): boolean;
    principalForThread(threadId: string): string | null;
    inRoom(threadId: string): boolean;
  }): InternalRouteHandler;
}

/** The dependencies the core gives the person's routes. */
export interface OutboundRouteDeps {
  principal(auth: RequestAuth): string | null;
  ownerGate?(auth: RequestAuth): { status: number; body: unknown } | null;
  stepUp?(auth: RequestAuth, detail: Record<string, unknown>, stepUp: unknown): { status: number; body: unknown } | null;
  viaPrimary?(): string | null;
  isAdmin?(auth: RequestAuth): boolean;
  audit?(auth: RequestAuth, action: string, detail: Record<string, unknown>): void;
}

/** The shape the telephony route hands the layer (its own types are the
 * layer's; the core passes them through). */
export interface OutboundCallResultInput { sub: string; result: CallResultBody }
export interface OutboundCallProgressInput { sub: string; progress: CallProgressBody }

/** Where the business layer may be, in order: beside the server root (a
 * checkout, where server/ and business/ are siblings) and inside it (an
 * image ships dist-server/ alone). */
export function outboundLayerDirs(serverRoot: string): string[] {
  return [join(serverRoot, "..", "business"), join(serverRoot, "business")];
}

/** Source in a checkout, a compiled bundle in an image. */
export function outboundLayerEntry(dir: string): string | undefined {
  // the layer's entry is a name the core owns: an entry point in a checkout
  // and its own compiled file in an image, never a file of another feature
  return ["business-outbound", "outbound"].map((name) => join(dir, "server", name, "index.ts")).concat(
    ["business-outbound", "outbound"].map((name) => join(dir, "server", name, "index.js")),
  ).find((candidate) => existsSync(candidate));
}

/** The route that answers 503 when the calls are not available: the same
 * words the bot's tool call gets, so a client that posts the route reads
 * the same sentence the tool does. */
function unavailableRoutes(): RouteHandler {
  return async (context) => {
    const { path, json, res } = context;
    // the same two route families the person's call routes answer
    if (!/^\/api\/(?:me|org)\/phone-calls(?:\/|$)/.test(path)) return PASS;
    json(res, 503, { error: "Phone calls are not available on this server.", code: "phone_calls_unavailable" });
  };
}

function unavailableInternal(): InternalRouteHandler {
  return async (context) => {
    const { path, json, res } = context;
    if (path !== "/api/internal/phone-call" && path !== "/api/internal/place-call") return PASS;
    json(res, 503, { error: "Phone calls are not available on this server. Nothing was placed.", code: "phone_calls_unavailable" });
  };
}

function unavailable(): OutboundFeatures {
  return {
    placeCall: async () => ({ text: "Phone calls are not available on this server. Nothing was placed.", isError: true }),
    callResult: () => "unknown",
    callProgress: () => "unknown",
    primaryPending: () => [],
    primaryPurchaseCard: (purchase, botName, needsKey) => ({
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
    }),
    ownsCall: () => false,
    callNumber: () => undefined,
    // a purchase is not a call: its answer stands even when the calls are not
    // available (business/ absent); a call answer waits for its number.
    primaryDecision: (kind, body) => {
      if (body.behavior === "deny") return { decision: "deny" };
      if (body.behavior !== "allow") return { refused: "Answer allow or deny." };
      if (kind === "purchase") return { decision: body.always === true || body.rule === "allow" ? "always" : "once" };
      return { refused: "Phone calls are not available on this server." };
    },
    purchaseCard: () => {},
    purchaseAnswered: () => {},
    orderFollowUp: () => {},
    forgetPerson: () => {},
    sweepTranscripts: () => 0,
    resolveConsent: () => {},
    callSettings: () => ({ enabled: false, doNotCall: [] }),
    routes: () => unavailableRoutes(),
    internalRoutes: () => unavailableInternal(),
  };
}

/** A route handler of whichever set is registered when a request arrives, built once for each set. */
function served<A extends unknown[], R>(current: () => OutboundFeatures, build: (set: OutboundFeatures) => (...args: A) => R): (...args: A) => R {
  let from: OutboundFeatures | undefined;
  let handler: (...args: A) => R;
  return (...args) => {
    const set = current();
    if (set !== from) { handler = build(set); from = set; }
    return handler(...args);
  };
}

/** The seam as index.ts builds it: every call forwards to whichever set is
 * registered when the request arrives, so the routes and leaves built at
 * start answer through business/'s wiring once it is loaded. */
export function forwardOutbound(current: () => OutboundFeatures): OutboundFeatures {
  const call = (name: keyof OutboundFeatures) =>
    (...args: Parameters<OutboundFeatures[typeof name]>) => (current()[name] as (...a: unknown[]) => unknown)(...args);
  return {
    placeCall: call("placeCall") as OutboundFeatures["placeCall"],
    primaryPurchaseCard: call("primaryPurchaseCard") as OutboundFeatures["primaryPurchaseCard"],
    callResult: call("callResult") as OutboundFeatures["callResult"],
    callProgress: call("callProgress") as OutboundFeatures["callProgress"],
    primaryPending: call("primaryPending") as OutboundFeatures["primaryPending"],
    ownsCall: call("ownsCall") as OutboundFeatures["ownsCall"],
    callNumber: call("callNumber") as OutboundFeatures["callNumber"],
    primaryDecision: call("primaryDecision") as OutboundFeatures["primaryDecision"],
    purchaseCard: call("purchaseCard") as OutboundFeatures["purchaseCard"],
    purchaseAnswered: call("purchaseAnswered") as OutboundFeatures["purchaseAnswered"],
    orderFollowUp: call("orderFollowUp") as OutboundFeatures["orderFollowUp"],
    sweepTranscripts: call("sweepTranscripts") as OutboundFeatures["sweepTranscripts"],
    forgetPerson: call("forgetPerson") as OutboundFeatures["forgetPerson"],
    resolveConsent: call("resolveConsent") as OutboundFeatures["resolveConsent"],
    callSettings: call("callSettings") as OutboundFeatures["callSettings"],
    // mounted before the calls are loaded: the handler is the registered set's when a request arrives
    routes: (deps) => served(current, (set) => set.routes(deps)),
    internalRoutes: (context) => served(current, (set) => set.internalRoutes(context)),
  };
}

/** The registered calls of this server: business/'s when the folder is
 * there, the "not available" set otherwise. */
let registered: OutboundFeatures = unavailable();

/** Register business/'s wiring, or keep the current set when `features` is
 * nothing (start-up found no folder; tests keep their own set). */
export function setOutboundFeatures(features: OutboundFeatures | undefined): void {
  registered = features ?? unavailable();
}

/** The calls of this server (never undefined: the core reads it anywhere). */
export function outboundFeatures(): OutboundFeatures {
  return registered;
}

/** What business/'s registration is handed at start (server/index.ts): the
 * seams the wiring needs from the core, typed against the core's own
 * modules (business/ may use the core). */
export interface OutboundLayerHooks {
  dataDir: string;
  store: OutboundLayerStore;
  botName(botId: string): string;
  personName(botId: string, threadId: string): string;
  language(): "fr" | "en";
  principalName(principalId: string): string | undefined;
  principalSub(principalId: string): string | null;
  /** Start the bot's next turn with this note. */
  wake(botId: string, threadId: string, messageId: string, prompt: string): void;
  /** Perspicax tools as the turn's speaker; false when Perspicax is not linked. */
  perspicaxCallTool(name: string, turn: { threadId: string; generation: string; botId: string }, args: Record<string, unknown>): Promise<OutboundToolAnswer>;
  /** The person's own Perspicax access outside any running turn. */
  personCallTool(name: string, principalId: string, botId: string, args: Record<string, unknown>): Promise<OutboundToolAnswer>;
  /** The person's approval level for this turn (Auto may skip the card). */
  approvalMode(botId: string, threadId: string): string | undefined;
  /** Asks the person about a call of a turn something from outside woke (request-pipeline/unproven-action.ts callAnswer).
   * `unasked`: it would leave with no card of its own. */
  asksCall?(turn: { threadId: string; generation: string; botId: string }, call: { tool: string; to: string; objective: string }, unasked: boolean): Promise<CallRefusal | "allowed" | null>;
  /** phone_call_owner (#2194): the person's Reach me SMS number for this bot. */
  ownerSmsNumber(principalId: string, botId: string): string | undefined;
  /** phone_call_owner: read voice_line as the person (turn already mounted). */
  voiceLine(turn: { threadId: string; generation: string; botId: string }): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
  /** Server log line (never a number or a key). */
  log(line: string): void;
}

/** The store views the wiring needs (a subset of server/store.ts). */
export interface OutboundLayerStore {
  messagesFor(threadId: string): Message[];
  appendMessage(threadId: string, message: Omit<Message, "id" | "at">): Message;
  patchMessage(threadId: string, messageId: string, patch: Partial<Message>): Message | null;
}

/** Load business/'s registration when its folder is present, else keep the
 * "not available" set. Never throws: a broken layer is said, not fatal. */
export async function loadOutboundFeatures(serverRoot: string, hooks: OutboundLayerHooks): Promise<OutboundFeatures> {
  const entry = outboundLayerDirs(serverRoot).map(outboundLayerEntry).find((candidate): candidate is string => Boolean(candidate));
  if (!entry) return registered;
  try {
    const layer: unknown = await import(pathToFileURL(entry).href);
    const make = (layer as { registerOutboundFeatures?: (hooks: OutboundLayerHooks) => OutboundFeatures }).registerOutboundFeatures;
    setOutboundFeatures(typeof make === "function" ? make(hooks) : undefined);
  } catch (error) {
    console.error(`[outbound] the business features could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
    setOutboundFeatures(undefined);
  }
  return registered;
}
