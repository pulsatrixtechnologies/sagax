// Closing the warm engine processes of a room's threads (#8462).
//
// A room turn keeps the answering member's engine warm in the bot's own
// workspace folder (groupCommandCwd): deleting the room, or the bot, must
// close those processes and wait until they have exited. Windows refuses to
// remove a folder that is the working directory of a live process, so the
// wait comes before the removal, never after it. Bounded: a hung engine
// delays the deletion, it does not hold it.
import type { ProviderInstance } from "../contracts.ts";

/** How long a deletion waits for the warm processes to exit. */
export const WARM_ENGINE_CLOSE_WAIT_MS = 15_000;

/** Closes the idle warm engines kept on these threads on every registered
 * instance, as releaseThreadEngines does, and waits until each exited. */
export function createCloseWarmEnginesForThreads(
  instances: () => readonly Pick<ProviderInstance, "adapter">[],
): (threadIds: readonly string[]) => Promise<void> {
  return async function closeWarmEnginesForThreads(threadIds: readonly string[]): Promise<void> {
    const ids = [...new Set(threadIds)];
    if (!ids.length) return;
    const waiting: Promise<unknown>[] = [];
    for (const instance of instances()) {
      for (const threadId of ids) {
        try {
          const settled = instance.adapter.releaseWarmSession?.(threadId);
          if (settled && typeof (settled as Promise<void>).then === "function") waiting.push(settled);
        } catch { /* already closed */ }
      }
    }
    if (!waiting.length) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, WARM_ENGINE_CLOSE_WAIT_MS);
      timer.unref?.();
      void Promise.allSettled(waiting).then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  };
}
