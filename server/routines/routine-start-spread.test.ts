import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { RoutineManager } from "./routines.ts";

const due = Date.UTC(2026, 11, 21, 8);
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  vi.useRealTimers();
});

function fixture(count: number) {
  vi.useFakeTimers();
  vi.setSystemTime(due - 1000);
  const dir = mkdtempSync(join(tmpdir(), "routine-spread-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "routines.json");
  const starts: number[] = [];
  function open() {
    const manager = new RoutineManager({
      file, now: () => Date.now(), botState: () => "ready",
      createTask: () => ({ threadId: "task-" + starts.length }),
      startTurn: async () => { starts.push(Date.now()); },
    });
    cleanup.push(() => manager.stop());
    return manager;
  }
  const manager = open();
  for (let i = 0; i < count; i++) {
    manager.create({ name: "Review " + i, prompt: "Review", botId: "bot-" + i, schedule: { type: "once", at: due } });
  }
  manager.stop();
  return { file, starts, open };
}

it("spreads starts deterministically and keeps queued occurrences through a restart", async () => {
  const { file, starts, open } = fixture(12);
  const seed = readFileSync(file);
  async function play(restartAt?: number) {
    starts.length = 0;
    vi.setSystemTime(due);
    writeFileSync(file, seed);
    let manager = open();
    manager.start();
    if (restartAt !== undefined) {
      await vi.advanceTimersByTimeAsync(restartAt);
      expect(starts).toHaveLength(1);
      manager.stop();
      manager = open();
      manager.start();
    }
    await vi.advanceTimersByTimeAsync(30_000 - (restartAt ?? 0));
    manager.stop();
    expect(starts).toHaveLength(12);
    expect(new Set(starts).size).toBe(12);
    const runs = manager.listRuns();
    expect(runs).toHaveLength(12);
    expect(runs.every(run => run.scheduledFor === due)).toBe(true);
    expect(runs.map(run => run.startedAt).sort()).toEqual([...starts].sort());
    return Object.fromEntries(runs.map(run => [run.routineId, run.startedAt]));
  }
  const first = await play();
  expect(await play()).toEqual(first);
  expect(await play(starts[0]! - due + 1)).toEqual(first);
});

it("starts a lone occurrence immediately", async () => {
  const { open, starts } = fixture(1);
  vi.setSystemTime(due);
  await open().tick();
  expect(starts).toEqual([due]);
});

it("starts a manual run immediately during the spread", async () => {
  const { open, starts } = fixture(4);
  vi.setSystemTime(due);
  const manager = open();
  await manager.tick();
  const waiting = manager.listRuns().find(run => run.status === "queued")!;
  expect(manager.runStanding(waiting.id)?.reason).toBeUndefined();
  manager.runNow(waiting.routineId);
  await vi.advanceTimersByTimeAsync(0);
  expect(starts.at(-1)).toBe(due);
  expect(manager.listRuns().find(run => run.manual)?.startedAt).toBe(due);
});
