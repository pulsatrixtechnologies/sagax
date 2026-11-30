// How the server wires the tested-version pass (server/engines/
// engine-tested-update.ts, #5699) to its registry, its turn rules and npm.
//
// Typed on purpose: server/index.ts is not type-checked, and the first wiring
// there handed installNpmEngine its version where the options go, so the
// version, the executable and the environment were lost and a rollback
// reinstalled the broken version while saying it was restored. Everything the
// pass does to the machine goes through this file, so the compiler checks it.
// server/index.ts itself only creates, starts and stops it
// (createEngineTestedUpdates) and lends its parts by name.
import type { ProviderInstance, ProviderSnapshot } from "../contracts.ts";
import type { ProviderRegistry } from "../harness/registry.ts";
import { personWord, type PersonLanguage } from "../people/person-words.ts";
import { problemReason } from "../org/org-problem-log.ts";
import { isEngineLimitWords } from "../../shared/engine-limit-words.ts";
import { subscriptionSignInRefused } from "./engine-access.ts";
import {
  NpmRunError,
  enginesBinDir,
  installNpmEngine,
  isAppInstalledCli,
  keptNpmEngine,
  npmEngineCommand,
  recordTestedUpdateAttempt,
  setAsideNpmEngine,
  testedUpdateAttempt,
} from "./engine-install.ts";
import { busyProviderSelections } from "../routes/instances.ts";
import { engineStartGate } from "./engine-start-gate.ts";
import { startEngineTestedUpdates, type EngineUpdateDeps, type EngineUpdateFailure, type ModelCheck } from "./engine-tested-update.ts";
import { probeVersion } from "./engines-self-check.ts";

/** The words of the model probe: one short answer, no tools, no thinking. */
export const MODEL_PROBE_PROMPT = "Reply with the single word OK.";
/** A model probe longer than this, status read included, is no answer. */
export const MODEL_PROBE_TIMEOUT_MS = 120_000;

/** The instances held from turns and pickers (HeldInstances in server/index.ts:
 * each holder's hold is counted, server/engines/instance-holds.ts). */
export interface InstanceHolds extends Iterable<string> {
  add(instanceId: string): unknown;
  delete(instanceId: string): unknown;
  has(instanceId: string): boolean;
  /** How many holds `instanceId` has, whoever took them. */
  holders(instanceId: string): number;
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

/** The reasons `problemReason` gives a failure that is the network's or the
 * registry's, never the release's. */
const NETWORK_OR_REGISTRY = new Set(["network", "timeout", "provider_unavailable", "rate_limited"]);

/** #5699 review 3, point 2: npm ran and failed for the network or the
 * registry (offline, a name that does not resolve, a connection cut or timed
 * out, the registry limiting, overloaded or failing). That says nothing about
 * the version asked for: the pass tries it again at its next pass instead of
 * keeping it as tried. A version npm does not have, a copy that installed and
 * does not start, and npm missing are not this. */
export function networkOrRegistryFailure(error: unknown): boolean {
  if (!(error instanceof NpmRunError)) return false;
  return NETWORK_OR_REGISTRY.has(problemReason("failed", error.message)) || /\bE5\d\d\b|\b5\d\d (?:internal server error|bad gateway|gateway time-?out)\b/i.test(error.message);
}

/** The pass's dependencies, from the server's own parts. */
export function engineTestedUpdateDeps(host: EngineTestedUpdateHost): EngineUpdateDeps {
  const binDir = enginesBinDir(host.baseDir);
  const probe = host.probe ?? ((cliPath: string, env: NodeJS.ProcessEnv) => probeVersion(cliPath, env));
  const changing = host.providerInstancesChanging;
  /** The holds this pass took itself, per instance. */
  const own = new Map<string, number>();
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
    // Settings (or a reload) holds an instance the pass does not, or holds
    // one the pass holds too: the pass's own holds are not Settings'
    // (review 3, point 5: read again with the pass's holds in place).
    settingsBusy: () => host.providerConfigBusy() || [...changing].some((id) => changing.holders(id) > (own.get(id) ?? 0)),
    hold: (instanceIds) => {
      // Holds are counted per holder (HeldInstances): Settings may hold one
      // of these too, and neither releases the other's.
      for (const id of instanceIds) {
        changing.add(id);
        own.set(id, (own.get(id) ?? 0) + 1);
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        for (const id of instanceIds) {
          changing.delete(id);
          const left = (own.get(id) ?? 1) - 1;
          if (left > 0) own.set(id, left);
          else own.delete(id);
        }
      };
    },
    env: host.env,
    install: async (engine, version, cli, env) => {
      if (!engine.package) throw new Error(`${engine.name} is not installed with npm`);
      await installNpmEngine(engine.package, { version, cli, env, baseDir: host.baseDir });
    },
    retryLater: networkOrRegistryFailure,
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

type BusySelectionDeps = Parameters<typeof busyProviderSelections>[0];

/** What the pass reads from server/index.ts, by the names its leaf host
 * (getLeafHost) gives them: server/index.ts may not grow (the size ratchet,
 * #5699 review 3, point 1), so it lends these by name rather than in a block
 * of its own. Every name is checked against the leaf host's getters by
 * engine-tested-update-host.test.ts. */
export interface EngineTestedUpdateServer {
  registry: EngineTestedUpdateHost["registry"];
  /** The image's own check of an instance's engine, null when the image does
   * not own it (engines.lock.json, engine_pinned). */
  selfCheckedEngine: (instanceId: string) => unknown;
  store: {
    readonly bots: ReturnType<BusySelectionDeps["bots"]>;
    tasks: BusySelectionDeps["tasks"];
    botByThread(threadId: string): { id: string } | null | undefined;
  };
  threadBusy: BusySelectionDeps["threadBusy"];
  botForThread: BusySelectionDeps["botForThread"];
  activeGroupTurnForBot: (botId: string) => unknown;
  /** The engine a turn starts on, from the moment it starts. */
  runningTurnEngines: { values(): Iterable<{ instanceId: string } | null | undefined> };
  /** The conversations whose engine process is pre-warmed. */
  threadPrewarm: { threads(): readonly string[] };
  threadEngineId: (botId: string, threadId: string) => string | null | undefined;
  IDENTITY: { kind: string };
  /** The Company accounts of a desktop linked to an organization. */
  managedDesktop: { owns(instanceId: string): boolean };
  providerConfigBusy: boolean;
  providerInstancesChanging: InstanceHolds;
  claudeUpdatesInFlight: Set<string>;
  cliProbeEnvironment: () => NodeJS.ProcessEnv;
  companyShutdown: boolean;
}

const SERVER_NAMES: Record<keyof EngineTestedUpdateServer, true> = {
  registry: true,
  selfCheckedEngine: true,
  store: true,
  threadBusy: true,
  botForThread: true,
  activeGroupTurnForBot: true,
  runningTurnEngines: true,
  threadPrewarm: true,
  threadEngineId: true,
  IDENTITY: true,
  managedDesktop: true,
  providerConfigBusy: true,
  providerInstancesChanging: true,
  claudeUpdatesInFlight: true,
  cliProbeEnvironment: true,
  companyShutdown: true,
};

/** The leaf host names the pass reads (the guard test checks each). */
export const ENGINE_TESTED_UPDATE_SERVER_NAMES = Object.keys(SERVER_NAMES) as (keyof EngineTestedUpdateServer)[];

/** The pass's host from the server's parts, each read when it is used. */
export function engineTestedUpdateHostOf(server: () => EngineTestedUpdateServer, notices: EngineUpdateNotices): EngineTestedUpdateHost {
  const parts = server();
  return {
    registry: parts.registry,
    pinned: (instanceId) => server().selfCheckedEngine(instanceId) !== null,
    busySelections: () => {
      const s = server();
      return busyProviderSelections({
        bots: () => s.store.bots,
        tasks: (botId) => s.store.tasks(botId),
        threadBusy: s.threadBusy,
        botForThread: s.botForThread,
        activeGroupTurnForBot: (botId) => Boolean(s.activeGroupTurnForBot(botId)),
      });
    },
    // #5699 review 2, point 10: a pre-warmed engine process, and a turn's
    // engine while it starts, hold their executable like a running turn
    warmInstances: () => {
      const s = server();
      return [
        ...[...s.runningTurnEngines.values()].map((engine) => engine?.instanceId ?? null),
        ...s.threadPrewarm.threads().map((threadId) => {
          const bot = s.store.botByThread(threadId);
          return (bot && s.threadEngineId(bot.id, threadId)) || null;
        }),
      ];
    },
    // M-20261128-333: the model probe spends only the person's own account,
    // never a Company account on a desktop linked to an organization, nor
    // an organization server's (no admin setting allows it for this probe)
    personalAccount: (instanceId) => server().IDENTITY.kind !== "perspicax" && !server().managedDesktop.owns(instanceId),
    providerConfigBusy: () => server().providerConfigBusy,
    providerInstancesChanging: parts.providerInstancesChanging,
    // the page's Update, Settings' Install and this pass: one per executable
    updatesInFlight: parts.claudeUpdatesInFlight,
    env: () => server().cliProbeEnvironment(),
    slot: (label, run) => engineStartGate.run("probe", label, run),
    notices,
    log: (line) => console.log(line),
  };
}

/** server/index.ts's whole wiring of the pass (#5699, D-20261115-054): an
 * engine this app installed from Settings is kept at the version this release
 * was tested with (engines.lock.json), between turns, and the version that ran
 * before goes back when the new one does not start. An engine this server's
 * image owns stays pinned, which is what the page's own Update already answers
 * (engine_pinned). `start` runs once the server listens (the first pass is
 * ten minutes in, so no test server and no boot ever waits on npm), and not
 * while the company shuts down; `stop` at shutdown; `notices` is what the
 * engine rows read (describeInstances). */
export function createEngineTestedUpdates(
  server: () => EngineTestedUpdateServer,
  begin: (deps: EngineUpdateDeps) => { stop(): void } = startEngineTestedUpdates,
): { start(): void; stop(): void; readonly notices: EngineUpdateNotices } {
  const notices = new EngineUpdateNotices();
  let service: { stop(): void } | null = null;
  return {
    notices,
    start: () => {
      if (service || server().companyShutdown) return;
      service = begin(engineTestedUpdateDeps(engineTestedUpdateHostOf(server, notices)));
    },
    stop: () => {
      service?.stop();
    },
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
