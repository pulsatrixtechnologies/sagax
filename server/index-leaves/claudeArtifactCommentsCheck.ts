// @ts-nocheck
/** claudeArtifactCommentsCheck (#1388). Pure move from server/index.ts.
 * [D-20261210-015]: one session for every watched page (server/claude-artifacts/comments-check.ts). */
import { randomUUID } from "node:crypto";
import { checkClaudeArtifactComments } from "../claude-artifacts/comments-check.ts";
import { claudeArtifactCommentsScheduleMove } from "../claude-artifacts/comments-routine.ts";
import { personClaudeArtifactAccount } from "./personClaudeArtifactCall.ts";
export type Host = Record<string, any>;

export function createClaudeArtifactCommentsCheck(getHost: () => Host): any {
async function claudeArtifactCommentsCheck(routine: Routine): Promise<{ wake: true; note: string; confined?: true } | { wake: false; reason: string }> {
  const host = getHost();

  // A routine still on the product's 15 minutes moves to the hour; one the person rescheduled stays.
  const move = claudeArtifactCommentsScheduleMove(routine);
  if (move) {
    try { host.routines?.update(routine.id, { schedule: move }); } catch (error) { host.reportBackgroundError?.(error); }
  }
  const principalId = routine.runAs ?? (host.IDENTITY.kind === "solo" ? host.localPrincipalId() : undefined);
  if (!principalId) return { wake: false, reason: "no person for this routine" };
  return checkClaudeArtifactComments(routine, principalId, {
    tracked: host.claudeArtifactTracked(),
    account: (person) => personClaudeArtifactAccount(host, person),
    organization: host.IDENTITY.kind === "perspicax",
    botName: (botId) => host.store.bot(botId)?.name,
    book: (row) => host.bookTurnUsage(row),
    threadId: () => `claude-artifact-comments-${randomUUID()}`,
  });

}
  return claudeArtifactCommentsCheck;
}
