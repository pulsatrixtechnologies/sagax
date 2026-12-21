// Whole-file saves of bots.json and routines.json: fewer writes. routines.json holds, at every point the server yields to
// the event loop (where a crash or an exit can land), what one write per change would have left; bots.json's bookkeeping
// lands in one deferred write off the event loop (#3663), and a change of access at once, on the loop.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeImportedStores, discardTempDir, recordTempDir } from "./testing/temp-dirs.ts";

// Spied, not replaced: every call reaches the real filesystem, and a test counts the renames a save costs.
vi.mock("node:fs", { spy: true });
vi.resetModules();
const fs = await import("node:fs");
const { DATA_DIR } = await import("./config.ts");
const { batchSaves } = await import("./save-batch.ts");
const { Store } = await import("./store.ts");
const { DEFERRED_GAP_MS, flushOwnedFiles, flushOwnedFilesSync } = await import("./atomic.ts");
const { RoutineManager } = await import("./routines/routines.ts");
type RuntimeEvent = import("./contracts.ts").RuntimeEvent;

const selection = () => ({ instanceId: "claude", model: "claude-sonnet-5" });
// By file name, not by a "/" suffix: a Windows path ends with "\bots.json" (#4175).
const writesOf = (name: string) => vi.mocked(fs.renameSync).mock.calls.filter(([, to]) => basename(String(to)) === name).length;
const reads = (name: string) => vi.mocked(fs.readFileSync).mock.calls.filter(([path]) => basename(String(path)) === name).length;
const { REGISTRY_DB, registrySnapshot } = await import("./bots/bot-registry.ts");
const bots = () => JSON.stringify(registrySnapshot(DATA_DIR));
// The connection spans saves, so count the one write access check per transaction.
const transactions = () => vi.mocked(fs.accessSync).mock.calls.filter(([path]) => basename(String(path)) === REGISTRY_DB).length;

describe("bot registry saves", () => {
  afterEach(async () => {
    flushOwnedFilesSync();
    // This file reset its modules, so its stores are not the shared setup's.
    // Close them here. The shared setup then removes the directory once, and
    // a handle left open makes that removal fail.
    await closeImportedStores();
    recordTempDir(DATA_DIR);
  });
  beforeEach(() => {
    discardTempDir(DATA_DIR);
    vi.mocked(fs.renameSync).mockClear();
  });

  it("are compact, and skip an unchanged save without reading the file back", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Pepper" });
    expect(bots()).not.toContain("\n");
    store.patchTask(bot.id, bot.threadId, { lastContextModel: "claude:claude-sonnet-5" });
    await flushOwnedFiles();
    const writes = transactions();
    const before = reads("bots.json");
    store.patchTask(bot.id, bot.threadId, { lastContextModel: "claude:claude-sonnet-5" });
    store.setResumeCursor(bot.id, "claude", "session-1", bot.threadId);
    store.setResumeCursor(bot.id, "claude", "session-1", bot.threadId);
    await flushOwnedFiles();
    expect(transactions()).toBe(writes + 1);
    expect(reads("bots.json")).toBe(before);
  });

  it("land once for a turn's many changes, after the changes and off the event loop", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Pepper" });
    const writes = transactions();
    const syncWrites = vi.mocked(fs.writeFileSync).mock.calls.length;
    store.titleTaskFromFirstMessage(bot.id, "Plan the offsite", bot.threadId);
    store.setTaskAskedAt(bot.id, bot.threadId, 1_000);
    store.patchTask(bot.id, bot.threadId, { unread: false });
    store.setResumeCursor(bot.id, "claude", "session-1", bot.threadId);
    store.markTaskDispatched(bot.id, bot.threadId, "claude");
    store.addTaskUsage(bot.id, bot.threadId, { input: 10, output: 5, costUsd: 0.01 });
    store.patchTask(bot.id, bot.threadId, { unread: true });
    expect(transactions()).toBe(writes);
    await flushOwnedFiles();
    expect(transactions()).toBe(writes + 1);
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
    vi.mocked(fs.accessSync).mockImplementationOnce(() => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); });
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
  afterEach(() => { recordTempDir(dir); });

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
    // #6069: a step of a run that stays at work is not on disk when the call returns. It rides the file's bookkeeping
    // write, so a crash here reads the last durable point (the start), while the live run already holds the step.
    // Reason for the change (D-20261206-088): this used to assert the step on disk at once, the write per step that
    // #6069 removes. The file is read as a crash leaves it: a second manager on the same file in this process would
    // take the waiting write over and land it.
    expect(manager.listRuns()[0]).toMatchObject({ status: "running", output: "Calendar clear." });
    expect(JSON.parse(readFileSync(file, "utf8")).runs[0]).toMatchObject({ status: "running" });
    expect(JSON.parse(readFileSync(file, "utf8")).runs[0].output).toBeUndefined();
    batchSaves(() => {
      manager.handleRuntimeEvent(event("thread-1", { type: "turn.completed", ok: true }));
    });
    // Settling the run writes before the call returns, and that write carries the steps that were waiting.
    expect(JSON.parse(readFileSync(file, "utf8")).runs[0]).toMatchObject({ status: "completed", output: "Calendar clear." });
    expect(restart()).toMatchObject({ status: "completed", output: "Calendar clear." });
    expect(writesOf("routines.json")).toBeGreaterThanOrEqual(3);
    expect(readFileSync(file, "utf8")).not.toContain("\n");
  });

  const workingRun = async (file: string) => {
    const options = {
      file,
      botState: () => "ready" as const,
      createTask: () => ({ threadId: "thread-1" }),
      startTurn: async () => {},
    };
    const manager = new RoutineManager(options);
    const routine = manager.create({ name: "Morning", prompt: "Summarise.", botId: "bot-1", enabled: false, schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 3_600_000 } });
    manager.runNow(routine.id);
    await manager.tick();
    vi.mocked(fs.renameSync).mockClear();
    const deliver = (rest: Record<string, unknown>) => batchSaves(() => manager.handleRuntimeEvent(event("thread-1", rest)));
    const step = (text: string) => deliver({ type: "item.completed", itemType: "assistant_text", text });
    const onDisk = () => JSON.parse(readFileSync(file, "utf8")).runs[0] as Record<string, unknown>;
    return { manager, options, deliver, step, onDisk };
  };

  it("saves a long turn's steps once per gap, off the event loop, not once per step", async () => {
    const { manager, deliver, step, onDisk } = await workingRun(join(dir, "routines.json"));
    const syncWrites = vi.mocked(fs.writeFileSync).mock.calls.length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      // Reason for the counts below: each of these steps used to rewrite the whole file before the call returned.
      // They share the file's bookkeeping write now: twenty of them are one write, and it is not on the event loop.
      for (let line = 1; line <= 20; line += 1) step(`Line ${line}`);
      expect(writesOf("routines.json")).toBe(0);
      expect(manager.listRuns()[0]?.output).toBe("Line 20");
      await vi.advanceTimersByTimeAsync(0);
      await flushOwnedFiles();
      expect(writesOf("routines.json")).toBe(1);
      expect(vi.mocked(fs.writeFileSync).mock.calls.length).toBe(syncWrites);
      expect(onDisk()).toMatchObject({ status: "running", output: "Line 20" });
      // Inside the gap a further step does not write on its own.
      step("Line 21");
      await vi.advanceTimersByTimeAsync(DEFERRED_GAP_MS / 2);
      expect(writesOf("routines.json")).toBe(1);
      await vi.advanceTimersByTimeAsync(DEFERRED_GAP_MS);
      await flushOwnedFiles();
      expect(writesOf("routines.json")).toBe(2);
      expect(onDisk()).toMatchObject({ status: "running", output: "Line 21" });
      // A settled run is on disk before the call returns and carries the step that was waiting: the waiting write
      // then finds the file already holds it.
      step("Line 22");
      deliver({ type: "turn.completed", ok: true });
      expect(writesOf("routines.json")).toBe(3);
      expect(onDisk()).toMatchObject({ status: "completed", output: "Line 22" });
      await vi.advanceTimersByTimeAsync(DEFERRED_GAP_MS);
      await flushOwnedFiles();
      expect(writesOf("routines.json")).toBe(3);
    } finally {
      vi.useRealTimers();
    }
    manager.stop();
  });

  // A card the person answers starts the run's next turn with no request.resolved: that turn.started is the end of
  // the wait. Left to the bookkeeping write, a crash kept "waiting" on disk for a card already answered, and the
  // restart failed the run.
  it("writes the end of a wait before the call returns, whatever event ends it", async () => {
    const { manager, options, deliver, onDisk } = await workingRun(join(dir, "routines.json"));
    deliver({ type: "request.opened", requestId: "ask-1", requestType: "question", summary: "Continue?" });
    expect(onDisk()).toMatchObject({ status: "waiting" });
    const writes = writesOf("routines.json");
    deliver({ type: "turn.started" });
    expect(writesOf("routines.json")).toBe(writes + 1);
    expect(onDisk()).toMatchObject({ status: "running" });
    expect(new RoutineManager(options).listRuns()[0]).toMatchObject({ status: "running" });
    manager.stop();
  });

  it("writes the steps still waiting when it stops, and no late write follows", async () => {
    const { manager, step, onDisk } = await workingRun(join(dir, "routines.json"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      step("Line 1");
      expect(writesOf("routines.json")).toBe(0);
      manager.stop();
      expect(writesOf("routines.json")).toBe(1);
      expect(onDisk()).toMatchObject({ status: "running", output: "Line 1" });
      // The same manager can start again (maintenance): nothing of the stopped window fires into the next one.
      await vi.advanceTimersByTimeAsync(DEFERRED_GAP_MS);
      await flushOwnedFiles();
      expect(writesOf("routines.json")).toBe(1);
    } finally {
      vi.useRealTimers();
    }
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
