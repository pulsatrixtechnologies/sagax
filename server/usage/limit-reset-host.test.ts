import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { LimitFailoverStore } from "./limit-failover.ts";
import { createLimitResetHost, limitHoldOptions, limitHoldRelease, SERVER_LIMIT_SCOPE } from "./limit-reset-host.ts";

function deps(moved: number) {
  return {
    recoverHold: vi.fn(() => moved),
    tick: vi.fn(() => Promise.resolve()),
    report: vi.fn(),
  };
}

describe("limitHoldRelease", () => {
  it("pulls waiting conversations forward when rows went back", () => {
    const d = deps(2);
    limitHoldRelease(d)("codex-main", 1_000);
    expect(d.recoverHold).toHaveBeenCalledWith("codex-main", 1_000);
    expect(d.tick).toHaveBeenCalledTimes(1);
  });

  it("does not tick when no row went back", () => {
    const d = deps(0);
    limitHoldRelease(d)("codex-main", 1_000);
    expect(d.tick).not.toHaveBeenCalled();
  });

  // The old assertion recovered only Codex and left every other engine on
  // the backup until the announced time. A window emptied early is over for
  // every engine. This does not change which backup is chosen.
  it("brings a conversation back when any engine's hold ends early", () => {
    const d = deps(2);
    limitHoldRelease(d)("claude-main", 1_000);
    expect(d.recoverHold).toHaveBeenCalledWith("claude-main", 1_000);
    expect(d.tick).toHaveBeenCalledTimes(1);
  });

  it("reports a failed tick instead of throwing", async () => {
    const error = new Error("tick failed");
    const d = { ...deps(1), tick: vi.fn(() => Promise.reject(error)) };
    limitHoldRelease(d)("codex-main", 1_000);
    await vi.waitFor(() => expect(d.report).toHaveBeenCalledWith(error));
  });
});

it("keeps person and server hold files separate, and an early end brings every engine back", () => {
  const store = { recoverHold: vi.fn(() => 1) };
  const failover = { tick: vi.fn(async () => {}) };
  const dataDir = "fixture-data";
  const options = limitHoldOptions(dataDir, store, failover);

  expect(options.holdsFile(SERVER_LIMIT_SCOPE)).toBe(join(dataDir, "limit-holds.json"));
  const ada = options.holdsFile("person:ada");
  const nimbus = options.holdsFile("person:nimbus");
  expect(ada).toMatch(/limit-holds-[0-9a-f]{16}\.json$/);
  expect(nimbus).toMatch(/limit-holds-[0-9a-f]{16}\.json$/);
  expect(ada).not.toBe(nimbus);
  expect(options.holdsFile("person:ada")).toBe(ada);

  // Same reason as above: Claude was left waiting until the announced time.
  options.onHoldReleased("claude-main", 1_000);
  options.onHoldReleased("codex-main", 2_000);
  expect(store.recoverHold).toHaveBeenCalledWith("claude-main", 1_000);
  expect(store.recoverHold).toHaveBeenCalledWith("codex-main", 2_000);
  expect(failover.tick).toHaveBeenCalledTimes(2);
});

// Two payers share one engine and one reset. Ending one's hold must not make
// the other's scheduled message due, and must not lift the other's block.
it("releases one payer's waiting message and leaves the other payer blocked", () => {
  const now = 1_700_000_000_000;
  const reset = now + 5 * 3_600_000;
  const dir = mkdtempSync(join(tmpdir(), "limit-hold-"));
  const store = new LimitFailoverStore({ file: null, now: () => now });
  const due: string[] = [];
  const failover = {
    tick: async () => {
      for (const row of store.takeDue()) if (row.kind === "message") due.push(row.messageId);
    },
  };
  const home = { instanceId: "codex", model: "gpt" };
  const backup = { instanceId: "grok", model: "grok-4.5" };
  const host = createLimitResetHost({
    accounts: () => [],
    now: () => now,
    routines: () => [],
    retime: () => {},
    ...limitHoldOptions(dir, store, failover),
  });
  try {
    for (const payer of ["ada", "nimbus"] as const) {
      store.block(payer, "codex", reset);
      store.record({
        botId: `${payer}-bot`, threadId: `t-${payer}`, from: home, to: backup, resetsAt: reset, at: now, payer,
      });
      store.schedule({
        kind: "message", botId: `${payer}-bot`, threadId: `t-${payer}`, messageId: `m-${payer}`,
        engine: "codex", at: reset + store.afterResetMs, payer,
      });
      host.noteRefusal("codex", reset, `person:${payer}`);
    }
    expect(host.clockFor("person:ada").release("codex")).toBe(true);

    expect(due).toEqual(["m-ada"]);
    expect(store.resumes().map((row) => row.kind === "message" ? row.messageId : row.routineId)).toEqual(["m-nimbus"]);
    expect(store.due(store.failover("ada-bot", "t-ada")!)).toBe(true);
    expect(store.failover("nimbus-bot", "t-nimbus")?.resetsAt).toBe(reset);
    expect(store.blockedUntil("ada", "codex")).toBeNull();
    expect(store.blockedUntil("nimbus", "codex")).toBe(reset);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
