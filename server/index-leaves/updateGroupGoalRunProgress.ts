// @ts-nocheck
/** updateGroupGoalRunProgress (#1388). Pure move from server/index.ts. */
import { goalSteps, goalRunText } from "../groups/group-goal-steps.ts";
export type Host = Record<string, any>;

export function createUpdateGroupGoalRunProgress(getHost: () => Host): any {
function updateGroupGoalRunProgress(operation: GroupTurnOperation, detail?: string) {
  const host = getHost();

  const run = operation.goalRun;
  if (!run || run.finished) return;
  const current = host.store.messagesFor(operation.threadId).find((message) => message.id === run.cardMessageId);
  const safeDetail = detail === undefined
    ? current?.goalRun?.detail
    : host.redactSecretsInText(detail.trim()).slice(0, 500);
  const steps = goalSteps(run, "working");
  if (current?.goalRun?.status === "working" && current.goalRun.detail === safeDetail && current.goalRun.turnCount === run.turnCount
      && JSON.stringify(current.goalRun.steps) === JSON.stringify(steps)) return;
  host.store.patchMessage(operation.threadId, run.cardMessageId, {
    text: goalRunText("in progress", host.redactSecretsInText(run.goal), safeDetail, steps),
    goalRun: {
      runId: run.runId,
      goal: host.redactSecretsInText(run.goal),
      status: "working",
      coordinatorBotId: run.coordinatorBotId,
      coordinatorName: host.redactSecretsInText(run.coordinatorName),
      turnCount: run.turnCount,
      maxTurns: run.maxTurns,
      ...(safeDetail ? { detail: safeDetail } : {}),
      startedAt: run.startedAt,
      steps
    }
  });

}
  return updateGroupGoalRunProgress;
}
