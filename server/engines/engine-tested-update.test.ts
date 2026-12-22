// The idle pass that keeps an engine the app installed at the version this
// release was tested with, and puts the version that worked back when the new
// one does not start (#5699, D-20261115-054).
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FIRST_PASS_DELAY_MS,
  PASS_INTERVAL_MS,
  REGISTRY_BACKOFF_MS,
  REGISTRY_BACKOFF_MAX_MS,
  memoryAttempts,
  memoryRegistryBackoff,
  registryBackoffMs,
  recoverInterruptedUpdates,
  runEngineUpdatePass,
  startEngineTestedUpdates,
  triedHere,
  versionFromLine,
  versionVerdict,
  type EngineUpdateDeps,
  type EngineUpdateFailure,
  type EngineUpdateTarget,
} from "./engine-tested-update.ts";
import type { TestedEngine } from "./engine-lock.ts";
import type { PreviousCopy } from "./engine-install.ts";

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
/** npm never reached the package registry: offline, a name that does not
 * resolve, a registry that hangs or answers 5xx. Nothing about the version. */
const REGISTRY_DOWN = "npm could not install @anthropic-ai/claude-code on this server.\nnpm error code ENOTFOUND\nnpm error network request failed";

interface Script {
  /** What each probe answers, in order; the last answer repeats. */
  probes?: (string | Error)[];
  /** The error each install throws, in order (null: it works); the last repeats. */
  installErrors?: (string | null)[];
  installError?: string;
  appCopy?: boolean;
  pinned?: boolean;
  busy?: string[];
  /** Busy only once the instances are held: a turn that started a moment
   * before the hold. */
  busyAfterHold?: string[];
  settingsBusy?: boolean;
  /** The lock's answer for the driver; TESTED unless this is set. */
  tested?: TestedEngine | null;
  targets?: EngineUpdateTarget[];
  /** Keep the copy on disk before the install (setAside); false: it cannot be kept. */
  keep?: boolean;
  /** restore() of the kept copy throws. */
  restoreThrows?: boolean;
  /** What each model check answers, in order; the last repeats. Absent: no model probe. */
  models?: (ModelAnswer)[];
  /** The accounts that are the person's own; absent: every one. */
  own?: string[];
  /** The clock the pass reads; its own `Date.now` unless this is set. */
  now?: () => number;
  /** False: this pass has no registry backoff of its own, so a registry it
   * cannot reach is asked again at once (#5959 point 1). */
  backoff?: boolean;
  /** A copy an update kept aside before the app stopped (recovery). */
  leftover?: boolean;
  /** Whether the copy in place is there (recovery); true by default. */
  inPlace?: boolean;
}

type ModelAnswer = "answered" | "skipped" | Error;

function fixture(script: Script = {}) {
  const probes = script.probes ?? ["2.1.300 (Claude Code)"];
  let probeIndex = 0;
  const installErrors = script.installErrors ?? [script.installError ?? null];
  let installIndex = 0;
  const models = script.models ?? [];
  let modelIndex = 0;
  const installs: Array<{ package: string; version: string; cli: string; env: NodeJS.ProcessEnv }> = [];
  const logs: string[] = [];
  const slots: string[] = [];
  const inFlight = new Set<string>();
  const attempts = memoryAttempts();
  const backoff = memoryRegistryBackoff();
  const recorded: Array<{ version: string; from: string; status: string }> = [];
  const modelAccounts: string[] = [];
  const leftover = { restored: 0, discarded: 0 };
  const refreshed: string[] = [];
  const heldDuringInstall: string[] = [];
  /** The instances held (no turn starts, no picker offers), as each step saw them. */
  const changing = new Set<string>();
  const heldAt: Array<{ step: string; held: string[] }> = [];
  const copy = { kept: 0, restored: 0, discarded: 0 };
  const failed: Array<{ instanceIds: readonly string[]; failure: EngineUpdateFailure }> = [];
  const settled: string[][] = [];
  const deps: EngineUpdateDeps = {
    targets: () => script.targets ?? [TARGET],
    appCopy: (cli) => (script.appCopy ?? true) && cli === "claude",
    busy: (cli) => (script.busy?.includes(cli) ?? false) || (changing.size > 0 && (script.busyAfterHold?.includes(cli) ?? false)),
    // what the server hands an engine CLI: PATH, and no workspace credentials
    env: () => ({ PATH: "/app/bin", NO_COLOR: "1" }),
    install: async (engine, version, cli, env) => {
      installs.push({ package: engine.package ?? "", version, cli, env });
      heldDuringInstall.push([...inFlight].join(","));
      heldAt.push({ step: `install ${version}`, held: [...changing] });
      const error = installErrors[Math.min(installIndex, installErrors.length - 1)];
      installIndex += 1;
      if (error) throw new Error(error);
    },
    // the host's networkOrRegistryFailure, on the npm codes these tests use
    retryLater: (error) => error instanceof Error && /\bE(NOTFOUND|AI_AGAIN|TIMEDOUT)\b/.test(error.message),
    probe: async () => {
      heldAt.push({ step: "probe", held: [...changing] });
      const answer = probes[Math.min(probeIndex, probes.length - 1)]!;
      probeIndex += 1;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    hold: (instanceIds) => {
      for (const id of instanceIds) changing.add(id);
      return () => {
        for (const id of instanceIds) changing.delete(id);
      };
    },
    setAside: (): PreviousCopy | null => {
      if (!(script.keep ?? false)) return null;
      copy.kept += 1;
      return {
        version: "2.1.300",
        restore: () => {
          if (script.restoreThrows) throw new Error("EBUSY: the folder is in use");
          copy.restored += 1;
        },
        discard: () => {
          copy.discarded += 1;
        },
      };
    },
    ...(script.models ? {
      modelProbe: async (instanceId: string) => {
        modelAccounts.push(instanceId);
        heldAt.push({ step: "model", held: [...changing] });
        const answer = models[Math.min(modelIndex, models.length - 1)]!;
        modelIndex += 1;
        if (answer instanceof Error) throw answer;
        return answer;
      },
    } : {}),
    failed: (instanceIds, failure) => {
      failed.push({ instanceIds, failure });
    },
    ...(script.own ? { ownAccount: (instanceId: string) => script.own!.includes(instanceId) } : {}),
    ...(script.leftover !== undefined ? {
      kept: (): PreviousCopy | null => (script.leftover && leftover.restored + leftover.discarded === 0 ? {
        version: "2.1.300",
        restore: () => {
          heldAt.push({ step: "restore leftover", held: [...changing] });
          leftover.restored += 1;
        },
        discard: () => {
          leftover.discarded += 1;
        },
      } : null),
      command: () => ((script.inPlace ?? true) || leftover.restored > 0 ? "/app/claude" : null),
      engines: () => [TESTED],
    } : {}),
    settled: (instanceIds) => {
      settled.push([...instanceIds]);
    },
    pinned: () => script.pinned ?? false,
    // the pass keeps one backoff across its own passes; a fixture gives it the
    // same one, so several passes here read one streak of failures
    ...(script.backoff === false ? {} : { registryBackoff: backoff }),
    ...(script.now ? { now: script.now } : {}),
    settingsBusy: () => script.settingsBusy ?? false,
    tested: () => (script.tested === undefined ? TESTED : script.tested),
    find: (bin) => [`/app/${bin}`],
    inFlight,
    attempts: {
      last: (engine) => attempts.last(engine),
      record: (engine, attempt) => {
        recorded.push({ version: attempt.version, from: attempt.from, status: attempt.status });
        attempts.record(engine, attempt);
      },
    },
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
  return { deps, installs, logs, slots, inFlight, attempts, backoff, recorded, modelAccounts, leftover, refreshed, heldDuringInstall, changing, heldAt, copy, failed, settled };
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
  it("does not apply the pi package lock to OMP", async () => {
    const f = fixture({ targets: [{ instanceId: "omp", driverKind: "piAgent", cli: "omp" }] });
    f.deps.appCopy = () => true;
    f.deps.tested = () => { throw new Error("pi lock requested for OMP"); };
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
  });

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
    expect(said).toContain("2.1.318 is installed, but it does not start");
    expect(said).toContain("Putting 2.1.300 back");
    expect(said).toContain("back on 2.1.300, which starts");
    expect(f.refreshed).toEqual(["claude-acme"]);
    expect(f.failed).toEqual([]);
  });

  it("says so when the version put back does not start either", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", BROKEN, BROKEN] });
    const reports = await runEngineUpdatePass(f.deps);
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300"]);
    expect(reports[0]!.status).toBe("restore-failed");
    expect(reports[0]!.error).toContain("Cannot find module");
    expect(f.logs.join("\n")).toContain("Putting 2.1.300 back failed too");
    // said once, on the rows of the instances that run this executable, as
    // facts the row words in the reader's language
    expect(f.failed).toHaveLength(1);
    expect(f.failed[0]!.instanceIds).toEqual(["claude-acme"]);
    expect(f.failed[0]!.failure).toMatchObject({ from: "2.1.300", to: "2.1.318", failure: "notStarting" });
    expect(f.failed[0]!.failure.detail).toContain("Cannot find module");
  });

  it("changes nothing when npm cannot install, and says why", async () => {
    const f = fixture({ installError: "npm could not install @anthropic-ai/claude-code on this server" });
    const reports = await runEngineUpdatePass(f.deps);
    expect(reports[0]!.status).toBe("install-failed");
    expect(reports[0]!.error).toContain("npm could not install");
    expect(f.logs.join("\n")).toContain("Nothing changed; the tested version 2.1.318 will be tried again with the next release.");
    // the old version was read once and npm was asked once; npm may have
    // replaced files before it failed, so the copy is checked once, and it
    // starts: nothing is put back
    expect(f.slots.filter((label) => label.includes("version"))).toHaveLength(1);
    expect(f.slots.filter((label) => label.includes("update"))).toHaveLength(1);
    expect(f.slots.filter((label) => label === "engine check")).toHaveLength(1);
    expect(f.installs).toHaveLength(1);
    expect(f.refreshed).toEqual(["claude-acme"]);
  });

  it("puts the version that ran back when a failed install already replaced the files", async () => {
    // npm wrote the new copy, then failed (a post-install step, a dropped
    // platform package): the copy does not start any more
    const f = fixture({ installErrors: ["npm could not install @anthropic-ai/claude-code on this server", null], probes: ["2.1.300 (Claude Code)", BROKEN, "2.1.300 (Claude Code)"] });
    const reports = await runEngineUpdatePass(f.deps);
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300"]);
    expect(reports[0]!.status).toBe("install-failed");
    expect(f.logs.join("\n")).toContain("back on 2.1.300, which starts");
  });

  it("puts the kept copy back without asking npm again (D-20261115-054)", async () => {
    const f = fixture({ keep: true, probes: ["2.1.300 (Claude Code)", BROKEN, "2.1.300 (Claude Code)"] });
    const reports = await runEngineUpdatePass(f.deps);
    expect(reports[0]!.status).toBe("restored");
    // npm was asked for the tested version only; the way back was the copy on disk
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318"]);
    expect(f.copy).toEqual({ kept: 1, restored: 1, discarded: 0 });
  });

  it("puts the kept copy back after a failed install, whatever npm left", async () => {
    const f = fixture({ keep: true, installError: "npm could not install @anthropic-ai/claude-code on this server", probes: ["2.1.300 (Claude Code)"] });
    const reports = await runEngineUpdatePass(f.deps);
    expect(reports[0]!.status).toBe("install-failed");
    expect(f.installs).toHaveLength(1);
    expect(f.copy).toEqual({ kept: 1, restored: 1, discarded: 0 });
  });

  it("lets the kept copy go once the new one is proved", async () => {
    const f = fixture({ keep: true, probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"] });
    expect((await runEngineUpdatePass(f.deps))[0]!.status).toBe("updated");
    expect(f.copy).toEqual({ kept: 1, restored: 0, discarded: 1 });
    expect(f.settled).toEqual([["claude-acme"]]);
  });

  it("reinstalls the version that ran when the kept copy cannot be put back", async () => {
    const f = fixture({ keep: true, restoreThrows: true, probes: ["2.1.300 (Claude Code)", BROKEN, "2.1.300 (Claude Code)"] });
    expect((await runEngineUpdatePass(f.deps))[0]!.status).toBe("restored");
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300"]);
  });

  it("waits while a turn is running on that executable", async () => {
    const f = fixture({ busy: ["claude"] });
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
    expect(f.installs).toEqual([]);
  });

  it("holds every instance on the executable for the whole install, check and rollback", async () => {
    // two accounts of one provider run one executable; a third engine is not held
    const f = fixture({
      targets: [TARGET, { instanceId: "claude-other", driverKind: "claudeAgent", cli: "claude" }, { instanceId: "codex", driverKind: "codex", cli: "codex" }],
      keep: false,
      probes: ["2.1.300 (Claude Code)", BROKEN, "2.1.300 (Claude Code)"],
      models: ["skipped"],
    });
    await runEngineUpdatePass(f.deps);
    const during = f.heldAt.slice(1);
    expect(during.map((step) => step.step)).toEqual(["model", "install 2.1.318", "probe", "install 2.1.300", "probe"]);
    for (const step of during) expect(step.held.sort(), step.step).toEqual(["claude-acme", "claude-other"]);
    // the first version read happens before anything is held, and all is released after
    expect(f.heldAt[0]).toEqual({ step: "probe", held: [] });
    expect(f.changing.size).toBe(0);
  });

  it("lets go and waits when a turn started just before the hold", async () => {
    const f = fixture({ busyAfterHold: ["claude"] });
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
    expect(f.installs).toEqual([]);
    expect(f.changing.size).toBe(0);
    // not an attempt: the next pass tries again
    expect(f.recorded).toEqual([]);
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
      expect(f.recorded).toEqual([]);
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
    // The next pass, an hour later: the same engine, the same tested
    // version, already tried. A new release moves the tested version and is
    // tried again on its own.
    const again = await runEngineUpdatePass(f.deps);
    expect(again).toEqual([]);
    expect(f.installs).toHaveLength(2);
    expect(f.recorded).toEqual([{ version: "2.1.318", from: "2.1.300", status: "restored" }]);
    expect(triedHere(f.attempts.last(TESTED), "2.1.318")).toBe(true);
    expect(triedHere(f.attempts.last(TESTED), "2.1.330")).toBe(false);
  });

  it("asks npm again once the registry answers, and not before (review 3, point 2; #5959 point 1)", async () => {
    // a wake before the Wi-Fi is back: the registry cannot be reached
    let clock = 0;
    const f = fixture({
      now: () => clock,
      models: ["answered"],
      installErrors: [REGISTRY_DOWN, REGISTRY_DOWN, null],
      probes: [
        "2.1.300 (Claude Code)", "2.1.300 (Claude Code)",
        "2.1.300 (Claude Code)", "2.1.300 (Claude Code)",
        "2.1.300 (Claude Code)", "2.1.318 (Claude Code)",
      ],
    });
    const first = await runEngineUpdatePass(f.deps);
    expect(first.map((report) => [report.status, report.retry])).toEqual([["install-failed", true]]);
    // not kept as tried: the tested version is asked for again
    expect(f.recorded).toEqual([]);
    expect(triedHere(f.attempts.last(TESTED), "2.1.318")).toBe(false);
    expect(f.logs.join("\n")).toContain("will be tried again when the package registry answers");
    expect(f.logs.join("\n")).toContain("the package registry did not answer; it is asked again in 6 hours");
    // the next pass, half an hour later, leaves the engine entirely alone: no
    // version probe, no model call on the person's own account, no hold on its
    // instances, and npm is not asked at all
    const spent = [f.slots.length, f.installs.length, f.modelAccounts.length];
    expect(spent).toEqual([4, 1, 1]);
    clock = 30 * 60_000;
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
    expect([f.slots.length, f.installs.length, f.modelAccounts.length]).toEqual(spent);
    expect(f.changing.size).toBe(0);
    // six hours in, the wait is over: npm is asked again, and cannot answer
    // again, which doubles the wait
    clock = REGISTRY_BACKOFF_MS;
    expect((await runEngineUpdatePass(f.deps)).map((report) => report.retry)).toEqual([true]);
    expect(f.installs).toHaveLength(2);
    expect(f.logs.join("\n")).toContain("it is asked again in 12 hours");
    // the passes inside the doubled wait leave it alone as well
    clock = REGISTRY_BACKOFF_MS + 90 * 60_000;
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
    expect(f.installs).toHaveLength(2);
    // eighteen hours in, the network is back: the tested version is installed
    clock = 3 * REGISTRY_BACKOFF_MS;
    const done = await runEngineUpdatePass(f.deps);
    expect(done.map((report) => report.status)).toEqual(["updated"]);
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.318", "2.1.318"]);
    // an engine answered: the streak is over, and the next failure is waited
    // out for the plain window again
    expect(f.backoff.wait(TESTED, 3 * REGISTRY_BACKOFF_MS)).toBe(0);
  });

  it("doubles the wait with each failure, to the cap (#5959 point 1)", () => {
    expect(registryBackoffMs(0)).toBe(0);
    expect(registryBackoffMs(1)).toBe(REGISTRY_BACKOFF_MS);
    expect(registryBackoffMs(2)).toBe(2 * REGISTRY_BACKOFF_MS);
    expect(registryBackoffMs(3)).toBe(4 * REGISTRY_BACKOFF_MS);
    // a day of waiting is as long as this gets, however long the registry
    // stays unreachable: a day is also the most a person waits for a version
    // this release was tested with
    expect(registryBackoffMs(4)).toBe(REGISTRY_BACKOFF_MAX_MS);
    expect(registryBackoffMs(5)).toBe(REGISTRY_BACKOFF_MAX_MS);
    expect(registryBackoffMs(40)).toBe(REGISTRY_BACKOFF_MAX_MS);
  });

  it("ends the wait when the rollback is what reached the registry (#5959 point 1)", async () => {
    // The registry did not answer for the tested version, and the copy kept on
    // disk could not be put back, so npm was asked for the old version and
    // answered: the registry is up, and nothing is waited out.
    const clock = 0;
    const f = fixture({
      now: () => clock,
      keep: true,
      restoreThrows: true,
      installErrors: [REGISTRY_DOWN, null],
      probes: ["2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.318 (Claude Code)"],
    });
    expect((await runEngineUpdatePass(f.deps)).map((report) => [report.status, report.retry]))
      .toEqual([["install-failed", true]]);
    // the tested version, then the old one back through npm, which answered
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300"]);
    expect(f.logs.join("\n")).toContain("back on 2.1.300, which starts");
    // the version is still not kept as tried, and the pass that follows the
    // failure asks npm again at once: any npm that answered ends the wait,
    // even one that only put the previous copy back
    expect(f.recorded).toEqual([]);
    expect(f.backoff.wait(TESTED, clock)).toBe(0);
    expect(f.logs.join("\n")).not.toContain("the package registry did not answer");
    expect((await runEngineUpdatePass(f.deps)).map((report) => report.status)).toEqual(["updated"]);
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300", "2.1.318"]);
  });

  it("still waits when the rollback never reached the registry either", async () => {
    // npm could not answer for the tested version and could not answer for the
    // old one either: nothing proves the registry is up, so the engine is
    // waited out as before.
    const clock = 0;
    const f = fixture({
      now: () => clock,
      keep: true,
      restoreThrows: true,
      installErrors: [REGISTRY_DOWN, REGISTRY_DOWN],
      probes: ["2.1.300 (Claude Code)", BROKEN],
    });
    expect((await runEngineUpdatePass(f.deps)).map((report) => [report.status, report.retry]))
      .toEqual([["restore-failed", true]]);
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300"]);
    expect(f.backoff.wait(TESTED, clock)).toBe(REGISTRY_BACKOFF_MS);
  });

  it("ends the wait when the rollback npm answered and refused", async () => {
    // The registry was back up in time for the way back: it answered and said
    // it does not have the old version either. An answer is an answer, and the
    // next pass may ask it again.
    const clock = 0;
    const f = fixture({
      now: () => clock,
      keep: true,
      restoreThrows: true,
      installErrors: [REGISTRY_DOWN, "npm could not install @anthropic-ai/claude-code on this server.\nnpm error code ETARGET\nnpm error notarget No matching version found"],
      probes: ["2.1.300 (Claude Code)", "2.1.300 (Claude Code)"],
    });
    expect((await runEngineUpdatePass(f.deps)).map((report) => [report.status, report.retry]))
      .toEqual([["install-failed", true]]);
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300"]);
    expect(f.backoff.wait(TESTED, clock)).toBe(0);
  });

  it("lets a pass with no backoff of its own ask again at once", async () => {
    // the bare pass the host tests run: nothing remembers the failure
    const f = fixture({
      backoff: false,
      installErrors: [REGISTRY_DOWN, null],
      probes: ["2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.318 (Claude Code)"],
    });
    expect((await runEngineUpdatePass(f.deps)).map((report) => report.retry)).toEqual([true]);
    expect((await runEngineUpdatePass(f.deps)).map((report) => report.status)).toEqual(["updated"]);
    expect(f.installs).toHaveLength(2);
  });

  it("keeps a version npm does not have as tried", async () => {
    const f = fixture({ installError: "npm could not install @anthropic-ai/claude-code on this server.\nnpm error code ETARGET\nnpm error notarget No matching version found" });
    expect((await runEngineUpdatePass(f.deps))[0]!.retry).toBeUndefined();
    expect(f.recorded).toEqual([{ version: "2.1.318", from: "2.1.300", status: "install-failed" }]);
    expect(await runEngineUpdatePass(f.deps)).toEqual([]);
    expect(f.installs).toHaveLength(1);
  });

  it("tries again once the lock names another version", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", BROKEN, "2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.330 (Claude Code)"] });
    await runEngineUpdatePass(f.deps);
    const next = { ...TESTED, version: "2.1.330" };
    const reports = await runEngineUpdatePass({ ...f.deps, tested: () => next });
    expect(reports.map((report) => [report.to, report.status])).toEqual([["2.1.330", "updated"]]);
    // an update that took is not a reason to stop: the next lock moves it again
    expect(triedHere(f.attempts.last(TESTED), "2.1.330")).toBe(false);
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

  it("puts the version that ran back when a model answered through it and no longer answers", async () => {
    const f = fixture({
      probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)", "2.1.300 (Claude Code)"],
      models: ["answered", new Error("Claude Code exited with code 1: unknown option --tools")],
    });
    const reports = await runEngineUpdatePass(f.deps);
    expect(reports[0]!.status).toBe("restored");
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318", "2.1.300"]);
    expect(f.logs.join("\n")).toContain("it starts, but no model answers through it: Claude Code exited with code 1");
  });

  it("keeps the new copy when a model answers through it", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"], models: ["answered", "answered"] });
    expect((await runEngineUpdatePass(f.deps))[0]!.status).toBe("updated");
    expect(f.slots).toEqual(["engine claude version", "engine claude model check", "engine claude update", "engine check", "engine claude model check"]);
  });

  it("judges by --version alone when no model answered before (no sign-in, a limit)", async () => {
    for (const before of ["skipped", new Error("You have reached your usage limit.")] as ModelAnswer[]) {
      const f = fixture({ probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"], models: [before, new Error("never asked")] });
      expect((await runEngineUpdatePass(f.deps))[0]!.status).toBe("updated");
      expect(f.slots.filter((label) => label.includes("model"))).toHaveLength(1);
    }
  });

  it("holds an engine process slot for its probes and its installs", async () => {
    const f = fixture({ probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"] });
    await runEngineUpdatePass(f.deps);
    expect(f.slots).toEqual(["engine claude version", "engine claude update", "engine check"]);
  });
});

describe("a model answer after the update (review 2, point 5)", () => {
  it("asks once more before putting the version that ran back", async () => {
    // one answer that went wrong is not a verdict on the new copy
    const f = fixture({
      probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"],
      models: ["answered", new Error("Claude Code exited with code 1: socket closed"), "answered"],
    });
    expect((await runEngineUpdatePass(f.deps))[0]!.status).toBe("updated");
    expect(f.slots.filter((label) => label.includes("model"))).toHaveLength(3);
    expect(f.installs.map((install) => install.version)).toEqual(["2.1.318"]);
  });

  it("keeps the new copy when the model check says nothing either way (a limit, a sign-in, the network)", async () => {
    // the host's probe calls those "skipped" (notTheEnginesFault), as before the update
    const f = fixture({ probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"], models: ["answered", "skipped"] });
    expect((await runEngineUpdatePass(f.deps))[0]!.status).toBe("updated");
    expect(f.installs).toHaveLength(1);
  });
});

describe("the account the model probe spends (review 2, point 10)", () => {
  const company: EngineUpdateTarget = { instanceId: "company-acme-claude", driverKind: "claudeAgent", cli: "claude" };

  it("goes through the person's own account even when the organization's comes first", async () => {
    const f = fixture({
      targets: [company, TARGET],
      own: ["claude-acme"],
      probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"],
      models: ["answered", "answered"],
    });
    expect((await runEngineUpdatePass(f.deps))[0]!.status).toBe("updated");
    expect(f.modelAccounts).toEqual(["claude-acme", "claude-acme"]);
  });

  it("makes no model call when no account on the executable is the person's own", async () => {
    const f = fixture({ targets: [company], own: [], probes: ["2.1.300 (Claude Code)", "2.1.318 (Claude Code)"], models: ["answered"] });
    expect((await runEngineUpdatePass(f.deps))[0]!.status).toBe("updated");
    expect(f.modelAccounts).toEqual([]);
  });
});

describe("an update the app was stopped in the middle of (review 2, point 1)", () => {
  it("puts the kept copy back when the copy in place is missing", async () => {
    const f = fixture({ leftover: true, inPlace: false });
    expect(await recoverInterruptedUpdates(f.deps)).toEqual(["claude"]);
    expect(f.leftover).toEqual({ restored: 1, discarded: 0 });
    expect(f.logs.join("\n")).toContain("was missing; the copy kept aside (2.1.300) is back in place and starts");
    expect(f.refreshed).toEqual(["claude-acme"]);
    expect(f.installs).toEqual([]);
  });

  it("puts the kept copy back when the copy in place does not start", async () => {
    const f = fixture({ leftover: true, probes: [BROKEN, "2.1.300 (Claude Code)"] });
    expect(await recoverInterruptedUpdates(f.deps)).toEqual(["claude"]);
    expect(f.leftover).toEqual({ restored: 1, discarded: 0 });
    expect(f.logs.join("\n")).toContain("did not start; the copy kept aside (2.1.300) is back in place and starts");
  });

  it("lets the kept copy go when the copy in place starts", async () => {
    const f = fixture({ leftover: true, probes: ["2.1.318 (Claude Code)"] });
    expect(await recoverInterruptedUpdates(f.deps)).toEqual(["claude"]);
    expect(f.leftover).toEqual({ restored: 0, discarded: 1 });
  });

  it("leaves a copy Settings or the page's Update is writing alone", async () => {
    const settings = fixture({ leftover: true, inPlace: false, settingsBusy: true });
    expect(await recoverInterruptedUpdates(settings.deps)).toEqual([]);
    const updating = fixture({ leftover: true, inPlace: false });
    updating.inFlight.add("claude");
    expect(await recoverInterruptedUpdates(updating.deps)).toEqual([]);
    expect(updating.leftover).toEqual({ restored: 0, discarded: 0 });
  });

  it("takes the executable and holds every instance of the engine for the whole recovery (review 3, point 5)", async () => {
    const other: EngineUpdateTarget = { instanceId: "claude-other", driverKind: "claudeAgent", cli: "claude" };
    const f = fixture({ leftover: true, probes: [BROKEN, "2.1.300 (Claude Code)"], targets: [TARGET, other] });
    // Settings' Install as server/routes/instances.ts runs it: refused while
    // the executable is in flight
    const settingsInstall: number[] = [];
    const probe = f.deps.probe;
    f.deps.probe = async (path, env) => {
      settingsInstall.push(f.inFlight.has("claude") ? 409 : 200);
      return await probe(path, env);
    };
    expect(await recoverInterruptedUpdates(f.deps)).toEqual(["claude"]);
    expect(settingsInstall).toEqual([409, 409]);
    expect(f.heldAt.map((step) => step.step)).toEqual(["probe", "restore leftover", "probe"]);
    for (const step of f.heldAt) expect(step.held.sort(), step.step).toEqual(["claude-acme", "claude-other"]);
    expect(f.inFlight.size).toBe(0);
    expect(f.changing.size).toBe(0);
  });

  it("checks Settings again before putting the kept copy back (review 3, point 5)", async () => {
    const script: Script = { leftover: true, probes: [BROKEN] };
    const f = fixture(script);
    const probe = f.deps.probe;
    // Settings starts changing the engines while the copy in place is probed
    f.deps.probe = async (path, env) => {
      script.settingsBusy = true;
      return await probe(path, env);
    };
    expect(await recoverInterruptedUpdates(f.deps)).toEqual([]);
    expect(f.leftover).toEqual({ restored: 0, discarded: 0 });
    expect(f.logs.join("\n")).toContain("Settings is changing the engines");
    expect(f.inFlight.size).toBe(0);
    expect(f.changing.size).toBe(0);
    // Settings is done: the next recovery puts it back
    script.settingsBusy = false;
    f.deps.probe = probe;
    expect(await recoverInterruptedUpdates(f.deps)).toEqual(["claude"]);
    expect(f.leftover.restored).toBe(1);
  });

  it("is settled at the start of every pass, before the version is read", async () => {
    const f = fixture({ leftover: true, inPlace: false, probes: ["2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.318 (Claude Code)"] });
    const reports = await runEngineUpdatePass(f.deps);
    expect(f.leftover.restored).toBe(1);
    expect(f.slots.slice(0, 2)).toEqual(["engine claude check", "engine claude version"]);
    expect(reports.map((report) => report.status)).toEqual(["updated"]);
  });

  it("is settled at boot, without waiting for the first pass", async () => {
    vi.useFakeTimers();
    const f = fixture({ leftover: true, inPlace: false });
    const service = startEngineTestedUpdates({ ...f.deps, random: () => 0 });
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(f.leftover.restored).toBe(1);
      expect(f.installs).toEqual([]);
    } finally {
      service.stop();
      vi.useRealTimers();
    }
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

  // #5959 point 1: an hourly pass that cannot reach the package
  // registry costs a model probe and holds the engine's instances for as long
  // as npm takes to time out. The service keeps one wait across its own passes,
  // so a registry that stays unreachable is asked again hours later, and less
  // and less often.
  it("waits a registry out across its own passes, and doubles the wait", async () => {
    vi.useFakeTimers();
    const f = fixture({
      installErrors: [REGISTRY_DOWN, REGISTRY_DOWN, null],
      probes: ["2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.318 (Claude Code)"],
    });
    const service = startEngineTestedUpdates({ ...f.deps, random: () => 0 });
    try {
      await vi.advanceTimersByTimeAsync(FIRST_PASS_DELAY_MS);
      expect(f.installs).toHaveLength(1);
      expect(f.backoff.wait(TESTED, Date.now())).toBe(REGISTRY_BACKOFF_MS);
      // the hourly passes inside the window ask npm no more: the engine is
      // never held, probed or spent
      for (let hour = 1; hour <= 5; hour += 1) {
        await vi.advanceTimersByTimeAsync(PASS_INTERVAL_MS);
        expect(f.installs, `the pass an hour into wait ${hour}`).toHaveLength(1);
      }
      // the window is over: asked again, and it cannot answer again
      await vi.advanceTimersByTimeAsync(PASS_INTERVAL_MS);
      expect(f.installs).toHaveLength(2);
      expect(f.backoff.wait(TESTED, Date.now())).toBe(2 * REGISTRY_BACKOFF_MS);
    } finally {
      service.stop();
      vi.useRealTimers();
    }
  });

  // the shape the host really starts it with: no backoff handed in, so the
  // service's own memory is the only thing that can hold the registry out
  it("remembers a registry failure across its passes when given no backoff", async () => {
    vi.useFakeTimers();
    const f = fixture({
      backoff: false,
      installErrors: [REGISTRY_DOWN, null],
      probes: ["2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.300 (Claude Code)", "2.1.318 (Claude Code)"],
    });
    const service = startEngineTestedUpdates({ ...f.deps, random: () => 0 });
    try {
      await vi.advanceTimersByTimeAsync(FIRST_PASS_DELAY_MS);
      expect(f.installs).toHaveLength(1);
      // the hourly passes inside the window ask npm no more
      for (let hour = 1; hour <= 5; hour += 1) {
        await vi.advanceTimersByTimeAsync(PASS_INTERVAL_MS);
        expect(f.installs, `the pass an hour into wait ${hour}`).toHaveLength(1);
      }
      // the window is over: asked again, and this time it answers
      await vi.advanceTimersByTimeAsync(PASS_INTERVAL_MS);
      expect(f.installs).toHaveLength(2);
    } finally {
      service.stop();
      vi.useRealTimers();
    }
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
