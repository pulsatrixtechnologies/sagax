// How the server wires the tested-version pass (server/engines/
// engine-tested-update.ts, #5699) to its registry, its turn rules and npm.
//
// Typed on purpose: server/index.ts is not type-checked, and the first wiring
// there handed installNpmEngine its version where the options go, so the
// version, the executable and the environment were lost and a rollback
// reinstalled the broken version while saying it was restored. Everything the
// pass does to the machine goes through this file, so the compiler checks it.
import type { ProviderInstance, ProviderSnapshot } from "../contracts.ts";
import type { ProviderRegistry } from "../harness/registry.ts";
import { personWord, type PersonLanguage } from "../people/person-words.ts";
import { problemReason } from "../org/org-problem-log.ts";
import { isEngineLimitWords } from "../../shared/engine-limit-words.ts";
import { subscriptionSignInRefused } from "./engine-access.ts";
import {
  enginesBinDir,
  installNpmEngine,
  isAppInstalledCli,
  keptNpmEngine,
  npmEngineCommand,
  recordTestedUpdateAttempt,
  setAsideNpmEngine,
  testedUpdateAttempt,
} from "./engine-install.ts";
import type { EngineUpdateDeps, EngineUpdateFailure, ModelCheck } from "./engine-tested-update.ts";
import { probeVersion } from "./engines-self-check.ts";

/** The words of the model probe: one short answer, no tools, no thinking. */
export const MODEL_PROBE_PROMPT = "Reply with the single word OK.";
/** A model probe longer than this, status read included, is no answer. */
export const MODEL_PROBE_TIMEOUT_MS = 120_000;

/** The instances held from turns and pickers (HeldInstances in server/index.ts:
 * each holder's hold is counted, server/engines/instance-holds.ts). */
export interface InstanceHolds {
  add(instanceId: string): unknown;
  delete(instanceId: string): unknown;
  has(instanceId: string): boolean;
  readonly size: number;
}

/** What the server lends the pass. */
export interface EngineTestedUpdateHost {
  registry: Pick<ProviderRegistry, "entries" | "cliTarget" | "forgetSnapshots" | "get">;
  /** True when this server's image owns the instance's engine (engine_pinned). */
  pinned: (instanceId: string) => boolean;
  /** The selections a running turn holds now (busyProviderSelections). */
  busySelections: () => readonly { instanceId: string }[];
  /** The instances an engine process is up for without a running turn being
   * flagged busy: a pre-warm (the person opened a conversation or types in
   * it, a routine is about to start) and a turn's engine while it starts.
   * null: a warm whose engine is not known, which holds every engine. */
  warmInstances?: () => Iterable<string | null>;
  /** True when this account is the person's own: the only kind the model
   * probe may spend (M-20261128-333). Never an account an organization
   * provides: a Company account on a desktop linked to an organization, or
   * an organization server's accounts. */
  personalAccount?: (instanceId: string) => boolean;
  /** True while Settings writes the provider configuration. */
  providerConfigBusy: () => boolean;
  /** Instances no turn starts on and no picker offers: Settings holds the
   * engines it replaces here, and so does the pass for the whole update. */
  providerInstancesChanging: InstanceHolds;
  /** Executables being installed or updated: the page's Update, Settings'
   * Install and the pass, one at a time per executable. */
  updatesInFlight: Set<string>;
  /** The environment an engine CLI is probed with (credentials stripped). */
  env: () => NodeJS.ProcessEnv;
  /** An engine process slot for a probe or an install (engineStartGate). */
  slot: <T>(label: string, run: () => Promise<T>) => Promise<T>;
  /** What the engine rows say about an update that left an engine broken. */
  notices: EngineUpdateNotices;
  /** The data folder holding the app's npm prefix; the server's by default. */
  baseDir?: string;
  /** `<cli> --version`; the boot self-check's probe by default. */
  probe?: (cliPath: string, env: NodeJS.ProcessEnv) => Promise<string>;
  log?: (line: string) => void;
}

/** Which executables a running turn or a warm engine process holds right
 * now. One whose executable cannot be resolved holds every engine: nothing is
 * known about what it is running, so nothing moves. */
export function busyExecutables(host: Pick<EngineTestedUpdateHost, "registry" | "busySelections" | "warmInstances">): { all: boolean; clis: Set<string> } {
  const clis = new Set<string>();
  const instanceIds: (string | null)[] = [...host.busySelections().map((selection) => selection.instanceId), ...(host.warmInstances?.() ?? [])];
  for (const instanceId of instanceIds) {
    const cli = instanceId ? host.registry.cliTarget(instanceId)?.cli?.trim() : undefined;
    if (!cli) return { all: true, clis };
    clis.add(cli);
  }
  return { all: false, clis };
}

/** #5699 review 2, point 5: a model call that failed for a reason that is
 * not the engine's (a usage limit or credit, a sign-in to renew, the network,
 * the provider overloaded) says nothing about the copy on disk: "skipped",
 * before the update as after it. */
export function notTheEnginesFault(message: string): boolean {
  if (!message) return false;
  if (isEngineLimitWords(message) || subscriptionSignInRefused(message)) return true;
  return ["rate_limited", "quota", "auth", "network", "provider_unavailable"].includes(problemReason("failed", message));
}

/** One small model call through `instance`: its status read first (the read
 * Settings and the model picker make, which runs the CLI), then a one-shot
 * answer when the engine has one and is signed in. All of it within
 * `timeoutMs` (#5699 review 2, point 8: a status read that hangs is no
 * answer either, and the pass holds the engine while it waits). */
export async function probeInstanceModel(instance: ProviderInstance | null, timeoutMs: number = MODEL_PROBE_TIMEOUT_MS): Promise<ModelCheck> {
  if (!instance) return "skipped";
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`no answer within ${Math.round(timeoutMs / 1000)} seconds`));
    }, timeoutMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([askOnce(instance, controller.signal), deadline]);
  } catch (error) {
    if (notTheEnginesFault(error instanceof Error ? error.message : String(error))) return "skipped";
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function askOnce(instance: ProviderInstance, signal: AbortSignal): Promise<ModelCheck> {
  const snapshot = await instance.snapshot();
  if (signal.aborted) return "skipped";
  if (snapshot.state !== "available") throw new Error(snapshot.reason?.trim() || "the engine is not available");
  if (snapshot.authenticated === false) return "skipped";
  if (!instance.generateText && !instance.generateMemoryText) return "skipped";
  const options = { maxTokens: 16, noThinking: true, signal };
  const answer = await (instance.generateText ? instance.generateText(MODEL_PROBE_PROMPT, options) : instance.generateMemoryText!(MODEL_PROBE_PROMPT, options));
  if (!answer.trim()) throw new Error("the model gave an empty answer");
  return "answered";
}

/** The pass's dependencies, from the server's own parts. */
export function engineTestedUpdateDeps(host: EngineTestedUpdateHost): EngineUpdateDeps {
  const binDir = enginesBinDir(host.baseDir);
  const probe = host.probe ?? ((cliPath: string, env: NodeJS.ProcessEnv) => probeVersion(cliPath, env));
  return {
    targets: () => host.registry.entries().flatMap((entry) => {
      const target = host.registry.cliTarget(entry.instanceId);
      return target?.cli ? [{ instanceId: entry.instanceId, driverKind: target.driverKind, cli: target.cli }] : [];
    }),
    pinned: (instanceId) => host.pinned(instanceId),
    appCopy: (cli) => isAppInstalledCli(cli, binDir),
    busy: (cli) => {
      const held = busyExecutables(host);
      return held.all || held.clis.has(cli);
    },
    settingsBusy: () => host.providerConfigBusy() || host.providerInstancesChanging.size > 0,
    hold: (instanceIds) => {
      // Holds are counted per holder (HeldInstances): Settings may hold one
      // of these too, and neither releases the other's.
      for (const id of instanceIds) host.providerInstancesChanging.add(id);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        for (const id of instanceIds) host.providerInstancesChanging.delete(id);
      };
    },
    env: host.env,
    install: async (engine, version, cli, env) => {
      if (!engine.package) throw new Error(`${engine.name} is not installed with npm`);
      await installNpmEngine(engine.package, { version, cli, env, baseDir: host.baseDir });
    },
    setAside: (engine) => (engine.package ? setAsideNpmEngine(engine.package, { baseDir: host.baseDir }) : null),
    kept: (engine) => (engine.package ? keptNpmEngine(engine.package, { baseDir: host.baseDir }) : null),
    command: (engine) => (engine.package ? npmEngineCommand(engine.package, engine.bin, { baseDir: host.baseDir }) : null),
    attempts: {
      last: (engine) => (engine.package ? testedUpdateAttempt(engine.package, host.baseDir) : null),
      record: (engine, attempt) => {
        if (engine.package) recordTestedUpdateAttempt(engine.package, attempt, host.baseDir);
      },
    },
    probe,
    modelProbe: (instanceId) => {
      // read the copy on disk now, not a status from before the install
      host.registry.forgetSnapshots();
      return probeInstanceModel(host.registry.get(instanceId));
    },
    // no account check given: none is the person's own, so no model call
    ownAccount: (instanceId) => host.personalAccount?.(instanceId) ?? false,
    failed: (instanceIds, failure) => host.notices.record(instanceIds, failure),
    settled: (instanceIds) => host.notices.clear(instanceIds),
    inFlight: host.updatesInFlight,
    slot: host.slot,
    // the copy on disk changed: the next Settings read or turn reads the new
    // one, as the page's own Update leaves it (no probe burst of our own)
    afterUpdate: () => host.registry.forgetSnapshots(),
    log: host.log ?? ((line) => console.log(line)),
  };
}

/** The sentence an engine's row shows when the pass left it broken, in the
 * reader's language (#5699 review 2, point 4). */
export function engineUpdateFailureWords(failure: EngineUpdateFailure, language: PersonLanguage): string {
  return personWord(language, "engines.testedUpdate.restoreFailed", {
    from: failure.from,
    to: failure.to,
    failure: personWord(language, `engines.testedUpdate.failure.${failure.failure}`, { detail: failure.detail }),
    reason: failure.reason,
  });
}

/** What an engine's row says after the pass left that engine broken: once,
 * as the reason the row already shows for an engine that does not start, and
 * only while it does not. A read that finds the engine available again (the
 * person installed it again) ends it. */
export class EngineUpdateNotices {
  private readonly notes = new Map<string, EngineUpdateFailure>();

  record(instanceIds: readonly string[], failure: EngineUpdateFailure): void {
    for (const id of instanceIds) this.notes.set(id, failure);
  }

  clear(instanceIds: readonly string[]): void {
    for (const id of instanceIds) this.notes.delete(id);
  }

  has(instanceId: string): boolean {
    return this.notes.has(instanceId);
  }

  overlay<T extends { instanceId: string; snapshot: ProviderSnapshot }>(instance: T, language: PersonLanguage): T {
    const note = this.notes.get(instance.instanceId);
    if (!note) return instance;
    if (instance.snapshot.state === "available") {
      this.notes.delete(instance.instanceId);
      return instance;
    }
    return { ...instance, snapshot: { ...instance.snapshot, reason: engineUpdateFailureWords(note, language) } };
  }
}
