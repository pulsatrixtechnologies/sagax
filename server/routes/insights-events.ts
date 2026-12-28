/**
 * POST /api/insights/events: the client's batch of product-usage events
 * (server/insights CAPTURE-PLAN, lot A3). Client scope (CLIENT_ALLOW; the
 * entry there is bare, this header is its explanation). The events are
 * anonymous: validated against the shared catalog (shared/insights-events.ts),
 * never carrying a person or a thread. An event name, a field or a value
 * outside the catalog is refused, never stored the way it came. The client
 * never sends the time, the session token or a bot: the server adds them.
 *
 * While the productInsights flag is off the answer is the same, nothing
 * is written and no session token is drawn (the flag is read before the
 * token; the store still gates every write).
 *
 * One session sends a bounded number of events a minute (#10638): past it
 * the batch is refused whole (429) and nothing of it is written, so no
 * client can fill the month file.
 */
import {
  INSIGHT_CLIENT_EVENT_KEYS,
  INSIGHT_CLIENT_SURFACES,
  INSIGHT_EVENTS_BATCH_MAX,
  isClientInsightEventName,
  isInsightFeatureName,
} from "../../shared/insights-events.ts";
import { DATA_DIR } from "../config.ts";
import { tokenForInsightsAuth } from "../insights/session-tokens.ts";
import { appendInsightEvent, insightsCaptureEnabled } from "../insights/events-store.ts";
import { isInsightDimension, readInsights } from "../insights/read.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

export interface InsightsEventsRouteDeps {
  dataDir?: string;
  /** Test seam: the clock the rate window reads. */
  now?: () => number;
}

/** The events one session may send in a minute. The app sends a batch of at
 * most 10 events, at most every 30 seconds unless 10 are queued sooner
 * (src/lib/insights.ts): this is far above what it sends, and a row is a
 * few hundred bytes, so a session cannot write more than a few hundred
 * kilobytes a minute. */
export const INSIGHT_EVENTS_PER_MINUTE = 600;
const RATE_WINDOW_MS = 60_000;
/** Sessions counted before the oldest count is dropped (memory bound). */
const RATE_SESSIONS_MAX = 10_000;

/** Whether `events` more events fit in this minute of the session `token`
 * names, counting them when they do. Every event of a batch counts, kept or
 * refused. Memory only: a restart starts every count again. */
function createEventRate(now: () => number): (token: string, events: number) => boolean {
  const counts = new Map<string, { since: number; events: number }>();
  return (token, events) => {
    const at = now();
    let count = counts.get(token);
    if (!count || at - count.since >= RATE_WINDOW_MS) {
      counts.delete(token);
      count = { since: at, events: 0 };
      counts.set(token, count);
      while (counts.size > RATE_SESSIONS_MAX) {
        const oldest = counts.keys().next().value;
        if (oldest === undefined) break;
        counts.delete(oldest);
      }
    }
    if (count.events + events > INSIGHT_EVENTS_PER_MINUTE) return false;
    count.events += events;
    return true;
  };
}

const EVENT_KEYS = new Set<string>(INSIGHT_CLIENT_EVENT_KEYS);
const SURFACES = new Set<string>(INSIGHT_CLIENT_SURFACES);
/** An app version as the build stamps it (`0.8.215`), or `dev`. A free
 * word is not a version and is refused. */
const APP_VERSION = /^(?:dev|(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5}))$/;

/** One event as a row to write, or null when any part of it is outside the
 * catalog: an unknown name, a field the wire does not carry, a surface or a
 * version outside its enumeration or shape, a `feature.used` without a
 * catalog name, or any payload a client event may not carry. */
function rowFromEvent(value: unknown, token: string, now: string): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const event = value as Record<string, unknown>;
  for (const key of Object.keys(event)) if (!EVENT_KEYS.has(key)) return null;
  if (!isClientInsightEventName(event.n)) return null;
  const row: Record<string, unknown> = { n: event.n, t: now, x: token };
  if (event.s !== undefined) {
    if (typeof event.s !== "string" || !SURFACES.has(event.s)) return null;
    row.s = event.s;
  }
  if (event.v !== undefined) {
    if (typeof event.v !== "string" || !APP_VERSION.test(event.v)) return null;
    row.v = event.v;
  }
  if (event.n === "feature.used") {
    const payload = event.d;
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
    const keys = Object.keys(payload as Record<string, unknown>);
    if (keys.length !== 1 || keys[0] !== "name" || !isInsightFeatureName((payload as Record<string, unknown>).name)) return null;
    row.d = { name: (payload as Record<string, unknown>).name };
  } else if (event.d !== undefined) {
    // `answer.copied`, `answer.shared` and `action.taken` carry no payload
    // at all: a field here is outside the catalog for this event.
    return null;
  }
  return row;
}

export function createInsightsEventRoutes(deps: InsightsEventsRouteDeps = {}): RouteHandler {
  const fits = createEventRate(deps.now ?? Date.now);
  return async ({ req, res, path, method, auth, url, json, readBody }: RouteContext) => {
    // GET remains admin scope by default, outside both CLIENT_ALLOW and usage.view.
    if (path === "/api/insights" && method === "GET") {
      if (!insightsCaptureEnabled()) return json(res, 404, { error: "not found" });
      const params = url.searchParams;
      const groupBy = params.get("groupBy") ?? "product";
      if (!isInsightDimension(groupBy) || params.size > 1 || (params.size === 1 && !params.has("groupBy"))) {
        return json(res, 400, { error: "invalid insights grouping" });
      }
      const rows = await readInsights(deps.dataDir ?? DATA_DIR, groupBy, deps.now?.() ?? Date.now());
      return json(res, 200, { groupBy, rows });
    }
    if (path !== "/api/insights/events" || method !== "POST") return PASS;
    // A small ceiling of its own, not the shared send ceiling: 256 KiB is
    // room for a full batch of 50 catalog events with margin; anything over
    // is refused 413 body_too_large before it is buffered.
    const body = await readBody(req, 256 * 1024);
    if (typeof body !== "object" || body === null || Array.isArray(body)) return json(res, 400, { error: "body must be a JSON object" });
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "events") return json(res, 400, { error: "field outside the catalog" });
    }
    const events = record.events;
    if (!Array.isArray(events) || events.length === 0 || events.length > INSIGHT_EVENTS_BATCH_MAX) {
      return json(res, 400, { error: `events must be a batch of 1 to ${INSIGHT_EVENTS_BATCH_MAX}` });
    }
    // The flag before the token: a batch while capture is off is answered
    // the same and keeps no session handle in memory.
    if (!insightsCaptureEnabled()) return json(res, 200, { ok: true });
    const token = tokenForInsightsAuth(auth);
    if (!fits(token, events.length)) return json(res, 429, { error: "too many events, try again in a minute", code: "insights_rate" });
    const now = new Date().toISOString();
    for (const event of events) {
      const row = rowFromEvent(event, token, now);
      // A refused event is skipped, never answered with its content back:
      // the store gates the same rows while the flag is off.
      if (row) await appendInsightEvent(deps.dataDir ?? DATA_DIR, row);
    }
    return json(res, 200, { ok: true });
  };
}