// Live credential serves view for Settings (#5180). Calls the existing
// resolvers through injectable deps; never invents a second order.
import {
  buildCredentialServesView,
  liveFormsFromCandidates,
  liveFormsFromVoiceKeys,
  type CredentialServeAspectInput,
  type CredentialServesView,
} from "../../shared/credential-serves.ts";
import type { CredentialCandidate, CredentialForm } from "../../shared/credential-resolver.ts";

export interface CredentialServesVoiceEntry {
  source: string;
  refused?: string | null;
}

export interface CredentialServesVoiceFacts {
  keys: readonly CredentialServesVoiceEntry[];
  heldForms: readonly CredentialForm[];
}

export interface CredentialServesDeps {
  organization: boolean;
  textCandidates(): CredentialCandidate[] | Promise<CredentialCandidate[]>;
  imageEntries(): Promise<CredentialServesVoiceFacts>;
  voiceEntries(): Promise<CredentialServesVoiceFacts>;
  phoneEntries(): Promise<CredentialServesVoiceFacts>;
  connectorCandidates(): CredentialCandidate[] | Promise<CredentialCandidate[]>;
}

function heldFromConfirm(confirm: { form?: string; to?: string } | undefined): CredentialForm[] {
  const form = confirm?.form ?? confirm?.to;
  if (form === "personal-account" || form === "personal-key" || form === "org-account" || form === "org-key") {
    return [form];
  }
  return [];
}

/** Map a voice/status-shaped confirm onto held forms. */
export function heldFormsFromConfirm(confirm: { form?: string; to?: string } | undefined): readonly CredentialForm[] {
  return heldFromConfirm(confirm);
}

export async function buildCredentialServesFromDeps(deps: CredentialServesDeps): Promise<CredentialServesView> {
  const [text, image, voice, phone, connector] = await Promise.all([
    Promise.resolve(deps.textCandidates()),
    deps.imageEntries(),
    deps.voiceEntries(),
    deps.phoneEntries(),
    Promise.resolve(deps.connectorCandidates()),
  ]);

  const aspects: CredentialServeAspectInput[] = [
    { aspect: "text", forms: liveFormsFromCandidates(text) },
    { aspect: "image", forms: liveFormsFromVoiceKeys(image.keys, image.heldForms) },
    { aspect: "realtime", forms: liveFormsFromVoiceKeys(voice.keys, voice.heldForms) },
    { aspect: "speech", forms: liveFormsFromVoiceKeys(voice.keys, voice.heldForms) },
    { aspect: "phone", forms: liveFormsFromVoiceKeys(phone.keys, phone.heldForms) },
    { aspect: "connector", forms: liveFormsFromCandidates(connector) },
  ];

  return buildCredentialServesView({ organization: deps.organization, aspects });
}
