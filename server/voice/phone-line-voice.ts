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
import type { VoiceKeys } from "./voice-keys.ts";
import type { VoiceModeDeps, VoiceSpeaker } from "./voice-mode-types.ts";
import { resolveVoiceKeys } from "./voice-mode.ts";
import { phoneVoiceChains, type PhoneVoiceChain } from "./voice-provider-routing.ts";

/** The two answers of the organization link's voice-keys route
 * (server/org/org-link-routes.ts), bound to this server's voice. */
export function phoneLineVoice(deps: VoiceModeDeps, speakerOf: (principalId: string) => VoiceSpeaker): {
  voiceKeys: (principalId: string) => Promise<VoiceKeys>;
  voiceChains: (principalId: string, resolved: VoiceKeys) => Promise<PhoneVoiceChain[]>;
} {
  return {
    voiceKeys: (principalId) => resolveVoiceKeys(deps, speakerOf(principalId), undefined, { phoneLine: true }),
    voiceChains: (principalId, resolved) => phoneVoiceChains(deps, speakerOf(principalId), resolved),
  };
}
