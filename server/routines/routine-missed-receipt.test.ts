// A repeating routine that catches up, or that was offline past the catch-up
// window, leaves a chat row that counts the runs it missed. The row is the
// scheduler's own receipt, synced the way the server syncs every run, not a
// message built by hand. A missed occurrence is still not told on its own.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createSyncRoutineRunToSource } from "../index-leaves/syncRoutineRunToSource.ts";
import { createTellPerson, SignalLedger } from "../proactive/signal-ledger.ts";
import { routineRunReportable } from "./routine-report.ts";
import { routineRunCard, routineRunFallbackText } from "./routine-run-card.ts";
import { RoutineManager, type RoutineManagerOptions, type RoutineRun } from "./routines.ts";
import { routineRunPostsResult } from "../../shared/routine-repeat.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function manager(start: number, extra: Partial<RoutineManagerOptions> = {}) {
  let now = start;
  let task = 0;
  const dir = mkdtempSync(join(tmpdir(), "sagax-missed-receipt-"));
  dirs.push(dir);
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"),
    now: () => now,
    emit: () => {},
    botState: () => "ready",
    goalState: () => "ready",
    createTask: () => ({ threadId: `thread-${++task}` }),
    createGoalTask: () => ({ threadId: `goal-${++task}` }),
    startTurn: async () => {},
    startGoal: async () => {},
    interruptTurn: async () => {},
    interruptGoal: async () => {},
    ...extra,
  };
  const routines = new RoutineManager(options);
  return { routines, now: () => now, advance: (ms: number) => { now += ms; return now; } };
}

type Row = { id: string; kind?: string; routineRun?: { status?: string; missedCount?: number; runId?: string } };

function conversation(routines: RoutineManager) {
  const rows: Row[] = [];
  const bot = { id: "maus-1", name: "Atlas" };
  const host = {
    routineSourceOwner: () => ({ bot, group: undefined, threadId: "main" }),
    personAttention: () => undefined,
    routineFullReport: (run: RoutineRun) => run.output,
    routineRunReportable,
    routineRunNeedsPerson: () => false,
    routineEffectivePostResults: (run: RoutineRun) => routineRunPostsResult(run, routines.getRoutine(run.routineId), true),
    routines,
    store: {
      taskByThread: () => null,
      messagesFor: () => rows,
      patchTask: () => {},
      patchGroup: () => {},
      bot: () => bot,
      patchMessage: (_threadId: string, id: string, patch: Partial<Row>) => {
        const at = rows.findIndex((row) => row.id === id);
        rows[at] = { ...rows[at]!, ...patch };
      },
      appendMessage: (_threadId: string, message: Omit<Row, "id">) => {
        const row = { ...message, id: `m${rows.length}` };
        rows.push(row);
        return row;
      },
      removeMessage: (_threadId: string, id: string) => {
        const at = rows.findIndex((row) => row.id === id);
        if (at < 0) return false;
        rows.splice(at, 1);
        return true;
      },
    },
    routineRunCard,
    routineRunFallbackText,
    attentionCard: (_bot: unknown, _threadId: string, _task: unknown, _key: string, found: unknown) => found,
    deliverableNotification: (kind: string) => kind,
    tellPerson: createTellPerson<{ notification: string }>({ ledger: new SignalLedger({ schedule: () => {} }), notify: () => {}, log: () => {} }),
    routineRunPerson: (run: RoutineRun) => run.runAs ?? "pr_owner",
    botmailConfined: { shownFor: (_run: unknown, write: () => unknown) => write() },
  };
  const sync = createSyncRoutineRunToSource(() => host);
  return { rows, sync: (run: RoutineRun) => sync(run) };
}

const start = Date.parse("2026-11-10T08:00:00Z");

function openChat() {
  let chat!: ReturnType<typeof conversation>;
  const told: Array<unknown> = [];
  const h = manager(start, {
    onRunChanged: (run) => chat?.sync(run),
    onRunFailed: (run) => { told.push(h.routines.problemAlert(run, { detail: "told" })); },
  });
  chat = conversation(h.routines);
  return { ...h, chat, told };
}

async function finish(h: ReturnType<typeof openChat>, said: string) {
  const run = h.routines.listRuns().find((candidate) => candidate.status === "running" || candidate.status === "queued");
  expect(run?.threadId, "the catch-up run started").toBeTruthy();
  const send = (event: Record<string, unknown>) => h.routines.handleRuntimeEvent({
    eventId: String(Math.random()), provider: "fake", createdAt: new Date().toISOString(), ...event,
  } as never);
  send({ threadId: run!.threadId, type: "item.completed", itemType: "assistant_text", text: said });
  send({ threadId: run!.threadId, type: "turn.completed", ok: true });
  return h.routines.listRuns().find((candidate) => candidate.id === run!.id)!;
}

describe("a missed-run receipt reaches the chat from the scheduler", () => {
  it("writes the catch-up row for three missed runs, and does not tell that occurrence on its own", async () => {
    const h = openChat();
    const routine = h.routines.create({
      name: "Inbox watch", prompt: "Check the inbox", botId: "maus-1", postResults: true,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: start },
    });
    const due = h.routines.getRoutine(routine.id)!.nextRunAt!;
    h.advance(due - h.now() + 3 * 3_600_000);
    await h.routines.tick();
    const done = await finish(h, "Three notes arrived while you were away.");
    expect(done).toMatchObject({ status: "completed", missedCount: 3 });
    expect(h.told).toEqual([]);
    expect(h.chat.rows.map((row) => row.routineRun)).toMatchObject([{ status: "completed", missedCount: 3, runId: done.id }]);
  });

  it("keeps that count when the catch-up itself has nothing to report", async () => {
    const h = openChat();
    const routine = h.routines.create({
      name: "Inbox watch", prompt: "Check the inbox", botId: "maus-1", postResults: true,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: start },
    });
    const due = h.routines.getRoutine(routine.id)!.nextRunAt!;
    h.advance(due - h.now() + 3 * 3_600_000);
    await h.routines.tick();
    const done = await finish(h, "Nothing new.\nNOTHING_TO_REPORT");
    expect(done).toMatchObject({ status: "completed", missedCount: 3, quiet: true });
    expect(h.chat.rows.map((row) => row.routineRun)).toMatchObject([{ missedCount: 3, runId: done.id }]);
  });

  it("writes the row when the computer was offline for more than 12 hours, and still does not tell that occurrence", async () => {
    const h = openChat();
    const routine = h.routines.create({
      name: "Inbox watch", prompt: "Check the inbox", botId: "maus-1", postResults: true,
      schedule: { type: "interval", everyMinutes: 300, anchorAt: start },
    });
    const due = h.routines.getRoutine(routine.id)!.nextRunAt!;
    h.advance(due - h.now() + 15 * 3_600_000);
    await h.routines.tick();
    const missed = h.routines.listRuns().find((run) => run.status === "missed");
    expect(missed).toMatchObject({ status: "missed", missedCount: 4, tellsStreak: false });
    expect(h.routines.problemAlert(missed!, { detail: "told" })).toBeNull();
    expect(h.told).toEqual([null]);
    expect(h.chat.rows.map((row) => row.routineRun)).toMatchObject([{ status: "missed", missedCount: 4, runId: missed!.id }]);
  });

  it("still writes nothing for a frequent routine that caught up with no missed run", async () => {
    const h = openChat();
    const routine = h.routines.create({
      name: "Inbox watch", prompt: "Check the inbox", botId: "maus-1", postResults: true,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: start },
    });
    const due = h.routines.getRoutine(routine.id)!.nextRunAt!;
    h.advance(due - h.now());
    await h.routines.tick();
    const done = await finish(h, "The inbox is quiet.");
    expect(done.missedCount).toBeUndefined();
    expect(done.status).toBe("completed");
    expect(h.chat.rows).toEqual([]);
  });
});
