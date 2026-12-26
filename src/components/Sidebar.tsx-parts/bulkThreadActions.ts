import { useMemo } from "react";
import { useStoreDispatch } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { useConfirm } from "@/components/ConfirmProvider";
import { personThreads } from "../../../shared/background-threads";
import { BULK_THREAD_CONCURRENCY, bulkThreadTargets, runBounded, settled, type BulkThreadCandidate, type BulkThreadKind } from "@/lib/bulk-threads";
import type { Bot, Group } from "@/state/store";

/** The threads a bot's sidebar list shows (BotThreadList), busy marked. */
export function botListedThreads(bot: Pick<Bot, "id" | "threadId" | "busy" | "tasks">): BulkThreadCandidate[] {
  return personThreads(bot.tasks ?? [], bot.threadId)
    .map((task) => ({ ...task, busy: Boolean(task.busy || (task.threadId === bot.threadId && bot.busy)) }));
}

/** A room's threads, the one at work marked busy (GroupThreadList). */
export function groupListedThreads(group: Pick<Group, "threadId" | "tasks" | "working" | "busyBotId">): BulkThreadCandidate[] {
  return (group.tasks ?? []).map((task) => ({
    ...task, busy: Boolean(task.working || task.busyBotId || (task.threadId === group.threadId && (group.working || group.busyBotId))),
  }));
}

export type BulkThreadOwner = { kind: "bot" | "group"; id: string; tasks: BulkThreadCandidate[] };

/** Archive all threads / Delete all threads (the maintainer, 2026-11-04): each thread
 * through the single Archive or Delete path, a few at a time
 * (src/lib/bulk-threads.ts). Delete all asks first, with the count, as the
 * single Delete thread does; Archive all needs no question (the single
 * Archive has none, nor an Undo). */
export function useBulkThreadActions() {
  const dispatch = useStoreDispatch();
  const confirm = useConfirm();
  return useMemo(() => {
    const run = (owner: BulkThreadOwner, kind: BulkThreadKind, targets: BulkThreadCandidate[]) =>
      runBounded(targets, BULK_THREAD_CONCURRENCY, (task) => settled((onSettled) => {
        if (owner.kind === "bot") {
          dispatch(kind === "archive"
            ? { type: "updateTask", botId: owner.id, threadId: task.threadId, patch: { archivedAt: Date.now() }, onSettled }
            : { type: "deleteTask", botId: owner.id, threadId: task.threadId, onSettled });
        } else {
          dispatch(kind === "archive"
            ? { type: "updateGroupTask", groupId: owner.id, threadId: task.threadId, patch: { archivedAt: Date.now() }, onSettled }
            : { type: "deleteGroupTask", groupId: owner.id, threadId: task.threadId, onSettled });
        }
      }));
    return {
      count: (owner: BulkThreadOwner, kind: BulkThreadKind) => bulkThreadTargets(owner.tasks, kind).length,
      archiveAll: async (owner: BulkThreadOwner) => {
        const targets = bulkThreadTargets(owner.tasks, "archive");
        if (targets.length) await run(owner, "archive", targets);
      },
      deleteAll: async (owner: BulkThreadOwner) => {
        const targets = bulkThreadTargets(owner.tasks, "delete");
        if (!targets.length) return;
        const count = targets.length;
        if (!(await confirm({ title: t("task.deleteAllConfirm", { count }), body: t("task.deleteAllBody", { count }), confirmLabel: t("task.deleteAll"), tone: "danger" }))) return;
        await run(owner, "delete", targets);
      },
    };
  }, [dispatch, confirm]);
}
