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
//     then hourly, spread). An engine whose executable has a running turn on
//     it is left for the next pass, and for the whole install, check and
//     rollback every instance running that executable is held as Settings
//     holds an engine it changes (`hold`): no turn starts on it and no picker
//     offers it until the pass is done.
//   - an engine the image owns stays pinned. The same instances the page
//     refuses with `engine_pinned` are skipped here: on an organization server
//     the answer stays "change engines.lock.json and redeploy".
//   - the previous copy is not lost. It is kept on disk while the new one
//     installs (`setAside`), and the new one is proved to start (`--version`)
//     and, when a model answered through the old one, to answer too, before
//     the pass calls it done. When it does not, or the install fails, the kept
//     copy goes back in place; a reinstall of its version is only the way
//     back when no copy could be kept.
//
// Only npm engines the lock names and whose copy lives in the app's own prefix
// are ever touched. A configured path, a wrapper, another machine's copy, a
// native or Python engine with its own installer, and an engine the lock does
// not carry are left exactly as they are. A copy newer than the tested version
// is left alone too: the app never takes a person's engine down a version by
// itself.
import { findCliCandidates } from "../env-path.ts";
import { compareVersions } from "../capabilities/capability-updates.ts";
import { testedEngineForDriver, versionFromLine, type TestedEngine } from "./engine-lock.ts";
import type { PreviousCopy } from "./engine-install.ts";

export { versionFromLine };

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

/** What a model call through the engine gave: an answer, or nothing to judge
 * by (no sign-in, no one-shot call on this engine). It rejects when the engine
 * could not answer. */
export type ModelCheck = "answered" | "skipped";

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
  /** Keep the copy installed now on disk, out of the install's way; null when
   * it cannot be kept (the way back is then a reinstall of its version). */
  setAside?: (engine: TestedEngine) => PreviousCopy | null;
  /** Hold these instances for the whole update: no turn starts on them and
   * no picker offers them until the returned release is called. */
  hold?: (instanceIds: readonly string[]) => () => void;
  /** One small model call through this instance's engine (the issue's model
   * probe). Asked before the install and after it: a new copy through which a
   * model no longer answers is put back like one that does not start. */
  modelProbe?: (instanceId: string) => Promise<ModelCheck>;
  /** The engine on these instances does not start and nothing put it back:
   * said once, on the engine's own row (`message`). */
  failed?: (instanceIds: readonly string[], message: string) => void;
  /** These instances run a copy that starts: whatever was said about them is over. */
  settled?: (instanceIds: readonly string[]) => void;
  /** True when this server's image owns this engine (engines.lock.json). */
  pinned?: (instanceId: string) => boolean;
  /** True while Settings is changing the engines: not a moment to install. */
  settingsBusy?: () => boolean;
  /** The tested version for a driver; the lock by default. */
  tested?: (driverKind: string) => TestedEngine | null;
  /** Where a command name resolves on this machine. */
  find?: (bin: string) => string[];
  /** Executables with an update running: the page's Update, Settings' Install
   * and this pass share it, one updater per install. */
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
  return text ? (/[.!?]$/.test(text) ? text : `${text}.`) : "no reason given.";
}

type Slot = NonNullable<EngineUpdateDeps["slot"]>;

/** One idle pass: every engine the app owns that is behind, one at a time. */
export async function runEngineUpdatePass(deps: EngineUpdateDeps): Promise<EngineUpdateReport[]> {
  const testedFor = deps.tested ?? testedEngineForDriver;
  const find = deps.find ?? findCliCandidates;
  const slot: Slot = deps.slot ?? (<T,>(_label: string, run: () => Promise<T>) => run());
  const log = deps.log ?? ((line: string) => console.log(line));
  const reports: EngineUpdateReport[] = [];
  // Settings is replacing these engines right now: its own install wins.
  if (deps.settingsBusy?.()) return reports;
  const env = deps.env();
  const targets = deps.targets();
  // Two accounts of one provider share one executable: decide for it once.
  const seen = new Set<string>();
  for (const target of targets) {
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
    if (!from || versionVerdict(from, engine.version) !== "update") continue;
    // The page's Update uses this same set, keyed the same way: one updater
    // against one install, whichever of the two started it.
    if (deps.inFlight?.has(cli)) continue;
    // Every instance running this executable, whatever its account: none of
    // them may start a turn or be offered while its files are replaced.
    const sharing = targets.filter((other) => {
      const otherCli = other.cli.trim();
      return Boolean(otherCli) && (otherCli === cli || find(otherCli)[0] === path);
    });
    const release = deps.hold?.(sharing.map((other) => other.instanceId)) ?? (() => {});
    // From here no turn starts on them; one may have started a moment ago.
    if (sharing.some((other) => deps.busy(other.cli.trim()))) {
      release();
      continue;
    }
    deps.inFlight?.add(cli);
    deps.tried?.add(key);
    const base = { instanceId: target.instanceId, engine: engine.id, cli, from, to: engine.version };
    let outcome: EngineUpdateReport;
    try {
      log(`[engines] ${engine.id}: ${from} is older than the version this release was tested with (${engine.version}); updating`);
      outcome = await updateOne({ deps, engine, path, env, base, slot, log, instanceIds: sharing.map((other) => other.instanceId) });
    } finally {
      deps.inFlight?.delete(cli);
      release();
      // Whatever happened, npm may have replaced files under this executable.
      deps.afterUpdate?.(target);
    }
    reports.push(outcome);
  }
  return reports;
}

interface UpdateContext {
  deps: EngineUpdateDeps;
  engine: TestedEngine;
  path: string;
  env: NodeJS.ProcessEnv;
  base: Omit<EngineUpdateReport, "status">;
  slot: Slot;
  log: (line: string) => void;
  instanceIds: readonly string[];
}

async function updateOne(ctx: UpdateContext): Promise<EngineUpdateReport> {
  const { deps, engine, env, base, slot, log, instanceIds } = ctx;
  // A model answers through the copy that runs now, or there is nothing to
  // compare the new one against (no sign-in, no one-shot call, a limit).
  const before = await modelCheck(ctx).catch((): ModelCheck => "skipped");
  // The copy that runs now stays on disk until the new one is proved.
  let previous: PreviousCopy | null = null;
  try {
    previous = deps.setAside?.(engine) ?? null;
  } catch {
    previous = null;
  }
  let installError: string | null = null;
  try {
    await slot(`engine ${engine.id} update`, () => deps.install(engine, engine.version, base.cli, env));
  } catch (error) {
    installError = reason(error);
  }
  let failure: string;
  if (installError === null) {
    const started = await verify(ctx);
    if (started.ok) {
      const answered = before === "answered" ? await modelCheck(ctx).then(() => null, (error: unknown) => reason(error)) : null;
      if (answered === null) {
        try { previous?.discard(); } catch { /* a leftover copy is cleared by the next update */ }
        deps.settled?.(instanceIds);
        log(`[engines] ${engine.id}: now on ${started.version || engine.version}, the version this release was tested with`);
        return { ...base, status: "updated" };
      }
      failure = `it starts, but no model answers through it: ${answered}`;
    } else {
      failure = `it does not start: ${started.error}`;
    }
    log(`[engines] ${engine.id}: ${engine.version} is installed, but ${failure} Putting ${base.from} back.`);
  } else {
    log(`[engines] ${engine.id}: ${base.from} is older than the tested version (${engine.version}), but the update did not run: ${installError}`);
    // Nothing was kept aside: when the copy there still starts, npm left it
    // as it was and nothing needs putting back.
    if (!previous) {
      const still = await verify(ctx);
      if (still.ok) {
        deps.settled?.(instanceIds);
        log(`[engines] ${engine.id}: ${base.from} still starts. Nothing changed.`);
        return { ...base, status: "install-failed", error: installError };
      }
    }
    // npm may have replaced files before it failed: whatever it left goes,
    // and the copy that ran comes back.
    failure = `the update did not finish: ${installError}`;
  }
  const back = await rollback(ctx, previous);
  const status: UpdateStatus = installError === null ? "restored" : "install-failed";
  if (back.ok) {
    deps.settled?.(instanceIds);
    log(`[engines] ${engine.id}: back on ${base.from}, which starts; the tested version ${engine.version} will be tried again with the next release`);
    return { ...base, status, error: installError ?? failure };
  }
  const why = back.error;
  log(`[engines] ${engine.id}: ${engine.version} did not take, ${failure} Putting ${base.from} back failed too: ${why}`);
  deps.failed?.(instanceIds, `Sagax updated this engine from ${base.from} to ${engine.version}, the version this release was tested with, but ${failure} Putting ${base.from} back failed too: ${why} Install it again here.`);
  return { ...base, status: "restore-failed", error: why };
}

/** The copy that ran before goes back: the one kept on disk, else its version
 * from npm. Then it must start. */
async function rollback(ctx: UpdateContext, previous: PreviousCopy | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const { deps, engine, env, base, slot } = ctx;
  let restored = false;
  if (previous) {
    try {
      previous.restore();
      restored = true;
    } catch {
      restored = false;
    }
  }
  if (!restored) {
    try {
      await slot(`engine ${engine.id} rollback`, () => deps.install(engine, base.from, base.cli, env));
    } catch (error) {
      const still = await verify(ctx);
      return still.ok ? { ok: true } : { ok: false, error: reason(error) };
    }
  }
  const started = await verify(ctx);
  return started.ok ? { ok: true } : { ok: false, error: started.error };
}

/** Does the copy on disk start, and what version does it report? */
async function verify(ctx: UpdateContext): Promise<{ ok: true; version: string } | { ok: false; error: string }> {
  const { deps, path, env, slot } = ctx;
  try {
    const line = await slot("engine check", () => deps.probe(path, env));
    // A CLI that answers at all is a CLI that runs, even when it prints its
    // version in a shape this pass cannot read: keep it.
    return { ok: true, version: versionFromLine(line) ?? "" };
  } catch (error) {
    return { ok: false, error: reason(error) };
  }
}

/** One small model call through the engine, when the host offers one. */
function modelCheck(ctx: UpdateContext): Promise<ModelCheck> {
  const { deps, engine, base, slot } = ctx;
  if (!deps.modelProbe) return Promise.resolve("skipped");
  return slot(`engine ${engine.id} model check`, () => deps.modelProbe!(base.instanceId));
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
