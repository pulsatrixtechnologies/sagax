import { expect, it, vi } from "vitest";
import { createExportJobs, type ExportAsker } from "./workspace-backup-export-jobs.ts";

const asker = (password: string) => ({ req: {}, auth: {}, input: { password, clientState: {} } }) as unknown as ExportAsker;

function jobs(idleMs = 60_000) {
  const signals: AbortSignal[] = [];
  const passwords: string[] = [];
  const discard = vi.fn();
  let done!: () => void;
  const made = createExportJobs({
    produce: (current, queue, started) => {
      signals.push(queue.signal);
      started();
      return new Promise((resolve, reject) => {
        done = () => { passwords.push(current().input.password); resolve({ id: "archive", filename: "a", bytes: 1, summary: {} as never }); };
        queue.signal.addEventListener("abort", () => reject(queue.signal.reason));
      });
    },
    claim: () => () => {}, describe: () => ({ error: "failed" }), discard, idleMs, keptMs: 60_000,
  });
  return { made, signals, passwords, discard, done: () => done() };
}

it("follows a running export with the same password only", () => {
  const { made, signals } = jobs();
  made.start("owner", "one", asker("password one!"));
  expect(made.start("owner", "two", asker("password one!"))).toEqual({ state: "running" });
  expect(() => made.start("owner", "three", asker("password two!"))).toThrow(/in progress/);
  const lighter = asker("password one!");
  lighter.input.scope = "essentials";
  expect(() => made.start("owner", "four", lighter)).toThrow(/in progress/);
  expect(signals).toHaveLength(1);
});

it("keeps an export while one follower is left, and discards an archive nobody follows", async () => {
  const { made, signals, discard, done } = jobs();
  made.start("owner", "one", asker("password one!"));
  made.start("owner", "two", asker("password one!"));
  made.cancel("owner", "one");
  expect(signals[0]!.aborted).toBe(false);
  done();
  await Promise.resolve();
  expect(made.ask("owner", "two", {} as never, {} as never)).toMatchObject({ state: "ready", id: "archive" });
  expect(discard).not.toHaveBeenCalled();

  const other = jobs();
  other.made.start("owner", "one", asker("password one!"));
  other.done();
  other.made.cancel("owner", "one");
  await Promise.resolve();
  expect(other.discard).toHaveBeenCalledWith("archive");
});

it("drops a waiting export nobody asks after, and never a running one", async () => {
  vi.useFakeTimers();
  try {
    const signals: AbortSignal[] = [];
    const made = createExportJobs({
      produce: (_current, queue) => { signals.push(queue.signal); return new Promise((_resolve, reject) => queue.signal.addEventListener("abort", () => reject(queue.signal.reason))); },
      claim: () => () => {}, describe: () => ({ error: "failed" }), discard: () => {}, idleMs: 1_000, keptMs: 60_000,
    });
    made.start("owner", "one", asker("password one!"));
    vi.advanceTimersByTime(900);
    made.ask("owner", "one", {} as never, {} as never);
    vi.advanceTimersByTime(900);
    made.expire();
    expect(signals[0]!.aborted).toBe(false);
    vi.advanceTimersByTime(200);
    made.expire();
    expect(signals[0]!.aborted).toBe(true);
    expect(() => made.ask("owner", "one", {} as never, {} as never)).toThrow(/no longer held/);

    const running = jobs(1_000);
    running.made.start("owner", "one", asker("password one!"));
    vi.advanceTimersByTime(5_000);
    running.made.expire();
    expect(running.signals[0]!.aborted).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("queues nothing for a first ask that arrives after its caller gave it up", () => {
  const { made, signals } = jobs();
  made.cancel("owner", "one");
  expect(() => made.start("owner", "one", asker("password one!"))).toThrow(/no longer held/);
  expect(signals).toHaveLength(0);
  made.start("other", "one", asker("password one!"));
  expect(signals).toHaveLength(1);
});
