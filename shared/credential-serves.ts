// Live "what serves what" view for Settings > Account > Connected accounts (#5180).
// Pure mapping only: callers pass each aspect's live facts from the
// existing resolvers. This file never resolves a key and never holds a secret.

import { CREDENTIAL_MATRIX, type CredentialMatrixAspect } from "./credential-matrix.ts";
import {
  CREDENTIAL_FORMS,
  type CredentialCandidate,
  type CredentialForm,
  type CredentialState,
} from "./credential-resolver.ts";

export const CREDENTIAL_SERVE_ASPECTS = ["text", "image", "realtime", "speech", "phone", "connector"] as const;
export type CredentialServeAspect = (typeof CREDENTIAL_SERVE_ASPECTS)[number];

/** Try order for every aspect (docs/credential-order.md, the resolvers). */
export const CREDENTIAL_TRY_ORDER: readonly CredentialForm[] = [
  "personal-account",
  "personal-key",
  "org-account",
  "org-key",
];

export type CredentialServeState = "active" | "out_of_credits" | "refused" | "absent" | "held";

export interface CredentialServeFormRow {
  form: CredentialForm;
  via: string;
  /** 1-based order Sagax tries for this person. */
  rank: number;
  state: CredentialServeState;
}

export interface CredentialServeAspectRow {
  aspect: CredentialServeAspect;
  forms: CredentialServeFormRow[];
}

export interface CredentialServesView {
  organization: boolean;
  aspects: CredentialServeAspectRow[];
}

/** Live facts for one form on one aspect. Absent forms are omitted. */
export interface CredentialServeLiveForm {
  form: CredentialForm;
  via: string;
  state: CredentialServeState;
}

export interface CredentialServeAspectInput {
  aspect: CredentialServeAspect;
  /** Forms Sagax already knows about for this person (present, refused, held). */
  forms: readonly CredentialServeLiveForm[];
}

/** Map a voice / image source name onto one of the four forms. */
export function voiceSourceToForm(source: string): CredentialForm | null {
  if (source === "grok-account") return "personal-account";
  if (source === "voice-key" || source === "perspicax-key") return "personal-key";
  if (source === "org-account") return "org-account";
  if (source === "org-key") return "org-key";
  return null;
}

/** A voice refusal from GET /api/bots/<id>/voice/status `keys[].refused`. */
export function serveStateFromVoiceRefusal(refused?: string | null): CredentialServeState {
  if (!refused) return "active";
  if (refused === "quota") return "out_of_credits";
  return "refused";
}

/** Map a resolver candidate onto a display state. */
export function serveStateFromCandidate(candidate: Pick<CredentialCandidate, "present" | "available" | "state">): CredentialServeState {
  if (!candidate.present) return "absent";
  if (candidate.state === "out_of_credits") return "out_of_credits";
  if (candidate.state === "refused" || candidate.state === "expired" || candidate.state === "disabled" || candidate.state === "not_allowed") {
    return "refused";
  }
  if (!candidate.available) return "refused";
  return "active";
}

export function serveStateFromCredentialState(state: CredentialState | undefined): CredentialServeState | null {
  if (!state) return null;
  if (state === "missing") return "absent";
  if (state === "out_of_credits") return "out_of_credits";
  if (state === "refused" || state === "expired" || state === "disabled" || state === "not_allowed") return "refused";
  return null;
}

/** Collapse several voice sources of the same form into one live form. */
export function liveFormsFromVoiceKeys(
  keys: readonly { source: string; refused?: string | null }[],
  heldForms: readonly CredentialForm[] = [],
): CredentialServeLiveForm[] {
  const byForm = new Map<CredentialForm, CredentialServeLiveForm>();
  for (const entry of keys) {
    const form = voiceSourceToForm(entry.source);
    if (!form) continue;
    const state = serveStateFromVoiceRefusal(entry.refused);
    const via = entry.source;
    const existing = byForm.get(form);
    if (!existing) {
      byForm.set(form, { form, via, state });
      continue;
    }
    // Keep the worse state when one form has several sources (voice-key + perspicax-key).
    byForm.set(form, { form, via: existing.via, state: worseServeState(existing.state, state) });
  }
  for (const form of heldForms) {
    if (byForm.has(form)) {
      const row = byForm.get(form)!;
      byForm.set(form, { ...row, state: "held" });
    } else {
      const via = CREDENTIAL_MATRIX[form].realtime.via;
      byForm.set(form, { form, via, state: "held" });
    }
  }
  return [...byForm.values()];
}

function worseServeState(a: CredentialServeState, b: CredentialServeState): CredentialServeState {
  const rank: Record<CredentialServeState, number> = {
    active: 0,
    held: 1,
    absent: 2,
    refused: 3,
    out_of_credits: 4,
  };
  return rank[b] > rank[a] ? b : a;
}

export function liveFormsFromCandidates(candidates: readonly CredentialCandidate[]): CredentialServeLiveForm[] {
  const byForm = new Map<CredentialForm, CredentialServeLiveForm>();
  for (const candidate of candidates) {
    if (!candidate.present && !candidate.state) continue;
    const state = serveStateFromCandidate(candidate);
    const existing = byForm.get(candidate.form);
    if (!existing) {
      byForm.set(candidate.form, { form: candidate.form, via: candidate.via, state });
      continue;
    }
    byForm.set(candidate.form, {
      form: candidate.form,
      via: existing.via,
      state: worseServeState(existing.state, state),
    });
  }
  return [...byForm.values()];
}

function matrixAspect(aspect: CredentialServeAspect): CredentialMatrixAspect {
  return aspect;
}

/**
 * Build the Settings rows for every aspect. Walks the real try order; a form
 * with no live fact is absent. Organization forms are skipped on a solo server.
 */
export function buildServeAspectRows(input: {
  organization: boolean;
  aspects: readonly CredentialServeAspectInput[];
}): CredentialServeAspectRow[] {
  return CREDENTIAL_SERVE_ASPECTS.map((aspect) => {
    const live = input.aspects.find((entry) => entry.aspect === aspect);
    const byForm = new Map((live?.forms ?? []).map((row) => [row.form, row]));
    const forms: CredentialServeFormRow[] = [];
    let rank = 0;
    for (const form of CREDENTIAL_TRY_ORDER) {
      if (!input.organization && (form === "org-account" || form === "org-key")) continue;
      rank += 1;
      const found = byForm.get(form);
      const via = found?.via ?? CREDENTIAL_MATRIX[form][matrixAspect(aspect)].via;
      forms.push({
        form,
        via,
        rank,
        state: found?.state ?? "absent",
      });
    }
    return { aspect, forms };
  });
}

export function buildCredentialServesView(input: {
  organization: boolean;
  aspects: readonly CredentialServeAspectInput[];
}): CredentialServesView {
  return {
    organization: input.organization,
    aspects: buildServeAspectRows(input),
  };
}

/** Every form id the view may name (for tests and locale keys). */
export function credentialServeForms(): readonly CredentialForm[] {
  return CREDENTIAL_FORMS;
}
