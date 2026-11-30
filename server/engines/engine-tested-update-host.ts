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
import { enginesBinDir, installNpmEngine, isAppInstalledCli, setAsideNpmEngine } from "./engine-install.ts";
import type { EngineUpdateDeps, ModelCheck } from "./engine-tested-update.ts";
import { probeVersion } from "./engines-self-check.ts";

/** The words of the model probe: one short answer, no tools, no thinking. */
export const MODEL_PROBE_PROMPT = "Reply with the single word OK.";
/** A model call longer than this is no answer. */
export const MODEL_PROBE_TIMEOUT_MS = 120_000;

/** What the server lends the pass. */
export interface EngineTestedUpdateHost {
  registry: Pick<ProviderRegistry, "entries" | "cliTarget" | "forgetSnapshots" | "get">;
  /** True when this server's image owns the instance's engine (engine_pinned). */
  pinned: (instanceId: string) => boolean;
  /** The selections a running turn holds now (busyProviderSelections). */
  busySelections: () => readonly { instanceId: string }[];
  /** True while Settings writes the provider configuration. */
  providerConfigBusy: () => boolean;
  /** Instances no turn starts on and no picker offers: Settings holds the
   * engines it replaces here, and so does the pass for the whole update. */
  providerInstancesChanging: Set<string>;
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

/** Which executables a running turn holds right now. One busy selection whose
 * executable cannot be resolved holds every engine: nothing is known about
 * what it is running, so nothing moves. */
export function busyExecutables(host: Pick<EngineTestedUpdateHost, "registry" | "busySelections">): { all: boolean; clis: Set<string> } {
  const clis = new Set<string>();
  for (const selection of host.busySelections()) {
    const cli = host.registry.cliTarget(selection.instanceId)?.cli?.trim();
    if (!cli) return { all: true, clis };
    clis.add(cli);
  }
  return { all: false, clis };
}

/** One small model call through `instance`: its status read first (the read
 * Settings and the model picker make, which runs the CLI), then a one-shot
 * answer when the engine has one and is signed in. */
export async function probeInstanceModel(instance: ProviderInstance | null, timeoutMs: number = MODEL_PROBE_TIMEOUT_MS): Promise<ModelCheck> {
  if (!instance) return "skipped";
  const snapshot = await instance.snapshot();
  if (snapshot.state !== "available") throw new Error(snapshot.reason?.trim() || "the engine is not available");
  if (snapshot.authenticated === false) return "skipped";
  if (!instance.generateText && !instance.generateMemoryText) return "skipped";
  const controller = new AbortController();
  const options = { maxTokens: 16, noThinking: true, signal: controller.signal };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = await Promise.race([
      instance.generateText ? instance.generateText(MODEL_PROBE_PROMPT, options) : instance.generateMemoryText!(MODEL_PROBE_PROMPT, options),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`no answer within ${Math.round(timeoutMs / 1000)} seconds`));
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
    if (!answer.trim()) throw new Error("the model gave an empty answer");
    return "answered";
  } finally {
    if (timer) clearTimeout(timer);
  }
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
      // Only what this pass added is its to release: Settings may hold one too.
      const added = instanceIds.filter((id) => !host.providerInstancesChanging.has(id));
      for (const id of added) host.providerInstancesChanging.add(id);
      return () => {
        for (const id of added) host.providerInstancesChanging.delete(id);
      };
    },
    env: host.env,
    install: async (engine, version, cli, env) => {
      if (!engine.package) throw new Error(`${engine.name} is not installed with npm`);
      await installNpmEngine(engine.package, { version, cli, env, baseDir: host.baseDir });
    },
    setAside: (engine) => (engine.package ? setAsideNpmEngine(engine.package, { baseDir: host.baseDir }) : null),
    probe,
    modelProbe: (instanceId) => {
      // read the copy on disk now, not a status from before the install
      host.registry.forgetSnapshots();
      return probeInstanceModel(host.registry.get(instanceId));
    },
    failed: (instanceIds, message) => host.notices.record(instanceIds, message),
    settled: (instanceIds) => host.notices.clear(instanceIds),
    inFlight: host.updatesInFlight,
    slot: host.slot,
    // the copy on disk changed: the next Settings read or turn reads the new
    // one, as the page's own Update leaves it (no probe burst of our own)
    afterUpdate: () => host.registry.forgetSnapshots(),
    log: host.log ?? ((line) => console.log(line)),
  };
}

/** What an engine's row says after the pass left that engine broken: once,
 * as the reason the row already shows for an engine that does not start, and
 * only while it does not. A read that finds the engine available again (the
 * person installed it again) ends it. */
export class EngineUpdateNotices {
  private readonly notes = new Map<string, string>();

  record(instanceIds: readonly string[], message: string): void {
    for (const id of instanceIds) this.notes.set(id, message);
  }

  clear(instanceIds: readonly string[]): void {
    for (const id of instanceIds) this.notes.delete(id);
  }

  has(instanceId: string): boolean {
    return this.notes.has(instanceId);
  }

  overlay<T extends { instanceId: string; snapshot: ProviderSnapshot }>(instance: T): T {
    const note = this.notes.get(instance.instanceId);
    if (!note) return instance;
    if (instance.snapshot.state === "available") {
      this.notes.delete(instance.instanceId);
      return instance;
    }
    return { ...instance, snapshot: { ...instance.snapshot, reason: note } };
  }
}
