import {
  approvalModeFor,
  approvalModeWidens,
  followsPersonApprovalDefault,
  setPersonApprovalDefault,
  type ApprovalMode,
} from "../../shared/approval-mode.ts";
import { approvalModeLoosens } from "../../shared/step-up.ts";
import type { WireBot } from "../../shared/wire.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { reportBackgroundError } from "../background-error.ts";
import type { RunningTurnLevels } from "../index-leaves/runningTurnLevels.ts";
import type { OwnerApprovalRouteDeps } from "../routes/owner-approvals.ts";
import type { BotRecord, Store } from "../store.ts";
import type { OwnerApprovalStore } from "./owner-approval-store.ts";

type EffectiveBotOwner = (bot: { ownerUserId?: unknown }) => string;

export function registerPersonApprovalDefault(
  ownerApprovals: Pick<OwnerApprovalStore, "defaultMode">,
  effectiveBotOwner: EffectiveBotOwner,
): void {
  setPersonApprovalDefault((bot) => {
    // A default carries no consent for this computer. Keep the same explicit
    // confirmation flow as bot creation.
    const mode = ownerApprovals.defaultMode(effectiveBotOwner(bot));
    return mode && bot.computer === "local" ? "ask" : mode;
  });
}

interface OwnerApprovalChangeDeps {
  store: Pick<Store, "bot" | "setAllThreadApprovalMode">;
  ownerApprovals: Pick<OwnerApprovalStore, "setDefaultMode">;
  botsOwnedBy: (person: string) => BotRecord[];
  effectiveBotOwner: EffectiveBotOwner;
  samePerson: (person: string, owner: string) => boolean;
  settingsStepUpGate: (
    person: string, action: "approval-mode", detail: Record<string, unknown>, stepUp: unknown,
  ) => { status: number; body: unknown } | null;
  runningTurnLevels: (botId: string) => RunningTurnLevels;
  stopTurnForStricterApproval: (botId: string, threadId: string) => Promise<unknown>;
  applyStricterApprovalLive: (botId: string, before: RunningTurnLevels) => Promise<unknown>;
  wireBot: (bot: BotRecord) => WireBot;
  broadcastBot: (bot: WireBot) => void;
  auditInheritance: (auth: RequestAuth, botId: string, before: ApprovalMode, mode: ApprovalMode) => void;
}

export function ownerApprovalChanges(deps: OwnerApprovalChangeDeps): Required<Pick<
  OwnerApprovalRouteDeps, "changeDefaultMode" | "followDefault" | "blockingRuleChanged"
>> {
  async function reconcileDefaultApprovalTurns(botId: string, running: RunningTurnLevels): Promise<void> {
    const nextRunning = deps.runningTurnLevels(botId);
    const stops = [...running].flatMap(([thread, previous]) => {
      const next = nextRunning.get(thread);
      return next && (previous === "full" || previous === "custom") && approvalModeWidens(next, previous)
        ? [deps.stopTurnForStricterApproval(botId, thread)] : [];
    });
    const results = await Promise.allSettled(stops);
    for (const result of results) if (result.status === "rejected") reportBackgroundError(result.reason);
    await deps.applyStricterApprovalLive(botId, running);
  }

  return {
    changeDefaultMode: async (person, mode) => {
      const affected = deps.botsOwnedBy(person).filter(followsPersonApprovalDefault)
        .map(bot => ({ bot, level: approvalModeFor(bot), running: deps.runningTurnLevels(bot.id) }));
      deps.ownerApprovals.setDefaultMode(person, mode);
      await Promise.all(affected.map(async ({ bot, level, running }) => {
        if (level === approvalModeFor(bot)) return;
        deps.broadcastBot(deps.wireBot(bot));
        await reconcileDefaultApprovalTurns(bot.id, running);
      })).catch(reportBackgroundError);
    },
    followDefault: async (auth, person, botId, stepUp) => {
      const bot = deps.store.bot(botId);
      if (!bot || !deps.samePerson(person, deps.effectiveBotOwner(bot))) return { status: 404, body: { error: "no such bot" } };
      if (!followsPersonApprovalDefault(bot) || bot.approvalGrant) {
        const before = approvalModeFor(bot);
        const mode = approvalModeFor({ ...bot, approvalMode: undefined, autoApprove: undefined, approvalGrant: undefined });
        if (approvalModeLoosens(before, mode)) {
          const refused = deps.settingsStepUpGate(person, "approval-mode", { op: "follow-person-default", botId, mode, before }, stepUp);
          if (refused) return refused;
        }
        const running = deps.runningTurnLevels(botId);
        deps.store.setAllThreadApprovalMode(botId, undefined);
        deps.auditInheritance(auth, botId, before, mode);
        await reconcileDefaultApprovalTurns(botId, running).catch(reportBackgroundError);
      }
      return { status: 200, body: { bot: deps.wireBot(bot) } };
    },
    blockingRuleChanged: async (rule) => {
      const bots = deps.botsOwnedBy(rule.ownerId).filter(bot => rule.botId === null || bot.id === rule.botId);
      const stops = bots.flatMap(bot => [...deps.runningTurnLevels(bot.id)]
        .filter(([, level]) => level !== "ask").map(([thread]) => deps.stopTurnForStricterApproval(bot.id, thread)));
      await Promise.all(stops).catch(reportBackgroundError);
    },
  };
}
