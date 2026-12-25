/** scheduleInsightsEventPurge: the 7-day retention of the raw product event
 * rows (D-20261220-095, P3, the activation notice's promise), scheduled like
 * the thread event log retention sweep: once shortly after launch and once a
 * day, off the hot path, unref'd so a test process is never held open. */
import { DATA_DIR } from "../config.ts";
import { purgeInsightEvents } from "../insights/events-store.ts";

const DAY_MS = 24 * 60 * 60_000;

export function scheduleInsightsEventPurge(deps: {
  dataDir?: string;
  initialDelayMs?: number;
  intervalMs?: number;
} = {}): void {
  const run = (): void => {
    void purgeInsightEvents(deps.dataDir ?? DATA_DIR).catch((error: unknown) => {
      console.warn(`insights event purge failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  // As the thread log sweep: a short delay keeps the first purge off boot.
  setTimeout(run, deps.initialDelayMs ?? 5_000).unref();
  setInterval(run, deps.intervalMs ?? DAY_MS).unref();
}