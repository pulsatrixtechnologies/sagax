// @ts-nocheck
/** projectMessages (#1388). Pure move from server/index.ts. */
import { isRoutineStatementAttention } from "../../shared/person-attention.ts";
import { projectAttachmentDelivery } from "../bots/attachment-delivery.ts";
import { stripQuizKey } from "../widgets/quiz.ts";
export type Host = Record<string, any>;

export function createProjectMessages(getHost: () => Host): any {
function projectMessages<T>(threadId: string, messages: T[], viewer: ApprovalViewer): T[]{
  const host = getHost();

  let changed = false;
  if (messages.some((message) => host.privateRowHidden(message, viewer))) {
    messages = messages.filter((message) => !host.privateRowHidden(message, viewer));
    changed = true;
  }
  if (messages.some((message) => (message as { kind?: unknown } | null)?.kind === "routines")) {
    messages = messages.flatMap((message) => {
      const shown = host.routineToggleForApprovalViewer(message, viewer);
      if (shown !== message) changed = true;
      return shown === null ? [] : [shown];
    });
  }
  const next = messages.map((message) => {
    const original = message;
    const attention = message?.attention;
    if (attention && isRoutineStatementAttention(attention)) {
      const { attention: _attention, ...report } = message;
      const statement = attention.items.map((item) => item.text).join("\n");
      const run = message.routineRun;
      if (run) {
        const alreadyReported = [run.summary, run.error, run.problems].some((line) => line?.includes(statement));
        const summary = alreadyReported ? run.summary : [run.summary, statement].filter(Boolean).join("\n\n");
        message = { ...report, routineRun: { ...run, summary } };
      } else {
        message = { ...report, text: statement };
      }
    }
    const projected = host.markDeadThreadChip(host.scopeApprovalMessage(threadId, stripQuizKey(projectAttachmentDelivery(message)), viewer), host.threadStillExists);
    if (projected !== original) changed = true;
    return projected;
  });
  return changed ? next : messages;

}
  return projectMessages;
}
