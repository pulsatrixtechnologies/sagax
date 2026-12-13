import { describe, expect, it, vi } from "vitest";
import { cliUpdateOffer, cliUpdateOnClick } from "../shared/cli-tool-update.ts";
import { createCliToolUpdates, npmSelfUpdatePlan, type CliToolRead, type CliToolUpdatePlan } from "./cli-tool-update.ts";

const SECRET = "sk-test-LEAK-999";

const adaPlan: CliToolUpdatePlan = {
  program: "npm",
  args: ["install", "-g", "--prefix", "/bots/ada", "ada-tool@latest"],
};

function facts(patch: Partial<CliToolRead> = {}): CliToolRead {
  return {
    driverKind: "codex",
    selfInstalled: true,
    managedBySagax: false,
    pinned: false,
    current: "1.2.0",
    latest: "1.4.0",
    pkg: "ada-tool",
    ...patch,
  };
}

function service(overrides: {
  byId?: Record<string, CliToolRead | null>;
  plan?: (id: string) => CliToolUpdatePlan | null;
  run?: (plan: CliToolUpdatePlan) => Promise<{ version: string }>;
  latest?: (pkg: string) => Promise<string | null>;
} = {}) {
  const runs: CliToolUpdatePlan[] = [];
  const updates = createCliToolUpdates({
    facts: (id) => overrides.byId?.[id] ?? null,
    plan: overrides.plan ?? ((id) => (id === "ada" ? adaPlan : null)),
    latest: overrides.latest ?? (async () => "1.4.0"),
    run: overrides.run ?? (async (plan) => {
      runs.push(plan);
      return { version: "1.4.0" };
    }),
  });
  return { updates, runs };
}

describe("a command-line tool the person installed", () => {
  it("shows Update offered and updates on one click, and does not update before that click", async () => {
    const { updates, runs } = service({
      byId: {
        ada: facts(),
        nimbus: facts({ driverKind: "geminiAgent", pkg: "nimbus-tool", current: "2.0.0", latest: "2.0.0" }),
      },
    });
    expect(cliUpdateOffer({
      driverKind: "codex",
      selfInstalled: true,
      managedBySagax: false,
      pinned: false,
      current: "1.2.0",
      latest: "1.4.0",
      canRun: true,
    })).toEqual({ state: "offered", current: "1.2.0", latest: "1.4.0" });
    expect(updates.offer("ada")).toEqual({ state: "offered", current: "1.2.0", latest: "1.4.0" });
    await updates.prepare(["ada", "nimbus"]);
    expect(runs).toEqual([]);
    expect(cliUpdateOnClick(updates.offer("ada"), false)).toBe("hold");
    expect(await updates.start("ada", false)).toEqual({ ok: false, status: 409, error: "this tool is not offered an update" });
    expect(runs).toEqual([]);
    expect(await updates.start("ada", true)).toEqual({ ok: true, version: "1.4.0" });
    expect(runs).toEqual([adaPlan]);
    expect(updates.offer("nimbus").state).toBe("hidden");
    expect(await updates.start("nimbus", true)).toMatchObject({ ok: false });
    expect(runs).toEqual([adaPlan]);
  });

  it("leaves engines Sagax already updates on their existing path", async () => {
    const run = vi.fn(async () => ({ version: "9.9.9" }));
    const { updates } = service({
      byId: {
        claude: facts({ driverKind: "claudeAgent", managedBySagax: true, pkg: "claude-code" }),
        pinned: facts({ pinned: true, managedBySagax: true }),
        app: facts({ selfInstalled: false, managedBySagax: true, pkg: "app-copy" }),
        noticed: facts({ managedBySagax: true }),
      },
      plan: () => adaPlan,
      run,
    });
    for (const id of ["claude", "pinned", "app", "noticed"]) {
      expect(updates.offer(id).state).toBe("hidden");
      expect(await updates.start(id, true)).toMatchObject({ ok: false, status: 409 });
    }
    expect(run).not.toHaveBeenCalled();
    expect(cliUpdateOnClick({ state: "hidden" }, true)).toBe("hold");
  });

  it("does not run an update that cannot be declared, and never returns a secret from a failure", async () => {
    const run = vi.fn(async () => {
      throw new Error(`npm said ${SECRET}`);
    });
    const { updates } = service({
      byId: { ada: facts(), quiet: facts({ latest: null, pkg: "quiet-tool" }) },
      plan: (id) => (id === "ada" ? adaPlan : null),
      run,
    });
    expect(updates.offer("quiet").state).toBe("hidden");
    expect(await updates.start("quiet", true)).toMatchObject({ ok: false });
    const failed = await updates.start("ada", true);
    expect(failed).toEqual({ ok: false, status: 500, error: "the update did not finish" });
    expect(JSON.stringify(failed)).not.toContain(SECRET);
    expect(run).toHaveBeenCalledTimes(1);
    expect(await updates.start("ada", false)).toMatchObject({ ok: false });
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("npm plan for a copy the person installed", () => {
  it("plans one npm update and refuses the app prefix, Homebrew, and a package that is not a name", () => {
    const planned = npmSelfUpdatePlan({
      realPath: "/bots/ada/lib/node_modules/ada-tool/bin/ada",
      appRoot: "/bots/ada/tools",
      pkg: "ada-tool",
      writable: true,
      platform: "linux",
    });
    expect(planned).toEqual(adaPlan);
    expect(npmSelfUpdatePlan({
      realPath: "/bots/ada/tools/npm/lib/node_modules/ada-tool/bin/ada",
      appRoot: "/bots/ada/tools",
      pkg: "ada-tool",
      writable: true,
      platform: "linux",
    })).toBeNull();
    expect(npmSelfUpdatePlan({
      realPath: "/opt/homebrew/Cellar/ada-tool/1.2.0/lib/node_modules/ada-tool/bin/ada",
      appRoot: "/bots/ada/tools",
      pkg: "ada-tool",
      writable: true,
      platform: "linux",
    })).toBeNull();
    expect(npmSelfUpdatePlan({
      realPath: "/bots/ada/lib/node_modules/ada-tool/bin/ada",
      appRoot: "/bots/ada/tools",
      pkg: SECRET,
      writable: true,
      platform: "linux",
    })).toBeNull();
    expect(npmSelfUpdatePlan({
      realPath: "/bots/ada/lib/node_modules/ada-tool/bin/ada",
      appRoot: "/bots/ada/tools",
      pkg: "ada-tool",
      writable: false,
      platform: "linux",
    })).toBeNull();
  });
});
