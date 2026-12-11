// A model whose account is refused for this person stays in the selector,
// gray, until the account is connected again or changes. [M-20261207-077]
// The memory of the refusal stays in engine-refusals.ts. This file only
// names the reason and marks the modes that currently lead to that account.
// A usage limit is not one of these: the menu already says when it resets.

import { OUT_OF_CREDITS, USAGE_LIMIT, EXTRA_USAGE_CREDITS } from "./engine-limit-words.ts";
import { isComputerModel } from "./model-provider.ts";

export type AccountHoldKind = "subscription" | "key" | "credits" | "disconnected" | "refused";

export interface AccountHoldMark {
  instanceId: string;
  kind: AccountHoldKind;
  /** Set when only this model is refused. Absent: the whole account. */
  model?: string;
  engineLabel?: string;
  modelLabel?: string;
}

/** One short line, with no status code and no provider quote. */
export function accountHoldReasonKey(kind: AccountHoldKind): `model.hold.${AccountHoldKind}` {
  return `model.hold.${kind}`;
}

const SUBSCRIPTION = /\brefused to run this bot\b|\bdoes not allow it here\b|\bdisabled\b[^.\n]{0,80}\bsubscription access\b|\bsubscription access\b[^.\n]{0,40}\b(?:is )?(?:disabled|turned off|not (?:allowed|available|enabled))\b/i;
const KEY_MENTION = /\bapi key\b/i;
const KEY_BAD = /\b(?:refus\w*|invalid|reject\w*|missing|wrong|denied|not accepted)\b/i;
const DISCONNECTED = /\b(?:not signed in|signed out|sign in again|not logged in|logged out|authentication required|oauth session expired|failed to authenticate)\b/i;
const STATUS_WALL = /\b(?:401|403)\b/;
const ACCOUNT_WORDS = /\b(?:account|permission|forbidden|not allowed|unauthorized)\b/i;

/** How a local model server's refusal starts (server/drivers/claude-errors.ts
 * claudeInjectedModelRefused). The words it quotes ("Not logged in") are that
 * server's, never an account's: no hold, and the chat keeps its row. [M-20261210-005] */
export const LOCAL_MODEL_REFUSED_LEAD = "The server of this bot's local model refused the turn";

/** What kind of account refusal this text is, or null when it is not one.
 * A usage limit stays null: it is not an account that has to be reconnected. */
export function accountHoldKind(text: string | undefined | null): AccountHoldKind | null {
  if (!text || text.includes(LOCAL_MODEL_REFUSED_LEAD)) return null;
  if (OUT_OF_CREDITS.test(text)) return "credits";
  if (USAGE_LIMIT.test(text) || EXTRA_USAGE_CREDITS.test(text)) return null;
  if (SUBSCRIPTION.test(text)) return "subscription";
  if (KEY_MENTION.test(text) && KEY_BAD.test(text)) return "key";
  if (DISCONNECTED.test(text)) return "disconnected";
  if (STATUS_WALL.test(text) && ACCOUNT_WORDS.test(text)) return "refused";
  return null;
}

const EXCLUSION_KIND: Record<string, AccountHoldKind | undefined> = {
  reconnect: "disconnected",
  credentials: "key",
  refused: "refused",
};

/** Holds the selector can draw, from the preview's exclusions and from the
 * refusals already remembered for these engines. A usage limit is left out.
 * A remembered sign-in refusal on an account that is still offered is the
 * plan wall (the account looks connected, and the run was not allowed), not
 * a signed-out account. */
export function accountHoldsFrom(input: {
  excluded: ReadonlyArray<{ instanceId: string; engineLabel?: string; model?: string; modelLabel?: string; reason: string }>;
  refusals: ReadonlyArray<{ engine: string; cause: "credits" | "usage_limit" | "signed_out" }>;
  /** Engines the preview still offers. A sign-in refusal on one of them is a plan wall. */
  stillOffered?: ReadonlySet<string>;
}): AccountHoldMark[] {
  const out: AccountHoldMark[] = [];
  const seen = new Set<string>();
  const add = (mark: AccountHoldMark) => {
    const id = `${mark.instanceId}\0${mark.model ?? ""}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(mark);
  };
  for (const row of input.excluded) {
    const kind = EXCLUSION_KIND[row.reason];
    if (!kind) continue;
    add({
      instanceId: row.instanceId,
      kind,
      ...(row.model ? { model: row.model } : {}),
      ...(row.engineLabel ? { engineLabel: row.engineLabel } : {}),
      ...(row.modelLabel ? { modelLabel: row.modelLabel } : {}),
    });
  }
  for (const refusal of input.refusals) {
    if (refusal.cause === "usage_limit") continue;
    const kind = refusal.cause === "credits" ? "credits" : input.stillOffered?.has(refusal.engine) ? "subscription" : "disconnected";
    add({ instanceId: refusal.engine, kind });
  }
  return out;
}

/** A model on a computer (`host::model` as a computer names it, or a row its
 * engine marks local) is only listed under the engine: its turns use no
 * account of that engine, so that account's sign-in, plan, limit or credits
 * never hold it, and its outcome never speaks for that account. The one
 * verdict the composer's hold,
 * the server's holds, moves and refusals, and the model health tool
 * (server/agent-model-health.ts) read. [M-20261210-005] */
export function runsOnNoAccount(model: string | null | undefined, local?: boolean): boolean {
  if (!model) return false;
  return isComputerModel(local === undefined ? { id: model } : { id: model, local });
}

/** The hold that covers this model: an account-wide hold wins over one model.
 * A model that runs on no account is covered only by a hold that names it. */
export function holdForModel(holds: readonly AccountHoldMark[], instanceId: string, model?: string): AccountHoldMark | null {
  const wide = runsOnNoAccount(model) ? undefined : holds.find((hold) => hold.instanceId === instanceId && !hold.model);
  if (wide) return wide;
  if (!model) return null;
  return holds.find((hold) => hold.instanceId === instanceId && hold.model === model) ?? null;
}

interface HoldableMode {
  pick: { instanceId: string; model: string } | null;
  team?: ReadonlyArray<{ instanceId: string; model: string }> | undefined;
  limited?: unknown;
  held?: { kind: AccountHoldKind };
}

/** Marks every mode whose pick, or a Heavy seat, is a held account. Keeps
 * the pick. When nothing usable remains, a mode with no pick stays listed
 * and gray instead of disappearing. A mode already at its usage limit is
 * left as it is. A mode with a usable pick on another account stays. */
export function markHeldModes<T extends HoldableMode>(modes: Record<string, T>, holds: readonly AccountHoldMark[]): Record<string, T> {
  const next: Record<string, T> = {};
  for (const [key, resolution] of Object.entries(modes)) {
    if (resolution.limited || holds.length === 0) {
      next[key] = resolution;
      continue;
    }
    const onPick = resolution.pick ? holdForModel(holds, resolution.pick.instanceId, resolution.pick.model) : null;
    const onTeam = resolution.team?.map((seat) => holdForModel(holds, seat.instanceId, seat.model)).find((hit) => hit !== null) ?? null;
    const hit = onPick ?? onTeam;
    next[key] = hit ? { ...resolution, held: { kind: hit.kind } } : resolution;
  }
  const healthy = Object.values(next).some((resolution) => resolution.pick && !resolution.held && !resolution.limited);
  if (healthy || holds.length === 0) return next;
  const kind = holds[0]!.kind;
  for (const [key, resolution] of Object.entries(next)) {
    if (resolution.limited || resolution.held || resolution.pick) continue;
    next[key] = { ...resolution, held: { kind } };
  }
  return next;
}
