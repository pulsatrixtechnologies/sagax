// The idle pass that keeps an engine the app installed at the version this
// release was tested with, and puts the version that worked back when the new
// one does not start (#5699, D-20261115-054).
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FIRST_PASS_DELAY_MS,
  PASS_INTERVAL_MS,
  runEngineUpdatePass,
  startEngineTestedUpdates,
  updateAttemptKey,
  versionFromLine,
  versionVerdict,
  type EngineUpdateDeps,
  type EngineUpdateTarget,
} from "./engine-tested-update.ts";
import type { TestedEngine } from "./engine-lock.ts";

const TESTED: TestedEngine = {
  id: "claude",
  name: "Claude Code",
  drivers: ["claudeAgent"],
  kind: "npm",
  package: "@anthropic-ai/claude-code",
  version: "2.1.318",
  bin: "claude",
  redistributable: false,
};
const TARGET: EngineUpdateTarget = { instanceId: "claude-acme", driverKind: "claudeAgent", cli: "claude" };
const BROKEN = new Error("Error: Cannot find module '@anthropic-ai/claude-code'; at Object.<anonymous>");

interface Script {
  /** What each probe answers, in order; the last answer repeats. */
  probes?: (string | Error)[];
  installError?: string;
  appCopy?: boolean;
  pinned?: boolean;
  busy?: string[];
  settingsBusy?: boolean;
  /** The lock's answer for the driver; TESTED unless this is set. */
  tested?: TestedEngine | null;
  targets?: EngineUpdateTarget[];
}

function fixture(script: Script = {}) {
  const probes = script.probes ?? ["2.1.300 (Claude Code)"];
  let probeIndex = 0;
  const installs: Array<{ package: string; version: string; cli: string; env: NodeJS.ProcessEnv }> = [];
  const logs: string[] = [];
  const slots: string[] = [];
  const inFlight = new Set<string>();
  const tried = new Set<string>();
  const refreshed: string[] = [];
  const heldDuringInstall: string[] = [];
  const deps: EngineUpdateDeps = {
    targets: () => script.targets ?? [TARGET],
    appCopy: (cli) => (script.appCopy ?? true) && cli === "claude",
    busy: (cli) => script.busy?.includes(cli) ?? false,
    // what the server hands an engine CLI: PATH, and no workspace credentials
    env: () => ({ PATH: "/app/bin", NO_COLOR: "1" }),
    install: async (engine, version, cli, env) => {
      installs.push({ package: engine.package ?? "", version, cli, env });
      heldDuringInstall.push([...inFlight].join(","));
      if (script.installError) throw new Error(script.installError);
    },
    probe: async () => {
      const answer = probes[Math.min(probeIndex, probes.length - 1)]!;
      probeIndex += 1;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    pinned: () => script.pinned ?? false,
    settingsBusy: () => script.settingsBusy ?? false,
    tested: () => (script.tested === undefined ? TESTED : script.tested),
    find: (bin) => [`/app/${bin}`],
    inFlight,
    tried,
    afterUpdate: (target) => {
      refreshed.push(target.instanceId);
    },
    slot: async <T,>(label: string, run: () => Promise<T>) => {
      slots.push(label);
      return await run();
    },
    log: (line) => {
      logs.push(line);
    },
  };
  return { deps, installs, logs, slots, inFlight, tried, refreshed, heldDuringInstall };
}

describe("the version inside a --version line", () => {
  it("finds it whatever the CLI printed around it", () => {
    expect(versionFromLine("2.1.318 (Claude Code)")).toBe("2.1.318");
    expect(versionFromLine("  claude/2.1.318 linux-x64 node-24.3.0 \n")).toBe("2.1.318");
    expect(versionFromLine("1.10.0")).toBe("1.10.0");
    expect(versionFromLine("2026.10.01-e373342")).toBe("2026.10.01-e373342");
    expect(versionFromLine("the quickest way to get started is to run:")).toBeNull();
    expect(versionFromLine("")).toBeNull();
  });
});

describe("what to do against the tested version", () => {
  it("moves an engine up, never down", () => {
    expect(versionVerdict("2.1.300", "2.1.318")).toBe("update");
    expect(versionVerdict("1.9.0", "1.10.0")).toBe("update");
    expect(versionVerdict("2.1.318", "2.1.318")).toBe("current");
    expect(versionVerdict("3.0.0", "2.1.318")).toBe("newer");
    // a person ahead of this release keeps what she has
    expect(versionVerdict("2.2.0", "2.1.318")).toBe("newer");
  });

  it("decides nothing when a side is not a version", () => {
    expect(versionVerdict(null, "2.1.318")).toBe("unknown");
    expect(versionVerdict(undefined, "2.1.318")).toBe("unknown");
    expect(versionVerdict("nightly", "2.1.318")).toBe("unknown");
    expect(versionVerdict("2.1.318", "unknown")).toBe("unknown");
  });
});

describe("an idle pass", () => {
  it("brings the copy the app installed up to the tested version and proves it starts", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"] });
    const reports = await runEngineUpdatePass(f.deps);
    expect(f.installs).toEqual([{ package: "@anthropic-ai/claude-code", version: "2.1.318", cli: "claude", env: { PATH: "/app/bin", NO_COLOR: "1" } }]);
    expect(reports).toEqual([{ instanceId: "claude-acme", engine: "claude", cli: "claude", from: "2.1.300", to: "2.1.318", status: "updated" }]);
    expect(f.logs.join("\n")).toContain("2.1.300 is older than the version this release was tested with (2.1.318)");
    expect(f.logs.join("\n")).toContain("now on 2.1.318");
    // Settings showed the old version a minute ago: the copy on disk changed.
    expect(f.refreshed).toEqual(["claude-acme"]);
  });

  it("puts the version that started back when the new copy does not start", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", BROKEN, "2.1.300 (Claude Code)"] });
    const reports = await runEngineUpdatePass(f.deps);
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300"]);
    expect(reports[0]!.status).toBe("restored");
    const said = f.logs.join("\n");
    expect(said).toContain("2.1.318 does not start");
    expect(said).toContain("putting 2.1.300 back");
    expect(said).toContain("back on 2.1.300, which starts");
    expect(f.refreshed).toEqual(["claude-acme"]);
  });

  it("says so when the version put back does not start either", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", BROKEN, BROKEN] });
    const reports = await runEngineUpdatePass(f.deps);
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300"]);
    expect(reports[0]!.status).toBe("restore-failed");
    expect(reports[0]!.error).toContain("Cannot find module");
    expect(f.logs.join("\n")).toContain("does not start either");
  });

  it("changes nothing when npm cannot install, and says why", async () => {
    const f = fixture({ installError: "npm could not install @anthropic-ai/claude-code on this server" });
    const reports = await runEngineUpdatePass(f.deps);
    expect(reports[0]!.status).toBe("install-failed");
    expect(reports[0]!.error).toContain("npm could not install");
    expect(f.logs.join("\n")).toContain("Nothing changed.");
    // the old version was read once and npm was asked once; the copy was never
    // replaced, so it is not probed a second time
    expect(f.slots.filter((label) => label.includes("version"))).toHaveLength(1);
    expect(f.slots.filter((label) => label.includes("update"))).toHaveLength(1);
    expect(f.slots.filter((label) => label === "engine check")).toHaveLength(0);
    expect(f.refreshed).toEqual(["claude-acme"]);
  });

  it("waits while a turn is running on that executable", async () => {
    const f = fixture({ busy: ["claude"] });
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
    expect(f.installs).toEqual([]);
  });

  it("waits while Settings is changing the engines", async () => {
    const f = fixture({ settingsBusy: true, probes: ["2.1.300 (Claude Code)"] });
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
    expect(f.installs).toEqual([]);
    expect(f.slots).toEqual([]);
  });

  it("leaves an engine the image owns at the version the image carries", async () => {
    // engine_pinned: the page's Update refuses these, and so does this pass.
    const f = fixture({ pinned: true });
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
    expect(f.installs).toEqual([]);
  });

  it("leaves a copy that is not the app's alone", async () => {
    // a configured path, a wrapper, another machine's copy
    const f = fixture({ appCopy: false });
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
    expect(f.installs).toEqual([]);
  });

  it("leaves an engine the lock does not name alone", async () => {
    for (const tested of [null, { ...TESTED, kind: "native", package: null }]) {
      const f = fixture({ tested });
      expect(await runEngineUpdatePass(f.deps)).toEqual([]);
      expect(f.installs).toEqual([]);
    }
  });

  it("leaves a copy that is current, ahead, unreadable or not starting alone", async () => {
    const scripts: (string | Error)[][] = [
      ["2.1.318 (Claude Code)"],
      ["2.2.0 (Claude Code)"],
      ["the quickest way to get started is to run:"],
      [BROKEN],
    ];
    for (const probes of scripts) {
      const f = fixture({ probes });
      expect(await runEngineUpdatePass(f.deps)).toEqual([]);
      expect(f.installs).toEqual([]);
      expect(f.tried.size).toBe(0);
    }
  });

  it("decides once per install, whatever the number of accounts on it", async () => {
    const f = fixture({
      targets: [TARGET, { instanceId: "claude-other", driverKind: "claudeAgent", cli: "claude" }],
      probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"],
    });
    const reports = await runEngineUpdatePass(f.deps);
    expect(f.installs).toHaveLength(1);
    expect(reports).toHaveLength(1);
  });

  it("does not put back a version that failed to start, once an hour", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", BROKEN, "2.1.300 (Claude Code)"] });
    expect((await runEngineUpdatePass(f.deps))[0]!.status).toBe("restored");
    // The next pass, an hour later: the same executable, the same tested
    // version, already tried. A new release moves the tested version and is
    // tried again on its own.
    const again = await runEngineUpdatePass(f.deps);
    expect(again).toEqual([]);
    expect(f.installs).toHaveLength(2);
    expect(f.tried).toEqual(new Set([updateAttemptKey("/app/claude", "2.1.318")]));
  });

  it("shares one updater per executable with the page's own Update", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"] });
    await runEngineUpdatePass(f.deps);
    expect(f.heldDuringInstall).toEqual(["claude"]);
    // the pass releases what it took, whichever way the update went
    expect(f.inFlight.size).toBe(0);
    const taken = fixture({ probes: ["2.1.300 (Claude Code)"] });
    taken.inFlight.add("claude"); // the person clicked Update a moment ago
    expect(await runEngineUpdatePass(taken.deps)).toEqual([]);
    expect(taken.installs).toEqual([]);
  });

  it("holds an engine process slot for its probes and its installs", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"] });
    await runEngineUpdatePass(f.deps);
    expect(f.slots).toEqual(["engine claude version", "engine claude update", "engine check"]);
  });
});

describe("the periodic pass", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts ten minutes in, then every hour, and stops when told", async () => {
    vi.useFakeTimers();
    const f = fixture({ probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"] });
    const runs: number[] = [];
    const service = startEngineTestedUpdates({ ...f.deps, random: () => 0 });
    try {
      await vi.advanceTimersByTimeAsync(FIRST_PASS_DELAY_MS - 1);
      expect(f.installs).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      runs.push(f.installs.length);
      await vi.advanceTimersByTimeAsync(PASS_INTERVAL_MS);
      runs.push(f.installs.length);
      service.stop();
      await vi.advanceTimersByTimeAsync(PASS_INTERVAL_MS * 3);
      runs.push(f.installs.length);
    } finally {
      service.stop();
      vi.useRealTimers();
    }
    // one install on the first pass; the tested version is in place, so the
    // second pass has nothing left to do
    expect(runs).toEqual([1, 1, 1]);
  });

  it("keeps the server standing when a pass throws", async () => {
    vi.useFakeTimers();
    const logs: string[] = [];
    const service = startEngineTestedUpdates({
      targets: () => {
        throw new Error("the instance list could not be read");
      },
      appCopy: () => true,
      busy: () => false,
      env: () => ({}),
      install: async () => {},
      probe: async () => "1.0.0",
      tested: () => TESTED,
      find: (bin) => [`/app/${bin}`],
      log: (line) => {
        logs.push(line);
      },
      random: () => 0,
    });
    try {
      await vi.advanceTimersByTimeAsync(FIRST_PASS_DELAY_MS);
      expect(logs.join("\n")).toContain("the tested-version pass could not finish");
      expect(logs.join("\n")).toContain("the instance list could not be read");
    } finally {
      service.stop();
      vi.useRealTimers();
    }
  });
});
