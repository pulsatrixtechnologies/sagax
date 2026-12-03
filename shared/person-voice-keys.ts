// A person's own voice keys on an organization server (#1098, 2026-10-28):
// ElevenLabs, Fish Audio, xAI (Grok voice) and OpenAI (2026-10-29: OpenAI's
// voice and ears in voice mode, shared/voice-providers.ts). The person saves them with
// no admin right (GET/PUT/DELETE /api/me/voice-keys,
// server/routes/person-voice-keys.ts); the server uses them for that
// person's own speech and voice notes, in place of the organization's key
// for the same engine. The organization's shared keys stay engines.manage.
// The voice engine itself stays the installation's choice.

import { vendorsForKeyUse, type VendorForKeyUse } from "./provider-catalog.ts";

export type PersonalVoiceKeyProvider = VendorForKeyUse<"speech">;
export function isPersonalVoiceKeyProvider(value: unknown): value is PersonalVoiceKeyProvider {
  return typeof value === "string" && (vendorsForKeyUse("speech") as readonly string[]).includes(value);
}

/** One row of what GET /api/me/voice-keys answers: never the key. */
export interface PersonalVoiceKeyView {
  configured: boolean;
  /** The last four characters of a key of 12 or more, else null. */
  last4: string | null;
}

export type PersonalVoiceKeysView = Record<PersonalVoiceKeyProvider, PersonalVoiceKeyView>;
