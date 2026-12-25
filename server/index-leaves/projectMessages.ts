// @ts-nocheck
/** projectMessages (#1388). Pure move from server/index.ts. */
import { isRoutineStatementAttention } from "../../shared/person-attention.ts";
import { projectAttachmentDelivery } from "../bots/attachment-delivery.ts";
import { stripQuizKey } from "../widgets/quiz.ts";
export type Host = Record<string, any>;

/** Parent id once rows `withheld` leaves out are skipped. A parent that is
 * not in `messages` stays (the page starts mid-thread). A cycle becomes null
 * so nothing still points at a row that was removed. The row itself is not
 * copied. */
export function parentSkippingWithheld<T extends { id?: unknown; parentId?: unknown }>(
  messages: readonly T[],
  parentId: unknown,
  withheld: (message: T) => boolean,
): unknown {
  if (typeof parentId !== "string") return parentId;
  const byId = new Map<string, T>();
  for (const message of messages) {
    if (message && typeof message.id === "string") byId.set(message.id, message);
  }
  const seen = new Set<string>();
  let current: unknown = parentId;
  while (typeof current === "string" && !seen.has(current)) {
    const row = byId.get(current);
    if (!row || !withheld(row)) return current;
    seen.add(current);
    current = row.parentId;
  }
  return null;
}

export function createProjectMessages(getHost: () => Host): any {
function projectMessages<T>(threadId: string, messages: T[], viewer: ApprovalViewer): T[]{
  const host = getHost();

  // A row this viewer must not see is left out of the page. The rows that
  // followed it keep its parent, or the walk from the leaf stops there and
  // everything older disappears. Point them at the nearest row still on the
  // page (a run of withheld rows counts as one gap). Nothing from a withheld
  // row is copied onto what remains.
  const hidden = new Set<string>();
  const routineShown = new Map<string, T | null>();
  for (const message of messages) {
    const row = message as { id?: unknown } | null;
    if (!row || typeof row !== "object" || typeof row.id !== "string") continue;
    if (host.privateRowHidden(message, viewer)) hidden.add(row.id);
  }
  if (messages.some((message) => (message as { kind?: unknown } | null)?.kind === "routines")) {
    for (const message of messages) {
      const row = message as { id?: unknown; kind?: unknown } | null;
      if (!row || row.kind !== "routines" || typeof row.id !== "string" || hidden.has(row.id)) continue;
      const shown = host.routineToggleForApprovalViewer(message, viewer) as T | null;
      routineShown.set(row.id, shown);
      if (shown === null) hidden.add(row.id);
    }
  }
  const withheld = (row: { id?: unknown }) => typeof row?.id === "string" && hidden.has(row.id);
  let changed = false;
  const next = messages.flatMap((message) => {
    const original = message;
    const row = message as { id?: unknown; kind?: unknown; parentId?: unknown } | null;
    if (row && typeof row.id === "string" && hidden.has(row.id)) {
      changed = true;
      return [];
    }
    // A withheld row with no id cannot be a parent. Drop it the same way,
    // without calling the routine filter twice for rows already classified.
    if (row && typeof row.id !== "string" && (host.privateRowHidden(message, viewer) || (row.kind === "routines" && host.routineToggleForApprovalViewer(message, viewer) === null))) {
      changed = true;
      return [];
    }
    if (row && row.kind === "routines" && typeof row.id === "string" && routineShown.has(row.id)) {
      const shown = routineShown.get(row.id);
      if (shown !== message) {
        changed = true;
        message = shown as T;
      }
    }
    if (message && typeof message === "object") {
      const parentId = (message as { parentId?: unknown }).parentId;
      if (typeof parentId === "string" && hidden.has(parentId)) {
        const nextParent = parentSkippingWithheld(messages, parentId, withheld);
        if (nextParent !== parentId) message = { ...(message as object), parentId: nextParent } as T;
      }
    }
    const attention = (message as { attention?: { items?: { text?: string }[] } } | null)?.attention;
    if (attention && isRoutineStatementAttention(attention)) {
      const { attention: _attention, ...report } = message as { attention?: unknown; routineRun?: { summary?: string; error?: string; problems?: string } };
      const statement = attention.items.map((item) => item.text).join("\n");
      const run = (message as { routineRun?: { summary?: string; error?: string; problems?: string } }).routineRun;
      if (run) {
        const alreadyReported = [run.summary, run.error, run.problems].some((line) => line?.includes(statement));
        const summary = alreadyReported ? run.summary : [run.summary, statement].filter(Boolean).join("\n\n");
        message = { ...report, routineRun: { ...run, summary } } as T;
      } else {
        message = { ...report, text: statement } as T;
      }
    }
    const projected = host.markDeadThreadChip(host.scopeApprovalMessage(threadId, stripQuizKey(projectAttachmentDelivery(message)), viewer), host.threadStillExists);
    if (projected !== original) changed = true;
    return [projected];
  });
  return changed ? next : messages;

}
  return projectMessages;
}
