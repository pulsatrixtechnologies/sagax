// D-20261207-043: a routine whose bot's organization account cannot serve
// waits for it: the run is held with its own line (no backup on the owner's
// account), and at the account's usage limit it waits for the reset as any
// routine does (#3223).
import { describe, expect, it } from "vitest";

import { checkRoutineReadiness, loadRoutineReadiness, type RoutineReadinessDeps } from "./routine-readiness.ts";
import { noteEngineRefusal } from "../engines/engine-refusals.ts";

const routine = { botId: "nimbus", prompt: "Sort the tickets." };
const run = { botId: routine.botId };
const deps = (over: Partial<RoutineReadinessDeps> = {}): RoutineReadinessDeps => ({ engine: () => undefined, skills: () => undefined, mcp: () => undefined, ...over });

describe("routine readiness on an organization account for bots (D-20261207-043)", () => {
  it("names the account the run waits for, never the owner's own sign-in", async () => {
    const answer = await checkRoutineReadiness(routine, run, deps({
      engine: () => ({ engine: "claude", name: "Claude", signedIn: false, detail: "org_account_waiting", orgAccount: "Acme routines" }),
      // the failover finds no engine: every other one would be the owner's
      backup: () => undefined,
    }));
    expect(answer.ok).toBe(false);
    const blocker = answer.checks.find((check) => !check.ok)!;
    expect(blocker).toMatchObject({ kind: "engine", code: "engine_org_account", params: { engine: "Claude", account: "Acme routines" } });
    expect(blocker.line).toContain("never uses its owner's own account");
    expect(blocker.line).not.toMatch(/Settings > Account > Advanced/);
    expect(loadRoutineReadiness([blocker])).toEqual([blocker]);
  });

  it("at the account's usage limit, says when it is back, as any limit", async () => {
    const now = Date.UTC(2026, 11, 7, 15);
    const account = JSON.stringify(["org-account", "organization", "primary"]);
    noteEngineRefusal({ engine: "claude-org-limit", account, cause: "usage_limit", resetsAt: now + 2 * 60 * 60_000, at: now });
    const answer = await checkRoutineReadiness(routine, run, deps({
      now: () => now,
      engine: () => ({ engine: "claude-org-limit", name: "Claude", account, signedIn: true, accessVia: "org-account", orgAccount: "Acme routines" }),
      backup: () => undefined,
    }));
    expect(answer.checks.find((check) => !check.ok)).toMatchObject({ code: "engine_limit", params: { engine: "Claude", until: new Date(now + 2 * 60 * 60_000).toISOString(), account: "Acme routines" } });
  });

  it("a sign-out the engine reported on the account keeps the account's line", async () => {
    const now = Date.UTC(2026, 11, 7, 16);
    const account = JSON.stringify(["org-account", "organization", "primary"]);
    noteEngineRefusal({ engine: "claude-org-out", account, cause: "signed_out", at: now });
    const answer = await checkRoutineReadiness(routine, run, deps({
      now: () => now,
      engine: () => ({ engine: "claude-org-out", name: "Claude", account, accessVia: "org-account", orgAccount: "Acme routines" }),
      backup: () => undefined,
    }));
    expect(answer.checks.find((check) => !check.ok)).toMatchObject({ code: "engine_org_account" });
  });
});
