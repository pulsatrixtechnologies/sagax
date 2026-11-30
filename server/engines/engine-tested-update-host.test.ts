// The tested-version pass as the server wires it (server/engines/
// engine-tested-update-host.ts), on a stand-in npm: which version npm is asked
// for, the copy kept on disk and put back, the instances held while npm runs,
// and what the engine's row says when nothing could be put back (#5699).
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ProviderInstance, ProviderSnapshot } from "../contracts.ts";
import { resetPathCacheForTests } from "../env-path.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { enginesBinDir, enginesPrefix, installNpmEngine, installedNpmVersion } from "./engine-install.ts";
import { resetTestedEngineLockCache } from "./engine-lock.ts";
import { runEngineUpdatePass } from "./engine-tested-update.ts";
import {
  EngineUpdateNotices,
  MODEL_PROBE_PROMPT,
  busyExecutables,
  engineTestedUpdateDeps,
  probeInstanceModel,
  type EngineTestedUpdateHost,
} from "./engine-tested-update-host.ts";
import { probeVersion } from "./engines-self-check.ts";

// A stand-in npm that installs what it is asked for: the package folder with
// its package.json, and the command npm links into the prefix's bin folder,
// which prints the version it was installed at. FAKE_NPM_BROKEN lists the
// versions whose command does not start. Nothing reaches a registry.
const FAKE_NPM = `#!/usr/bin/env node
const { appendFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify({ args }) + '\\n');
const prefix = args[args.indexOf('--prefix') + 1];
const wanted = args[args.length - 1];
const at = wanted.lastIndexOf('@');
const pkg = wanted.slice(0, at);
const spec = wanted.slice(at + 1);
const latest = process.env.FAKE_NPM_LATEST || '9.9.20';
const version = spec === 'latest' || spec.startsWith('>=') ? latest : spec;
const broken = (process.env.FAKE_NPM_BROKEN || '').split(',').includes(version);
const dir = join(prefix, 'lib', 'node_modules', ...pkg.split('/'));
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
if (!process.env.FAKE_NPM_NO_PACKAGE_JSON) writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: pkg, version, bin: { fakebin: 'cli.sh' } }));
writeFileSync(join(dir, 'cli.sh'), broken
  ? '#!/bin/sh\\necho "Error: Missing optional dependency fake-engine-platform." >&2\\nexit 1\\n'
  : '#!/bin/sh\\necho "' + version + ' (Fake)"\\n', { mode: 0o755 });
mkdirSync(join(prefix, 'bin'), { recursive: true });
rmSync(join(prefix, 'bin', 'fakebin'), { force: true });
symlinkSync(join('..', 'lib', 'node_modules', ...pkg.split('/'), 'cli.sh'), join(prefix, 'bin', 'fakebin'));
process.exit(0);
`;

const posixOnly = describe.skipIf(process.platform === "win32");

function useFakeEngine() {
  const ctx = { scratch: "", data: "", npmLog: "" };
  let originalPath: string | undefined;
  beforeEach(() => {
    ctx.scratch = mkdtempSync(join(tmpdir(), "omb-engine-pass-"));
    ctx.data = join(ctx.scratch, "data");
    ctx.npmLog = join(ctx.scratch, "npm.jsonl");
    const fakePath = join(ctx.scratch, "fake-path");
    mkdirSync(fakePath, { recursive: true });
    writeFileSync(join(fakePath, "npm"), FAKE_NPM, { mode: 0o755 });
    chmodSync(join(fakePath, "npm"), 0o755);
    mkdirSync(enginesBinDir(ctx.data), { recursive: true });
    originalPath = process.env.PATH;
    process.env.PATH = [enginesBinDir(ctx.data), fakePath, dirname(process.execPath)].join(delimiter);
    process.env.FAKE_NPM_LOG = ctx.npmLog;
    // the version this release was tested with, in a lock of our own
    const lock = join(ctx.scratch, "engines.lock.json");
    writeFileSync(lock, JSON.stringify({
      lockVersion: 1,
      engines: [{ id: "fake", name: "Fake Code", drivers: ["fakeAgent"], kind: "npm", package: "fake-engine", version: "9.9.9", bin: "fakebin", redistributable: true }],
    }));
    process.env.SAGAX_ENGINES_LOCK = lock;
    resetTestedEngineLockCache();
    resetPathCacheForTests();
  });
  afterEach(async () => {
    process.env.PATH = originalPath;
    for (const name of ["FAKE_NPM_LOG", "FAKE_NPM_BROKEN", "FAKE_NPM_NO_PACKAGE_JSON", "SAGAX_ENGINES_LOCK"]) delete process.env[name];
    resetTestedEngineLockCache();
    resetPathCacheForTests();
    await removeTempDir(ctx.scratch);
  });
  /** What npm was asked to install, in order: `pkg@<spec>`. */
  const asked = (): string[] => existsSync(ctx.npmLog)
    ? readFileSync(ctx.npmLog, "utf8").trim().split("\n").map((line) => (JSON.parse(line) as { args: string[] }).args.at(-1)!)
    : [];
  return { ctx, asked };
}

function host(ctx: { data: string }, overrides: Partial<EngineTestedUpdateHost> = {}) {
  const changing = new Set<string>();
  const inFlight = new Set<string>();
  const slots: Array<{ label: string; held: string[]; inFlight: string[] }> = [];
  const logs: string[] = [];
  const notices = new EngineUpdateNotices();
  const instances = ["fake-acme", "fake-other"];
  const registry = {
    entries: () => instances.map((instanceId) => ({ instanceId })),
    cliTarget: () => ({ driverKind: "fakeAgent", cli: "fakebin" }),
    forgetSnapshots: () => {},
    get: () => null,
  } as unknown as EngineTestedUpdateHost["registry"];
  const value: EngineTestedUpdateHost = {
    registry,
    pinned: () => false,
    busySelections: () => [],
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
    ...overrides,
  };
  return { host: value, changing, inFlight, slots, logs, notices };
}

const appCommand = (data: string) => join(enginesBinDir(data), "fakebin");

posixOnly("the pass as the server wires it, on a stand-in npm", () => {
  const { ctx, asked } = useFakeEngine();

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

  it("leaves what Settings holds to Settings", async () => {
    await seed();
    const h = host(ctx);
    h.changing.add("fake-other");
    // Settings is changing an engine: the pass does not start at all
    expect(await runEngineUpdatePass(engineTestedUpdateDeps(h.host))).toEqual([]);
    expect(h.changing).toEqual(new Set(["fake-other"]));
    const release = engineTestedUpdateDeps(h.host).hold!(["fake-acme", "fake-other"]);
    expect(h.changing).toEqual(new Set(["fake-acme", "fake-other"]));
    release();
    // only what the pass added is released
    expect(h.changing).toEqual(new Set(["fake-other"]));
  });

  it("says once, on the engine's row, that nothing could be put back", async () => {
    process.env.FAKE_NPM_NO_PACKAGE_JSON = "1";
    await seed();
    process.env.FAKE_NPM_BROKEN = "9.9.9,9.9.8";
    const h = host(ctx);
    const reports = await runEngineUpdatePass(engineTestedUpdateDeps(h.host));
    expect(reports[0]!.status).toBe("restore-failed");
    const unavailable: ProviderSnapshot = { state: "unavailable", reason: "fakebin exited with code 1" };
    for (const instanceId of ["fake-acme", "fake-other"]) {
      const shown = h.notices.overlay({ instanceId, snapshot: unavailable });
      expect(shown.snapshot.reason).toContain("Sagax updated this engine from 9.9.8 to 9.9.9");
      expect(shown.snapshot.reason).toContain("Putting 9.9.8 back failed too");
      expect(shown.snapshot.reason).toContain("Install it again here.");
      expect(shown.snapshot.state).toBe("unavailable");
    }
    // the person installed it again: the row reads the engine as it is
    const fixed = h.notices.overlay({ instanceId: "fake-acme", snapshot: { state: "available", version: "9.9.9" } });
    expect(fixed.snapshot).toEqual({ state: "available", version: "9.9.9" });
    expect(h.notices.has("fake-acme")).toBe(false);
    expect(h.notices.overlay({ instanceId: "fake-acme", snapshot: unavailable }).snapshot.reason).toBe("fakebin exited with code 1");
  });
});

describe("which executables a running turn holds", () => {
  const registry = (clis: Record<string, string | null>) => ({
    cliTarget: (instanceId: string) => (instanceId in clis ? { driverKind: "claudeAgent", cli: clis[instanceId]! } : null),
  }) as unknown as EngineTestedUpdateHost["registry"];

  it("names each busy instance's executable, and all of them when one is unknown", () => {
    expect(busyExecutables({ registry: registry({ a: "claude", b: "codex" }), busySelections: () => [{ instanceId: "a" }] })).toEqual({ all: false, clis: new Set(["claude"]) });
    expect(busyExecutables({ registry: registry({ a: "claude" }), busySelections: () => [{ instanceId: "a" }, { instanceId: "gone" }] }).all).toBe(true);
    expect(busyExecutables({ registry: registry({ a: null }), busySelections: () => [{ instanceId: "a" }] }).all).toBe(true);
  });
});

describe("the model probe", () => {
  function instance(snapshot: ProviderSnapshot, generate?: (prompt: string) => Promise<string>): ProviderInstance {
    return { instanceId: "acme", snapshot: async () => snapshot, ...(generate ? { generateText: generate } : {}) } as unknown as ProviderInstance;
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
});
