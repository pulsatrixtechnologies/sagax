import type { Store } from "../store.ts";

export function endComputerWait(
  store: Pick<Store, "taskByThread" | "setTaskActivity">,
  parkedSeats: Map<string, string>,
  root: { id: string; botId: string; threadId: string },
): void {
  if (!parkedSeats.delete(root.id)) return;
  if (store.taskByThread(root.botId, root.threadId)?.activity === "parked.computer") {
    store.setTaskActivity(root.botId, root.threadId, "idle");
  }
}
