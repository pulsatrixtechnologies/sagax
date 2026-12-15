// What a phone line is told about the voice of the person who owns it.
//
// The owner's decision of 2026-11-19: a phone line speaks on the keys the
// app's own voice would use for the person who owns it. The same function
// as every voice route of the app, called for that person: the same order,
// the same rights (`serverKeyAllowed` included), never another person's key.
// `phoneLine` keeps that person's accounts for call fallback. A paid key
// enters the list only when paidKeyConfirmed is set (the same setting as
// the in-app voice).
//
// `voiceChains` is the same resolution's other providers (a computer, a
// declared server, any provider the app already chains). The xAI list is
// unchanged by it.
//
// `callVoice` is the audio bridge of a call of that person with their bot,
// where this server hears, runs the bot's own turn and speaks
// (server/voice/phone-call-voice.ts). The summary of such a call is written
// by the bot's own model (server/voice/phone-call-summary.ts).
import type { RequestAuth } from "../auth/request-auth.ts";
import { engineOperationsShown } from "../runtime/capabilities.ts";
import { callLineAsksTurn, type TurnCallHost } from "./call-line-check.ts";
import { botOwnText, type BotTextHost, type CallModel } from "./phone-call-summary.ts";
import { createPhoneCallVoice, type PersonAuth } from "./phone-call-voice.ts";
import type { VoiceKeys } from "./voice-keys.ts";
import type { VoiceModeDeps, VoiceSpeaker } from "./voice-mode-types.ts";
import { resolveVoiceKeys } from "./voice-mode.ts";
import { phoneVoiceChains, type PhoneVoiceChain } from "./voice-provider-routing.ts";

/** What the bridge needs of the server to act as the person on the call:
 * the session registry and the identity that names their subject. */
export interface PhoneLineHost {
  sessions: {
    actAs(input: { principalId: string; scopes: ["client"]; label: string; idp?: { iss: string; sub: string; role: string } }): { token: string; session: { id: string } } | null;
    authenticate(token: string): (RequestAuth & { kind: "session" })["session"] | null;
    revoke(sessionId: string): unknown;
  };
  IDENTITY: { issuer?: string };
  principals: { byId(principalId: string): { name?: string } | null | undefined };
}

/** A short session of the person renews itself: the app's act-as session
 * lasts a minute and a call lasts longer, so each read of `session` hands
 * the one that is live now. The last one is revoked when the call ends. */
const RENEW_BEFORE_MS = 20_000;
export function phonePersonAuth(host: () => PhoneLineHost, speaker: VoiceSpeaker, now: () => number = Date.now): PersonAuth | null {
  let current: { id: string; record: (RequestAuth & { kind: "session" })["session"]; until: number } | null = null;
  const fresh = () => {
    if (current && current.until - now() > RENEW_BEFORE_MS) return current;
    const { sessions, IDENTITY, principals } = host();
    const opened = sessions.actAs({
      principalId: speaker.principalId, scopes: ["client"],
      label: String(principals.byId(speaker.principalId)?.name ?? "").trim().slice(0, 80) || "Phone call",
      ...(IDENTITY.issuer && speaker.sub ? { idp: { iss: IDENTITY.issuer, sub: speaker.sub, role: "employee" } } : {}),
    });
    const record = opened ? sessions.authenticate(opened.token) : null;
    if (!opened || !record) return null;
    current = { id: opened.session.id, record, until: record.expiresAt };
    return current;
  };
  const first = fresh();
  if (!first) return null;
  const auth: RequestAuth = {
    kind: "session", via: "bearer",
    get session() { return (fresh() ?? first).record; },
    get scopes() { return (fresh() ?? first).record.scopes; },
  };
  return { auth, release: () => { if (current) host().sessions.revoke(current.id); } };
}

/** What a call reads of the bot it speaks for: its engine and model in that
 * conversation, and the level its turns run at there. */
export interface CallBotHost {
  store: {
    bot(botId: string): { modelSelection: CallModel } | undefined;
    projectBotForTask(botId: string, threadId: string): { modelSelection: CallModel } | null;
    messagesFor?: TurnCallHost["store"]["messagesFor"];
  };
  registry: { get(instanceId: string): { driverKind: string } | undefined };
  approvalModeForTurn(bot: unknown, peerInitiated: boolean, threadId: string): string;
  /** The request a conversation's running turn answers, while one runs. */
  directRequestOwners?: TurnCallHost["directRequestOwners"];
}

/** The engine and model that bot's turns run on in this conversation. */
export function callModel(host: () => CallBotHost, botId: string, threadId: string): CallModel | undefined {
  const { store } = host();
  const selection = (store.projectBotForTask(botId, threadId) ?? store.bot(botId))?.modelSelection;
  return selection?.instanceId ? { instanceId: selection.instanceId, ...(selection.model ? { model: selection.model } : {}) } : undefined;
}

/** Whether every operation a turn of that bot runs in this conversation
 * reaches this server before it runs (runtime/capabilities.ts). An engine
 * that asks before each one does so for a call's turn of a bot at Full
 * access or at its own Ask: that turn runs at Ask
 * (index-leaves/rulesHoldTurn.ts) with every built-in asked, its own reads
 * included, and this server answers each at the bot's own level once the
 * line let it run; a read the engine runs unasked at Ask gets no card there
 * (own-file-reads.ts launchFolderRead). At any other level the engine
 * answers some itself: the line checks each request whole there. Words
 * steered into a turn already running there that is not this call's (a
 * routine, a typed message) would run at that turn's own level, unasked:
 * the line checks them whole too. */
export function operationsShown(host: () => CallBotHost, botId: string, threadId: string): boolean {
  const server = host();
  const { store, registry, approvalModeForTurn } = server;
  const bot = store.projectBotForTask(botId, threadId) ?? store.bot(botId);
  const shown = bot ? engineOperationsShown(registry.get(bot.modelSelection.instanceId)?.driverKind) : undefined;
  if (!bot || !shown) return false;
  if (shown === "server") return true;
  const level = approvalModeForTurn(bot, false, threadId);
  if (level !== "full" && level !== "ask") return false;
  if (!server.directRequestOwners?.get(threadId)) return true;
  return Boolean(store.messagesFor) && callLineAsksTurn(server as TurnCallHost, threadId);
}

/** The answers of the organization link's voice routes
 * (server/org/org-link-routes.ts), bound to this server's voice. */
export function phoneLineVoice(deps: VoiceModeDeps, speakerOf: (principalId: string) => VoiceSpeaker, host?: () => Record<string, unknown>): {
  voiceKeys: (principalId: string) => Promise<VoiceKeys>;
  voiceChains: (principalId: string, resolved: VoiceKeys) => Promise<PhoneVoiceChain[]>;
  callVoice?: Pick<ReturnType<typeof createPhoneCallVoice>, "offer" | "open">;
} {
  return {
    voiceKeys: (principalId) => resolveVoiceKeys(deps, speakerOf(principalId), undefined, { phoneLine: true }),
    voiceChains: (principalId, resolved) => phoneVoiceChains(deps, speakerOf(principalId), resolved),
    ...(host ? { callVoice: createPhoneCallVoice({ voice: deps, speakerOf, personAuth: (principalId) => deps.organization ? phonePersonAuth(host as unknown as () => PhoneLineHost, speakerOf(principalId)) : null, botText: botOwnText(host as unknown as () => BotTextHost, deps), operationsShown: (botId, threadId) => operationsShown(host as unknown as () => CallBotHost, botId, threadId), callModel: (botId, threadId) => callModel(host as unknown as () => CallBotHost, botId, threadId) }) } : {}),
  };
}
