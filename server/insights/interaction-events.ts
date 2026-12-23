// The server-side product insight events (lot A3): the moments only the
// server knows, written where they happen. Every row goes through
// server/insights/events-store.ts, so the strict row schema, the 5-minute
// floor and the productInsights flag gate them all: while the flag is off
// nothing is noted and nothing is written. No row carries a person, a
// thread, a message text or an exact time.
//
// This module notes moments only: the client events route is registered by
// server/index-leaves/registerInsightsEventsRoute.ts, which server/index.ts
// calls, so the route exists where the composition root says it does.
import { DATA_DIR } from "../config.ts";
import { appendInsightEvent, insightsCaptureEnabled } from "./events-store.ts";
import { launchInsightsToken, tokenForInsightsAuth } from "./session-tokens.ts";

let dataDir: string = DATA_DIR;

/** Test seam: the writers never have to touch the real data directory. */
export function bindInteractionEventsDataDir(dir: string): void {
  dataDir = dir;
}

/** The session token of a request, structurally typed so no auth import is
 * needed here. */
type InsightsAuth = { kind: string; session?: { id?: unknown } };

/** Never rejects. A route does not wait for it (`void`): an event never
 * delays or fails what the person asked. */
const write = async (row: Record<string, unknown>): Promise<void> => {
  await appendInsightEvent(dataDir, row).catch(() => {});
};

/** The flag first: while it is off the row is not built, so no session
 * token is drawn and none is kept. */
const whenOn = (row: () => Record<string, unknown>): Promise<void> =>
  insightsCaptureEnabled() ? write(row()) : Promise.resolve();

/** `turn.stopped`: the person ended a running turn (the interrupt route
 * knows the moment, and calls this only when a turn was running). The row
 * carries no duration, not even a rounded one: the usage ledger keeps each
 * turn's duration beside the person, so any measure of it here would help
 * tell which ledger row, and so which person, the event goes with (C2). How
 * long stopped turns ran is read from the ledger's own `outcome` and
 * `durationMs` (server/usage/usage-turn-fields.ts). */
export function noteTurnStopped(input: { botId: string; auth?: InsightsAuth | null }): Promise<void> {
  return whenOn(() => ({
    n: "turn.stopped",
    t: new Date().toISOString(),
    b: input.botId,
    x: tokenForInsightsAuth(input.auth ?? null),
  }));
}

/** `turn.regenerated` when the words are the ones already sent (a
 * regenerate), `message.edited` when they changed. Never either text, never
 * their length. */
export function noteMessageReworked(input: { botId: string; auth?: InsightsAuth | null; regenerated: boolean }): Promise<void> {
  return whenOn(() => ({
    n: input.regenerated ? "turn.regenerated" : "message.edited",
    t: new Date().toISOString(),
    b: input.botId,
    x: tokenForInsightsAuth(input.auth ?? null),
  }));
}

/** `approval.expired`: a card went unanswered past its deadline. The payload
 * is the card's kind from its enumeration (shared/live-approval.ts), never
 * its content. A timer has no session, so the row carries the per-launch
 * token: random, never an identity, new at every restart. */
export function noteApprovalExpired(input: { botId: string; kind: string }): Promise<void> {
  return whenOn(() => ({
    n: "approval.expired",
    t: new Date().toISOString(),
    b: input.botId,
    x: launchInsightsToken(),
    d: { kind: input.kind },
  }));
}

