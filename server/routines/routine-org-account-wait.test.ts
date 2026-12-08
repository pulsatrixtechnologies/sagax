// D-20261207-043: when an organization account cannot serve, the run is held
// and resumes itself. It is not blocked, and it never starts on the owner's account.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clearEngineRefusal, noteEngineRefusal } from "../engines/engine-refusals.ts";
import { checkRoutineReadiness, ROUTINE_READINESS_CACHE_MS, type RoutineReadinessDeps } from "./routine-readiness.ts";
import { RoutineManager, type RoutineManagerOptions } from "./routines.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "org-account-wait-"));
  dirs.push(dir);
  let now = Date.UTC(2026, 11, 7, 12);
  let serial = 0;
  const createTask = vi.fn(() => ({ threadId: `t-${++serial}` }));
  const startTurn = vi.fn(async () => {});
  const onRunFailed = vi.fn();
  const onRunDeferred = vi.fn();
  const probes: RoutineReadinessDeps = { now: () => now, engine: () => ({ engine: dir, name: "Claude", signedIn: true }), skills: () => [], mcp: () => undefined };
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => now, botState: () => "ready", createTask, startTurn, onRunFailed, onRunDeferred,
    readiness: (routine, run, mode) => checkRoutineReadiness(routine, run, probes, mode), engineForRun: () => ({ engine: dir }),
  };
  const manager = new RoutineManager(options);
  const routine = manager.create({ name: "Inbox review", prompt: "Read the inbox.", botId: "osprey", schedule: { type: "interval", everyMinutes: 60, anchorAt: now } });
  const flush = async () => { for (let i = 0; i < 12; i++) { await manager.tick(); await new Promise((resolve) => setTimeout(resolve, 0)); } };
  return { manager, routine, probes, flush, startTurn, onRunFailed, onRunDeferred, advance: (ms: number) => { now += ms; }, now: () => now, engine: dir };
}

describe("an organization account that cannot serve holds the run (D-20261207-043)", () => {
  it("waits while the account is signed out, resumes when it can serve, and never starts meanwhile", async () => {
    const h = fixture();
    h.probes.engine = () => ({ engine: `${h.engine}-out`, name: "Claude", signedIn: false, detail: "org_account_waiting", orgAccount: "Acme routines" });
    h.advance(60 * 60_000);
    await h.flush();
    expect(h.manager.listRuns()[0]).toMatchObject({ status: "waiting", attention: "Claude needs reconnecting" });
    expect(h.manager.listRuns()[0]?.status).not.toBe("blocked");
    expect(h.startTurn).not.toHaveBeenCalled();
    expect(h.onRunFailed).not.toHaveBeenCalled();
    expect(h.onRunDeferred).toHaveBeenCalled();
    h.manager.resumeEngineReconnectWaits(["osprey"]);
    await h.flush();
    expect(h.manager.listRuns().some((run) => run.status === "waiting")).toBe(true);
    expect(h.startTurn).not.toHaveBeenCalled();
    h.probes.engine = () => ({ engine: h.engine, name: "Claude", signedIn: true });
    // Probe facts stay cached on the fixture clock. Move past that window so this read is the signed-in probe.
    h.advance(ROUTINE_READINESS_CACHE_MS);
    h.manager.resumeEngineReconnectWaits(["osprey"]);
    await h.flush();
    expect(h.manager.listRuns().some((run) => run.status === "running")).toBe(true);
    expect(h.startTurn).toHaveBeenCalledTimes(1);
  });

  it("one held run stands for later firings while the account is down", async () => {
    const h = fixture();
    h.probes.engine = () => ({ engine: `${h.engine}-down`, name: "Claude", signedIn: false, orgAccount: "Acme routines" });
    h.advance(60 * 60_000);
    await h.flush();
    h.advance(60 * 60_000);
    await h.flush();
    expect(h.manager.listRuns().filter((run) => run.status === "waiting")).toHaveLength(1);
    expect(h.manager.getRoutine(h.routine.id)?.skippedRuns).toBeGreaterThanOrEqual(1);
    expect(h.startTurn).not.toHaveBeenCalled();
  });

  it("holds a usage limit past 12 hours until the reset, without the one automatic retry, and an administrator's new sign-in pulls it forward", async () => {
    const h = fixture();
    const engine = `${h.engine}-limit`;
    const account = JSON.stringify(["org-account", "organization", "primary"]);
    h.advance(60 * 60_000);
    const reset = h.now() + 13 * 60 * 60_000;
    noteEngineRefusal({ engine, account, cause: "usage_limit", at: h.now(), resetsAt: reset });
    h.probes.engine = () => ({ engine, name: "Claude", account, signedIn: true, accessVia: "org-account", orgAccount: "Acme routines" });
    await h.flush();
    const held = h.manager.listRuns()[0];
    expect(held).toMatchObject({ status: "queued", retryAt: reset + 60_000 });
    expect(held?.retried).toBeUndefined();
    expect(held?.status).not.toBe("blocked");
    expect(h.startTurn).not.toHaveBeenCalled();
    clearEngineRefusal(engine, account, h.now());
    h.probes.engine = () => ({ engine, name: "Claude", account, signedIn: true, orgAccount: "Acme routines" });
    expect(h.manager.resumeEngineReconnectWaits(["osprey"]).length).toBeGreaterThan(0);
    await h.flush();
    expect(h.manager.listRuns().some((run) => run.status === "running")).toBe(true);
    expect(h.startTurn).toHaveBeenCalledTimes(1);
  });
});
