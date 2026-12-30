// The product insights event catalog, shared by the server routes that
// validate what arrives (server/routes/insights-events.ts) and the client
// module that reports it (src/lib/insights.ts). A name outside a catalog
// here is refused in code, never stored the way it came: no event carries a
// person, a thread, a message text or an exact time (server/insights
// CAPTURE-PLAN C1/C2).
//
// Off unless explicitly enabled: the productInsights feature flag
// (server/config-features.ts). While it is off the client sends nothing and
// the server writes nothing.

/** Every event name the product records. The row shape lives in
 * server/insights/events-store.ts. */
export const INSIGHT_EVENT_NAMES = [
  "turn.stopped",
  "turn.regenerated",
  "message.edited",
  "answer.copied",
  "answer.shared",
  "action.taken",
  "approval.expired",
  "feature.used",
] as const;
export type InsightEventName = (typeof INSIGHT_EVENT_NAMES)[number];

/** The names a client session may report through
 * POST /api/insights/events. The rest are written by the server itself,
 * where the moment is known (server/insights/interaction-events.ts). */
export const CLIENT_INSIGHT_EVENT_NAMES = ["answer.copied", "answer.shared", "action.taken", "feature.used"] as const;
export type ClientInsightEventName = (typeof CLIENT_INSIGHT_EVENT_NAMES)[number];

/** The features a `feature.used` event may name: product entry points,
 * identifiers in code, never free text. */
export const INSIGHT_FEATURE_NAMES = [
  "settings",
  "widgets",
  "goals",
  "delegation",
  "remoteAccess",
  "voice",
  "email",
  "skills",
  "plugins",
] as const;
export type InsightFeatureName = (typeof INSIGHT_FEATURE_NAMES)[number];

/** The device surfaces a client may report (the store's enumeration, an
 * enumeration only, never a device id). */
export const INSIGHT_CLIENT_SURFACES = ["desktop", "phone", "watch", "web", "voice", "room", "routine", "app"] as const;

/** How many events one batch may carry. */
export const INSIGHT_EVENTS_BATCH_MAX = 50;

/** The keys one event object may carry on the wire. The time, the session
 * token and the bot are the server's to add, never the client's. */
export const INSIGHT_CLIENT_EVENT_KEYS = ["n", "s", "v", "d"] as const;

/** Whether `name` is a feature the catalog knows. */
export function isInsightFeatureName(name: unknown): name is InsightFeatureName {
  return typeof name === "string" && (INSIGHT_FEATURE_NAMES as readonly string[]).includes(name);
}

/** Whether `name` is an event a client session may report. */
export function isClientInsightEventName(name: unknown): name is ClientInsightEventName {
  return typeof name === "string" && (CLIENT_INSIGHT_EVENT_NAMES as readonly string[]).includes(name);
}