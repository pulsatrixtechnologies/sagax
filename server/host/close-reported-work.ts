import type { CoordinatorHost, HandoffView } from "../coordinator.ts";
import type { Store } from "../store.ts";

export function closeReportedWork(
  store: Pick<Store, "taskByThread" | "setTaskClosedBy" | "bot">,
  active: (threadId: string) => boolean,
  report: (child: HandoffView, parent?: HandoffView) => true | void,
): CoordinatorHost["report"] {
  return (child, parent) => {
    const delivered = report(child, parent);
    // A missing requester or a duplicate receipt can skip delivery. The
    // failed or stopped work still ended. The idle sweep archives it later.
    if (!parent || (!delivered && child.status !== "failed" && child.status !== "cancelled")) return;
    const task = store.taskByThread(child.botId, child.threadId);
    if (!child.groupId && !task?.closedBy && !active(child.threadId)
      && task?.openedBy?.kind === "work" && task.openedBy.botId === parent.botId) {
      store.setTaskClosedBy(child.botId, child.threadId,
        { botId: parent.botId, name: store.bot(parent.botId)?.name ?? task.openedBy.name, at: Date.now() });
    }
  };
}
