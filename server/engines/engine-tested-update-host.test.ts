// The tested-version pass as the server wires it (server/engines/
// engine-tested-update-host.ts), on a stand-in npm: which version npm is asked
// for, the copy kept on disk and put back, an update the app was stopped in
// the middle of, what is remembered across starts, the instances held while
// npm runs, the account the model probe spends, and what the engine's row
// says when nothing could be put back (#5699, second review).
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { ProviderInstance, ProviderSnapshot } from "../contracts.ts";
import { useFakeNpmEngine } from "../testing/fake-npm-engine.ts";
import { enginesBinDir, enginesPrefix, installNpmEngine, installedNpmVersion, npmPackageDir, setAsideNpmEngine, testedUpdateAttemptsFile } from "./engine-install.ts";
import { recoverInterruptedUpdates, runEngineUpdatePass } from "./engine-tested-update.ts";
import {
  EngineUpdateNotices,
  MODEL_PROBE_PROMPT,
  busyExecutables,
  engineTestedUpdateDeps,
  notTheEnginesFault,
  probeInstanceModel,
  type EngineTestedUpdateHost,
} from "./engine-tested-update-host.ts";
import { HeldInstances } from "./instance-holds.ts";
import { probeVersion } from "./engines-self-check.ts";

const posixOnly = describe.skipIf(process.platform === "win32");

const FAKE_LOCK = { id: "fake", name: "Fake Code", drivers: ["fakeAgent"], kind: "npm", package: "fake-engine", version: "9.9.9", bin: "fakebin", redistributable: true };

/** An engine instance whose model answers, and says through which account. */
function answering(instanceId: string, calls: string[]): ProviderInstance {
  return {
    instanceId,
    snapshot: async () => ({ state: "available", authenticated: true }),
    generateText: async () => {
      calls.push(instanceId);
      return "OK";
    },
  } as unknown as ProviderInstance;
}

function host(ctx: { data: string }, overrides: Partial<EngineTestedUpdateHost> & { instances?: string[]; models?: Record<string, ProviderInstance> } = {}) {
  const changing = new HeldInstances();
  const inFlight = new Set<string>();
  const slots: Array<{ label: string; held: string[]; inFlight: string[] }> = [];
  const logs: string[] = [];
  const notices = new EngineUpdateNotices();
  const { instances = ["fake-acme", "fake-other"], models = {}, ...rest } = overrides;
  const registry = {
    entries: () => instances.map((instanceId) => ({ instanceId })),
    cliTarget: () => ({ driverKind: "fakeAgent", cli: "fakebin" }),
    forgetSnapshots: () => {},
    get: (instanceId: string) => models[instanceId] ?? null,
  } as unknown as EngineTestedUpdateHost["registry"];
  const value: EngineTestedUpdateHost = {
    registry,
    pinned: () => false,
    busySelections: () => [],
    personalAccount: () => true,
    providerConfigBusy: () => false,
    providerInstancesChanging: changing,
    updatesInFlight: inFlight,
    // the stand-in reads its script from the environment npm runs with
    env: () => ({ ...process.env }),
    slot: async (label, run) => {
      slots.push({ label, held: [...changing].sort(), inFlight: [...inFlight] });
      return await run();
    },
    notices,
    baseDir: ctx.data,
    log: (line) => {
      logs.push(line);
    },
    ...rest,
  };
  return { host: value, changing, inFlight, slots, logs, notices };
}

const appCommand = (data: string) => join(enginesBinDir(data), "fakebin");

posixOnly("the pass as the server wires it, on a stand-in npm", () => {
  const { ctx, asked, writeLock } = useFakeNpmEngine([FAKE_LOCK]);

  /** The copy the person has before the pass: 9.9.8, which starts. */
  async function seed(): Promise<void> {
    await installNpmEngine("fake-engine", { baseDir: ctx.data, version: "9.9.8", cli: "fakebin" });
    expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.8 (Fake)");
  }

  it("asks npm for the tested version, then keeps it once it starts", async () => {
    await seed();
    const h = host(ctx);
    const reports = await runEngineUpdatePass(engineTestedUpdateDeps(h.host));
    expect(asked()).toEqual(["fake-engine@9.9.8", "fake-engine@9.9.9"]);
    expect(reports.map((report) => [report.from, report.to, report.status])).toEqual([["9.9.8", "9.9.9", "updated"]]);
    expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.9 (Fake)");
    // the kept copy went once the new one started
    expect(existsSync(join(enginesPrefix(ctx.data), ".previous", "fake-engine"))).toBe(false);
  });

  it("puts the copy it kept on disk back, without asking npm for it again", async () => {
    await seed();
    process.env.FAKE_NPM_BROKEN = "9.9.9";
    const h = host(ctx);
    const reports = await runEngineUpdatePass(engineTestedUpdateDeps(h.host));
    // npm was asked for the tested version (and once more, as installNpmEngine
    // does for a copy that does not start), never for the version that ran
    expect(asked()).toEqual(["fake-engine@9.9.8", "fake-engine@9.9.9", "fake-engine@9.9.9"]);
    expect(reports[0]!.status).toBe("install-failed");
    expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.8 (Fake)");
    expect(installedNpmVersion("fake-engine", ctx.data)).toBe("9.9.8");
    expect(h.notices.has("fake-acme")).toBe(false);
  });

  it("asks npm for the version that ran, with its executable and prefix, when no copy could be kept", async () => {
    // The first wiring handed installNpmEngine the version where its options
    // go: npm got the lock's version back on every rollback, and the broken
    // copy was logged as restored.
    process.env.FAKE_NPM_NO_PACKAGE_JSON = "1";
    await seed();
    process.env.FAKE_NPM_BROKEN = "9.9.9";
    const h = host(ctx);
    const reports = await runEngineUpdatePass(engineTestedUpdateDeps(h.host));
    expect(asked()).toEqual(["fake-engine@9.9.8", "fake-engine@9.9.9", "fake-engine@9.9.9", "fake-engine@9.9.8"]);
    const prefixes = readFileSync(ctx.npmLog, "utf8").trim().split("\n").map((line) => {
      const args = (JSON.parse(line) as { args: string[] }).args;
      return args[args.indexOf("--prefix") + 1];
    });
    expect(new Set(prefixes)).toEqual(new Set([enginesPrefix(ctx.data)]));
    expect(reports[0]!.status).toBe("install-failed");
    expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.8 (Fake)");
    expect(h.logs.join("\n")).toContain("back on 9.9.8, which starts");
  });

  it("holds every instance on the executable while npm runs, the check and the way back", async () => {
    await seed();
    process.env.FAKE_NPM_BROKEN = "9.9.9";
    const h = host(ctx);
    await runEngineUpdatePass(engineTestedUpdateDeps(h.host));
    const [first, ...rest] = h.slots;
    // the first version read holds nothing; from the install on, both
    // accounts on this executable are held and the executable is taken
    expect(first).toEqual({ label: "engine fake version", held: [], inFlight: [] });
    expect(rest.map((slot) => slot.label)).toEqual(["engine fake model check", "engine fake update", "engine check"]);
    for (const slot of rest) {
      expect(slot.held, slot.label).toEqual(["fake-acme", "fake-other"]);
      expect(slot.inFlight, slot.label).toEqual(["fakebin"]);
    }
    expect(h.changing.size).toBe(0);
    expect(h.inFlight.size).toBe(0);
  });

  it("does not start while Settings holds an engine, and never releases Settings' hold", async () => {
    await seed();
    const h = host(ctx);
    h.changing.add("fake-other");
    // Settings is changing an engine: the pass does not start at all
    expect(await runEngineUpdatePass(engineTestedUpdateDeps(h.host))).toEqual([]);
    expect([...h.changing]).toEqual(["fake-other"]);
    const release = engineTestedUpdateDeps(h.host).hold!(["fake-acme", "fake-other"]);
    expect([...h.changing].sort()).toEqual(["fake-acme", "fake-other"]);
    release();
    release();
    // only the pass's own holds are released, once
    expect([...h.changing]).toEqual(["fake-other"]);
  });

  it("says once, on the engine's row, in the reader's language, that nothing could be put back", async () => {
    process.env.FAKE_NPM_NO_PACKAGE_JSON = "1";
    await seed();
    process.env.FAKE_NPM_BROKEN = "9.9.9,9.9.8";
    const h = host(ctx);
    const reports = await runEngineUpdatePass(engineTestedUpdateDeps(h.host));
    expect(reports[0]!.status).toBe("restore-failed");
    const unavailable: ProviderSnapshot = { state: "unavailable", reason: "fakebin exited with code 1" };
    for (const instanceId of ["fake-acme", "fake-other"]) {
      const shown = h.notices.overlay({ instanceId, snapshot: unavailable }, "en");
      expect(shown.snapshot.reason).toContain("Sagax updated this engine from 9.9.8 to 9.9.9, the version this release was tested with, but the update did not finish:");
      expect(shown.snapshot.reason).toContain("Putting 9.9.8 back failed too:");
      expect(shown.snapshot.reason).toMatch(/Install it again here\.$/);
      expect(shown.snapshot.state).toBe("unavailable");
      const dit = h.notices.overlay({ instanceId, snapshot: unavailable }, "fr").snapshot.reason!;
      expect(dit).toContain("Sagax a mis ce moteur à jour de 9.9.8 à 9.9.9");
      expect(dit).toContain("la mise à jour ne s'est pas terminée :");
      expect(dit).toContain("Le retour à 9.9.8 a aussi échoué :");
      expect(dit).toMatch(/Réinstalle-le ici\.$/);
      expect(dit).not.toMatch(/[–—]/);
    }
    // the person installed it again: the row reads the engine as it is
    const fixed = h.notices.overlay({ instanceId: "fake-acme", snapshot: { state: "available", version: "9.9.9" } }, "en");
    expect(fixed.snapshot).toEqual({ state: "available", version: "9.9.9" });
    expect(h.notices.has("fake-acme")).toBe(false);
    expect(h.notices.overlay({ instanceId: "fake-acme", snapshot: unavailable }, "en").snapshot.reason).toBe("fakebin exited with code 1");
  });

  it("has Settings' Install ask npm for the version that ran, not the tested version that just failed here", async () => {
    // review 2, point 9: "Install it again here" asked npm for the tested
    // version again (npmInstallSpec's default), the one that had just failed
    process.env.FAKE_NPM_NO_PACKAGE_JSON = "1";
    await seed();
    process.env.FAKE_NPM_BROKEN = "9.9.9,9.9.8";
    await runEngineUpdatePass(engineTestedUpdateDeps(host(ctx).host));
    delete process.env.FAKE_NPM_BROKEN;
    const before = asked().length;
    // registry.installRuntime: no version named
    await installNpmEngine("fake-engine", { baseDir: ctx.data, cli: "fakebin" });
    expect(asked().slice(before)).toEqual(["fake-engine@9.9.8"]);
    expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.8 (Fake)");
    // the next release's tested version is what Install asks for again
    writeLock([{ ...FAKE_LOCK, version: "9.9.10" }]);
    await installNpmEngine("fake-engine", { baseDir: ctx.data, cli: "fakebin" });
    expect(asked().at(-1)).toBe("fake-engine@9.9.10");
  });

  it("does not try a tested version that did not take again at the next start, and tries the next lock's", async () => {
    // review 2, point 6: the attempt lived in memory, so every start
    // downloaded, installed and took back the same version, with two model
    // calls each time
    await seed();
    process.env.FAKE_NPM_BROKEN = "9.9.9";
    const calls: string[] = [];
    const models = { "fake-acme": answering("fake-acme", calls) };
    const first = await runEngineUpdatePass(engineTestedUpdateDeps(host(ctx, { models }).host));
    expect(first[0]!.status).toBe("install-failed");
    expect(existsSync(testedUpdateAttemptsFile(ctx.data))).toBe(true);
    const npmCalls = asked().length;
    const modelCalls = calls.length;
    // the app starts again: a new process, nothing in memory
    const second = host(ctx, { models });
    expect(await runEngineUpdatePass(engineTestedUpdateDeps(second.host))).toEqual([]);
    expect(asked()).toHaveLength(npmCalls);
    expect(calls).toHaveLength(modelCalls);
    expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.8 (Fake)");
    // and once more: still nothing
    expect(await runEngineUpdatePass(engineTestedUpdateDeps(host(ctx, { models }).host))).toEqual([]);
    // the next release tests 9.9.10: tried again
    writeLock([{ ...FAKE_LOCK, version: "9.9.10" }]);
    const third = await runEngineUpdatePass(engineTestedUpdateDeps(host(ctx, { models }).host));
    expect(third.map((report) => [report.to, report.status])).toEqual([["9.9.10", "updated"]]);
    expect(asked().at(-1)).toBe("fake-engine@9.9.10");
  });

  describe("an update the app was stopped in the middle of (review 2, point 1)", () => {
    it("puts the kept copy back when the copy in place is missing", async () => {
      await seed();
      // killed right after the copy was moved aside, before npm wrote anything
      expect(setAsideNpmEngine("fake-engine", { baseDir: ctx.data })).not.toBeNull();
      expect(installedNpmVersion("fake-engine", ctx.data)).toBeNull();
      const h = host(ctx);
      expect(await recoverInterruptedUpdates(engineTestedUpdateDeps(h.host))).toEqual(["fake"]);
      expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.8 (Fake)");
      expect(existsSync(join(enginesPrefix(ctx.data), ".previous", "fake-engine"))).toBe(false);
      expect(h.logs.join("\n")).toContain("was missing; the copy kept aside (9.9.8) is back in place and starts");
      // nothing was downloaded to do it
      expect(asked()).toEqual(["fake-engine@9.9.8"]);
    });

    it("puts the kept copy back when the copy in place does not start", async () => {
      await seed();
      expect(setAsideNpmEngine("fake-engine", { baseDir: ctx.data })).not.toBeNull();
      // killed after npm wrote a copy that does not start, before the check
      process.env.FAKE_NPM_BROKEN = "9.9.9";
      await installNpmEngine("fake-engine", { baseDir: ctx.data, version: "9.9.9" });
      await expect(probeVersion(appCommand(ctx.data))).rejects.toThrow();
      const h = host(ctx);
      expect(await recoverInterruptedUpdates(engineTestedUpdateDeps(h.host))).toEqual(["fake"]);
      expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.8 (Fake)");
      expect(installedNpmVersion("fake-engine", ctx.data)).toBe("9.9.8");
      expect(h.logs.join("\n")).toContain("did not start; the copy kept aside (9.9.8) is back in place and starts");
    });

    it("puts the kept copy back when the app stopped halfway through moving it aside", async () => {
      await seed();
      // the package folder was moved, its command was not yet
      const kept = join(enginesPrefix(ctx.data), ".previous", "fake-engine");
      mkdirSync(kept, { recursive: true });
      renameSync(npmPackageDir("fake-engine", ctx.data), join(kept, "package"));
      const h = host(ctx);
      expect(await recoverInterruptedUpdates(engineTestedUpdateDeps(h.host))).toEqual(["fake"]);
      expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.8 (Fake)");
      expect(existsSync(kept)).toBe(false);
    });

    it("lets the kept copy go when the copy in place starts", async () => {
      await seed();
      expect(setAsideNpmEngine("fake-engine", { baseDir: ctx.data })).not.toBeNull();
      // killed during the model check, after a copy that starts was written
      await installNpmEngine("fake-engine", { baseDir: ctx.data, version: "9.9.9" });
      const h = host(ctx);
      expect(await recoverInterruptedUpdates(engineTestedUpdateDeps(h.host))).toEqual(["fake"]);
      expect(await probeVersion(appCommand(ctx.data))).toBe("9.9.9 (Fake)");
      expect(existsSync(join(enginesPrefix(ctx.data), ".previous", "fake-engine"))).toBe(false);
    });

    it("is settled at the start of a pass, before anything else", async () => {
      await seed();
      expect(setAsideNpmEngine("fake-engine", { baseDir: ctx.data })).not.toBeNull();
      const h = host(ctx);
      const reports = await runEngineUpdatePass(engineTestedUpdateDeps(h.host));
      // 9.9.8 came back from the disk, then the pass moved it as usual
      expect(h.logs[0]).toContain("is back in place and starts");
      expect(reports.map((report) => [report.from, report.status])).toEqual([["9.9.8", "updated"]]);
      expect(asked()).toEqual(["fake-engine@9.9.8", "fake-engine@9.9.9"]);
    });
  });

  describe("the model probe on a desktop linked to an organization (review 2, point 10)", () => {
    // M-20261128-333: a Company account (the organization's) and the
    // person's own Claude run the one executable; the Company one is listed
    // first, so the first account of the executable is the organization's
    const company = "company-acme-claude";
    const personalAccount = (instanceId: string) => !instanceId.startsWith("company-");

    it("spends only the person's own account", async () => {
      await seed();
      const calls: string[] = [];
      const h = host(ctx, {
        instances: [company, "claude-own"],
        models: { [company]: answering(company, calls), "claude-own": answering("claude-own", calls) },
        personalAccount,
      });
      const reports = await runEngineUpdatePass(engineTestedUpdateDeps(h.host));
      expect(reports[0]!.status).toBe("updated");
      expect(calls).toEqual(["claude-own", "claude-own"]);
    });

    it("makes no model call at all when only the organization's account runs the executable", async () => {
      await seed();
      const calls: string[] = [];
      const h = host(ctx, { instances: [company], models: { [company]: answering(company, calls) }, personalAccount });
      const reports = await runEngineUpdatePass(engineTestedUpdateDeps(h.host));
      // judged by --version alone, and still updated
      expect(reports[0]!.status).toBe("updated");
      expect(calls).toEqual([]);
      expect(h.slots.map((slot) => slot.label)).not.toContain("engine fake model check");
    });

    it("spends no account when the server says none is the person's own", async () => {
      await seed();
      const calls: string[] = [];
      const { personalAccount: _given, ...rest } = host(ctx, { models: { "fake-acme": answering("fake-acme", calls) } }).host;
      await runEngineUpdatePass(engineTestedUpdateDeps(rest));
      expect(calls).toEqual([]);
    });
  });

  it("waits while a pre-warmed engine process runs the executable (review 2, point 10)", async () => {
    await seed();
    const h = host(ctx, { warmInstances: () => ["fake-acme"] });
    expect(await runEngineUpdatePass(engineTestedUpdateDeps(h.host))).toEqual([]);
    expect(asked()).toEqual(["fake-engine@9.9.8"]);
  });
});

describe("which executables a running turn or a warm engine holds", () => {
  const registry = (clis: Record<string, string | null>) => ({
    cliTarget: (instanceId: string) => (instanceId in clis ? { driverKind: "claudeAgent", cli: clis[instanceId]! } : null),
  }) as unknown as EngineTestedUpdateHost["registry"];

  it("names each busy instance's executable, and all of them when one is unknown", () => {
    expect(busyExecutables({ registry: registry({ a: "claude", b: "codex" }), busySelections: () => [{ instanceId: "a" }] })).toEqual({ all: false, clis: new Set(["claude"]) });
    expect(busyExecutables({ registry: registry({ a: "claude" }), busySelections: () => [{ instanceId: "a" }, { instanceId: "gone" }] }).all).toBe(true);
    expect(busyExecutables({ registry: registry({ a: null }), busySelections: () => [{ instanceId: "a" }] }).all).toBe(true);
  });

  it("counts a pre-warmed engine process like a running turn", () => {
    const clis = registry({ a: "claude", b: "codex" });
    expect(busyExecutables({ registry: clis, busySelections: () => [], warmInstances: () => ["b"] })).toEqual({ all: false, clis: new Set(["codex"]) });
    // a warm whose engine is not known holds every engine
    expect(busyExecutables({ registry: clis, busySelections: () => [], warmInstances: () => [null] }).all).toBe(true);
  });
});

describe("the model probe", () => {
  function instance(snapshot: ProviderSnapshot | (() => Promise<ProviderSnapshot>), generate?: (prompt: string) => Promise<string>): ProviderInstance {
    return {
      instanceId: "acme",
      snapshot: typeof snapshot === "function" ? snapshot : async () => snapshot,
      ...(generate ? { generateText: generate } : {}),
    } as unknown as ProviderInstance;
  }

  it("asks one short answer through an engine that is signed in", async () => {
    const prompts: string[] = [];
    await expect(probeInstanceModel(instance({ state: "available", authenticated: true }, async (prompt) => {
      prompts.push(prompt);
      return "OK";
    }))).resolves.toBe("answered");
    expect(prompts).toEqual([MODEL_PROBE_PROMPT]);
  });

  it("has nothing to judge by without a sign-in, a one-shot call or an instance", async () => {
    await expect(probeInstanceModel(instance({ state: "available", authenticated: false }, async () => "OK"))).resolves.toBe("skipped");
    await expect(probeInstanceModel(instance({ state: "available", authenticated: true }))).resolves.toBe("skipped");
    await expect(probeInstanceModel(null)).resolves.toBe("skipped");
  });

  it("fails when the engine is not available, the call fails, says nothing or never answers", async () => {
    await expect(probeInstanceModel(instance({ state: "unavailable", reason: "claude: command not found" }))).rejects.toThrow("command not found");
    await expect(probeInstanceModel(instance({ state: "available", authenticated: true }, async () => {
      throw new Error("unknown option --tools");
    }))).rejects.toThrow("unknown option --tools");
    await expect(probeInstanceModel(instance({ state: "available", authenticated: true }, async () => "  "))).rejects.toThrow("empty answer");
    await expect(probeInstanceModel(instance({ state: "available", authenticated: true }, () => new Promise<string>(() => {})), 20)).rejects.toThrow("no answer within");
  });

  it("keeps the status read under the same cap (review 2, point 8)", async () => {
    // a status read that never returns held the engine until a restart
    await expect(probeInstanceModel(instance(() => new Promise<ProviderSnapshot>(() => {})), 20)).rejects.toThrow("no answer within");
  });

  it("calls a limit, a sign-in to renew or the network skipped, not the engine's failure (review 2, point 5)", async () => {
    for (const said of [
      "You've hit your usage limit · resets 3pm",
      "Claude AI usage limit reached",
      "Not logged in · Please run /login",
      "OAuth session expired and could not be refreshed",
      "fetch failed: ECONNRESET",
      "getaddrinfo ENOTFOUND api.example.test",
      "429 Too Many Requests",
      "529 Overloaded",
    ]) {
      expect(notTheEnginesFault(said), said).toBe(true);
      await expect(probeInstanceModel(instance({ state: "available", authenticated: true }, async () => {
        throw new Error(said);
      })), said).resolves.toBe("skipped");
    }
    for (const said of ["unknown option --tools", "Cannot find module './cli.js'", "the model gave an empty answer", "no answer within 120 seconds"]) {
      expect(notTheEnginesFault(said), said).toBe(false);
    }
  });
});

describe("the wiring in server/index.ts", () => {
  const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  const call = source.slice(source.indexOf("engineTestedUpdateChecks = startEngineTestedUpdates("), source.indexOf("engineTestedUpdateChecks = startEngineTestedUpdates(") + 3_000);

  it("counts every holder's hold on the instances held from turns (review 2, point 7)", () => {
    expect(source).toMatch(/const providerInstancesChanging = new HeldInstances\(\);/);
  });

  it("gives the probe only the person's own accounts and counts pre-warmed engines busy (review 2, point 10)", () => {
    expect(call).toMatch(/personalAccount: \(instanceId\) => IDENTITY\.kind !== "perspicax" && !managedDesktop\.owns\(instanceId\)/);
    expect(call).toMatch(/warmInstances: \(\) => \[/);
    expect(call).toContain("runningTurnEngines.values()");
    expect(call).toContain("threadPrewarm.threads()");
  });
});
