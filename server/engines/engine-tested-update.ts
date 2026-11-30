// #5699 (D-20261115-054): the engines this app installed from Settings follow
// the versions this release was tested with, on their own, between turns.
//
// Before this, a stale engine only ever got a notice with a command to run by
// hand, and an engine installed from Settings followed npm's `latest`, which is
// whatever the registry served that day, not the version this release was
// tested with. `engines.lock.json` knows the tested version (server/engines/
// engine-lock.ts), and it is what the image's engines step installs, so the
// copy the app owns is now brought to it the same way it was installed: npm,
// into the app's own prefix, no sudo and no terminal (server/engines/
// engine-install.ts).
//
// Three rules keep this a person's own machine:
//   - nothing rolls while it works. A pass runs on its own (past ten minutes,
//     then hourly, spread), and an engine whose executable has a running turn
//     on it is left for the next pass, exactly as the page's own Update refuses.
//   - an engine the image owns stays pinned. The same instances the page
//     refuses with `engine_pinned` are skipped here: on an organization server
//     the answer stays "change engines.lock.json and redeploy".
//   - the previous version is not lost. The new copy is proved to start
//     (`--version`) before the pass calls it done, and when it does not, the
//     version the engine reported a minute ago is installed back.
//
// Only npm engines the lock names and whose copy lives in the app's own prefix
// are ever touched. A configured path, a wrapper, another machine's copy, a
// native or Python engine with its own installer, and an engine the lock does
// not carry are left exactly as they are. A copy newer than the tested version
// is left alone too: the app never takes a person's engine down a version by
// itself.
import { findCliCandidates } from "../env-path.ts";
import { compareVersions } from "../capabilities/capability-updates.ts";
import { testedEngineForDriver, type TestedEngine } from "./engine-lock.ts";

/** The first pass, never sooner after start (boot resumes cut turns, the
 * boot self-check and the engine slots go first). */
export const FIRST_PASS_DELAY_MS = 10 * 60_000;
/** Two passes. */
export const PASS_INTERVAL_MS = 60 * 60_000;
/** A random share of this is added to every wait, so a fleet does not move at once. */
export const PASS_SPREAD_MS = 10 * 60_000;

/** One instance the app could update: its configured executable, never a path
 * or a version that came from a request. */
export interface EngineUpdateTarget {
  instanceId: string;
  driverKind: string;
  cli: string;
}

export type VersionVerdict = "update" | "current" | "newer" | "unknown";

export type UpdateStatus = "updated" | "install-failed" | "restored" | "restore-failed";

/** What one engine's update did, newest last. */
export interface EngineUpdateReport {
  instanceId: string;
  /** The lock's engine id (claude, codex, pi, ...). */
  engine: string;
  cli: string;
  /** What the engine reported before the pass touched it. */
  from: string;
  /** The version this release was tested with. */
  to: string;
  status: UpdateStatus;
  /** Why it failed, in the person's terms, when it did. */
  error?: string;
}

export interface EngineUpdateDeps {
  /** The instances this server knows, with the executable each is configured
   * to run. Nothing here comes from a request. */
  targets: () => readonly EngineUpdateTarget[];
  /** True when `cli` runs the copy in the directory the app installs into. */
  appCopy: (cli: string) => boolean;
  /** True when a turn is running on `cli` right now. */
  busy: (cli: string) => boolean;
  /** The environment the engine CLI and npm run with (credentials stripped). */
  env: () => NodeJS.ProcessEnv;
  /** Install `version` of this engine's package the way it was installed. */
  install: (engine: TestedEngine, version: string, cli: string, env: NodeJS.ProcessEnv) => Promise<void>;
  /** `<cli> --version`, its first line; rejects when the CLI does not start. */
  probe: (cliPath: string, env: NodeJS.ProcessEnv) => Promise<string>;
  /** True when this server's image owns this engine (engines.lock.json). */
  pinned?: (instanceId: string) => boolean;
  /** True while Settings is changing the engines: not a moment to install. */
  settingsBusy?: () => boolean;
  /** The tested version for a driver; the lock by default. */
  tested?: (driverKind: string) => TestedEngine | null;
  /** Where a command name resolves on this machine. */
  find?: (bin: string) => string[];
  /** Executables with an update running: the page's Update and this pass
   * share it, one updater per install. */
  inFlight?: Set<string>;
  /** Attempts this process has already made, so a version that will not start
   * is not installed back and forth once an hour. */
  tried?: Set<string>;
  /** The copy on disk changed: forget the snapshots and read the engine again. */
  afterUpdate?: (target: EngineUpdateTarget) => void;
  /** Hold an engine process slot while a probe or an install runs (the boot
   * and routine engine gates, server/engines/engine-start-gate.ts). */
  slot?: <T>(label: string, run: () => Promise<T>) => Promise<T>;
  log?: (line: string) => void;
  random?: () => number;
}

/** The version inside a `--version` line: "2.1.318 (Claude Code)" is "2.1.318". */
export function versionFromLine(line: string): string | null {
  const match = /\b(\d+\.\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?)/.exec(line.trim());
  return match ? match[1]! : null;
}

/** What to do with an engine reporting `installed`, against the tested version.
 * "unknown": either side is not a version, so nothing is decided. "newer": the
 * person is ahead of this release, and stays ahead. */
export function versionVerdict(installed: string | null | undefined, tested: string): VersionVerdict {
  const have = installed === null || installed === undefined ? null : versionFromLine(installed);
  const wanted = versionFromLine(tested);
  if (!have || !wanted) return "unknown";
  const diff = compareVersions(have, wanted);
  if (diff === null) return "unknown";
  if (diff < 0) return "update";
  return diff === 0 ? "current" : "newer";
}

/** An attempt is remembered per install and tested version, not per instance:
 * several accounts can run one executable. */
export function updateAttemptKey(cliPath: string, testedVersion: string): string {
  return `${cliPath} ${testedVersion}`;
}

function reason(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim().slice(0, 300);
  return text ? (/[.!?]$/.test(text) ? text : `${text}.`) : "no reason given";
}

/** One idle pass: every engine the app owns that is behind, one at a time. */
export async function runEngineUpdatePass(deps: EngineUpdateDeps): Promise<EngineUpdateReport[]> {
  const log = deps.log ?? ((line: string) => console.log(line));
  const testedFor = deps.tested ?? testedEngineForDriver;
  const find = deps.find ?? findCliCandidates;
  const slot = deps.slot ?? (<T,>(_label: string, run: () => Promise<T>) => run());
  const reports: EngineUpdateReport[] = [];
  // Settings is replacing these engines right now: its own install wins.
  if (deps.settingsBusy?.()) return reports;
  const env = deps.env();
  // Two accounts of one provider share one executable: decide for it once.
  const seen = new Set<string>();
  for (const target of deps.targets()) {
    const cli = target.cli.trim();
    if (!cli) continue;
    const engine = testedFor(target.driverKind);
    if (!engine?.package) continue;
    // The image owns this engine: its version is the lock's already, and an
    // in-place update would drift until the image is redeployed (engine_pinned).
    if (deps.pinned?.(target.instanceId)) continue;
    // Only the copy in the app's own prefix is the app's to move: a configured
    // path, a wrapper or another install is the person's or the image's.
    if (!deps.appCopy(cli)) continue;
    // A turn is rolling on it: leave it be and let the next pass take it.
    if (deps.busy(cli)) continue;
    const path = find(cli)[0];
    if (!path) continue;
    const key = updateAttemptKey(path, engine.version);
    if (seen.has(key) || deps.tried?.has(key)) continue;
    seen.add(key);
    let reported: string;
    try {
      reported = await slot(`engine ${engine.id} version`, () => deps.probe(path, env));
    } catch {
      // It does not start as it is: installing over it is not the fix, and an
      // engine that will not report its version is not this pass's to judge.
      continue;
    }
    const from = versionFromLine(reported);
    if (versionVerdict(from, engine.version) !== "update") continue;
    // The page's Update uses this same set, keyed the same way: one updater
    // against one install, whichever of the two started it.
    if (deps.inFlight?.has(cli)) continue;
    deps.inFlight?.add(cli);
    deps.tried?.add(key);
    const base = { instanceId: target.instanceId, engine: engine.id, cli, from: from!, to: engine.version };
    let outcome: EngineUpdateReport;
    try {
      log(`[engines] ${engine.id}: ${from} is older than the version this release was tested with (${engine.version}); updating`);
      outcome = await updateOne(deps, engine, cli, path, env, base, slot);
    } finally {
      deps.inFlight?.delete(cli);
      // Whatever happened, npm may have replaced files under this executable.
      deps.afterUpdate?.(target);
    }
    reports.push(outcome);
  }
  return reports;
}

async function updateOne(
  deps: EngineUpdateDeps,
  engine: TestedEngine,
  cli: string,
  path: string,
  env: NodeJS.ProcessEnv,
  base: Omit<EngineUpdateReport, "status">,
  slot: NonNullable<EngineUpdateDeps["slot"]>,
): Promise<EngineUpdateReport> {
  const log = deps.log ?? ((line: string) => console.log(line));
  try {
    await slot(`engine ${engine.id} update`, () => deps.install(engine, engine.version, cli, env));
  } catch (error) {
    const why = reason(error);
    log(`[engines] ${engine.id}: ${base.from} is older than the tested version (${engine.version}), but the update did not run: ${why} Nothing changed.`);
    return { ...base, status: "install-failed", error: why };
  }
  const started = await verify(deps, path, env, slot);
  if (started.ok) {
    log(`[engines] ${engine.id}: now on ${started.version || engine.version}, the version this release was tested with`);
    return { ...base, status: "updated" };
  }
  // The new copy does not start: go back to the one that did, rather than
  // leave the person's engine broken with a notice.
  log(`[engines] ${engine.id}: ${engine.version} does not start (${started.error}), putting ${base.from} back`);
  try {
    await slot(`engine ${engine.id} rollback`, () => deps.install(engine, base.from, cli, env));
  } catch (error) {
    const why = reason(error);
    log(`[engines] ${engine.id}: ${engine.version} does not start and ${base.from} could not be put back: ${why}`);
    return { ...base, status: "restore-failed", error: why };
  }
  const back = await verify(deps, path, env, slot);
  if (back.ok) {
    log(`[engines] ${engine.id}: back on ${base.from}, which starts; the tested version ${engine.version} will be tried again with the next release`);
    return { ...base, status: "restored" };
  }
  const why = back.error || started.error;
  log(`[engines] ${engine.id}: ${base.from} is installed back but does not start either: ${why}`);
  return { ...base, status: "restore-failed", error: why };
}

/** Does the copy on disk start, and what version does it report? */
async function verify(
  deps: EngineUpdateDeps,
  path: string,
  env: NodeJS.ProcessEnv,
  slot: NonNullable<EngineUpdateDeps["slot"]>,
): Promise<{ ok: true; version: string } | { ok: false; error: string }> {
  try {
    const line = await slot("engine check", () => deps.probe(path, env));
    const version = versionFromLine(line);
    // A CLI that answers at all is a CLI that runs, even when it prints its
    // version in a shape this pass cannot read: keep it.
    return { ok: true, version: version ?? "" };
  } catch (error) {
    return { ok: false, error: reason(error) };
  }
}

/** The periodic pass: first past `FIRST_PASS_DELAY_MS`, then every
 * `PASS_INTERVAL_MS`, each wait spread at random. One pass at a time. */
export function startEngineTestedUpdates(deps: EngineUpdateDeps): { stop(): void } {
  const log = deps.log ?? ((line: string) => console.log(line));
  const random = deps.random ?? Math.random;
  const tried = deps.tried ?? new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let running: Promise<unknown> | null = null;
  const pass = () => {
    if (running) return;
    running = runEngineUpdatePass({ ...deps, tried, log })
      .catch((error: unknown) => {
        log(`[engines] the tested-version pass could not finish: ${reason(error)}`);
        return [] as EngineUpdateReport[];
      })
      .finally(() => {
        running = null;
      });
  };
  const schedule = (delay: number) => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      pass();
      schedule(PASS_INTERVAL_MS + Math.floor(random() * PASS_SPREAD_MS));
    }, delay);
    timer.unref?.();
  };
  schedule(FIRST_PASS_DELAY_MS + Math.floor(random() * PASS_SPREAD_MS));
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
