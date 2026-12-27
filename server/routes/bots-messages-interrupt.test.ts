// The product event of a Stop (server/insights/interaction-events.ts),
// through the interrupt route and the real event store: one row for a turn
// that was running, none for a stop that found nothing to stop, and nothing
// on the row that the usage ledger also keeps beside the person.
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The route never waits for the event: keep each append so a test can.
const { appends } = vi.hoisted(() => ({ appends: [] as Promise<boolean>[] }));
vi.mock("../insights/events-store.ts", async (importActual) => {
  const actual = await importActual<typeof import("../insights/events-store.ts")>();
  return {
    ...actual,
    appendInsightEvent: (dir: string, row: unknown) => {
      const append = actual.appendInsightEvent(dir, row);
      appends.push(append);
      return append;
    },
  };
});

import { bindProductInsightsEnabled } from "../insights/events-store.ts";
import { bindInteractionEventsDataDir } from "../insights/interaction-events.ts";
import { clearInsightsTokens } from "../insights/session-tokens.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { clearTurnCounters, noteTurnQueued } from "../turns/turn-trace.ts";
import { createBotsMessagesInterruptRoutes } from "./bots-messages-interrupt.ts";
import type { RouteContext } from "./table.ts";

const BOT = { id: "b1", threadId: "main", modelSelection: { instanceId: "fake" } };
const NOW = Date.parse("2026-12-21T12:02:00.000Z");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "insights-stop-"));
  bindInteractionEventsDataDir(dir);
  bindProductInsightsEnabled(() => true);
  // only the clock: the writes stay real
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  appends.length = 0;
  clearTurnCounters();
  clearInsightsTokens();
  bindProductInsightsEnabled(() => false);
  removeTempDir(dir);
});

interface World {
  busy?: string[];
  run?: { id: string; threadId?: string; status: string };
  room?: string;
  /** The caller uses a shared bot without owning it. */
  guest?: boolean;
}

/** One Stop through the route; a stop leaves nothing running. */
async function stop(world: World, body: Record<string, unknown> = {}): Promise<number> {
  const busy = new Set(world.busy);
  let run = world.run ?? null;
  const deps = {
    activeGroupTurnForBot: () => (world.room ? { threadId: world.room, group: { id: "g1", name: "Room" } } : null),
    botForThread: () => BOT,
    cancelDirectTurnDispatch: () => {},
    cancelGroupTurnOperations: () => {},
    closeOpenApprovals: () => {},
    directTurnDispatchClaims: new Map(),
    idleThreads: { stopping: () => () => {} },
    liveVoiceUtteranceByThread: new Map(),
    registry: { get: () => ({ adapter: { interruptTurn: async () => {} } }) },
    requirePinnedClientThread: () => {},
    revokeInternalCapabilitiesForThread: () => {},
    routeThreadId: (_bot: unknown, threadId?: string) => threadId ?? BOT.threadId,
    routines: { activeBotRunForBot: () => run, cancelRun: async () => { if (run?.threadId) busy.delete(run.threadId); run = null; } },
    scopedThreadViewer: () => (world.guest ? "p2" : null),
    stopDirectThreadByPerson: async (_botId: string, threadId: string) => { busy.delete(threadId); },
    store: { bot: () => BOT, taskByThread: (_botId: string, threadId: string) => ({ threadId }) },
    threadBusy: (_botId: string, threadId: string) => busy.has(threadId),
    videoGenerations: { cancelThread: () => {} },
    viewerBotLevel: () => (world.guest ? "use" : "owner"),
  };
  let status = 0;
  await createBotsMessagesInterruptRoutes(deps)({
    req: {}, res: {}, path: `/api/bots/${BOT.id}/interrupt`, method: "POST",
    auth: { kind: "session", session: { id: "s1" } },
    json: (_res: unknown, code: number) => { status = code; },
    readBody: async () => body,
  } as unknown as RouteContext);
  await Promise.all(appends);
  return status;
}

const rows = (): Array<Record<string, unknown>> => {
  const events = join(dir, "insights");
  if (!existsSync(events)) return [];
  return readdirSync(events).flatMap((name) => readFileSync(join(events, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>));
};

describe("the turn.stopped event of the interrupt route", () => {
  it.each<[string, World, Record<string, unknown>?]>([
    ["the bot's main conversation", { busy: ["main"] }],
    ["a named conversation", { busy: ["t2"] }, { threadId: "t2" }],
    ["a guest's own conversation", { busy: ["main"], guest: true }],
    ["a routine", { busy: ["r1"], run: { id: "run1", threadId: "r1", status: "running" } }],
    ["a routine still being set up", { run: { id: "run1", status: "running" } }],
    ["a routine, by its conversation", { run: { id: "run1", threadId: "r1", status: "running" } }, { threadId: "r1" }],
    ["a room", { room: "g-thread" }],
  ])("counts one stop of a running turn: %s", async (_what, world, body) => {
    expect(await stop(world, body)).toBe(200);
    expect(rows().map((row) => [row.n, row.b])).toEqual([["turn.stopped", "b1"]]);
  });

  it.each<[string, World, Record<string, unknown>?]>([
    ["an idle bot", {}],
    ["an idle named conversation, another one working", { busy: ["main"] }, { threadId: "t2" }],
    ["a guest's idle conversation", { busy: ["other"], guest: true }],
    ["a routine that waits with no turn", { run: { id: "run1", threadId: "r1", status: "waiting" } }],
  ])("counts nothing when no turn was running: %s", async (_what, world, body) => {
    // an earlier turn of the conversation left its clock behind
    for (const threadId of ["main", "t2", "r1"]) noteTurnQueued(threadId, NOW - 3 * 60 * 60_000);
    expect(await stop(world, body)).toBe(200);
    expect(rows()).toEqual([]);
  });

  it("cannot be matched to a usage row by how long the turn ran", async () => {
    // What the ledger keeps for three stopped turns of one bot in one
    // five-minute slot: the person beside the exact duration.
    const ledger = [
      { person: "p1", durationMs: 1_234 },
      { person: "p2", durationMs: 42_017 },
      { person: "p3", durationMs: 3 * 60 * 60_000 + 7 },
    ];
    for (const [index, turn] of ledger.entries()) {
      noteTurnQueued(`t${index}`, NOW - turn.durationMs);
      expect(await stop({ busy: [`t${index}`] }, { threadId: `t${index}` })).toBe(200);
    }
    const written = rows();
    expect(written).toHaveLength(ledger.length);
    // The same session token, so the three rows are the same row: whatever
    // the duration, nothing on the event says which ledger row it goes with.
    expect(new Set(written.map((row) => JSON.stringify(row))).size).toBe(1);
    expect(Object.keys(written[0]!).sort()).toEqual(["b", "n", "t", "x"]);
  });
});

it.each([true, false])("leaves a scheduled run alone on main-only pause (guest %s)", async (guest) => {
  const world = { guest, run: { id: "weekly", threadId: "main", status: "running" } };
  expect(await stop(world, { mainOnly: true, threadId: "main" })).toBe(409);
  expect(rows()).toEqual([]);
  expect(await stop(world, { mainOnly: true, threadId: "chat" })).toBe(200);
});
