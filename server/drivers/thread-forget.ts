/** Tell the engines when a thread no longer holds what its turns sent (D-20261209-059).
 *
 * A driver with no native session keeps, in memory, what each turn of a
 * thread sent, to replay it as sent (openai-chat-replay.ts). That copy must
 * not outlive the thread, its engine sessions or a removed message. Thread,
 * room and bot deletion all end in the store's `thread.deleted`, and a
 * removed message in `message.removed`, so one listener covers every path;
 * forgetting a thread's engine sessions (it or a thread it carried turned
 * confidential) calls `forgetThreadInEngines` where the idle processes are
 * released (server/index.ts releaseThreadEngines). */
import type { ProviderInstance } from "../contracts.ts";
import type { Store } from "../store.ts";

export function forgetThreadInEngines(instances: () => readonly ProviderInstance[], threadId: string, gone: "thread" | "message"): void {
  for (const instance of instances()) {
    try { instance.adapter.forgetThread?.(threadId, gone); } catch { /* one engine's failure must not keep the others' copies */ }
  }
}

export function wireThreadForgetting(store: Pick<Store, "onChange">, instances: () => readonly ProviderInstance[]): () => void {
  return store.onChange((change) => {
    if (change.type === "thread.deleted") forgetThreadInEngines(instances, change.threadId, "thread");
    else if (change.type === "message.removed") forgetThreadInEngines(instances, change.threadId, "message");
  });
}
