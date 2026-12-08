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
import type { BotRecord, TaskRecord } from "../store.ts";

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
