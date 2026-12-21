// One click updates a command-line tool the person installed. The list only
// looks. Sagax's own engine updates (the app's copy, a pin, Claude's button,
// an update the engine card already shows) are not this path.
import { isOmp, OMP_INSTALL } from "./engines/omp.ts";
import { accessSync, constants, realpathSync } from "node:fs";
import { dirname } from "node:path";
import type { EngineInstall } from "./contracts.ts";
import { cliUpdateOffer, cliUpdateOnClick, type CliToolFacts, type CliToolOffer } from "../shared/cli-tool-update.ts";
import { findCliCandidates } from "./env-path.ts";
import { execCli } from "./procs.ts";

const PKG = /^(?:@[\w.-]+\/)?[\w.-]+$/;

export interface CliToolUpdatePlan {
  program: "npm";
  args: readonly string[];
}

export interface CliToolRead {
  driverKind: string;
  selfInstalled: boolean;
  managedBySagax: boolean;
  pinned: boolean;
  current: string | null;
  pkg: string | null;
  /** Set in a test. A missing value is filled from the registry cache. */
  latest?: string | null;
}

/** The npm update a click may run for a copy the person installed.
 * Null for the app's own prefix, a Homebrew copy, a manager this server
 * does not run, or a package name that is not the driver's. */
export function npmSelfUpdatePlan(input: {
  realPath: string;
  appRoot: string;
  pkg: string;
  writable: boolean;
  platform: NodeJS.Platform;
}): CliToolUpdatePlan | null {
  if (!PKG.test(input.pkg) || !input.writable) return null;
  const path = input.realPath.replaceAll("\\", "/");
  const root = input.appRoot.replaceAll("\\", "/").replace(/\/+$/, "");
  if (!root || path === root || path.startsWith(`${root}/`)) return null;
  if (/\/(Cellar|Caskroom)\//.test(path)) return null;
  if (/\/(\.volta|pnpm\/global|\.bun\/install\/global|yarn\/global)\//.test(path)) return null;
  const needle = input.platform === "win32" ? `/node_modules/${input.pkg}/` : `/lib/node_modules/${input.pkg}/`;
  const at = path.indexOf(needle);
  if (at <= 0) return null;
  const prefix = input.realPath.slice(0, at);
  if (!prefix || prefix.includes("\0")) return null;
  return { program: "npm", args: ["install", "-g", "--prefix", prefix, `${input.pkg}@latest`] };
}

/** Resolve the copy on PATH and plan its update. Never reads a request. */
export function planForInstalledCli(input: {
  cli: string | null;
  pkg: string | null;
  appRoot: string;
  platform?: NodeJS.Platform;
}): CliToolUpdatePlan | null {
  if (!input.cli || !input.pkg || !PKG.test(input.pkg)) return null;
  const found = findCliCandidates(input.cli)[0];
  if (!found) return null;
  let real: string;
  try {
    real = realpathSync(found);
  } catch {
    return null;
  }
  let writable = false;
  try {
    accessSync(dirname(real), constants.W_OK);
    writable = true;
  } catch {
    writable = false;
  }
  return npmSelfUpdatePlan({
    realPath: real,
    appRoot: input.appRoot,
    pkg: input.pkg,
    writable,
    platform: input.platform ?? process.platform,
  });
}

export type CliToolUpdateResult =
  | { ok: true; version: string }
  | { ok: false; status: number; error: string };

export function createCliToolUpdates(deps: {
  facts(instanceId: string): CliToolRead | null;
  plan(instanceId: string): CliToolUpdatePlan | null;
  latest(pkg: string): Promise<string | null>;
  run(plan: CliToolUpdatePlan): Promise<{ version: string }>;
}) {
  const cache = new Map<string, string | null>();
  let running = false;

  const offerOf = (instanceId: string): CliToolOffer => {
    const raw = deps.facts(instanceId);
    if (!raw) return { state: "hidden" };
    const latest = raw.latest ?? (raw.pkg ? cache.get(raw.pkg) ?? null : null);
    const facts: CliToolFacts = {
      driverKind: raw.driverKind,
      selfInstalled: raw.selfInstalled,
      managedBySagax: raw.managedBySagax,
      pinned: raw.pinned,
      current: raw.current,
      latest,
      canRun: deps.plan(instanceId) !== null,
    };
    return cliUpdateOffer(facts);
  };

  return {
    /** Learn which releases are newer. Does not install anything. */
    async prepare(instanceIds: readonly string[]): Promise<void> {
      const pkgs = new Set<string>();
      for (const instanceId of instanceIds) {
        const raw = deps.facts(instanceId);
        if (!raw?.pkg || raw.latest || !raw.selfInstalled || raw.managedBySagax || raw.pinned) continue;
        if (!deps.plan(instanceId)) continue;
        if (cache.has(raw.pkg)) continue;
        pkgs.add(raw.pkg);
      }
      await Promise.all([...pkgs].map(async (pkg) => {
        const version = await deps.latest(pkg).catch(() => null);
        cache.set(pkg, version);
      }));
    },
    offer(instanceId: string): CliToolOffer {
      return offerOf(instanceId);
    },
    /** `clicked` is true only for the person's POST. */
    async start(instanceId: string, clicked: boolean): Promise<CliToolUpdateResult> {
      const offer = offerOf(instanceId);
      if (cliUpdateOnClick(offer, clicked) !== "start" || offer.state !== "offered") {
        return { ok: false, status: 409, error: "this tool is not offered an update" };
      }
      if (running) return { ok: false, status: 409, error: "an update is already running" };
      const plan = deps.plan(instanceId);
      if (!plan) return { ok: false, status: 409, error: "this tool is not offered an update" };
      running = true;
      try {
        const result = await deps.run(plan);
        const reported = typeof result?.version === "string" ? result.version : "";
        const version = reported && reported !== "latest" && reported !== "updated" ? reported : offer.latest;
        return { ok: true, version };
      } catch {
        return { ok: false, status: 500, error: "the update did not finish" };
      } finally {
        running = false;
      }
    },
  };
}

/** Facts for one click on a tool the person installed. The app's copy, a pin,
 * and an engine this server already updates stay on their own path. */
export function cliUpdatesFromRegistry(input: {
  target(instanceId: string): { driverKind: string; cli: string | null } | null;
  driver(driverKind: string): { install?: EngineInstall } | undefined;
  snapshot(instanceId: string): { version?: unknown; update?: unknown } | null | undefined;
  appCopy(cli: string): boolean;
  pinned(instanceId: string): boolean;
  packageOf(install: EngineInstall | undefined): string | null;
  appRoot: string;
  latest(pkg: string): Promise<string | null>;
  run(plan: CliToolUpdatePlan): Promise<{ version: string }>;
}) {
  return createCliToolUpdates({
    facts(instanceId) {
      const target = input.target(instanceId);
      if (!target) return null;
      const driver = input.driver(target.driverKind);
      const snapshot = input.snapshot(instanceId);
      const appCopy = target.cli ? input.appCopy(target.cli) : false;
      const pinned = input.pinned(instanceId);
      const version = snapshot && typeof snapshot.version === "string" ? snapshot.version : null;
      return {
        driverKind: target.driverKind,
        selfInstalled: Boolean(target.cli) && !appCopy && !pinned,
        managedBySagax: appCopy || pinned || target.driverKind === "claudeAgent" || Boolean(snapshot?.update),
        pinned,
        current: version,
        pkg: input.packageOf(isOmp(instanceId, target?.driverKind) ? OMP_INSTALL : driver?.install),
      };
    },
    plan(instanceId) {
      const target = input.target(instanceId);
      const driver = target ? input.driver(target.driverKind) : undefined;
      return planForInstalledCli({
        cli: target?.cli ?? null,
        pkg: input.packageOf(isOmp(instanceId, target?.driverKind) ? OMP_INSTALL : driver?.install),
        appRoot: input.appRoot,
      });
    },
    latest: (pkg) => input.latest(pkg),
    run: (plan) => input.run(plan),
  });
}

/** Run the planned npm update. A failure never carries the tool's output. */
export function runNpmSelfUpdate(plan: CliToolUpdatePlan, env: NodeJS.ProcessEnv): Promise<{ version: string }> {
  return new Promise((resolve, reject) => {
    execCli(plan.program, [...plan.args], {
      env,
      timeout: 10 * 60_000,
      killSignal: "SIGKILL",
      maxBuffer: 1024 * 1024,
    }, (error) => {
      if (error) {
        reject(new Error("the update did not finish"));
        return;
      }
      resolve({ version: "updated" });
    });
  });
}
