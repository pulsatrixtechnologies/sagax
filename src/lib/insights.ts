// The client side of the product insights (server/insights CAPTURE-PLAN,
// lot A3): a small batch of anonymous product-usage events sent to
// POST /api/insights/events. The catalog is fixed in code
// (shared/insights-events.ts): a name outside it never leaves this module.
// No event carries a message text, a thread or anything about the person.
//
// The server's productInsights flag decides everything: configureInsights
// turns it on from the config the app already loads, and while it is off
// nothing is queued and nothing is sent. An send never blocks the interface
// and never shows an error: it is fire-and-forget, and a failure drops the
// batch silently.
import type { InsightFeatureName } from "../../shared/insights-events";
import { appVersion } from "./app-links";
import { clientTurnVia } from "./turn-via";

/** How many queued events flush the batch at once. */
const BATCH_MAX = 10;
/** How long a batch may sit before it goes out on its own. */
const FLUSH_MS = 30_000;
/** Queued events beyond this are dropped (the queue only ever holds
 * catalog names, and the server bounds a batch at 50). */
const QUEUE_MAX = 50;

interface QueuedEvent {
  n: string;
  s: string;
  v: string;
  d?: { name: string };
}

let enabled = false;
const queue: QueuedEvent[] = [];
const noted = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let sending = false;

/** Turn the reporting on or off from the config the app loads
 * (GET /api/config): only `features.productInsights === true` sends
 * anything. While it is off the queue stays empty and nothing is sent. */
export function configureInsights(config: unknown): void {
  const features = (config as { features?: { productInsights?: unknown } } | null | undefined)?.features;
  enabled = features?.productInsights === true;
  if (!enabled) {
    queue.length = 0;
    noted.clear();
  }
}

const scheduleFlush = (): void => {
  if (flushTimer !== null || typeof setTimeout !== "function") return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush();
  }, FLUSH_MS);
};

async function flush(): Promise<void> {
  if (!enabled || sending || queue.length === 0) return;
  const batch = queue.splice(0, queue.length);
  sending = true;
  try {
    await fetch("/api/insights/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      keepalive: true,
      body: JSON.stringify({ events: batch }),
    });
  } catch {
    // A failed batch is dropped: the interface never learns of it.
  } finally {
    sending = false;
    if (queue.length > 0) scheduleFlush();
  }
}

/** Send the queue now (a page going away flushes it with keepalive). */
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", () => {
    void flush();
  });
}

/** Queue one event: nothing while the flag is off, and a name already noted
 * this page load is not noted again (a feature use is one signal per
 * session, not one per click). */
function note(event: QueuedEvent, key: string): void {
  if (!enabled) return;
  if (noted.has(key)) return;
  noted.add(key);
  // A server that stays unreachable drops the oldest queued events rather
  // than growing without bound.
  if (queue.length >= QUEUE_MAX) queue.shift();
  queue.push(event);
  if (queue.length >= BATCH_MAX) void flush();
  else scheduleFlush();
}

const shape = (): { s: string; v: string } => ({ s: clientTurnVia(), v: appVersion() });

/** A product entry point was opened: `name` comes from the fixed catalog,
 * never free text. */
export function trackFeatureUsed(name: InsightFeatureName): void {
  note({ n: "feature.used", ...shape(), d: { name } }, `feature:${name}`);
}

/** A bot answer was copied. No text, no thread: the count only. */
export function trackAnswerCopied(): void {
  note({ n: "answer.copied", ...shape() }, "answer:copied");
}

/** A bot answer was shared. No text, no link, no thread: the count only. */
export function trackAnswerShared(): void {
  note({ n: "answer.shared", ...shape() }, "answer:shared");
}

/** The person took an action. No name, no text, no thread: the count only. */
export function trackActionTaken(): void {
  note({ n: "action.taken", ...shape() }, "action:taken");
}

/** Test helper: reset the module state between tests. */
export function resetInsightsForTest(): void {
  enabled = false;
  sending = false;
  queue.length = 0;
  noted.clear();
  if (flushTimer !== null && typeof clearTimeout === "function") clearTimeout(flushTimer);
  flushTimer = null;
}