// After a start or an update, a model server on this network reads the tool
// list once, with nobody waiting (D-20261210-013, M-20261209-045).
//
// The read itself belongs to the engine (drivers/openai-chat-prefix-warm.ts):
// a warm of a conversation that asks for it (`primeCache`) sends the request
// a first turn of that bot would send, built by the code a turn uses. This
// file only decides when and for which bots that warm is asked, once the
// server listens:
//
// - which servers: every engine instance that says it answers a model server
//   on this machine or network (`ProviderInstance.localModel`) and that can
//   read a prefix ahead (`adapter.prefixRead`). No engine is named here, and
//   a hosted provider has neither mark, so nothing is ever sent to an account
//   a person pays for (M-20261128-331, M-20261130-015).
// - which bots: the ones whose most recent conversation runs on that server,
//   most recent first, MAX_BOTS at most. The first warm also reads the part
//   every bot shares, so a bot that is not among them still starts from
//   there.
// - when: on every start. The read is asked once when the server listens, and
//   it runs then whatever version was written at the last read. That file
//   only adds ", after an update" to the log line when the version differs.
//   One bot after the other, never two at once.
// - when not: while a turn runs on that server, while the machine draws on
//   its battery, or while the server does not answer yet (a model still
//   loading). Each is looked at again after a pause, ATTEMPTS times, then the
//   server is left alone until the next start: the first conversation then
//   reads the list itself, as before.
//
// Nothing is shown: a warm writes no message, no turn and no usage. One line
// goes to the server log per server, without a word of a prompt.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ProviderInstance } from "../contracts.ts";
import { reportBackgroundError } from "../background-error.ts";

/** Bots read ahead per server. [choix d'agent], not measured: three is how
 * many warm conversations the server keeps waiting at once
 * (PREWARM_MAX_WAITING, threads/thread-prewarm.ts), and each read after the
 * first is short, since the shared part is already read. */
export const MAX_BOTS = 3;
/** Looks at a server that is busy, loading or on battery before it is left alone. [choix d'agent] */
export const ATTEMPTS = 5;
/** The pause between two looks. [choix d'agent]: a large local model loads in about a minute. */
export const PAUSE_MS = 60_000;

type Selection = { instanceId?: string; auto?: boolean } | undefined;
interface TaskLike { threadId: string; createdAt: number; updatedAt?: number; hidden?: true; archivedAt?: number; routineRunId?: string; openedBy?: unknown; modelSelection?: Selection }
interface BotLike { id: string; hidden?: boolean; modelSelection?: Selection; tasks?: TaskLike[] }

export interface LocalPrefixReadDeps {
  instances: () => readonly ProviderInstance[];
  bots: () => readonly BotLike[];
  /** Why a warm of this conversation would be refused (memory, a call, a turn running...), or null. */
  refusal: (botId: string, threadId: string) => string | null;
  startTurn: (botId: string, text: string, opts: { threadId: string; warmOnly: true; primeCache: true; warmSignal: AbortSignal; onWarmSettled: (ok: boolean) => void }) => Promise<unknown>;
  /** A turn is running on this engine instance. */
  busy: (instance: ProviderInstance) => boolean;
  /** The running version of Sagax. */
  version: string;
  /** Where the version of the last read is written. */
  stateFile: string;
  onBattery?: () => Promise<boolean>;
  pause?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

/** The conversations to read ahead for one server: each bot's most recent own conversation on it, most recent first. */
export function conversationsToRead(bots: readonly BotLike[], instanceId: string, limit = MAX_BOTS): Array<{ botId: string; threadId: string }> {
  const rows: Array<{ botId: string; threadId: string; at: number }> = [];
  for (const bot of bots) {
    if (bot.hidden) continue;
    const latest = (bot.tasks ?? [])
      .filter((task) => !task.hidden && !task.archivedAt && !task.routineRunId && !task.openedBy)
      .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))[0];
    const selection = latest?.modelSelection ?? bot.modelSelection;
    if (!latest || !selection || selection.auto === true || selection.instanceId !== instanceId) continue;
    rows.push({ botId: bot.id, threadId: latest.threadId, at: latest.updatedAt ?? latest.createdAt });
  }
  return rows.sort((a, b) => b.at - a.at).slice(0, limit).map(({ botId, threadId }) => ({ botId, threadId }));
}

/** Whether this machine draws on its battery now. False when it cannot be told: a desktop, a server, another system. */
export function machineOnBattery(): Promise<boolean> {
  if (process.platform === "darwin") {
    return new Promise((resolve) => {
      execFile("pmset", ["-g", "batt"], { timeout: 3_000 }, (error, stdout) => resolve(!error && /Battery Power/.test(String(stdout))));
    });
  }
  if (process.platform === "linux") {
    try {
      const base = "/sys/class/power_supply";
      const mains = readdirSync(base).filter((name) => readFileSync(join(base, name, "type"), "utf8").trim() === "Mains");
      return Promise.resolve(mains.length > 0 && mains.every((name) => readFileSync(join(base, name, "online"), "utf8").trim() === "0"));
    } catch { return Promise.resolve(false); }
  }
  return Promise.resolve(false);
}

const readVersion = (file: string): string | undefined => {
  try { return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { version?: string }).version : undefined; } catch { return undefined; }
};

export function createLocalPrefixRead(deps: LocalPrefixReadDeps) {
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.(); }));
  const onBattery = deps.onBattery ?? machineOnBattery;
  /** The version this process already read for, so a second call of the same run sends nothing. */
  let readFor: string | undefined;
  let running: Promise<void> | null = null;

  /** The server answers: its list was read without an issue. One that is still loading says so there. */
  const answers = async (instance: ProviderInstance): Promise<boolean> => {
    await instance.refreshModels?.().catch(() => undefined);
    return !instance.models.issue;
  };

  const warmOne = (instance: ProviderInstance, botId: string, threadId: string): Promise<"read" | "not-read" | "unwanted" | "refused"> => {
    if (deps.refusal(botId, threadId)) return Promise.resolve("refused");
    const stop = new AbortController();
    return new Promise<void>((resolve) => {
      void deps.startTurn(botId, "", { threadId, warmOnly: true, primeCache: true, warmSignal: stop.signal, onWarmSettled: () => resolve() })
        .catch(() => resolve());
    })
      .then(() => instance.adapter.prefixRead?.() ?? "unwanted" as const)
      .catch(() => "not-read" as const)
      // the tools the warm mounted close with it; a turn that took them meanwhile keeps them
      .finally(() => stop.abort());
  };

  /** `read`: every conversation was asked. `kept-none`: the server keeps no prefix, nothing more is asked of it.
   * `left`: still busy, loading or on battery after ATTEMPTS looks. */
  const readServer = async (instance: ProviderInstance): Promise<"read" | "none" | "kept-none" | "left"> => {
    const conversations = conversationsToRead(deps.bots(), instance.instanceId);
    if (!conversations.length) return "none";
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt) await pause(PAUSE_MS);
      if (deps.busy(instance) || await onBattery() || !(await answers(instance))) continue;
      let again = false;
      for (const { botId, threadId } of conversations) {
        // A turn that started meanwhile goes first; what is left waits for the next look.
        if (deps.busy(instance)) { again = true; break; }
        const outcome = await warmOne(instance, botId, threadId);
        if (outcome === "unwanted") return "kept-none";
        // A server that took the address and did not read (a model still loading, a turn that took the place): look again.
        if (outcome === "not-read") { again = true; break; }
      }
      if (!again) return "read";
    }
    return "left";
  };

  return {
    /** Read on this start. Returns the run, which never rejects. A second call in the same start does not read again. */
    run(): Promise<void> {
      if (running) return running;
      const stored = readVersion(deps.stateFile);
      if (readFor === deps.version && stored === deps.version) return Promise.resolve();
      readFor = deps.version;
      running = (async () => {
        const servers = deps.instances().filter((instance) => instance.enabled && instance.localModel === true && typeof instance.adapter.prefixRead === "function");
        for (const instance of servers) {
          const outcome = await readServer(instance);
          if (outcome !== "none") deps.log?.(`[prefix-read] ${instance.instanceId}: ${outcome === "read" ? "read" : outcome === "kept-none" ? "keeps no prefix, not asked again" : "left alone (busy, loading or on battery)"}${stored && stored !== deps.version ? ", after an update" : ""}`);
        }
        try {
          mkdirSync(dirname(deps.stateFile), { recursive: true });
          writeFileSync(deps.stateFile, JSON.stringify({ version: deps.version, at: new Date().toISOString() }));
        } catch { /* the next start reads again, which costs a server that kept the prefix a few tokens */ }
      })().catch(reportBackgroundError).finally(() => { running = null; });
      return running;
    },
  };
}

/** Wired once the server listens (server/index.ts onListening). */
export function startLocalPrefixRead(deps: LocalPrefixReadDeps): void {
  // never inside a test run: a test's server must not send a request of its own to the model server a test counts
  if (process.env.VITEST || process.env.SAGAX_TEST_SEAMS === "1") return;
  void createLocalPrefixRead(deps).run();
}
