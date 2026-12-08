import { describe, expect, it } from "vitest";
import { buildUsageTraces, parseTracePaging } from "./usage-trace.ts";
import type { UsageRow } from "./usage-ledger.ts";

function row(overrides: Partial<UsageRow> = {}): UsageRow {
  return {
    at: "2026-10-22T12:00:00.000Z",
    botId: "b1",
    botName: "Scout",
    threadId: "t1",
    instanceId: "claude",
    driverKind: "claudeAgent",
    model: "claude-sonnet-5",
    input: 1200,
    output: 300,
    cachedInput: 900,
    costUsd: 0.012,
    costSource: "reported",
    durationMs: 4200,
    trigger: { kind: "user", email: "ada@example.test" },
    ...overrides,
  };
}

describe("buildUsageTraces", () => {
  it("records a job's time and cost from the ledger's turns", () => {
    const { jobs } = buildUsageTraces([
      row({ at: "2026-10-22T12:00:00.000Z", durationMs: 4200, costUsd: 0.012, input: 1200, output: 300 }),
      row({ at: "2026-10-22T12:01:00.000Z", durationMs: 5800, costUsd: 0.008, input: 800, output: 200 }),
    ]);
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    expect(job.turns).toBe(2);
    expect(job.timedTurns).toBe(2);
    expect(job.durationMs).toBe(10_000);
    expect(job.costUsd).toBeCloseTo(0.02, 6);
    expect(job.input).toBe(2000);
    expect(job.output).toBe(500);
    // The per-turn breakdown, oldest first, is the trace itself.
    expect(job.steps.map((s) => s.durationMs)).toEqual([4200, 5800]);
  });

  it("names the job by human label and keeps raw ids for a tooltip/copy, never a shown UUID", () => {
    const { jobs } = buildUsageTraces([row({ botId: "bot_8f3a", botName: "Scout", threadId: "thr_9c2d" })]);
    const job = jobs[0]!;
    expect(job.botName).toBe("Scout");
    expect(job.triggerLabel).toBe("ada@example.test");
    // ids are carried for a copy affordance, separate from the shown label
    expect(job.botId).toBe("bot_8f3a");
    expect(job.threadId).toBe("thr_9c2d");
    // the label fields hold no raw id
    expect(job.botName).not.toContain("bot_8f3a");
    expect(job.triggerLabel).not.toContain("thr_9c2d");
  });

  it("separates a routine run from a person's turns on the same thread", () => {
    const { jobs } = buildUsageTraces([
      row({ threadId: "t9", trigger: { kind: "user", email: "ada@example.test" }, costUsd: 0.01 }),
      row({ threadId: "t9", trigger: { kind: "routine", routineId: "r1", label: "Morning digest" }, costUsd: 0.03 }),
    ]);
    expect(jobs).toHaveLength(2);
    const routine = jobs.find((j) => j.triggerKind === "routine")!;
    expect(routine.routineId).toBe("r1");
    expect(routine.triggerLabel).toContain("Morning digest");
    expect(routine.costUsd).toBeCloseTo(0.03, 6);
  });

  it("falls back to time and token counts when the model is unpriced (no invented price)", () => {
    const { jobs } = buildUsageTraces([
      row({ costUsd: null, costSource: undefined, input: 500, output: 100, durationMs: 3000 }),
    ]);
    const job = jobs[0]!;
    expect(job.costUsd).toBeNull();
    expect(job.unpriced).toBe(1);
    expect(job.input).toBe(500);
    expect(job.output).toBe(100);
    expect(job.durationMs).toBe(3000);
  });

  it("marks the estimated share apart from reported cost", () => {
    const { jobs } = buildUsageTraces([
      row({ costUsd: 0.01, costSource: "reported" }),
      row({ costUsd: 0.02, costSource: "estimated" }),
    ]);
    const job = jobs[0]!;
    expect(job.costUsd).toBeCloseTo(0.03, 6);
    expect(job.estimatedUsd).toBeCloseTo(0.02, 6);
  });

  it("counts time only from turns that carried a duration", () => {
    const { jobs } = buildUsageTraces([
      row({ durationMs: 4000 }),
      row({ durationMs: undefined }),
    ]);
    const job = jobs[0]!;
    expect(job.turns).toBe(2);
    expect(job.timedTurns).toBe(1);
    expect(job.durationMs).toBe(4000);
    expect(job.steps[1]!.durationMs).toBeNull();
  });

  it("orders jobs newest first and caps the list, flagging truncation", () => {
    const rows: UsageRow[] = [];
    for (let i = 0; i < 5; i++) {
      rows.push(row({ threadId: `t${i}`, at: `2026-10-22T12:0${i}:00.000Z` }));
    }
    const { jobs, truncated, total } = buildUsageTraces(rows, { max: 3 });
    expect(jobs).toHaveLength(3);
    expect(truncated).toBe(true);
    // newest first
    expect(jobs[0]!.lastAt > jobs[1]!.lastAt).toBe(true);
    expect(total.jobs).toBe(3);
    expect(total.turns).toBe(3);
  });

  it("pages the jobs newest first while the totals cover the whole period", () => {
    const rows: UsageRow[] = [];
    for (let i = 0; i < 7; i++) rows.push(row({ threadId: `t${i}`, at: `2026-10-22T12:0${i}:00.000Z` }));
    const first = buildUsageTraces(rows, { limit: 3, offset: 0 });
    const last = buildUsageTraces(rows, { limit: 3, offset: 6 });
    expect(first.jobs.map((j) => j.threadId)).toEqual(["t6", "t5", "t4"]);
    expect(first.page).toEqual({ offset: 0, limit: 3 });
    expect(first.total.jobs).toBe(7);
    expect(first.total.turns).toBe(7);
    expect(last.jobs.map((j) => j.threadId)).toEqual(["t0"]);
    expect(last.total.costUsd).toBeCloseTo(0.084);
    expect(buildUsageTraces(rows, { limit: 3, offset: 99 }).jobs).toEqual([]);
  });

  it("sorts the capped period before the page, and leaves an unpriced job last (#6633)", () => {
    const rows = [
      row({ threadId: "cheap-new", at: "2026-10-22T12:05:00.000Z", costUsd: 0.01, botName: "Nova", durationMs: 1000 }),
      row({ threadId: "pricey-old", at: "2026-10-22T12:00:00.000Z", costUsd: 4, botName: "Amber", durationMs: 500 }),
      row({ threadId: "mid", at: "2026-10-22T12:03:00.000Z", costUsd: 0.5, botName: "Scout", durationMs: 2000 }),
      row({ threadId: "free", at: "2026-10-22T12:04:00.000Z", costUsd: null, costSource: undefined, botName: "Zed", durationMs: undefined }),
    ];
    const desc = buildUsageTraces(rows, { limit: 2, offset: 0, sort: { key: "cost", dir: "desc" } });
    expect(desc.jobs.map((job) => job.threadId)).toEqual(["pricey-old", "mid"]);
    expect(desc.total.jobs).toBe(4);
    expect(desc.page).toEqual({ offset: 0, limit: 2 });
    const asc = buildUsageTraces(rows, { limit: 4, offset: 0, sort: { key: "cost", dir: "asc" } });
    expect(asc.jobs.map((job) => job.threadId)).toEqual(["cheap-new", "mid", "pricey-old", "free"]);
    const byBot = buildUsageTraces(rows, { limit: 4, offset: 0, sort: { key: "bot", dir: "asc" } });
    expect(byBot.jobs.map((job) => job.botName)).toEqual(["Amber", "Nova", "Scout", "Zed"]);
  });

  it("drops jobs past the newest cap before sorting, so an old costly job stays out (#6633)", () => {
    const rows = [
      row({ threadId: "old-pricey", at: "2026-10-22T12:00:00.000Z", costUsd: 9 }),
      row({ threadId: "new-cheap", at: "2026-10-22T12:02:00.000Z", costUsd: 0.1 }),
      row({ threadId: "newer-mid", at: "2026-10-22T12:03:00.000Z", costUsd: 0.4 }),
    ];
    const page = buildUsageTraces(rows, { max: 2, limit: 2, offset: 0, sort: { key: "cost", dir: "desc" } });
    expect(page.truncated).toBe(true);
    expect(page.jobs.map((job) => job.threadId)).toEqual(["newer-mid", "new-cheap"]);
    expect(page.total.jobs).toBe(2);
  });

  it("answers everything, without a page marker, when no limit is asked (older clients)", () => {
    const rows = [row({ threadId: "a" }), row({ threadId: "b" })];
    const all = buildUsageTraces(rows);
    expect(all.jobs).toHaveLength(2);
    expect(all.page).toBeUndefined();
  });

  it("parses limit and offset, clamping the page size", () => {
    expect(parseTracePaging(null, null)).toBeNull();
    expect(parseTracePaging("abc", "0")).toBeNull();
    expect(parseTracePaging("25", "50")).toEqual({ limit: 25, offset: 50 });
    expect(parseTracePaging("9999", "-4")).toEqual({ limit: 100, offset: 0 });
  });

  it("carries no message content, only counters, time and cost", () => {
    const { jobs } = buildUsageTraces([row()]);
    const serialized = JSON.stringify(jobs[0]);
    // The ledger never stores text; the trace must not add any either.
    const keys = Object.keys(jobs[0]!.steps[0]!);
    expect(keys.sort()).toEqual(
      ["at", "cachedInput", "costSource", "costUsd", "durationMs", "engine", "input", "model", "output"].sort(),
    );
    expect(serialized).not.toMatch(/prompt|message|content|text/i);
  });
});
