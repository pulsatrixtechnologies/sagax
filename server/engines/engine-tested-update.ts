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
// Four rules keep this a person's own machine:
//   - nothing rolls while it works. A pass runs on its own (past ten minutes,
//     then hourly, spread). An engine whose executable has a running turn on
//     it is left for the next pass, and for the whole install, check and
//     rollback every instance running that executable is held as Settings
//     holds an engine it changes (`hold`): no turn starts on it and no picker
//     offers it until the pass is done.
//   - an engine the image owns stays pinned. The same instances the page
//     refuses with `engine_pinned` are skipped here: on an organization server
//     the answer stays "change engines.lock.json and redeploy".
//   - a registry that cannot be reached is not asked again right away. One
//     attempt holds the engine's instances and spends one model probe on the
//     person's own account, and npm may hold it there for its whole timeout,
//     so a failed one is waited out on a backoff instead of repeating at every
//     pass (`registryBackoffMs`, #5959 point 1).
//   - the previous copy is not lost. It is kept on disk while the new one
//     installs (`setAside`), and the new one is proved to start (`--version`)
//     and, when a model answered through the old one, to answer too, before
//     the pass calls it done. When it does not, or the install fails, the kept
//     copy goes back in place; a reinstall of its version is only the way
//     back when no copy could be kept. A copy kept by an update the app was
//     stopped in the middle of is settled at boot and at the start of every
//     pass (`recoverInterruptedUpdates`).
//
// Only npm engines the lock names and whose copy lives in the app's own prefix
// are ever touched. A configured path, a wrapper, another machine's copy, a
// native or Python engine with its own installer, and an engine the lock does
// not carry are left exactly as they are. A copy newer than the tested version
// is left alone too: the app never takes a person's engine down a version by
// itself. The model probe spends only the person's own account, never one an
// organization provides (M-20261128-333): with no such account on the
// executable, `--version` alone decides.
import { findCliCandidates } from "../env-path.ts";
import { compareVersions } from "../capabilities/capability-updates.ts";
import { testedEngineForDriver, testedEngines, versionFromLine, type TestedEngine } from "./engine-lock.ts";
import { isOmp } from "./omp.ts";
import type { PreviousCopy } from "./engine-install.ts";

export { versionFromLine };

/** The first pass, never sooner after start (boot resumes cut turns, the
 * boot self-check and the engine slots go first). */
export const FIRST_PASS_DELAY_MS = 10 * 60_000;
/** Two passes. */
export const PASS_INTERVAL_MS = 60 * 60_000;
/** A random share of this is added to every wait, so a fleet does not move at once. */
export const PASS_SPREAD_MS = 10 * 60_000;
/** #5959 point 1: how long an engine whose package registry could
 * not be reached is left alone before it is asked again. One attempt spends a
 * model probe on the person's own account and holds the engine's instances for
 * as long as npm takes to time out, so a registry that is down or hanging is
 * waited out instead of being asked at every pass. Longer than
 * `PASS_INTERVAL_MS` on purpose: a wait that ends as the next pass starts waits
 * for nothing. */
export const REGISTRY_BACKOFF_MS = 6 * 60 * 60_000;
/** How far that wait grows: doubled for each failure in a row, never longer.
 * A registry unreachable for a day is asked about once a day after that. */
export const REGISTRY_BACKOFF_MAX_MS = 24 * 60 * 60_000;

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
  /** npm failed for the network or the registry (`retryLater`): not kept as
   * tried, so the next pass tries this version again. */
  retry?: true;
  /** npm reached the package registry at some point in this attempt, even on
   * the way back to the previous copy: the registry answers, so this engine is
   * not waited out (`registryBackoff`, #5959 point 1). */
  npmReached?: true;
}

/** What a model call through the engine gave: an answer, or nothing to judge
 * by (no sign-in, no one-shot call on this engine, a usage limit, a sign-in
 * to renew, no network). It rejects when the engine could not answer. */
export type ModelCheck = "answered" | "skipped";

/** Why a tested version was put back, for the engine's row. */
export type UpdateFailure = "notStarting" | "noAnswer" | "notFinished";

/** What an engine's row says when nothing could be put back: the words are
 * the person's (server/engines/engine-tested-update-host.ts), these are the
 * facts. */
export interface EngineUpdateFailure {
  from: string;
  to: string;
  failure: UpdateFailure;
  /** What the tested version or npm said. */
  detail: string;
  /** Why putting `from` back failed too. */
  reason: string;
}

/** What the pass tried on this machine, kept across restarts in the data
 * folder (#5699 review 2, point 6). */
export interface UpdateAttempts {
  /** The last attempt for this engine, null when none. */
  last(engine: TestedEngine): { version: string; status: string } | null;
  record(engine: TestedEngine, attempt: { version: string; from: string; status: UpdateStatus; at: number }): void;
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
  /** True when `install` failed for the network or the registry, not for
   * the version (#5699 review 3, point 2): such an attempt is not kept as
   * tried, and the engine is left alone for a while before npm is asked
   * again (`registryBackoff`). Absent: every failure is kept. */
  retryLater?: (error: unknown) => boolean;
  /** `<cli> --version`, its first line; rejects when the CLI does not start. */
  probe: (cliPath: string, env: NodeJS.ProcessEnv) => Promise<string>;
  /** Keep the copy installed now on disk, out of the install's way; null when
   * it cannot be kept (the way back is then a reinstall of its version). */
  setAside?: (engine: TestedEngine) => PreviousCopy | null;
  /** Hold these instances for the whole update or recovery: no turn starts
   * on them and no picker offers them until the returned release is called. */
  hold?: (instanceIds: readonly string[]) => () => void;
  /** One small model call through this instance's engine (the issue's model
   * probe). Asked before the install and after it: a new copy through which a
   * model no longer answers, twice, is put back like one that does not start. */
  modelProbe?: (instanceId: string) => Promise<ModelCheck>;
  /** True when this instance's account is the person's own, the only kind
   * the model probe may spend: never one an organization provides
   * (M-20261128-333). Absent: every account is the person's (tests). */
  ownAccount?: (instanceId: string) => boolean;
  /** The engine on these instances does not start and nothing put it back:
   * said once, on the engine's own row. */
  failed?: (instanceIds: readonly string[], failure: EngineUpdateFailure) => void;
  /** These instances run a copy that starts: whatever was said about them is over. */
  settled?: (instanceIds: readonly string[]) => void;
  /** True when this server's image owns this engine (engines.lock.json). */
  pinned?: (instanceId: string) => boolean;
  /** True while Settings is changing the engines: not a moment to install.
   * The holds this pass took itself (`hold`) are not Settings'. */
  settingsBusy?: () => boolean;
  /** The tested version for a driver; the lock by default. */
  tested?: (driverKind: string) => TestedEngine | null;
  /** Where a command name resolves on this machine. */
  find?: (bin: string) => string[];
  /** Executables with an update running: the page's Update, Settings' Install
   * and this pass share it, one updater per install. */
  inFlight?: Set<string>;
  /** What was tried on this machine, so a tested version that did not take
   * is not installed back and forth at every pass and every start; tried
   * again once the lock names another version. In memory when absent. */
  attempts?: UpdateAttempts;
  /** What this machine waits on an engine's package registry after npm could
   * not reach it (#5959 point 1): the pass holds it across its own
   * passes. A pass with none never waits (tests). */
  registryBackoff?: RegistryBackoff;
  /** The clock the waits and the attempts are read against; `Date.now` by
   * default, so a test can move time forward without waiting. */
  now?: () => number;
  /** The copy an update of this engine kept aside and never settled (the app
   * was stopped in the middle of it); null when there is none. */
  kept?: (engine: TestedEngine) => PreviousCopy | null;
  /** This engine's command in the app's own prefix, null when the copy in
   * place is missing. */
  command?: (engine: TestedEngine) => string | null;
  /** The engines of the lock; the shipped lock by default. */
  engines?: () => readonly TestedEngine[];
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

/** Two accounts on one install are decided once per pass: the install and
 * the tested version, not the instance. */
export function updateAttemptKey(cliPath: string, testedVersion: string): string {
  return `${cliPath} ${testedVersion}`;
}

/** True when the last attempt at this tested version did not take here: it
 * is not tried again until the lock names another version. An attempt npm
 * could not make for the network or the registry is never kept (`retry`). */
export function triedHere(last: { version: string; status: string } | null, testedVersion: string): boolean {
  return last !== null && last.version === testedVersion && last.status !== "updated";
}

/** Attempts kept in this process only (tests, a host without a data folder). */
export function memoryAttempts(): UpdateAttempts {
  const byEngine = new Map<string, { version: string; status: string }>();
  return {
    last: (engine) => byEngine.get(engine.id) ?? null,
    record: (engine, attempt) => {
      byEngine.set(engine.id, { version: attempt.version, status: attempt.status });
    },
  };
}

/** What this machine waits before it asks one engine's package registry again.
 * Kept in this process only: a restart is one attempt of its own, and the
 * version's own fate is kept across restarts (`UpdateAttempts`). */
export interface RegistryBackoff {
  /** How long this engine is still left alone, in ms; 0: it may be asked. */
  wait(engine: TestedEngine, at: number): number;
  /** npm could not reach the registry: the next wait is longer. */
  failed(engine: TestedEngine, at: number): void;
  /** npm answered: whatever it said of the version, the waiting is over. */
  reached(engine: TestedEngine): void;
}

/** How long to wait after `failures` failures in a row: six hours, then
 * doubling, to the cap. */
export function registryBackoffMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(REGISTRY_BACKOFF_MS * 2 ** (failures - 1), REGISTRY_BACKOFF_MAX_MS);
}

/** The backoff this process remembers, one streak of failures per engine. */
export function memoryRegistryBackoff(): RegistryBackoff {
  const streaks = new Map<string, { failures: number; until: number }>();
  return {
    wait: (engine, at) => {
      const streak = streaks.get(engine.id);
      return streak ? Math.max(0, streak.until - at) : 0;
    },
    failed: (engine, at) => {
      const failures = (streaks.get(engine.id)?.failures ?? 0) + 1;
      streaks.set(engine.id, { failures, until: at + registryBackoffMs(failures) });
    },
    reached: (engine) => {
      streaks.delete(engine.id);
    },
  };
}

/** A pass run with no backoff of its own never waits on a registry. */
const fallbackBackoff: RegistryBackoff = { wait: () => 0, failed: () => {}, reached: () => {} };

function reason(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim().slice(0, 300);
  return text ? (/[.!?]$/.test(text) ? text : `${text}.`) : "no reason given.";
}

type Slot = NonNullable<EngineUpdateDeps["slot"]>;

const directSlot: Slot = <T,>(_label: string, run: () => Promise<T>) => run();

/** The lock entry an instance's driver answers to. */
function testedFor(deps: EngineUpdateDeps, target: EngineUpdateTarget): TestedEngine | null {
  // The pi lock entry describes a different package and executable.
  if (isOmp(target.instanceId, target.driverKind)) return null;
  return (deps.tested ?? testedEngineForDriver)(target.driverKind);
}

/** The copy an update of `engine` kept aside and never settled; null when
 * there is none or it cannot be read. */
function keptCopy(deps: EngineUpdateDeps, engine: TestedEngine): PreviousCopy | null {
  try {
    return deps.kept?.(engine) ?? null;
  } catch {
    return null;
  }
}

/** #5699 review 2, point 1: the app was stopped between moving the copy
 * that ran aside and settling it (killed, a crash, a power cut). The kept
 * copy goes back when the copy in place is missing or does not start, and
 * is let go when the copy in place starts. Runs at boot and at the start of
 * every pass; nothing to do (no kept copy) costs one folder read per engine.
 *
 * #5699 review 3, point 5: for the whole recovery of each engine, its
 * executables are taken in `inFlight` (Settings' Install and the page's
 * Update refuse while they are) and every instance running it is held (no
 * turn starts on it, no picker offers it), as an update takes them; Settings
 * is read again for each engine as it is taken, and once more right before
 * the copy in place is replaced, so nothing writes into a folder being
 * swapped. */
export async function recoverInterruptedUpdates(deps: EngineUpdateDeps): Promise<string[]> {
  if (!deps.kept) return [];
  const log = deps.log ?? ((line: string) => console.log(line));
  const slot = deps.slot ?? directSlot;
  const settled: string[] = [];
  let env: NodeJS.ProcessEnv | null = null;
  for (const engine of (deps.engines ?? testedEngines)()) {
    if (engine.kind !== "npm" || !engine.package) continue;
    if (!keptCopy(deps, engine)) continue;
    // Every instance this engine runs, whatever its account, and the
    // executables they name (the keys Settings' Install and the page's
    // Update take); the engine's own command name too, an instance's default.
    const sharing = deps.targets().filter((target) => testedFor(deps, target)?.id === engine.id);
    const clis = [...new Set([engine.bin, ...sharing.map((target) => target.cli.trim())].filter(Boolean))];
    // Settings or the page's Update is writing this engine right now: what is
    // in place may be half written, and is theirs to finish.
    if (deps.settingsBusy?.() || clis.some((cli) => deps.inFlight?.has(cli))) continue;
    for (const cli of clis) deps.inFlight?.add(cli);
    const release = deps.hold?.(sharing.map((target) => target.instanceId)) ?? (() => {});
    try {
      const probeEnv = (env ??= deps.env());
      if (await recoverOne({ deps, engine, env: probeEnv, slot, log, sharing })) settled.push(engine.id);
    } finally {
      for (const cli of clis) deps.inFlight?.delete(cli);
      release();
    }
  }
  return settled;
}

interface RecoveryContext {
  deps: EngineUpdateDeps;
  engine: TestedEngine;
  env: NodeJS.ProcessEnv;
  slot: Slot;
  log: (line: string) => void;
  /** The instances running this engine. */
  sharing: readonly EngineUpdateTarget[];
}

/** One engine's kept copy, settled while its executables are taken and its
 * instances held. False when it was left for the next pass. */
async function recoverOne({ deps, engine, env, slot, log, sharing }: RecoveryContext): Promise<boolean> {
  const inPlace = deps.command?.(engine) ?? null;
  const starts = inPlace ? await slot(`engine ${engine.id} check`, () => deps.probe(inPlace, env)).then(() => true, () => false) : false;
  // Read again after the probe: the copy kept aside is the one settled.
  const kept = keptCopy(deps, engine);
  if (!kept) return false;
  if (starts) {
    try {
      kept.discard();
    } catch {
      /* the next pass lets it go */
    }
    log(`[engines] ${engine.id}: an update was stopped before it finished; the copy in place starts, so the copy kept aside (${kept.version ?? "unknown version"}) is let go`);
    return true;
  }
  // Checked again right before the copy in place is replaced: Settings
  // started changing the engines while the copy was probed.
  if (deps.settingsBusy?.()) {
    log(`[engines] ${engine.id}: an update was stopped before it finished; Settings is changing the engines, so the copy kept aside (${kept.version ?? "unknown version"}) is put back at the next pass`);
    return false;
  }
  try {
    kept.restore();
  } catch (error) {
    log(`[engines] ${engine.id}: an update was stopped before it finished and the copy in place ${inPlace ? "does not start" : "is missing"}; putting the kept copy back failed: ${reason(error)} The next pass tries again.`);
    return false;
  }
  const back = deps.command?.(engine) ?? null;
  const restarted = back ? await slot(`engine ${engine.id} check`, () => deps.probe(back, env)).then(() => true, () => false) : false;
  log(`[engines] ${engine.id}: an update was stopped before it finished and the copy in place ${inPlace ? "did not start" : "was missing"}; the copy kept aside (${kept.version ?? "unknown version"}) is back in place${restarted ? " and starts" : ", but it does not start either"}`);
  for (const target of sharing) deps.afterUpdate?.(target);
  return true;
}

/** One idle pass: every engine the app owns that is behind, one at a time. */
export async function runEngineUpdatePass(deps: EngineUpdateDeps): Promise<EngineUpdateReport[]> {
  const find = deps.find ?? findCliCandidates;
  const slot: Slot = deps.slot ?? directSlot;
  const log = deps.log ?? ((line: string) => console.log(line));
  const attempts = deps.attempts ?? null;
  const backoff = deps.registryBackoff ?? fallbackBackoff;
  const now = deps.now ?? (() => Date.now());
  const reports: EngineUpdateReport[] = [];
  // Settings is replacing these engines right now: its own install wins.
  if (deps.settingsBusy?.()) return reports;
  // An update the app was stopped in the middle of is settled first.
  await recoverInterruptedUpdates({ ...deps, log, slot });
  const env = deps.env();
  const targets = deps.targets();
  // Two accounts of one provider share one executable: decide for it once.
  const seen = new Set<string>();
  for (const target of targets) {
    const cli = target.cli.trim();
    if (!cli) continue;
    const engine = testedFor(deps, target);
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
    if (seen.has(key)) continue;
    // Tried on this machine already, this start or an earlier one: the next
    // release's tested version is tried again.
    if (triedHere(attempts?.last(engine) ?? null, engine.version)) continue;
    // #5959 point 1: npm could not reach this engine's package
    // registry a while ago. The engine is left entirely alone until the wait is
    // over: no probe, no model call on the person's account, no hold on its
    // instances, and no npm run that may sit out its whole timeout.
    const waiting = backoff.wait(engine, now());
    if (waiting > 0) continue;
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
    const base = { instanceId: target.instanceId, engine: engine.id, cli, from, to: engine.version };
    // The model probe goes through the person's own account on this
    // executable, never one an organization provides; none: no probe.
    const probeAccount = sharing.find((other) => deps.ownAccount?.(other.instanceId) ?? true)?.instanceId ?? null;
    let outcome: EngineUpdateReport;
    try {
      log(`[engines] ${engine.id}: ${from} is older than the version this release was tested with (${engine.version}); updating`);
      outcome = await updateOne({ deps, engine, path, env, base, slot, log, instanceIds: sharing.map((other) => other.instanceId), probeAccount });
    } finally {
      deps.inFlight?.delete(cli);
      release();
      // Whatever happened, npm may have replaced files under this executable.
      deps.afterUpdate?.(target);
    }
    // #5699 review 3, point 2: npm failed for the network or the registry (a
    // wake before the Wi-Fi is back): that says nothing about the version, so
    // it is not kept as tried and the next pass asks npm for it again.
    // #5959 point 1: the next pass is now a while away, so one
    // registry that cannot be reached costs one attempt and not one an hour.
    // The rule is that an npm which answered ends the waiting, whatever it was
    // asked for: when the way back to the previous copy reached the registry
    // (`npmReached`), the registry is up again and the next pass may ask it.
    if (outcome.retry && !outcome.npmReached) {
      backoff.failed(engine, now());
      log(`[engines] ${engine.id}: the package registry did not answer; it is asked again in ${waitWords(backoff.wait(engine, now()))}`);
    } else {
      backoff.reached(engine);
    }
    if (!outcome.retry) {
      try {
        (attempts ?? fallbackAttempts).record(engine, { version: engine.version, from, status: outcome.status, at: now() });
      } catch (error) {
        log(`[engines] ${engine.id}: what this update did could not be saved: ${reason(error)}`);
      }
    }
    reports.push(outcome);
  }
  return reports;
}

/** A pass run with no attempts of its own records nowhere. */
const fallbackAttempts: UpdateAttempts = { last: () => null, record: () => {} };

/** How many, in the words of a log line. */
function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** How long a registry is being waited out, in the words of a log line. */
function waitWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes < 60 ? plural(minutes, "minute") : plural(Math.max(1, Math.round(minutes / 60)), "hour");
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
  /** The person's own account the model probe goes through, null when the
   * executable has none. */
  probeAccount: string | null;
}

const FAILURE_WORDS: Record<UpdateFailure, string> = {
  notStarting: "it does not start",
  noAnswer: "it starts, but no model answers through it",
  notFinished: "the update did not finish",
};

async function updateOne(ctx: UpdateContext): Promise<EngineUpdateReport> {
  const { deps, engine, env, base, slot, log, instanceIds } = ctx;
  // A model answers through the copy that runs now, or there is nothing to
  // compare the new one against (no sign-in, no one-shot call, a limit, no
  // account of the person's own on this executable).
  const before = await modelCheck(ctx).catch((): ModelCheck => "skipped");
  // The copy that runs now stays on disk until the new one is proved.
  let previous: PreviousCopy | null = null;
  try {
    previous = deps.setAside?.(engine) ?? null;
  } catch {
    previous = null;
  }
  let installError: string | null = null;
  // npm failed for the network or the registry: waited out, never kept as tried
  let retry = false;
  try {
    await slot(`engine ${engine.id} update`, () => deps.install(engine, engine.version, base.cli, env));
  } catch (error) {
    installError = reason(error);
    retry = deps.retryLater?.(error) ?? false;
  }
  // npm never reached the registry: the version is asked for again once it
  // answers, on the pass that follows the wait (REGISTRY_BACKOFF_MS).
  const again = retry ? "when the package registry answers" : "with the next release";
  const retried = retry ? { retry: true as const } : {};
  let failure: UpdateFailure;
  let detail: string;
  if (installError === null) {
    const started = await verify(ctx);
    if (started.ok) {
      const silent = before === "answered" ? await modelAnswersAgain(ctx) : null;
      if (silent === null) {
        try { previous?.discard(); } catch { /* a leftover copy is let go by the next pass */ }
        deps.settled?.(instanceIds);
        log(`[engines] ${engine.id}: now on ${started.version || engine.version}, the version this release was tested with`);
        return { ...base, status: "updated" };
      }
      failure = "noAnswer";
      detail = silent;
    } else {
      failure = "notStarting";
      detail = started.error;
    }
    log(`[engines] ${engine.id}: ${engine.version} is installed, but ${FAILURE_WORDS[failure]}: ${detail} Putting ${base.from} back.`);
  } else {
    log(`[engines] ${engine.id}: ${base.from} is older than the tested version (${engine.version}), but the update did not run: ${installError}`);
    // Nothing was kept aside: when the copy there still starts, npm left it
    // as it was and nothing needs putting back.
    if (!previous) {
      const still = await verify(ctx);
      if (still.ok) {
        deps.settled?.(instanceIds);
        log(`[engines] ${engine.id}: ${base.from} still starts. Nothing changed; the tested version ${engine.version} will be tried again ${again}.`);
        return { ...base, status: "install-failed", error: installError, ...retried };
      }
    }
    // npm may have replaced files before it failed: whatever it left goes,
    // and the copy that ran comes back.
    failure = "notFinished";
    detail = installError;
  }
  const back = await rollback(ctx, previous);
  const status: UpdateStatus = installError === null ? "restored" : "install-failed";
  // The way back is often what proves the registry answers again: an npm that
  // answered ends the waiting, even one that only put the previous copy back.
  const answered = back.npmReached ? { npmReached: true as const } : {};
  if (back.ok) {
    deps.settled?.(instanceIds);
    log(`[engines] ${engine.id}: back on ${base.from}, which starts; the tested version ${engine.version} will be tried again ${again}`);
    return { ...base, status, error: installError ?? `${FAILURE_WORDS[failure]}: ${detail}`, ...retried, ...answered };
  }
  const why = back.error;
  log(`[engines] ${engine.id}: ${engine.version} did not take, ${FAILURE_WORDS[failure]}: ${detail} Putting ${base.from} back failed too: ${why}`);
  deps.failed?.(instanceIds, { from: base.from, to: engine.version, failure, detail, reason: why });
  return { ...base, status: "restore-failed", error: why, ...retried, ...answered };
}

/** #5699 review 2, point 5: one answer that went wrong is not a verdict on
 * the new copy. Null when a model answered (or there was nothing to judge
 * by: a limit, a sign-in to renew, no network), else what the second try said. */
async function modelAnswersAgain(ctx: UpdateContext): Promise<string | null> {
  let said = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await modelCheck(ctx);
      return null;
    } catch (error) {
      said = reason(error);
    }
  }
  return said;
}

/** What putting the previous copy back gave: whether it starts, and whether
 * npm reached the package registry getting it there. */
type Rollback = { ok: true; npmReached: boolean } | { ok: false; error: string; npmReached: boolean };

/** The copy that ran before goes back: the one kept on disk, else its version
 * from npm. Then it must start. `npmReached` says whether npm got as far as
 * the package registry on the way: the registry answering is news the pass
 * needs for its own waiting, whatever it was being asked to install. */
async function rollback(ctx: UpdateContext, previous: PreviousCopy | null): Promise<Rollback> {
  const { deps, engine, env, base, slot } = ctx;
  let restored = false;
  let npmReached = false;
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
      npmReached = true;
    } catch (error) {
      // The same reading as the install this attempt came back from: an npm
      // that failed for the network never saw the registry, and one that
      // failed on what the registry said did see it.
      npmReached = !(deps.retryLater?.(error) ?? false);
      const still = await verify(ctx);
      return still.ok ? { ok: true, npmReached } : { ok: false, error: reason(error), npmReached };
    }
  }
  const started = await verify(ctx);
  return started.ok ? { ok: true, npmReached } : { ok: false, error: started.error, npmReached };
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

/** One small model call through the person's own account on this engine,
 * when the host offers one. */
function modelCheck(ctx: UpdateContext): Promise<ModelCheck> {
  const { deps, engine, slot, probeAccount } = ctx;
  const probe = deps.modelProbe;
  if (!probe || !probeAccount) return Promise.resolve("skipped");
  return slot(`engine ${engine.id} model check`, () => probe(probeAccount));
}

/** The periodic pass: an update the app was stopped in the middle of is
 * settled right away (boot), then the first pass past `FIRST_PASS_DELAY_MS`,
 * then every `PASS_INTERVAL_MS`, each wait spread at random. One at a time. */
export function startEngineTestedUpdates(deps: EngineUpdateDeps): { stop(): void } {
  const log = deps.log ?? ((line: string) => console.log(line));
  const random = deps.random ?? Math.random;
  const attempts = deps.attempts ?? memoryAttempts();
  // One registry's failures are remembered across this service's passes: each
  // pass is a new call, and the wait only grows if the streak survives them.
  const backoff = deps.registryBackoff ?? memoryRegistryBackoff();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let running: Promise<unknown> | null = null;
  const track = (work: Promise<unknown>, what: string) => {
    running = work
      .catch((error: unknown) => {
        log(`[engines] ${what} could not finish: ${reason(error)}`);
      })
      .finally(() => {
        running = null;
      });
  };
  const pass = () => {
    if (running) return;
    track(runEngineUpdatePass({ ...deps, attempts, registryBackoff: backoff, log }), "the tested-version pass");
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
  // Boot: a copy an update kept aside before the app stopped is settled now,
  // not ten minutes in (an engine left missing would fail every turn till then).
  track(recoverInterruptedUpdates({ ...deps, log }), "settling an update stopped in the middle");
  schedule(FIRST_PASS_DELAY_MS + Math.floor(random() * PASS_SPREAD_MS));
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
