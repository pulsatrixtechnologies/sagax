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
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

export interface InsightsEventsRouteDeps {
  dataDir?: string;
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
    // `answer.copied` carries no payload at all: a field here is outside
    // the catalog for this event.
    return null;
  }
  return row;
}

export function createInsightsEventRoutes(deps: InsightsEventsRouteDeps = {}): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }: RouteContext) => {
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