import type { BotRecord } from "../store.ts";
import type { ApprovalMode } from "../../shared/approval-mode.ts";

// A session offer is transient. Only the owner's choice survives a restart.
type Target = Pick<BotRecord, "id" | "modelSelection" | "ownerUserId" | "antigravityAutoGrant">;
const offers = new Map<string, { instanceId: string; owner?: string }>();
const listeners = new Set<() => void>();

export function antigravityOffer(bot: Target) {
  const offer = offers.get(bot.id);
  return !!offer && offer.instanceId === bot.modelSelection.instanceId && offer.owner === bot.ownerUserId;
}

export function antigravitySelected(bot: Target) {
  const grant = bot.antigravityAutoGrant;
  return !!grant && grant.botId === bot.id && grant.owner === bot.ownerUserId && grant.instanceId === bot.modelSelection.instanceId;
}

export function effectiveAuto(bot: Target, kind: string | undefined, mode: ApprovalMode) {
  return mode === "auto" && kind === "antigravityAgent" && !(antigravitySelected(bot) && antigravityOffer(bot)) ? "ask" : mode;
}

export function revokeStaleAuto(bot: BotRecord, patch: Partial<BotRecord>) {
  if ((patch.modelSelection && patch.modelSelection.instanceId !== bot.modelSelection.instanceId) ||
      (Object.hasOwn(patch, "ownerUserId") && patch.ownerUserId !== bot.ownerUserId)) offers.delete(bot.id);
  if (!bot.antigravityAutoGrant && !patch.antigravityAutoGrant) return;
  const next = { ...bot, ...patch };
  if (!antigravitySelected(next) || next.approvalMode !== "auto" || next.autoApprove === false) {
    patch.antigravityAutoGrant = undefined;
  }
}

// Both stores replace their in-memory snapshot after the atomic write.
export function approvalRulesSaved() {
  if (listeners.size) queueMicrotask(() => { for (const check of listeners) check(); });
}

export interface AntigravityReview {
  offer(available: boolean): void;
  allowed(): boolean;
  watch(check: () => void): () => void;
}

export function antigravityTurn(bot: Target, engine: { instanceId: string; driverKind: string }, allowed: () => boolean) {
  if (engine.driverKind !== "antigravityAgent") return {};
  const { id, ownerUserId: owner } = bot;
  const { instanceId } = engine;
  return { antigravityReview: {
    offer(available: boolean) {
      if (available) offers.set(id, { instanceId, owner });
      else if (offers.get(id)?.instanceId === instanceId && offers.get(id)?.owner === owner) {
        offers.delete(id);
        approvalRulesSaved();
      }
    },
    allowed: () => bot.modelSelection.instanceId === instanceId && antigravitySelected(bot) && antigravityOffer(bot) && allowed(),
    watch(check: () => void) {
      listeners.add(check);
      return () => { listeners.delete(check); };
    },
  } };
}
