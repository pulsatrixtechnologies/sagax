import { afterEach, describe, expect, it, vi } from "vitest";

import { createSweepTemporaryAgents } from "./sweepTemporaryAgents.ts";

const HOUR = 3_600_000;

function host(bots: Array<Record<string, unknown>>) {
  const deleted: string[] = [];
  return {
    deleted,
    host: {
      archiveMark: (_by: unknown, _reason: unknown, now: number) => ({ at: now, by: { kind: "system" }, reason: "expired", purgeAt: now + 30 * 24 * HOUR }),
      store: { bots, tasks: () => [], setBotTemporary: () => {}, resumeBotDeletions: async () => 0, sweepOrphanTranscripts: async () => {} },
      threadBusy: () => false,
      botLastActivity: () => 0,
      deleteBotWithLifecycle: async (id: string) => { deleted.push(id); return { status: 200 }; },
      temporaryAudit: () => {},
    },
  };
}

describe("sweepTemporaryAgents: no rule on a bot's name", () => {
  it("keeps an MCP temporary agent named like a test until its own retention ends", async () => {
    const now = 10 * HOUR;
    const archived = { at: 1, by: { kind: "system" }, reason: "expired", purgeAt: now * 100 };
    const temporary = { via: "mcp", createdAt: 0, ownerPrincipalId: "pr_1", createdBy: { kind: "person", principalId: "pr_1" }, idleHours: 24, lastActiveAt: 0 };
    const fake = host([
      { id: "a", name: "perf-test-061", busy: false, temporary: { ...temporary, archived } },
      { id: "b", name: "perf-test-062", busy: false, temporary },
    ]);
    await createSweepTemporaryAgents(() => fake.host)(now);
    expect(fake.deleted).toEqual([]);
    // its retention over, it goes like any other archived agent
    await createSweepTemporaryAgents(() => fake.host)(now * 100);
    expect(fake.deleted).toEqual(["a"]);
  });
});

describe("sweepTemporaryAgents: one sweep at a time (#5949)", () => {
  const now = 10 * HOUR;
  const temporary = { via: "mcp", createdAt: 0, ownerPrincipalId: "pr_1", createdBy: { kind: "person", principalId: "pr_1" }, idleHours: 24, lastActiveAt: 0 };
  /** An archived helper whose retention is over: the sweep purges it. */
  const due = (id: string) => ({ id, name: id, busy: false, temporary: { ...temporary, archived: { at: 1, by: { kind: "system" }, reason: "expired", purgeAt: 1 } } });
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };
  function gate<T>() {
    let open!: (value: T) => void;
    return { promise: new Promise<T>((resolve) => { open = resolve; }), open };
  }
  afterEach(() => vi.restoreAllMocks());

  it("finishes the deletions a stop interrupted first, and runs one sweep at a time", async () => {
    const order: string[] = [];
    const resume = gate<number>();
    const purge = gate<{ status: number }>();
    const fake = host([due("a")]);
    fake.host.store.resumeBotDeletions = () => { order.push("resume"); return resume.promise; };
    fake.host.deleteBotWithLifecycle = (id: string) => { order.push(`delete ${id}`); return purge.promise; };
    const sweep = createSweepTemporaryAgents(() => fake.host);
    const first = sweep(now);
    await settle();
    expect(order).toEqual(["resume"]);
    // the interval fires again meanwhile: the same sweep, not a second one
    expect(sweep(now)).toBe(first);
    resume.open(0);
    await settle();
    expect(order).toEqual(["resume", "delete a"]);
    expect(sweep(now)).toBe(first);
    purge.open({ status: 200 });
    await first;
    expect(order).toEqual(["resume", "delete a"]);
    // once it ended, the next one is a new sweep
    const next = sweep(now);
    expect(next).not.toBe(first);
    await next;
    expect(order).toEqual(["resume", "delete a", "resume", "delete a"]);
  });

  it("starts again after a sweep that failed", async () => {
    const fake = host([due("a")]);
    let fail = true;
    const bots = fake.host.store.bots;
    Object.defineProperty(fake.host.store, "bots", { get: () => { if (fail) throw new Error("bots.json unreadable"); return bots; } });
    const sweep = createSweepTemporaryAgents(() => fake.host);
    await expect(sweep(now)).rejects.toThrow("bots.json unreadable");
    fail = false;
    await sweep(now);
    expect(fake.deleted).toEqual(["a"]);
  });

  it("stops waiting for a sweep stuck past its time, says so once, and leaves it the bot it holds", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let clock = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const calls: string[] = [];
    const fake = host([due("a"), due("b")]);
    // a wait inside a's deletion never ends
    fake.host.deleteBotWithLifecycle = (id: string) => { calls.push(id); return id === "a" ? new Promise(() => {}) : Promise.resolve({ status: 200 }); };
    const sweep = createSweepTemporaryAgents(() => fake.host);
    const stuck = sweep(now);
    await settle();
    expect(calls).toEqual(["a"]);
    clock += 14 * 60_000;
    expect(sweep(now)).toBe(stuck);
    clock += 2 * 60_000;
    const next = sweep(now);
    expect(next).not.toBe(stuck);
    await next;
    // the next pass ran: b goes, a is left to the stuck one, never deleted twice at once
    expect(calls).toEqual(["a", "b"]);
    await sweep(now);
    expect(calls).toEqual(["a", "b", "b"]);
    const said = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("sweep has run for over"));
    expect(said).toEqual([expect.stringContaining("on bot a")]);
  });
});
