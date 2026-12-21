import { openWaitingRowCandidates } from "./messages/message-db.ts";
import { settleCopiedRunRequest } from "./routines/routine-notices.ts";
import type { Store, StoreChange } from "./store.ts";

type Listener = (change: StoreChange) => void;

function notify(listener: Listener, change: StoreChange) {
  try {
    listener(change);
  } catch (error) {
    console.error("store: change listener threw", error);
  }
}

export function emitStoreChange(store: Store, listeners: ReadonlySet<Listener>, change: StoreChange) {
  for (const listener of Array.from(listeners)) notify(listener, change);

  // Publish the original patch before settling its copy in another thread.
  if (change.type === "message.patch") {
    notify(() => settleCopiedRunRequest(store, change.threadId, change.message, openWaitingRowCandidates), change);
  }
}
