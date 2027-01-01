import type { WireBot } from "../../shared/wire.ts";

// Antigravity's native Auto. The owner's saved choice decides one thing: which
// mode the engine runs in. The bot's level, what Sagax answers at that level
// and work handed to the bot are the same with and without it.
// A session offer is transient. Only the owner's choice survives a restart.
// The part of a bot record read here, named without importing the store, which imports this module.
type Target = {
  id: string;
  modelSelection: { instanceId: string };
  ownerUserId?: string;
  antigravityAutoGrant?: { botId: string; instanceId: string; owner?: string };
};
type Leveled = Target & { approvalMode?: string; autoApprove?: boolean };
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

/** What the owner's selector needs: a saved choice, or a session that offers one. */
export function antigravityField(bot: Target): Pick<WireBot, "antigravityAuto"> {
  if (antigravitySelected(bot)) return { antigravityAuto: "selected" };
  return antigravityOffer(bot) ? { antigravityAuto: "offered" } : {};
}

export function revokeStaleAuto(bot: Leveled, patch: Partial<Leveled>) {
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
  /** Set by the driver once the engine confirmed `auto` for this turn. */
  native?: boolean;
  offer(available: boolean): void;
  allowed(): boolean;
  watch(check: () => void): () => void;
}

export function antigravityTurn(bot: Target, engine: { instanceId: string; driverKind: string }, noRuleAsks: () => boolean): { antigravityReview?: AntigravityReview } {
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
    allowed: () => bot.modelSelection.instanceId === instanceId && antigravitySelected(bot) && antigravityOffer(bot) && noRuleAsks(),
    watch(check: () => void) {
      listeners.add(check);
      return () => { listeners.delete(check); };
    },
  } };
}
