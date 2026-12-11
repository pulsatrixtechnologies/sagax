// Whole-file saves of bots.json and routines.json: fewer writes. routines.json holds, at every point the server yields to
// the event loop (where a crash or an exit can land), what one write per change would have left; bots.json's bookkeeping
// lands in one deferred write off the event loop (#3663), and a change of access at once, on the loop.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Spied, not replaced: every call reaches the real filesystem, and a test counts the renames a save costs.
vi.mock("node:fs", { spy: true });
vi.resetModules();
const fs = await import("node:fs");
const { DATA_DIR } = await import("./config.ts");
const { batchSaves } = await import("./save-batch.ts");
const { Store } = await import("./store.ts");
const { DEFERRED_GAP_MS, flushOwnedFiles } = await import("./atomic.ts");
const { RoutineManager } = await import("./routines/routines.ts");
type RuntimeEvent = import("./contracts.ts").RuntimeEvent;

const selection = () => ({ instanceId: "claude", model: "claude-sonnet-5" });
// By file name, not by a "/" suffix: a Windows path ends with "\bots.json" (#4175).
const writesOf = (name: string) => vi.mocked(fs.renameSync).mock.calls.filter(([, to]) => basename(String(to)) === name).length;
const reads = (name: string) => vi.mocked(fs.readFileSync).mock.calls.filter(([path]) => basename(String(path)) === name).length;
const bots = () => readFileSync(join(DATA_DIR, "bots.json"), "utf8");

describe("bots.json saves", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
    vi.mocked(fs.renameSync).mockClear();
  });

  it("are compact, and skip an unchanged save without reading the file back", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Pepper" });
    expect(bots()).not.toContain("\n");
    store.patchTask(bot.id, bot.threadId, { lastContextModel: "claude:claude-sonnet-5" });
    await flushOwnedFiles();
    const writes = writesOf("bots.json");
    const before = reads("bots.json");
    store.patchTask(bot.id, bot.threadId, { lastContextModel: "claude:claude-sonnet-5" });
    store.setResumeCursor(bot.id, "claude", "session-1", bot.threadId);
    store.setResumeCursor(bot.id, "claude", "session-1", bot.threadId);
    await flushOwnedFiles();
    expect(writesOf("bots.json")).toBe(writes + 1);
    expect(reads("bots.json")).toBe(before);
  });

  it("land once for a turn's many changes, after the changes and off the event loop", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Pepper" });
    const writes = writesOf("bots.json");
    const syncWrites = vi.mocked(fs.writeFileSync).mock.calls.length;
    store.titleTaskFromFirstMessage(bot.id, "Plan the offsite", bot.threadId);
    store.setTaskAskedAt(bot.id, bot.threadId, 1_000);
    store.patchTask(bot.id, bot.threadId, { unread: false });
    store.setResumeCursor(bot.id, "claude", "session-1", bot.threadId);
    store.markTaskDispatched(bot.id, bot.threadId, "claude");
    store.addTaskUsage(bot.id, bot.threadId, { input: 10, output: 5, costUsd: 0.01 });
    store.patchTask(bot.id, bot.threadId, { unread: true });
    expect(writesOf("bots.json")).toBe(writes);
    await flushOwnedFiles();
    expect(writesOf("bots.json")).toBe(writes + 1);
    expect(vi.mocked(fs.writeFileSync).mock.calls.length).toBe(syncWrites);
    const task = new Store(selection).taskByThread(bot.id, bot.threadId)!;
    expect(task).toMatchObject({ title: "Plan the offsite", askedAt: 1_000, unread: true, lastInstanceId: "claude", resumeCursors: { claude: "session-1" } });
    expect(task.usage).toMatchObject({ input: 10, output: 5, turns: 1 });
  });

  // #4226 (one approval level per bot): a conversation's own level is only a Primary Bot's hand-off ("delegated")
  // wider than its bot's, so that is the permission change below.
  it("write a permission change at once, even inside a batch", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Pepper" });
    store.patchBot(bot.id, { approvalMode: "ask", autoApprove: false });
    batchSaves(() => {
      store.patchTask(bot.id, bot.threadId, { approvalMode: "full", approvalOwn: "delegated" });
      expect(new Store(selection).taskByThread(bot.id, bot.threadId)?.approvalMode).toBe("full");
    });
  });

  it("keep a change whose deferred save failed, and the next save writes it", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Pepper" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fs.renameSync).mockImplementationOnce(() => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); });
    store.setTaskAskedAt(bot.id, bot.threadId, 2_000);
    await flushOwnedFiles();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    expect((JSON.parse(bots()) as Array<{ tasks?: Array<{ askedAt?: number }> }>)[0]?.tasks?.[0]?.askedAt).toBeUndefined();
    store.setTaskAskedAt(bot.id, bot.threadId, 3_000);
    await flushOwnedFiles();
    expect(new Store(selection).taskByThread(bot.id, bot.threadId)?.askedAt).toBe(3_000);
  });
});

describe("routines.json saves", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "omb-routine-writes-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const event = (threadId: string, rest: Record<string, unknown>) =>
    ({ eventId: `e-${Math.random()}`, provider: "claudeAgent", threadId, turnId: "turn-1", createdAt: new Date().toISOString(), ...rest }) as unknown as RuntimeEvent;

  it("write a manual run through its turn, and a restart after it settles reads the steps", async () => {
    const file = join(dir, "routines.json");
    const options = {
      file,
      botState: () => "ready" as const,
      createTask: () => ({ threadId: "thread-1" }),
      startTurn: async () => {},
    };
    const manager = new RoutineManager(options);
    const routine = manager.create({ name: "Morning", prompt: "Summarise.", botId: "bot-1", enabled: false, schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 3_600_000 } });
    vi.mocked(fs.renameSync).mockClear();
    const restart = () => new RoutineManager({ ...options, startTurn: async () => {} }).listRuns()[0];

    const run = manager.runNow(routine.id)!;
    expect(restart()).toMatchObject({ id: run.id, status: "queued" });
    await manager.tick();
    expect(JSON.parse(readFileSync(file, "utf8")).runs[0]).toMatchObject({ status: "running", threadId: "thread-1" });

    const deliver = (rest: Record<string, unknown>) => batchSaves(() => manager.handleRuntimeEvent(event("thread-1", rest)));
    deliver({ type: "turn.started" });
    deliver({ type: "item.completed", itemType: "assistant_text", text: "Calendar clear." });
    // #6069: a step that leaves the run working is not on disk yet. It rides the bookkeeping window, so a crash
    // here reads the last durable point (the start), while the live run already holds the step.
    expect(manager.listRuns()[0]).toMatchObject({ status: "running", output: "Calendar clear." });
    expect(JSON.parse(readFileSync(file, "utf8")).runs[0]).toMatchObject({ status: "running" });
    expect(JSON.parse(readFileSync(file, "utf8")).runs[0].output).toBeUndefined();
    expect(restart()).toMatchObject({ status: "running" });
    expect(restart().output).toBeUndefined();
    batchSaves(() => {
      manager.handleRuntimeEvent(event("thread-1", { type: "turn.completed", ok: true }));
    });
    // Settling the run writes before the call returns, and that write carries the steps from the window.
    expect(JSON.parse(readFileSync(file, "utf8")).runs[0]).toMatchObject({ status: "completed", output: "Calendar clear." });
    expect(writesOf("routines.json")).toBeGreaterThanOrEqual(3);
    expect(readFileSync(file, "utf8")).not.toContain("\n");
  });

  it("saves a long turn's steps once per window, not once per step", async () => {
    const file = join(dir, "routines.json");
    const options = {
      file,
      botState: () => "ready" as const,
      createTask: () => ({ threadId: "thread-1" }),
      startTurn: async () => {},
    };
    const manager = new RoutineManager(options);
    manager.create({ name: "Morning", prompt: "Summarise.", botId: "bot-1", enabled: false, schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 3_600_000 } });
    const routineId = manager.listRoutines()[0]!.id;
    manager.runNow(routineId);
    await manager.tick();
    vi.mocked(fs.renameSync).mockClear();
    const deliver = (text: string) => batchSaves(() => manager.handleRuntimeEvent(event("thread-1", { type: "item.completed", itemType: "assistant_text", text })));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // Reason for the count below: each of these steps used to rewrite the whole file before the call returned.
      // They are one window now, so twenty of them add no write until the gap elapses.
      for (let step = 1; step <= 20; step += 1) deliver(`Line ${step}`);
      expect(writesOf("routines.json")).toBe(0);
      expect(manager.listRuns()[0]?.output).toBe("Line 20");
      await vi.advanceTimersByTimeAsync(DEFERRED_GAP_MS);
      expect(writesOf("routines.json")).toBe(1);
      expect(JSON.parse(readFileSync(file, "utf8")).runs[0]).toMatchObject({ status: "running", output: "Line 20" });
      deliver("Line 21");
      // Inside the gap a further step still does not write on its own.
      expect(writesOf("routines.json")).toBe(1);
      batchSaves(() => manager.handleRuntimeEvent(event("thread-1", { type: "turn.completed", ok: true })));
      expect(writesOf("routines.json")).toBe(2);
      expect(JSON.parse(readFileSync(file, "utf8")).runs[0]).toMatchObject({ status: "completed", output: "Line 21" });
    } finally {
      vi.useRealTimers();
    }
    manager.stop();
  });

  // upstream #4260: a scheduler pass opens a save batch, so what it stamps without showing rides one write. What it
  // shows is on disk first, on every path: a row the app or a transcript card reads is the row a restart reads.
  const shownOnDisk = (file: string, shown: string[]) => (kind: "routine" | "run", value: Record<string, unknown>) => {
    // A week's tally and a failure streak are derived from the runs on every read, never stored on the routine.
    const { weekRuns: _week, failureStreak: _streak, ...row } = value;
    const saved = JSON.parse(readFileSync(file, "utf8")) as { routines: Array<{ id: string }>; runs: Array<{ id: string }> };
    const record = (kind === "routine" ? saved.routines : saved.runs).find((entry) => entry.id === row.id);
    expect(record, `${kind} ${String(row.name ?? row.routineName)} ${String(row.status ?? "")}`).toEqual(JSON.parse(JSON.stringify(row)));
    shown.push(`${kind}:${String(row.routineName ?? row.name)}:${String(row.status ?? "")}`);
  };

  it("show no row of a scheduler pass before the file holds it, on every path that ends a run", async () => {
    const file = join(dir, "routines.json");
    let now = Date.now();
    const shown: string[] = [];
    const check = shownOnDisk(file, shown);
    let threads = 0;
    const gone = new Set<string>();
    const options = {
      file,
      now: () => now,
      botState: (botId: string) => (gone.has(botId) ? "missing" as const : "ready" as const),
      createTask: () => ({ threadId: `thread-${++threads}` }),
      startTurn: async (botId: string) => { if (botId === "bot-refused") throw new Error("The engine refused the turn"); },
      admit: async (run: { botId: string }) => (run.botId === "bot-skipped"
        ? { ok: false as const, error: "Skipped by the plan", skipped: "Skipped by the plan" } : { ok: true as const }),
      evaluatePrecheck: () => ({ wake: false as const, reason: "Nothing changed" }),
      emit: (payload: Record<string, unknown>) => {
        if (payload.kind === "routine") check("routine", payload.routine as Record<string, unknown>);
        if (payload.kind === "routine.run") check("run", payload.run as Record<string, unknown>);
      },
      onRunFailed: (run: unknown) => check("run", run as Record<string, unknown>),
    };
    const manager = new RoutineManager(options);
    const at = now + 60_000;
    const once = { type: "once" as const, at };
    manager.create({ name: "Gone", prompt: "One.", botId: "bot-gone", schedule: once });
    manager.create({ name: "Skipped", prompt: "Two.", botId: "bot-skipped", schedule: once });
    manager.create({ name: "Quiet", prompt: "Three.", botId: "bot-quiet", schedule: once, precheck: { kind: "condition", test: "every_nth", every: 2 } });
    manager.create({ name: "Refused", prompt: "Four.", botId: "bot-refused", schedule: once });
    gone.add("bot-gone");
    now = at;
    await manager.tick();
    // failRun (a target gone), blockRun (admission skipped), quietRun (the pre-check), failThread (the start refused):
    // each one's row, and its onRunFailed, read the file as it now is.
    for (const ended of ["run:Gone:failed", "run:Skipped:blocked", "run:Quiet:nothing_to_report"]) expect(shown).toContain(ended);
    expect(shown.some((line) => line.startsWith("run:Refused:") && !line.endsWith(":queued") && !line.endsWith(":running"))).toBe(true);
    const restart = new RoutineManager({ ...options, emit: () => {}, onRunFailed: () => {} }).listRuns();
    expect(Object.fromEntries(restart.map((run) => [run.routineName, run.status]))).toMatchObject({ Gone: "failed", Skipped: "blocked", Quiet: "nothing_to_report" });
    manager.stop();
  });

  it("write a pre-check's stamps with the run's start, not one whole write each", async () => {
    const file = join(dir, "routines.json");
    let now = Date.now();
    const shown: string[] = [];
    const check = shownOnDisk(file, shown);
    const options = {
      file,
      now: () => now,
      botState: () => "ready" as const,
      createTask: () => ({ threadId: "thread-1" }),
      startTurn: async () => {},
      evaluatePrecheck: () => ({ wake: true as const, note: "3 new invoices in the folder" }),
      emit: (payload: Record<string, unknown>) => {
        if (payload.kind === "routine.run") check("run", payload.run as Record<string, unknown>);
      },
    };
    const manager = new RoutineManager(options);
    const routine = manager.create({ name: "Invoices", prompt: "File them.", botId: "bot-1", schedule: { type: "once", at: now + 60_000 },
      precheck: { kind: "condition", test: "every_nth", every: 2 } });
    now = routine.nextRunAt!;
    vi.mocked(fs.renameSync).mockClear();
    await manager.tick();
    // The scheduler's durable commit of the new run, then its start, which carries the pre-check's note: two writes.
    // Without the batch the note costs a whole write of its own (three), and so does a start that leaves it pending.
    expect(writesOf("routines.json")).toBe(2);
    expect(shown).toContain("run:Invoices:running");
    const [run] = new RoutineManager({ ...options, emit: () => {} }).listRuns();
    expect(run).toMatchObject({ status: "running", watchNote: "3 new invoices in the folder" });
    manager.stop();
  });

  // The pass pays for routines.json by the size of the file, not by the change: about 7 ms of blocked event loop per
  // rewrite at this size (a temp file, an fsync, a rename). 300 one-time routines due in the same pass used to cost
  // one rewrite per start; the pass now lands its starts in groups of at most 32 rows, and the rule that no row
  // reaches the wire before the file holds it still holds on every one of those rows.
  it("land a pass of 300 due routines in a handful of writes, every shown row on disk first", async () => {
    const file = join(dir, "routines.json");
    let now = Date.now();
    const shown: string[] = [];
    const check = shownOnDisk(file, shown);
    let threads = 0;
    const started: string[] = [];
    const options = {
      file,
      now: () => now,
      botState: () => "ready" as const,
      createTask: () => ({ threadId: `thread-${++threads}` }),
      startTurn: async (_botId: string, threadId: string) => { started.push(threadId); },
      emit: (payload: Record<string, unknown>) => {
        if (payload.kind === "routine.run") check("run", payload.run as Record<string, unknown>);
      },
    };
    const manager = new RoutineManager(options);
    const at = now + 60_000;
    for (let index = 0; index < 300; index++) {
      manager.create({ name: `Brief ${index + 1}`, prompt: "One line.", botId: "bot-1", schedule: { type: "once", at } });
    }
    now = at;
    vi.mocked(fs.renameSync).mockClear();
    await manager.tick();
    // One write for the pass's durable commit of the 300 runs, then one per group of at most 32 rows: a dozen, not
    // three hundred. The bound is the group size, so a smaller group size can only ever lower it.
    expect(writesOf("routines.json")).toBeLessThanOrEqual(Math.ceil(300 / 32) + 2);
    expect(started).toHaveLength(300);
    // Each run was shown running exactly once, and the file already held that row when it was shown: `check` read
    // the file at the moment of every show and compared the whole row.
    expect(shown.filter((line) => line.endsWith(":running"))).toHaveLength(300);
    const stored = JSON.parse(readFileSync(file, "utf8")) as { runs: Array<{ status: string, threadId?: string }> };
    expect(stored.runs.filter((run) => run.status === "running" && run.threadId).map((run) => run.threadId)).toHaveLength(300);
    manager.stop();
  });
});
