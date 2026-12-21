// The server-side product insight events (lot A3): the moments only the
// server knows, written where they happen. Every row goes through
// server/insights/events-store.ts, so the strict row schema, the 5-minute
// floor and the productInsights flag gate them all: while the flag is off
// nothing is noted and nothing is written. No row carries a person, a
// thread, a message text or an exact time.
//
// This module also registers the client events route on load (it is imported
// by the route modules that note the moments below, which server/index.ts
// already imports): the events route exists without server/index.ts growing,
// which is held at its size.
import { DATA_DIR } from "../config.ts";
import { appendInsightEvent } from "./events-store.ts";
import { launchInsightsToken, tokenForInsightsAuth } from "./session-tokens.ts";
import { turnStartedAgoMs } from "../turns/turn-trace.ts";
import { ROUTES, type RouteHandler } from "../routes/table.ts";
import { createInsightsEventRoutes } from "../routes/insights-events.ts";

let dataDir: string = DATA_DIR;

/** Test seam: the writers never have to touch the real data directory. */
export function bindInteractionEventsDataDir(dir: string): void {
  dataDir = dir;
}

/** The session token of a request, structurally typed so no auth import is
 * needed here. */
type InsightsAuth = { kind: string; session?: { id?: unknown } };

const write = (row: Record<string, unknown>): void => {
  void appendInsightEvent(dataDir, row).catch(() => {});
};

/** `turn.stopped`: the person ended a turn (the interrupt route knows the
 * moment). `afterMs` is how long the turn had run when it was stopped; the
 * tokens a stopped turn produced are counted at settlement, not here, so
 * the row carries none. */
export function noteTurnStopped(input: { botId: string; threadId?: string; auth?: InsightsAuth | null }): void {
  const row: Record<string, unknown> = {
    n: "turn.stopped",
    t: new Date().toISOString(),
    b: input.botId,
    x: tokenForInsightsAuth(input.auth ?? null),
  };
  const afterMs = input.threadId ? turnStartedAgoMs(input.threadId) : undefined;
  if (afterMs !== undefined) row.d = { afterMs };
  write(row);
}

/** `turn.regenerated` when the words are the ones already sent (a
 * regenerate), `message.edited` when they changed. Never either text, never
 * their length. */
export function noteMessageReworked(input: { botId: string; auth?: InsightsAuth | null; regenerated: boolean }): void {
  write({
    n: input.regenerated ? "turn.regenerated" : "message.edited",
    t: new Date().toISOString(),
    b: input.botId,
    x: tokenForInsightsAuth(input.auth ?? null),
  });
}

/** `approval.expired`: a card went unanswered past its deadline. The payload
 * is the card's kind from its enumeration (shared/live-approval.ts), never
 * its content. A timer has no session, so the row carries the per-launch
 * token: random, never an identity, new at every restart. */
export function noteApprovalExpired(input: { botId: string; kind: string }): void {
  write({
    n: "approval.expired",
    t: new Date().toISOString(),
    b: input.botId,
    x: launchInsightsToken(),
    d: { kind: input.kind },
  });
}

const eventsRoute: RouteHandler = createInsightsEventRoutes();
ROUTES.push(eventsRoute);