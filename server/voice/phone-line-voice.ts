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
import { botOwnText, type BotTextHost } from "./phone-call-summary.ts";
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
    ...(host ? { callVoice: createPhoneCallVoice({ voice: deps, speakerOf, personAuth: (principalId) => deps.organization ? phonePersonAuth(host as unknown as () => PhoneLineHost, speakerOf(principalId)) : null, botText: botOwnText(host as unknown as () => BotTextHost) }) } : {}),
  };
}
