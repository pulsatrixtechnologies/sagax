import {
  approvalModeFor,
  delegatedLevelWidens,
  followsPersonApprovalDefault,
  isApprovalException,
  isApprovalMode,
  threadApprovalFields,
  type ApprovalMode,
  type PersonApprovalMode,
} from "../../shared/approval-mode.ts";
import type { WireBot, WireTask } from "../../shared/wire.ts";

export interface StoredApproval {
  /** A personal choice, never inferred from a default or a delegated level. */
  antigravityAutoGrant?: { botId: string; owner?: string; instanceId: string };
  /** Creation default used until the current owner chooses a personal mode. */
  approvalModeFallback?: PersonApprovalMode;
  /** Server-private elevation journal. Full/Custom executes as Ask until
   * Electron confirms the exact prepared reply and then activates it over
   * the utility-process channel. Any marker surviving a restart is revoked
   * during Store load. */
  approvalGrant?: {
    requestId: string;
    mode: "full" | "custom";
    phase: "prepared" | "confirmed" | "activated" | "committed";
    /** Optional existing thread receiving this already-approved bot default. */
    threadId?: string;
    /** Composer grant: leave the bot default and other threads unchanged. */
    threadOnly?: true;
    /** Copy the saved bot default onto threadId, including standing approvals. */
    refreshPermissions?: true;
    /** Explicit bot-wide grant, including existing threads. */
    allThreads?: true;
  };
}

type BotRecord = StoredApproval & Pick<WireBot, "approvalMode" | "autoApprove" | "alwaysAllow">;
type TaskRecord = Pick<WireTask, "approvalOwn" | "approvalMode" | "autoApprove" | "alwaysAllow">;

export function initialBotApprovalFields(
  fallback: PersonApprovalMode, inherit: boolean, explicitMode?: ApprovalMode,
): Pick<BotRecord, "approvalMode" | "autoApprove" | "approvalModeFallback"> {
  if (inherit && explicitMode === undefined) return { approvalModeFallback: fallback };
  const approvalMode = explicitMode ?? fallback;
  return { approvalMode, autoApprove: approvalMode === "auto" };
}

/** #4200: boot migration keeps only a Primary Bot's explicit hand-off that
 * still lifts the conversation above its bot. The inherited default has not
 * been loaded during migration, so preserve delegations above Ask there. */
export function keepsDelegatedApproval(
  bot: BotRecord, task: TaskRecord, inheritNewBotApproval: boolean,
): boolean {
  if (!isApprovalException(task.approvalOwn) || !isApprovalMode(task.approvalMode)) return false;
  const level = inheritNewBotApproval && followsPersonApprovalDefault(bot) ? "ask" : approvalModeFor(bot);
  return delegatedLevelWidens(level, task.approvalMode);
}

export function projectTaskApproval(bot: BotRecord, task: TaskRecord, threadId: string) {
  const approvalGrant = bot.approvalGrant?.threadOnly && bot.approvalGrant.threadId !== threadId
    ? undefined : bot.approvalGrant;
  // #1169/#1170: use the bot's live level unless the thread has an approval
  // exception. A grant scoped to another thread cannot mask that level.
  return { approvalGrant, ...threadApprovalFields({ ...bot, threadId, approvalGrant }, task) };
}
