// pi — the pi coding agent (@earendil-works/pi-coding-agent) as a native engine.
//
// pi exposes a JSON-RPC mode over stdio (`pi --mode rpc --no-session`) rather
// than ACP, so — like the Claude Code and Codex CLIs — it gets a native driver
// that speaks its own protocol and emits canonical RuntimeEvents. pi is a
// BYOK agent: credentials live in ~/.pi/agent/auth.json and are injected by
// the pi binary itself, so this driver holds no API key and needs no sign-in.
//
// Conversation continuity: the first turn sends `new_session` and remembers
// the returned `sessionFile`; later turns send `switch_session` with that
// path (the way Claude Code resumes by session id). `sessionFile` is the
// resumeCursor the harness persists per thread.
//
// Model ids in the picker are `provider/modelId` composites (e.g.
// `ollama-cloud/glm-5.2`); `set_model` splits that into pi's separate
// `{provider, modelId}` fields. Live local hosts (oMLX / Ollama / EXO /
// LM Studio / Unsloth) land as `host::model` inject ids the same way the
// other engines do: mergeLocalInject lists them in Custom, and a pick
// upserts ~/.pi/agent/models.json so pi can reach the host. The live
// catalog is probed from `get_available_models` and every entry is flagged
// `custom` because pi is a custom-only (BYOK) engine — the model picker's
// Local pane only lists `custom` options for custom-only engines.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";

import { readAtRestSync } from "../encryption/content-at-rest.ts";
import { PI_ORG_KEY_VARIABLES, PROVIDER_CREDENTIAL_ENV, stripWorkspaceCredentialEnv } from "../config.ts";
import { PI_CLAUDE_SIGN_IN_ENV } from "../engines/engine-credentials.ts";
import { applyEngineCommandVariables } from "../vault/credential-command-env.ts";
import { openStartupModelCatalog, writeStartupModelCache } from "../models/startup-model-catalog.ts";
import { augmentedPath } from "../env-path.ts";
import { execCli, killCliTree, spawnCli } from "../procs.ts";
import { SEARCH_CALL_TOOL, agentsSearchedFromEnv, searchedToolCall } from "../../shared/searched-tool-call.ts";
import { PERSPICAX_TOKEN_ENV, warmCommsEnv, warmPerspicaxEnv } from "./spawn-contract.ts";
import { MiB, warmResourcePerson, warmResourceTokenThread, warmResources, type WarmResourceLease } from "../resources/warm-resources.ts";
import { retireClosedWarmProcess } from "../resources/warm-process.ts";
import { engineStartGate } from "../engines/engine-start-gate.ts";
import { STABLE_END_MARKER } from "./pi-mcp-extension.ts";
import { COMPACT_VOLATILE_LAST } from "../context/compact-prompt.ts";
import { SPAWNED_PROXIES } from "../proxy-paths.ts";

import type {
  DriverCreateInput,
  EffortLevel,
  ModelCatalog,
  ProviderDriver,
  ProviderInstance,
  ProviderSnapshot,
  RuntimeEvent,
  RuntimeEventListener,
  SendTurnInput,
  TurnAccessInput,
  TurnImageInput,
} from "../contracts.ts";
import { NATIVE_EFFORT_LEVELS, ULTRACODE_EFFORT } from "../../shared/ultracode-effort.ts";
import { harnessAnswerSource, newEventId } from "../contracts.ts";
import {
  decodeInjectId,
  encodeInjectId,
  hostApiKey,
  localHost,
  mergeLocalInject,
} from "./local-inject.ts";
import { cleanPiHomeMetadata, installPiKit, piKitDir } from "./pi-kit.ts";
import { skipFailedPiExtension } from "./pi-extension-failures.ts";
import { PI_TOOL_NAMES_FILE } from "./pi-send-events.ts";
import type { PiActiveTurn, PiTurnHooks } from "./pi-turn-ctx.ts";
import { createPiSendTurn } from "./pi-send-turn.ts";
import { MODEL_SERVER_DEFAULT_CONTEXT, MODEL_SERVER_DEFAULT_MAX_TOKENS, MODEL_SERVER_KEY_ENV_PREFIX, writePiModelServers } from "./pi-model-servers.ts";
import { canUseMcpServer, parseToolScope } from "../../shared/tool-scope.ts";
import { customServerGate, gateServer, mcpStdioServer } from "../mcp/mcp-gate-config.ts";
import { connectorKeptGate, gateMaySearch } from "../mcp/mcp-gate-search.ts";
import { facadeNetworkEnv } from "./network-proxy.ts";
import { agentsPreferredToolNames, withholdForConnector } from "../mcp/agents-tool-priority.ts";
import { remoteMcpSpec } from "../mcp/mcp-http.ts";
import { compactAgentsMount, compactConnectorSearch } from "./compact-mounts.ts";

const DRIVER_KIND = "piAgent";
const PI_ARGS = ["--mode", "rpc", "--no-session"];
const PI_MODEL_UPDATE_ARGS = ["update", "--models", "--no-approve"];
const NODE_ENV_FLAG = { ELECTRON_RUN_AS_NODE: "1" };
/** omp's RPC transport caps one frame at 1 MiB and only chunks oversized
 *  frames after the client negotiates protocol 2. Sent before the first
 *  command on every spawn: stdin order guarantees the declaration lands
 *  before the response to that command is encoded, and vanilla pi has no
 *  handshake frame to wait for, so nobody gates on a reply. */
const PI_NEGOTIATE_FRAME = { id: "negotiate", type: "negotiate_protocol", protocolVersion: 2 };

/** #1276: a pi process started after a compact turn (a local model), its
 * session already resumed, so the thread's next message skips pi's start,
 * the MCP mounts and the session load (about a second). Adopted only by a
 * turn with the same spawn contract (without the turn's tokens, which ride
 * files) on the same session; closed after PI_STANDBY_MS or when the server
 * exits. Anything else starts pi as before. */
interface PiStandby {
  budget?: WarmResourceLease;
  child: ReturnType<typeof spawnCli>;
  key: string;
  sessionFile: string;
  dir: string;
  scopeReadyPath: string | undefined;
  onData: (chunk: string) => void;
  timer: NodeJS.Timeout;
}
const PI_STANDBY_MS = 10 * 60_000;
/** The tool lists a compact turn's pi mounted (pi-mcp-extension.ts toolCachePath). */
const PI_TOOL_CACHE = "tools.json";
/** The request that warms a local server for the bot's next conversation. */
const PI_WARM = "warm.json";
/** What the thread's last pi mounted, for the standby that follows it. */
function readPiToolCache(dir: string | null, file = PI_TOOL_CACHE): Record<string, unknown> | undefined {
  if (!dir) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}
const piStandby = new Map<string, PiStandby>();
/** A standby still starting, per thread: the next turn waits for it rather
 * than start a second pi (it is further along than a fresh one). */
const piStandbyStarting = new Map<string, Promise<void>>();
/** How long a turn waits for a standby still starting. */
const PI_STANDBY_WAIT_MS = 3_000;

/** Wait (bounded) for this thread's standby still starting, if any. */
export async function settledPiStandby(threadId: string): Promise<void> {
  const starting = piStandbyStarting.get(threadId);
  if (!starting) return;
  await Promise.race([starting, new Promise<void>((resolve) => { const t = setTimeout(resolve, PI_STANDBY_WAIT_MS); t.unref?.(); })]);
}
/** Every standby pi, started or still starting: none outlives the server. */
const piStandbyChildren = new Set<ReturnType<typeof spawnCli>>();
let piStandbyExitHook = false;
function watchPiStandbyExit(): void {
  if (piStandbyExitHook) return;
  piStandbyExitHook = true;
  const closeAll = () => {
    for (const child of piStandbyChildren) { try { killCliTree(child); } catch { /* already gone */ } }
    piStandbyChildren.clear();
  };
  process.once("exit", closeAll);
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.once(signal, closeAll);
}

function closePiStandby(entry: PiStandby): void {
  entry.budget?.retiring();
  clearTimeout(entry.timer);
  try { entry.child.stdin.end(); } catch { /* already closed */ }
  try { killCliTree(entry.child); } catch { /* already gone */ }
  try { rmSync(entry.dir, { recursive: true, force: true }); } catch { /* best effort */ }
}

export function dropPiStandby(threadId: string): void {
  const entry = piStandby.get(threadId);
  if (!entry) return;
  piStandby.delete(threadId);
  closePiStandby(entry);
}

/** The standby process for this turn, or undefined (then pi starts as before). */
export function takePiStandby(threadId: string, key: string, sessionFile: string): PiStandby | undefined {
  const entry = piStandby.get(threadId);
  if (!entry) return undefined;
  piStandby.delete(threadId);
  if (entry.key !== key || entry.sessionFile !== sessionFile || entry.child.exitCode !== null || entry.child.killed || entry.budget?.active() === false) {
    closePiStandby(entry);
    return undefined;
  }
  clearTimeout(entry.timer);
  piStandbyChildren.delete(entry.child);
  entry.child.stdout.off("data", entry.onData);
  entry.child.removeAllListeners("close");
  entry.child.once("close", () => retireClosedWarmProcess(entry.budget, entry.child));
  return entry;
}

function startPiStandby(input: Parameters<typeof runPiStandby>[0]): Promise<void> {
  const run = runPiStandby(input).finally(() => { if (piStandbyStarting.get(input.threadId) === run) piStandbyStarting.delete(input.threadId); });
  piStandbyStarting.set(input.threadId, run);
  return run;
}

async function runPiStandby(input: {
  person: string;
  threadId: string;
  key: string;
  sessionFile: string;
  cli: string;
  args: string[];
  cwd: string | undefined;
  env: Record<string, string | undefined>;
  config: Record<string, unknown>;
  toolCache: Record<string, unknown> | undefined;
  warm: Record<string, unknown> | undefined;
}): Promise<void> {
  dropPiStandby(input.threadId);
  let dir: string | null = null;
  let child: ReturnType<typeof spawnCli> | null = null;
  let budget: WarmResourceLease | undefined;
  try {
    dir = mkdtempSync(join(tmpdir(), "omb-pi-mcp-"));
    const scopeReadyPath = input.config.toolScope !== undefined ? join(dir, "scope-ready.json") : undefined;
    writeFileSync(join(dir, "mcp.json"), JSON.stringify({ ...input.config, scopeReadyPath, toolNamesPath: join(dir, PI_TOOL_NAMES_FILE), toolCachePath: join(dir, PI_TOOL_CACHE), toolCache: input.toolCache, warmPath: join(dir, PI_WARM), warm: input.warm }), { mode: 0o600 });
    child = spawnCli(input.cli, input.args, {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: input.cwd,
      env: { ...input.env, SAGAX_MCP_CONFIG: join(dir, "mcp.json") },
    }, "bot");
    const started = child;
    // a pi that cannot start (its folder gone) answers nothing: no crash
    started.on("error", () => { /* the wait below gives up */ });
    budget = warmResources.register({
      person: input.person, kind: "pi", bytes: 256 * MiB,
      pids: () => started.pid ? [started.pid] : [],
      evict: () => {
        const entry = piStandby.get(input.threadId);
        if (entry?.child === started) { piStandby.delete(input.threadId); clearTimeout(entry.timer); }
        return killCliTree(started).then(stopped => {
          if (stopped && dir) rmSync(dir, { recursive: true, force: true });
          return stopped;
        });
      },
    });
    started.once("close", () => retireClosedWarmProcess(budget, started));
    watchPiStandbyExit();
    piStandbyChildren.add(started);
    started.once("close", () => piStandbyChildren.delete(started));
    started.stderr?.resume();
    started.stdin.on("error", () => { /* closed with the process */ });
    const chunks = new PiRpcChunks();
    let answer: (ok: boolean) => void = () => {};
    const resumed = new Promise<boolean>((resolve) => { answer = resolve; });
    const onData = piLineReader((line) => {
      const frame = decodePiFrame(line, chunks);
      if (frame?.type === "response" && frame.command === "switch_session") answer(frame.success !== false);
    });
    started.stdout.setEncoding("utf8");
    started.stdout.on("data", onData);
    started.on("close", () => answer(false));
    started.stdin.write(JSON.stringify(PI_NEGOTIATE_FRAME) + "\n");
    started.stdin.write(JSON.stringify({ type: "switch_session", sessionPath: input.sessionFile }) + "\n");
    const timeout = new Promise<boolean>((resolve) => { const t = setTimeout(() => resolve(false), 20_000); t.unref?.(); });
    if (!(await Promise.race([resumed, timeout]))) throw new Error("pi standby did not resume its session");
    const entry: PiStandby = {
      budget, child: started, key: input.key, sessionFile: input.sessionFile, dir, scopeReadyPath, onData,
      timer: setTimeout(() => dropPiStandby(input.threadId), PI_STANDBY_MS),
    };
    entry.timer.unref?.();
    started.on("close", () => { if (piStandby.get(input.threadId) === entry) dropPiStandby(input.threadId); });
    // a turn may have taken the thread meanwhile: never keep two
    if (piStandby.has(input.threadId)) { closePiStandby(entry); return; }
    piStandby.set(input.threadId, entry);
    budget.idle();
  } catch {
    budget?.retiring();
    if (child) { try { killCliTree(child); } catch { /* already gone */ } }
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
}
/** #1276: a pi started ahead for the bot's next new conversation. It boots
 * with no MCP server (its config comes with that conversation), so the
 * conversation pays a session switch instead of a whole pi start. */
interface PiFresh {
  budget?: WarmResourceLease;
  child: ReturnType<typeof spawnCli>;
  dir: string;
  sessionsRoot: string;
  onData: (chunk: string) => void;
  timer: NodeJS.Timeout;
}
const piFresh = new Map<string, PiFresh>();
const piFreshStarting = new Set<string>();

function closePiFresh(entry: PiFresh): void {
  entry.budget?.retiring();
  clearTimeout(entry.timer);
  try { entry.child.stdin.end(); } catch { /* already closed */ }
  try { killCliTree(entry.child); } catch { /* already gone */ }
  try { rmSync(entry.dir, { recursive: true, force: true }); } catch { /* best effort */ }
}

/** The pi started ahead for this contract, or undefined (pi starts as before). */
export function takePiFresh(key: string): PiFresh | undefined {
  const entry = piFresh.get(key);
  if (!entry) return undefined;
  piFresh.delete(key);
  if (entry.child.exitCode !== null || entry.child.killed || entry.budget?.active() === false) {
    closePiFresh(entry);
    return undefined;
  }
  clearTimeout(entry.timer);
  piStandbyChildren.delete(entry.child);
  entry.child.stdout.off("data", entry.onData);
  entry.child.removeAllListeners("close");
  entry.child.once("close", () => retireClosedWarmProcess(entry.budget, entry.child));
  return entry;
}

/** pi's own folder name for a session's cwd (session-manager getDefaultSessionDirPath). */
export function piSessionDirName(cwd: string): string {
  return `--${resolve(cwd).replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

/** A new, empty pi session for this cwd, as pi writes one (header only):
 * switch_session to it gives the pi started ahead this conversation's folder. */
export function writePiSession(sessionsRoot: string, cwd: string): string {
  const dir = join(sessionsRoot, piSessionDirName(cwd));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const timestamp = new Date().toISOString();
  const file = join(dir, `${timestamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
  writeFileSync(file, JSON.stringify({ type: "session", version: 3, id, timestamp, cwd }) + "\n", { flag: "wx", mode: 0o600 });
  return file;
}

/** #8283: the newest pi session file for a folder, written at or after
 * sinceMs. pi names each session file by its start time, so a pi that cannot
 * name its session (new_session without a file, no get_state) still has the
 * file for this turn; anything older in the folder belongs to an earlier
 * conversation and is never resumed. */
export function piNewestSessionFile(sessionsRoot: string, cwd: string, sinceMs: number): string | null {
  const dir = join(sessionsRoot, piSessionDirName(cwd));
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  let best: string | null = null;
  let newest = -Infinity;
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    try {
      const { mtimeMs } = statSync(join(dir, name));
      if (mtimeMs >= sinceMs && mtimeMs > newest) { newest = mtimeMs; best = join(dir, name); }
    } catch { /* vanished while scanning */ }
  }
  return best;
}

async function startPiFresh(input: { person: string; key: string; cli: string; args: string[]; cwd: string | undefined; env: Record<string, string | undefined> }): Promise<void> {
  if (piFresh.has(input.key) || piFreshStarting.has(input.key)) return;
  piFreshStarting.add(input.key);
  let dir: string | null = null;
  let child: ReturnType<typeof spawnCli> | null = null;
  let budget: WarmResourceLease | undefined;
  try {
    dir = mkdtempSync(join(tmpdir(), "omb-pi-mcp-"));
    writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: {} }), { mode: 0o600 });
    child = spawnCli(input.cli, input.args, { stdio: ["pipe", "pipe", "pipe"], cwd: input.cwd, env: { ...input.env, SAGAX_MCP_CONFIG: join(dir, "mcp.json") } }, "bot");
    const started = child;
    // a pi that cannot start (its folder gone) answers nothing: no crash
    started.on("error", () => { /* the wait below gives up */ });
    budget = warmResources.register({
      person: input.person, kind: "pi", bytes: 256 * MiB,
      pids: () => started.pid ? [started.pid] : [],
      evict: () => {
        const entry = piFresh.get(input.key);
        if (entry?.child === started) { piFresh.delete(input.key); clearTimeout(entry.timer); }
        return killCliTree(started).then(stopped => {
          if (stopped && dir) rmSync(dir, { recursive: true, force: true });
          return stopped;
        });
      },
    });
    started.once("close", () => retireClosedWarmProcess(budget, started));
    watchPiStandbyExit();
    piStandbyChildren.add(started);
    started.once("close", () => piStandbyChildren.delete(started));
    started.stderr?.resume();
    started.stdin.on("error", () => { /* closed with the process */ });
    const chunks = new PiRpcChunks();
    let answer: (file: string | null) => void = () => {};
    const ready = new Promise<string | null>((resolve) => { answer = resolve; });
    const onData = piLineReader((line) => {
      const frame = decodePiFrame(line, chunks) as { type?: string; command?: string; data?: { sessionFile?: unknown } } | null;
      if (frame?.type === "response" && frame.command === "get_state") answer(typeof frame.data?.sessionFile === "string" ? frame.data.sessionFile : null);
    });
    started.stdout.setEncoding("utf8");
    started.stdout.on("data", onData);
    started.on("close", () => answer(null));
    started.stdin.write(JSON.stringify(PI_NEGOTIATE_FRAME) + "\n");
    started.stdin.write(JSON.stringify({ type: "get_state" }) + "\n");
    const timeout = new Promise<null>((resolve) => { const t = setTimeout(() => resolve(null), 20_000); t.unref?.(); });
    const bootSession = await Promise.race([ready, timeout]);
    if (!bootSession) throw new Error("pi started ahead did not answer");
    const entry: PiFresh = {
      budget, child: started, dir, sessionsRoot: dirname(dirname(bootSession)), onData,
      timer: setTimeout(() => { if (piFresh.get(input.key) === entry) { piFresh.delete(input.key); closePiFresh(entry); } }, PI_STANDBY_MS),
    };
    entry.timer.unref?.();
    started.on("close", () => { if (piFresh.get(input.key) === entry) { piFresh.delete(input.key); closePiFresh(entry); } });
    if (piFresh.has(input.key)) { closePiFresh(entry); return; }
    piFresh.set(input.key, entry);
    budget.idle();
  } catch {
    budget?.retiring();
    if (child) { try { killCliTree(child); } catch { /* already gone */ } }
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  } finally {
    piFreshStarting.delete(input.key);
  }
}

/** #1276: the warm before a new conversation's first message (the person
 * opened it or is typing). The bot's pi started ahead, or a new one, opens a
 * throwaway session with this conversation's MCP servers and sends the
 * prompt; the extension (warmOnly) sends only its stable part, for one token,
 * so the local server computes it now and the first message reads it cached.
 * The pi then waits as the bot's pi started ahead, its credentials off disk. */
export async function prefillPiFresh(input: {
  person: string; key: string; cli: string; args: string[]; cwd: string; env: Record<string, string | undefined>;
  dir: string; config: Record<string, unknown>; message: string; model: { provider: string; modelId: string } | null;
}): Promise<boolean> {
  if (piFreshStarting.has(input.key)) {
    try { rmSync(input.dir, { recursive: true, force: true }); } catch { /* best effort */ }
    return false;
  }
  piFreshStarting.add(input.key);
  // the pi already started ahead for this bot reads its own folder's file
  const ahead = takePiFresh(input.key);
  const dir = ahead ? ahead.dir : input.dir;
  if (ahead) { try { rmSync(input.dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  const config = join(dir, "mcp.json");
  let child: ReturnType<typeof spawnCli> | null = ahead ? ahead.child : null;
  let budget: WarmResourceLease | undefined = ahead?.budget;
  let throwaway: string | null = null;
  let ok = false;
  try {
    // the scope file sits in the folder this pi reads
    const scoped = input.config.scopeReadyPath ? { scopeReadyPath: join(dir, "scope-ready.json") } : {};
    writeFileSync(config, JSON.stringify({ ...input.config, ...scoped, warmOnly: true }), { mode: 0o600 });
    if (!child) {
      child = spawnCli(input.cli, input.args, { stdio: ["pipe", "pipe", "pipe"], cwd: input.cwd, env: { ...input.env, SAGAX_MCP_CONFIG: config } }, "bot");
      const spawned = child;
      spawned.on("error", () => { /* the waits below give up */ });
      budget = warmResources.register({
        person: input.person, kind: "pi", bytes: 256 * MiB,
        pids: () => spawned.pid ? [spawned.pid] : [],
        evict: () => {
          const entry = piFresh.get(input.key);
          if (entry?.child === spawned) { piFresh.delete(input.key); clearTimeout(entry.timer); }
          return killCliTree(spawned).then(stopped => {
            if (stopped) rmSync(dir, { recursive: true, force: true });
            return stopped;
          });
        },
      });
      const lease = budget;
      spawned.once("close", () => retireClosedWarmProcess(lease, spawned));
      watchPiStandbyExit();
      spawned.stderr?.resume();
      spawned.stdin.on("error", () => { /* closed with the process */ });
    } else {
      budget?.touch();
    }
    const started = child;
    piStandbyChildren.add(started);
    started.once("close", () => piStandbyChildren.delete(started));
    const chunks = new PiRpcChunks();
    type Frame = { success?: boolean; data?: { sessionFile?: unknown } } | null;
    const waiters = new Map<string, (frame: Frame) => void>();
    const wait = (name: string, ms: number) => new Promise<Frame>((resolve) => {
      const t = setTimeout(() => { waiters.delete(name); resolve(null); }, ms);
      t.unref?.();
      waiters.set(name, (frame) => { clearTimeout(t); waiters.delete(name); resolve(frame); });
    });
    const onData = piLineReader((line) => {
      const frame = decodePiFrame(line, chunks) as { type?: string; command?: string; success?: boolean; data?: { sessionFile?: unknown } } | null;
      if (frame?.type === "response" && frame.command) waiters.get(frame.command)?.(frame);
      else if (frame?.type === "agent_end") waiters.get("agent_end")?.(frame);
    });
    started.stdout.setEncoding("utf8");
    started.stdout.on("data", onData);
    started.on("close", () => { for (const answer of waiters.values()) answer(null); });
    const send = (obj: Record<string, unknown>) => started.stdin.write(JSON.stringify(obj) + "\n");
    if (!ahead) send(PI_NEGOTIATE_FRAME);
    let sessionsRoot = ahead?.sessionsRoot;
    if (!sessionsRoot) {
      const state = wait("get_state", 20_000);
      send({ type: "get_state" });
      const bootSession = (await state)?.data?.sessionFile;
      if (typeof bootSession !== "string") throw new Error("pi did not answer");
      sessionsRoot = dirname(dirname(bootSession));
    }
    throwaway = writePiSession(sessionsRoot, input.cwd);
    const switched = wait("switch_session", 20_000);
    send({ type: "switch_session", sessionPath: throwaway });
    const switchedFrame = await switched;
    if (!switchedFrame || switchedFrame.success === false) throw new Error("pi did not open the warm session");
    if (input.model) {
      const set = wait("set_model", 20_000);
      send({ type: "set_model", provider: input.model.provider, modelId: input.model.modelId });
      if ((await set)?.success === false) throw new Error("pi did not take the model");
    }
    const done = wait("agent_end", 180_000);
    send({ type: "prompt", message: input.message });
    if (!(await done)) throw new Error("the warm did not finish");
    // the turn's credentials leave the disk; the real turn writes its own
    writeFileSync(config, JSON.stringify({ mcpServers: {} }), { mode: 0o600 });
    const entry: PiFresh = {
      budget, child: started, dir, sessionsRoot, onData,
      timer: setTimeout(() => { if (piFresh.get(input.key) === entry) { piFresh.delete(input.key); closePiFresh(entry); } }, PI_STANDBY_MS),
    };
    entry.timer.unref?.();
    started.on("close", () => { if (piFresh.get(input.key) === entry) { piFresh.delete(input.key); closePiFresh(entry); } });
    ok = true;
    // a turn may have started another pi meanwhile: never keep two
    if (piFresh.has(input.key) || started.exitCode !== null) { closePiFresh(entry); return true; }
    piFresh.set(input.key, entry);
    budget?.idle();
    return true;
  } catch {
    return false;
  } finally {
    if (throwaway) { try { rmSync(throwaway, { force: true }); } catch { /* best effort */ } }
    if (!ok) {
      budget?.retiring();
      if (child) { try { killCliTree(child); } catch { /* already gone */ } }
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
    piFreshStarting.delete(input.key);
  }
}

/** After this many bare turns on one pi session the full prompt rides
 * again even without a compaction event: any history rewrite the events
 * miss (an older pi, a missed line) still loses at most this many turns
 * of standing instructions instead of the rest of the session. */
const PI_PROMPT_RE_ANCHOR_TURNS = 8;
/** How long the driver keeps listening after a finished turn_end for the
 * run's terminal agent_end before settling anyway: a runtime that never
 * emits agent_end still completes, while one that does cancels the wait. */
const PI_AGENT_END_GRACE_MS = 60_000;

/** pi answered a command with success:false — an explicit refusal from a
 * live runtime, not a transport failure. Only steer branches on the
 * difference today ("refused": provably not delivered, safe to re-queue);
 * the handshake commands keep their catch-all ignore. */
class PiRpcRefusalError extends Error {}

type PiPromptImage = {
  type: "image";
  data: string;
  mimeType: TurnImageInput["mime"];
};

function readPiPromptImages(turn: SendTurnInput): PiPromptImage[] {
  return (turn.images ?? []).map((image) => ({
    type: "image",
    data: readAtRestSync(image.path).toString("base64"),
    mimeType: image.mime,
  }));
}

/** Provider-native logs are designed for bug reports. Preserve the RPC
 * shape and encoded size, but never persist a user's image bytes in them. */
function piNativeLogMessage(message: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(message.images)) return message;
  return {
    ...message,
    images: message.images.map((image) => {
      if (!image || typeof image !== "object") return image;
      const value = image as Record<string, unknown>;
      return typeof value.data === "string"
        ? { ...value, data: `[image data: ${value.data.length} base64 chars]` }
        : value;
    }),
  };
}

/** Harness effort → pi thinking level (`set_thinking_level`). The sets match
 * one-for-one except for the name of the lowest rung: the harness calls it
 * "none", pi calls it "off". Exported for the test. */
export function piThinkingLevel(effort: EffortLevel): (typeof NATIVE_EFFORT_LEVELS)[number] | "off" {
  if (effort === "none") return "off";
  if (effort === ULTRACODE_EFFORT) return "max";
  return effort;
}

/** #1276: the turn message with STABLE_END_MARKER after what every new
 * conversation of the bot shares: the stable half and the volatile sections
 * before the first per-conversation one (COMPACT_VOLATILE_LAST, which
 * compactVolatileOrder puts last). A message without that text is unchanged. */
export function markSharedPrompt(
  message: string,
  halves: { stable: string | null; volatile: string },
  sections: Array<{ id: string; text: string }> | undefined,
): string {
  if (!halves.stable) return message;
  const own = (sections ?? []).findIndex((section) => COMPACT_VOLATILE_LAST.includes(section.id));
  const shared = halves.stable + (own < 0 ? halves.volatile : sections!.slice(0, own).map((section) => section.text).join(""));
  const at = message.indexOf(shared);
  return at < 0 ? message : message.slice(0, at + shared.length) + STABLE_END_MARKER + message.slice(at + shared.length);
}

/** Mirror of the Claude driver's integration → stdio MCP mount: every entry is
 * a JSON-RPC 2.0 stdio server the pi-mcp-extension consumes. Returns null when
 * there is nothing to mount (the common case). */
/** #1276: the turn's agents comms token and Perspicax capability ride the
 * files the harness rewrites each turn (spawn-contract.ts), as for Claude
 * Code's warm process, so the spawn contract holds no per-turn token. */
export function withWarmTokens(turn: SendTurnInput, threadId: string): SendTurnInput {
  const integrations = turn.integrations;
  if (!integrations) return turn;
  threadId = warmResourceTokenThread({ ...turn, threadId });
  const agents = integrations.agents?.env?.SAGAX_COMMS_TOKEN
    ? { ...integrations.agents, env: warmCommsEnv(threadId, turn.botId, integrations.agents.env) }
    : integrations.agents;
  const custom = integrations.custom
    ? Object.fromEntries(Object.entries(integrations.custom).map(([name, server]) => {
      const env = (server as { env?: Record<string, string> }).env;
      return [name, env?.[PERSPICAX_TOKEN_ENV] ? { ...server, env: warmPerspicaxEnv(threadId, turn.botId, env) } : server];
    }))
    : integrations.custom;
  return { ...turn, integrations: { ...integrations, ...(agents ? { agents } : {}), ...(custom ? { custom } : {}) } };
}

export function buildMcpServers(turn: SendTurnInput): Record<string, unknown> | null {
  const parsed = parseToolScope(turn.toolScope);
  if (!parsed.ok) throw new Error(parsed.error);
  const servers: Record<string, unknown> = {};
  if (turn.integrations?.localComputer) {
    const local = turn.integrations.localComputer;
    servers.computer = {
      command: local.command,
      args: local.args,
      env: local.env,
      // Host control carries scope so the extension gates every call behind
      // a permission card; isolated computers deliberately omit it.
      ...(local.scope ? { scope: local.scope } : {}),
    };
  }
  if (turn.integrations?.agents) {
    // #1276: a compact prompt (a local model) lists the heart of a chat turn
    // and the bot's own most used Sagax tools; the rest are searched.
    servers.agents = turn.compactPrompt ? compactAgentsMount(turn.integrations.agents, turn.compactPrompt) : { ...turn.integrations.agents };
  }
  if (turn.integrations?.phone) servers.phone = { ...turn.integrations.phone };
  if (turn.integrations?.messages) servers.messages = { ...turn.integrations.messages };
  if (turn.integrations?.dweb) {
    servers.dweb = {
      command: process.execPath,
      args: [SPAWNED_PROXIES.dweb],
      env: { ...NODE_ENV_FLAG, DWEB_URL: turn.integrations.dweb.url },
    };
  }
  // Browser and Data reach Sagax's approval path as on Claude (mounted, not pre-allowed
  // there): the person's rules, the safety review and the security keys apply, and a Data
  // call in the bot's own workspace is answered without a card (sagax-internal-tools.ts).
  // Engine parity 2026-10-19: pi ran both with no card at every level.
  if (turn.integrations?.browser) servers.browser = { ...turn.integrations.browser, scope: "approval" };
  if (turn.integrations?.data) servers.data = { ...turn.integrations.data, scope: "approval" };
  for (const [name, server] of Object.entries(turn.integrations?.custom ?? {})) servers[name] = { ...server, scope: "custom" };
  // #2189: agents bare names win over the same name on a connector.
  const agentsPreferred = turn.integrations?.agents ? agentsPreferredToolNames(turn.integrations.agents.env) : [];
  for (const [name, server] of Object.entries(servers)) {
    if (parsed.scope !== undefined && !canUseMcpServer(parsed.scope, name)) { delete servers[name]; continue; }
    // Pi registers every tool it is given and has no tool search of its own,
    // so a URL server's big catalog is searched instead (mcp-directory.ts).
    const directory = remoteMcpSpec(server) !== undefined;
    // #1276: in a compact prompt the gate searches the bot's own big catalogs,
    // listing whole only the tools the person's bots use.
    const botOwned = name in (turn.integrations?.custom ?? {});
    // a server may be named like an Object property ("constructor"): own keys only
    // #1935: the Perspicax account bridge also lists its own core whole.
    // #4527 lot D, a cloud model: the gate lists every tool but the ones the
    // bot's session leaves out, and notes what the server offered
    const kept = botOwned ? connectorKeptGate(turn.integrations?.connectorsKept, name) : {};
    const search = turn.compactPrompt ? (botOwned ? compactConnectorSearch(turn.compactPrompt, name, turn.integrations!.custom![name], directory) : undefined) : kept.search;
    const withhold = withholdForConnector(name, agentsPreferred);
    const gated = gateServer({ name, server, toolScope: parsed.scope, threadId: turn.threadId, nodeEnv: NODE_ENV_FLAG, sourceEnv: facadeNetworkEnv(turn, server), directory, ...(search ? { search } : {}), ...(withhold.length ? { withhold } : {}), ...(kept.offered ? { offered: kept.offered } : {}), ...customServerGate(name, botOwned, turn.integrations?.customResultBudgets) });
    const stdio = gated ?? mcpStdioServer(server, { nodeEnv: NODE_ENV_FLAG, sourceEnv: facadeNetworkEnv(turn, server), ...(directory ? { directory: { name } } : {}) });
    if (!stdio) throw new Error("Pi MCP server configuration is invalid");
    const original = server as { scope?: string };
    // A searched catalog (the gate's search, the agents catalog in a compact
    // prompt) is reached through call_tool: the extension reads that call as
    // the tool it runs, for the tool scope and the card, as for a directory.
    // #4527 lot C: a cloud model's agents mount with a kept listing too
    const searched = gateMaySearch(search) || (name === "agents" && (turn.compactPrompt !== undefined || agentsSearchedFromEnv((server as { env?: Record<string, string> }).env)));
    servers[name] = { ...stdio, ...(original.scope ? { scope: original.scope } : {}), ...(directory ? { directory: true } : {}), ...(searched ? { searched: true } : {}) };
  }
  return Object.keys(servers).length ? servers : null;
}

/** The `<server>__<tool>` a gated MCP confirm names, as the other engines
 * report it (`mcpTool`), so Sagax's name-based answers (its own tools, a
 * Perspicax read or lease, the person's rules) apply on pi too. Only the
 * exact title pi-mcp-extension writes (`Allow <server>:<tool>?`) for a server
 * mounted on this turn; anything else stays an unnamed card. A convenience,
 * not a security boundary: pi's RPC does not say which extension asked, and
 * in solo the person's own extensions (code inside pi already) could write
 * the same title; an organization turn runs pi with --no-extensions. */
export function piGatedMcpTool(title: unknown, mounted: Record<string, unknown> | null): string | undefined {
  if (typeof title !== "string" || !mounted) return undefined;
  // the tool part admits every name a searched call can run (searched-tool-call.ts)
  const match = /^Allow ([A-Za-z0-9][\w-]{0,63}):([A-Za-z0-9_][\w.:-]{0,199})\?$/.exec(title);
  if (!match || !Object.hasOwn(mounted, match[1]!)) return undefined;
  return `${match[1]}__${match[2]}`;
}

/** The arguments of a named gated confirm, as Sagax's approval path reads
 * them (`input`). pi-mcp-extension writes them as JSON cut at 300
 * characters, or `Run <server>:<tool>` when there are none. A cut or
 * missing message never reads as "no arguments": it stays text that does
 * not parse, so a call judged on its arguments keeps its card. */
export function piGatedMcpInput(message: unknown, mcpTool: string): string {
  if (typeof message !== "string") return "(arguments not shown)";
  const cut = mcpTool.indexOf("__");
  const server = mcpTool.slice(0, cut);
  const tool = mcpTool.slice(cut + 2);
  if (message === `Run ${server}:${tool}`) return "{}";
  return message || "(arguments not shown)";
}

/** #1276: a gated confirm reads as the tool that really runs, as on Claude
 * Code (shared/searched-tool-call.ts): a `call_tool` on a searched server, or
 * the agents bridge's use_tool, is the tool it names with that tool's own
 * arguments, so the person's and the organization's rules and Always allow
 * apply by that tool's name. pi-mcp-extension already names the target in
 * the card of a searched server's call_tool, whatever the arguments' length;
 * a call_tool card left on a searched server (arguments that do not parse)
 * runs nothing named, so it is `refused`, as a wrapper that must not run. */
export function piSearchedCall(mcpTool: string, input: string, searched: ReadonlySet<string>): { mcpTool: string; input: string; refused?: string } {
  const cut = mcpTool.indexOf("__");
  if (cut <= 0) return { mcpTool, input };
  const server = mcpTool.slice(0, cut);
  const parsed = (() => { try { return JSON.parse(input) as unknown; } catch { return null; } })();
  const runs = searchedToolCall(`mcp__${mcpTool}`, parsed, searched);
  if (runs.refused) return { mcpTool, input, refused: runs.refused };
  if (runs.searched) return { mcpTool: runs.name.slice("mcp__".length), input: JSON.stringify(runs.input) };
  if (searched.has(server) && mcpTool.slice(cut + 2) === SEARCH_CALL_TOOL) {
    return { mcpTool, input, refused: "call_tool needs one tool name and its arguments as an object." };
  }
  return { mcpTool, input };
}

/** #1276: the servers whose catalog is searched on this turn (call_tool). */
export function piSearchedServers(mounted: Record<string, unknown> | null): ReadonlySet<string> {
  return new Set(Object.entries(mounted ?? {})
    .filter(([, server]) => { const flags = server as { searched?: unknown; directory?: unknown }; return flags?.searched === true || flags?.directory === true; })
    .map(([name]) => name));
}

/** #1276: the session a turn may resume. On an organization server pi keeps
 * each person's sessions in that person's own pi home (`engineHome`, set
 * for a key turn and a local model alike): a cursor outside its sessions
 * folder is never resumed, the turn opens a new session instead. Solo (no
 * home given) keeps the cursor as it is. */
export function piResumableSession(cursor: unknown, engineHome: string | undefined): string | null {
  if (typeof cursor !== "string" || !cursor) return null;
  if (!engineHome) return cursor;
  const sessions = resolve(engineHome, "sessions") + sep;
  return resolve(cursor).startsWith(sessions) ? cursor : null;
}

/** A pi `get_available_models` response payload, parsed at its I/O boundary. */
interface PiModelEntry {
  provider: string;
  id: string;
  name?: string;
}
interface PiModelsResponse {
  type: "response";
  command: "get_available_models";
  success: boolean;
  data?: { models?: PiModelEntry[] };
}

/** One decoded frame → catalog, or null when it is not a successful
 *  `get_available_models` response. Every option is `custom` (pi is BYOK)
 *  and id is the `provider/modelId` composite the picker and `set_model`
 *  both use. */
function piCatalogFromFrame(frame: unknown, fallbackDefault: string): ModelCatalog | null {
  const res = frame as PiModelsResponse;
  if (res?.type !== "response" || res.command !== "get_available_models" || !res.success) return null;
  const options: Array<{ id: string; label: string; custom: true; provider: string }> = [];
  for (const m of res.data?.models ?? []) {
    if (!m?.provider || !m?.id) continue;
    const id = `${m.provider}/${m.id}`;
    options.push({ id, label: m.name ?? m.id, custom: true, provider: m.provider });
  }
  return { default: fallbackDefault || (options[0]?.id ?? ""), options };
}

/** Pure parser: turn a `get_available_models` stdout blob into a catalog.
 *  Exported for the test. */
export function parsePiCatalog(stdout: string, fallbackDefault = ""): ModelCatalog {
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    const catalog = piCatalogFromFrame(msg, fallbackDefault);
    if (catalog) return catalog;
  }
  return { default: fallbackDefault, options: [] };
}

/** omp's RPC v2 splits any frame larger than 1 MiB into base64 `rpc_chunk`
 *  pieces: one `chunkId`/`count`/`byteLength` for the whole frame, a
 *  sequential `index`, and `data` carrying one piece. Reassembles one
 *  logical frame at a time; any inconsistency drops the partial sequence so
 *  a corrupt stream can never feed a half-built frame to the parser.
 *  Exported for the test. */
export class PiRpcChunks {
  /** omp's advertised cap on one reassembled frame. */
  static readonly MAX_BYTES = 64 * 1024 * 1024;
  /** omp's cap on one decoded piece, which also bounds the piece count. */
  static readonly MAX_PIECE_BYTES = 256 * 1024;
  static readonly MAX_COUNT = PiRpcChunks.MAX_BYTES / PiRpcChunks.MAX_PIECE_BYTES;
  private chunkId: string | null = null;
  private count = 0;
  private byteLength = 0;
  private bytes = 0;
  private parts: Buffer[] = [];

  /** Feed one `rpc_chunk`; returns the reassembled frame when the last
   *  piece arrives, or null while the sequence is incomplete or broken. */
  accept(message: Record<string, unknown>): Record<string, unknown> | null {
    const { chunkId, index, count, byteLength, data } = message;
    if (
      typeof chunkId !== "string" || chunkId.length === 0 || typeof data !== "string" ||
      // Bound the base64 before decoding it, so an oversized piece is
      // rejected without allocating its bytes.
      data.length === 0 || data.length > Math.ceil(PiRpcChunks.MAX_PIECE_BYTES / 3) * 4 ||
      !Number.isInteger(index) || !Number.isInteger(count) || !Number.isInteger(byteLength) ||
      (index as number) < 0 || (count as number) < 2 || (count as number) > PiRpcChunks.MAX_COUNT ||
      (index as number) >= (count as number) ||
      (byteLength as number) < 0 || (byteLength as number) > PiRpcChunks.MAX_BYTES
    ) {
      this.reset();
      return null;
    }
    if (chunkId !== this.chunkId) {
      // A new sequence may only start at index 0; a different chunkId
      // mid-sequence means the previous one can never complete.
      if (index !== 0) {
        this.reset();
        return null;
      }
      this.chunkId = chunkId;
      this.count = count as number;
      this.byteLength = byteLength as number;
      this.parts = [];
      this.bytes = 0;
    } else if (count !== this.count || byteLength !== this.byteLength) {
      this.reset();
      return null;
    }
    const part = Buffer.from(data, "base64");
    // Every piece must carry bytes: an empty one would let a sequence grow
    // `parts` without ever approaching `byteLength`.
    if (
      index !== this.parts.length || part.length === 0 || part.length > PiRpcChunks.MAX_PIECE_BYTES ||
      this.bytes + part.length > this.byteLength
    ) {
      this.reset();
      return null;
    }
    this.parts.push(part);
    this.bytes += part.length;
    if (this.parts.length < this.count) return null;
    const complete = this.bytes === this.byteLength;
    const text = Buffer.concat(this.parts).toString("utf8");
    this.reset();
    if (!complete) return null;
    try {
      const frame = JSON.parse(text) as unknown;
      return frame && typeof frame === "object" && !Array.isArray(frame)
        ? frame as Record<string, unknown>
        : null;
    } catch {
      return null;
    }
  }

  private reset(): void {
    this.chunkId = null;
    this.count = 0;
    this.byteLength = 0;
    this.bytes = 0;
    this.parts = [];
  }
}

/** Decode one pi stdout line: a plain JSON frame, or one piece of an
 *  `rpc_chunk` sequence (omp's protocol v2) with the reassembled frame
 *  returned once complete. Non-JSON lines, scalars and broken sequences
 *  resolve null and are skipped. Exported for the test. */
export function decodePiFrame(line: string, chunks: PiRpcChunks): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const frame = parsed as Record<string, unknown>;
  return frame.type === "rpc_chunk" ? chunks.accept(frame) : frame;
}

/** Longest stdout line a reader buffers: omp's cap on one whole frame. */
const PI_MAX_LINE = PiRpcChunks.MAX_BYTES;

/** Split a pi child's stdout into non-blank lines for `onLine`, which
 *  returns true to stop reading. A line longer than PI_MAX_LINE is dropped
 *  through its newline instead of growing the buffer without bound.
 *  Exported for the test. */
export function piLineReader(onLine: (line: string) => boolean | void): (chunk: string) => void {
  let buf = "";
  let dropping = false;
  return (chunk) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (dropping) {
        dropping = false;
        continue;
      }
      if (line.length > PI_MAX_LINE || !line.trim()) continue;
      if (onLine(line)) return;
    }
    if (buf.length > PI_MAX_LINE) {
      buf = "";
      dropping = true;
    }
  };
}

/** Split a picker id into pi's `{provider, modelId}`. Accepts both the
 *  native `provider/modelId` composite and a live-host `host::model`
 *  inject id. */
export function splitPiModel(id: string): { provider: string; modelId: string } | null {
  const inject = decodeInjectId(id);
  if (inject) return { provider: inject.host, modelId: inject.model };
  if (!id.includes("/")) return null;
  const [provider, ...rest] = id.split("/");
  if (!provider || !rest.length) return null;
  return { provider, modelId: rest.join("/") };
}

/** Prefer live `host::model` inject rows over the same model already
 *  listed as `host/model` from ~/.pi/agent/models.json, so Custom does
 *  not show duplicates. */
export function preferPiInjectRows(catalog: ModelCatalog): ModelCatalog {
  const injectIds = new Set(
    catalog.options.filter((option) => decodeInjectId(option.id)).map((option) => option.id),
  );
  if (!injectIds.size) return catalog;
  const options = catalog.options.filter((option) => {
    if (decodeInjectId(option.id)) return true;
    const slash = option.id.indexOf("/");
    if (slash <= 0) return true;
    return !injectIds.has(encodeInjectId(option.id.slice(0, slash), option.id.slice(slash + 1)));
  });
  let def = catalog.default;
  if (def && !options.some((option) => option.id === def)) {
    const slash = def.indexOf("/");
    const mapped = slash > 0 ? encodeInjectId(def.slice(0, slash), def.slice(slash + 1)) : "";
    def = injectIds.has(mapped) ? mapped : (options[0]?.id ?? "");
  }
  return { default: def, options };
}

export async function applyPiLocalCatalog(
  catalog: ModelCatalog,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<ModelCatalog> {
  return preferPiInjectRows(await mergeLocalInject(catalog, env, fetchImpl));
}

function piAgentDir(env: Record<string, string | undefined>): string {
  // pi reads PI_CODING_AGENT_DIR first: on an organization server each
  // payer's turn runs in their own pi home (piAccessEnvironment), and a
  // local model written to the server's ~/.pi/agent never reaches it.
  const own = env.PI_CODING_AGENT_DIR?.trim();
  if (own) return own;
  return join(env.HOME || env.USERPROFILE || homedir(), ".pi", "agent");
}

/** Upsert a live local host into ~/.pi/agent/models.json so `set_model`
 *  can reach it. Existing providers and models are kept. Returns the
 *  `{provider, modelId}` pair pi's RPC expects, or null when the picker
 *  id is not a model at all. */
export function ensurePiInjectModel(
  modelId: string,
  env: Record<string, string | undefined> = process.env,
  meta: { contextWindow?: number; maxTokens?: number } = {},
): { provider: string; modelId: string } | null {
  const split = splitPiModel(modelId);
  if (!split) return null;
  const inject = decodeInjectId(modelId);
  if (!inject) return split;
  const host = localHost(inject.host);
  if (!host) return split;

  const dir = piAgentDir(env);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "models.json");
  let root: Record<string, unknown> = { providers: {} };
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        root = parsed as Record<string, unknown>;
      } else {
        // Malformed — do not destroy the file; still return the split so
        // set_model can try.
        return split;
      }
    } catch {
      return split;
    }
  }

  const providers =
    root.providers && typeof root.providers === "object" && !Array.isArray(root.providers)
      ? { ...(root.providers as Record<string, unknown>) }
      : {};
  const previous = providers[inject.host];
  const existing: Record<string, unknown> =
    previous && typeof previous === "object" && !Array.isArray(previous)
      ? { ...(previous as Record<string, unknown>) }
      : {
          baseUrl: host.baseUrl,
          api: "openai-completions",
          apiKey: hostApiKey(host, env),
          compat: { supportsDeveloperRole: false, supportsReasoningEffort: true },
          models: [] as Array<Record<string, unknown>>,
        };
  existing.baseUrl = host.baseUrl;
  existing.api = typeof existing.api === "string" && existing.api ? existing.api : "openai-completions";
  existing.apiKey = hostApiKey(host, env);
  if (!existing.compat) {
    existing.compat = { supportsDeveloperRole: false, supportsReasoningEffort: true };
  }
  const models: Array<Record<string, unknown>> = Array.isArray(existing.models)
    ? existing.models.filter(
        (row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row),
      )
    : [];
  if (!models.some((row) => row.id === inject.model)) {
    models.push({
      id: inject.model,
      name: inject.model,
      reasoning: true,
      input: ["text"],
      // #2024: the catalog row's own size when it knows one
      contextWindow: positive(meta.contextWindow) ?? MODEL_SERVER_DEFAULT_CONTEXT,
      maxTokens: positive(meta.maxTokens) ?? MODEL_SERVER_DEFAULT_MAX_TOKENS,
    });
  }
  existing.models = models;
  providers[inject.host] = existing;
  root.providers = providers;
  writeFileSync(path, `${JSON.stringify(root, null, 2)}\n`, { mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    // Windows ignores POSIX modes; keep the inject even if chmod is unsupported.
  }
  return split;
}

function positive(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

/** The pi-side default model, read from ~/.pi/agent/settings.json so the
 *  catalog's `default` matches what `pi` would actually run. Missing file →
 *  empty string, and the first option is used instead. */
function readPiDefaultModel(env: Record<string, string | undefined>): string {
  const home = env.HOME || env.USERPROFILE || homedir();
  try {
    const s = JSON.parse(readFileSync(`${home}/.pi/agent/settings.json`, "utf8")) as {
      defaultProvider?: string;
      defaultModel?: string;
    };
    return s.defaultProvider && s.defaultModel ? `${s.defaultProvider}/${s.defaultModel}` : "";
  } catch {
    return "";
  }
}

/** Probe the live catalog by spawning `pi --mode rpc --no-session`, sending
 *  `get_available_models`, and parsing the response. A failed probe resolves
 *  with an empty catalog — the instance reports unavailable via snapshot. */
export async function fetchPiModels(
  cli: string,
  env: Record<string, string | undefined>,
): Promise<ModelCatalog> {
  return engineStartGate.run("probe", `${cli} rpc (models)`, () => readPiModels(cli, env));
}

function readPiModels(
  cli: string,
  env: Record<string, string | undefined>,
): Promise<ModelCatalog> {
  const child = spawnCli(cli, PI_ARGS, { stdio: ["pipe", "pipe", "pipe"], env });
  return new Promise((resolve) => {
    let done = false;
    const fallbackDefault = readPiDefaultModel(env);
    const finish = (catalog: ModelCatalog) => {
      if (done) return;
      done = true;
      try {
        killCliTree(child);
      } catch {
        /* already gone */
      }
      resolve(catalog);
    };
    const timer = setTimeout(() => finish({ default: "", options: [] }), 15_000);
    timer.unref?.();
    const chunks = new PiRpcChunks();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", piLineReader((line) => {
      const frame = decodePiFrame(line, chunks);
      if (frame?.command !== "get_available_models") return false;
      clearTimeout(timer);
      finish(piCatalogFromFrame(frame, fallbackDefault) ?? { default: fallbackDefault, options: [] });
      return true;
    }));
    child.on("error", () => finish({ default: "", options: [] }));
    child.on("close", () => finish({ default: "", options: [] }));
    try {
      child.stdin.write(`${JSON.stringify(PI_NEGOTIATE_FRAME)}\n`);
      child.stdin.write(JSON.stringify({ id: "catalog", type: "get_available_models" }) + "\n");
    } catch {
      finish({ default: "", options: [] });
    }
  });
}

/** Refresh pi's provider-owned catalog cache. This is deliberately called
 * only by the explicit model-picker refresh action, never during app startup.
 * Failure is non-fatal: the caller still probes the last usable cache. */
export async function updatePiModelCatalog(
  cli: string,
  env: Record<string, string | undefined>,
): Promise<boolean> {
  return new Promise((resolve) => {
    execCli(
      cli,
      PI_MODEL_UPDATE_ARGS,
      { env, timeout: 60_000, maxBuffer: 1024 * 1024 },
      (error) => resolve(!error),
    );
  });
}

export interface PiConfig {
  cli: string;
  /** Full-auto: never ask before an action. Host control is unavailable in
   * this mode — the same knob as Claude's `bypassPermissions` and the ACP
   * engines' `fullAuto`. */
  fullAuto: boolean;
}

function decodeConfig(raw: unknown): PiConfig {
  if (raw === null || raw === undefined) return { cli: "pi", fullAuto: false };
  if (typeof raw !== "object") throw new Error("pi config must be an object");
  const obj = raw as { cli?: unknown; fullAuto?: unknown };
  if (obj.cli !== undefined && typeof obj.cli !== "string") throw new Error("pi config `cli` must be a string");
  if (obj.fullAuto !== undefined && typeof obj.fullAuto !== "boolean") throw new Error("pi config `fullAuto` must be a boolean");
  return {
    cli: obj.cli && obj.cli.trim() ? obj.cli.trim() : "pi",
    fullAuto: obj.fullAuto === true,
  };
}

const EMPTY: ModelCatalog = { default: "", options: [] };


function piEnvironment(source: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...source, PATH: augmentedPath() };
  // pi is BYOK and reads provider keys straight from its environment: an
  // inherited key would silently flip billing onto one the user never granted
  // pi, and workspace credentials are the harness's secrets, not pi's. The
  // keys pi may use live in its own settings file, so the child inherits
  // neither list.
  stripWorkspaceCredentialEnv(env);
  for (const key of PROVIDER_CREDENTIAL_ENV) delete env[key];
  for (const key of PI_ACCESS_KEY_ENV) delete env[key];
  for (const key of PI_SIGN_IN_ENV) delete env[key];
  for (const key of Object.keys(env)) if (key.startsWith(MODEL_SERVER_KEY_ENV_PREFIX)) delete env[key];
  return env;
}

/** #4410: the sign-ins pi bills with, by variable: only a payer's own, set
 * for one turn by piAccessEnvironment, never inherited, never a placeholder
 * of the catalog read, never a command variable of the bot's. */
export const PI_SIGN_IN_ENV = [PI_CLAUDE_SIGN_IN_ENV] as const;

/** The provider keys pi reads, as engine-credentials.ts PROVIDER_KEY_ENV
 * hands them: the Perspicax providers pi knows natively (#2024). */
export const PI_ACCESS_KEY_ENV = [
  "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY", "MOONSHOT_API_KEY",
  "OPENROUTER_API_KEY", "MISTRAL_API_KEY", "CEREBRAS_API_KEY", "GROQ_API_KEY", "ZAI_API_KEY",
  "MINIMAX_API_KEY", "OPENCODE_API_KEY", "DEEPSEEK_API_KEY", "FIREWORKS_API_KEY", "TOGETHER_API_KEY",
  "HF_TOKEN", "NVIDIA_API_KEY", "KIMI_API_KEY",
] as const;

/** Whether a variable is one pi bills a provider with: a native key name or
 * the key of a Perspicax model server (pi-model-servers.ts). */
function isPiKeyVariable(name: string): boolean {
  return (PI_ACCESS_KEY_ENV as readonly string[]).includes(name) || (PI_SIGN_IN_ENV as readonly string[]).includes(name) || name.startsWith(MODEL_SERVER_KEY_ENV_PREFIX);
}

/** Organization server: one turn's credentials (SendTurnInput.access), over
 * an environment piEnvironment already stripped of every key: the payer's
 * own PI_CODING_AGENT_DIR (never the server's ~/.pi/agent/auth.json) and
 * the keys they keep in Perspicax. */
export function piAccessEnvironment(
  env: Record<string, string | undefined>,
  access: TurnAccessInput | undefined,
  orgKeys: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  if (!access) return env;
  if (access.engineHome) {
    mkdirSync(access.engineHome, { recursive: true, mode: 0o700 });
    env.PI_CODING_AGENT_DIR = access.engineHome;
  }
  // #2024: an org-key turn bills the organization's keys (config.ts
  // injectedEnvironment hands them under pi's names; piEnvironment stripped them)
  if (access.via === "org-key") {
    for (const name of PI_ORG_KEY_VARIABLES) {
      const value = orgKeys[name];
      if (value) env[name] = value;
    }
  }
  for (const [name, value] of Object.entries(access.environment ?? {})) {
    if (value && isPiKeyVariable(name)) env[name] = value;
  }
  // #5524: Codex subscription under pi: write openai-codex oauth into
  // auth.json under the turn's home (no env equivalent). Never leave the
  // JSON content in the child environment.
  const authContent = access.environment?.PI_AUTH_CONTENT?.trim();
  if (authContent && access.engineHome) {
    const authPath = join(access.engineHome, "auth.json");
    writeFileSync(authPath, `${authContent}\n`, { mode: 0o600 });
    try { chmodSync(authPath, 0o600); } catch { /* Windows */ }
  }
  // #2024: the Perspicax model servers, by name in models.json; their keys
  // ride this environment only ("apiKey": "$SAGAX_PI_KEY_...")
  if (access.piModelServers) writePiModelServers(piAgentDir(env), access.piModelServers);
  return env;
}

/** One turn's environment: the command variables the person exposed to
 * this bot (server/vault/credential-command-env.ts) join the process pi runs its
 * bash tool in, never a provider key name pi would bill. pi starts for every
 * turn, so a change or a revoke holds at the next one. */
export function piTurnEnvironment(env: Record<string, string | undefined>, commandEnvironment: Record<string, string> | undefined): Record<string, string | undefined> {
  const reserved = [...PI_ACCESS_KEY_ENV, ...PI_SIGN_IN_ENV, ...Object.keys(commandEnvironment ?? {}).filter((name) => name.startsWith(MODEL_SERVER_KEY_ENV_PREFIX))];
  applyEngineCommandVariables(env, commandEnvironment, reserved);
  return env;
}

/** On an organization server the server's own pi holds no key, and pi lists
 * only the models of providers it has a key for: the catalog is read with a
 * placeholder for every provider a person's key can serve, in a pi home of
 * its own, so members can pick a model their own key then pays for. The
 * placeholders never reach a turn (piEnvironment). */
export function piCatalogEnvironment(env: Record<string, string | undefined>, orgServer: boolean): Record<string, string | undefined> {
  if (!orgServer) return env;
  const next: Record<string, string | undefined> = { ...env, PI_CODING_AGENT_DIR: join(tmpdir(), "sagax-pi-catalog") };
  for (const name of PI_ACCESS_KEY_ENV) next[name] = "sagax-catalog-only";
  return next;
}

export const PiDriver: ProviderDriver<PiConfig> = {
  driverKind: DRIVER_KIND,
  metadata: { displayName: "pi", supportsMultipleInstances: true, access: "custom" },
  install: {
    command: {
      darwin: "npm install -g @earendil-works/pi-coding-agent",
      linux: "npm install -g @earendil-works/pi-coding-agent",
      win32: "npm install -g @earendil-works/pi-coding-agent",
    },
    needsNode: true,
    docsUrl: "https://pi.dev",
  },
  models: EMPTY,
  decodeConfig,
  defaultConfig: () => decodeConfig({}),

  async create(input: DriverCreateInput<PiConfig>): Promise<ProviderInstance> {
    const { instanceId, config } = input;
    const catalogEnv = piCatalogEnvironment(piEnvironment({ ...process.env, ...input.environment }), process.env.SAGAX_IDENTITY?.trim().toLowerCase() === "perspicax");
    let models = EMPTY;
    const readModels = async () => {
      let base = models;
      try {
        const resolved = await fetchPiModels(config.cli, catalogEnv);
        if (resolved.options.length) base = resolved;
      } catch {
        // Keep the last usable catalog when the probe fails.
      }
      try {
        const next = await applyPiLocalCatalog(base, catalogEnv);
        if (next.options.length) models = next;
      } catch {
        if (base.options.length) models = base;
      }
      try { writeStartupModelCache(instanceId, models); } catch { /* derived cache */ }
    };
    const refreshModels = async () => {
      await updatePiModelCatalog(config.cli, catalogEnv);
      await readModels();
    };
    // Startup stays local and fast. Only the explicit Refresh button crosses
    // pi's model-catalog network boundary. A later start serves the saved
    // list and reads the local catalog behind listen.
    const startupModelRefresh = (await openStartupModelCatalog({
      instanceId,
      use: (catalog) => { models = catalog; },
      current: () => models,
      refresh: readModels,
    }))?.pending ?? null;

    const listeners = new Set<RuntimeEventListener>();
    // one active turn per thread
    const active = new Map<string, PiActiveTurn>();

    const emit = (event: RuntimeEvent) => {
      for (const l of Array.from(listeners)) l(event);
    };
    const base = (threadId: string, turnId: string) => ({
      eventId: newEventId(),
      provider: DRIVER_KIND,
      providerInstanceId: instanceId,
      threadId,
      turnId,
      createdAt: new Date().toISOString(),
    });

    const piTurnHooks: PiTurnHooks = {
      settledPiStandby,
      dropPiStandby,
      takePiStandby,
      takePiFresh,
      startPiStandby,
      startPiFresh,
      prefillPiFresh,
      readPiToolCache,
      writePiSession,
      readPiPromptImages,
      piNativeLogMessage,
      ensurePiInjectModel,
      modelContextWindow: (modelId) => models.options.find((option) => option.id === modelId)?.contextWindow,
      piKit: (homeEnv, identity) => {
        const kit = piKitDir(homeEnv);
        // #3063: no macOS metadata in the folders pi loads, kit or not
        if (!kit) cleanPiHomeMetadata(piAgentDir(homeEnv));
        // #3008: the PATH the child gets, to know whether pi could run npm.
        // #3063: an extension pi failed to load is left out, alone.
        return kit
          ? installPiKit(kit, piAgentDir(homeEnv), identity ?? {}, { ...homeEnv, PATH: augmentedPath() }, skipFailedPiExtension)
          : { args: [], guards: [], skipped: [] };
      },
      warmPerson: warmResourcePerson,
      registerWarmBudget: ({ person, child }) => warmResources.register({
        person, kind: "pi", bytes: 256 * MiB,
        pids: () => child.pid ? [child.pid] : [], evict: () => killCliTree(child),
      }),
      armWarmBudgetClose: (budget, child) => {
        child.once("close", () => retireClosedWarmProcess(budget as WarmResourceLease | undefined, child));
      },
      buildMcpServers,
      withWarmTokens,
      piResumableSession,
      piLatestSessionFile: (env, cwd, sinceMs) => piNewestSessionFile(join(piAgentDir(env), "sessions"), cwd, sinceMs),
      piSearchedServers,
      piGatedMcpTool,
      piGatedMcpInput,
      piSearchedCall,
      decodePiFrame: (line, chunks) => decodePiFrame(line, chunks as PiRpcChunks),
      piLineReader,
      newChunks: () => new PiRpcChunks(),
      splitPiModel,
      piThinkingLevel,
      markSharedPrompt,
      piEnvironment,
      piAccessEnvironment,
      piTurnEnvironment,
      refusal: (message) => new PiRpcRefusalError(message),
      isRefusal: (error) => error instanceof PiRpcRefusalError,
    };

    const sendTurn = createPiSendTurn({
      startupModelRefresh,
      config,
      environment: input.environment,
      active,
      emit,
      base,
      piArgs: PI_ARGS,
      negotiateFrame: PI_NEGOTIATE_FRAME,
      toolCacheName: PI_TOOL_CACHE,
      warmName: PI_WARM,
      agentEndGraceMs: PI_AGENT_END_GRACE_MS,
      promptReAnchorTurns: PI_PROMPT_RE_ANCHOR_TURNS,
      hooks: piTurnHooks,
    });

    const snapshot = async (): Promise<ProviderSnapshot> => {
      // Every pi-based instance probes at start: one engine start slot each.
      const version = await engineStartGate.run("probe", `${config.cli} --version`, () => new Promise<string | null>((resolve) => {
        const child = spawnCli(config.cli, ["--version"], {
          stdio: ["ignore", "pipe", "pipe"],
          env: piEnvironment({ ...process.env, ...input.environment }),
        });
        let out = "";
        child.stdout?.setEncoding("utf8");
        child.stdout?.on("data", (c: string) => (out += c));
        const timer = setTimeout(() => {
          try {
            killCliTree(child);
          } catch {
            /* ignore */
          }
          resolve(null);
        }, 8000);
        timer.unref?.();
        child.on("error", () => {
          clearTimeout(timer);
          resolve(null);
        });
        child.on("close", () => {
          clearTimeout(timer);
          resolve(out.trim() || null);
        });
      }));
      if (!version) return { state: "unavailable", reason: `\`${config.cli}\` CLI not found`, reasonCode: { code: "cli-not-found", params: { cli: config.cli } } };
      // pi manages its own credentials (~/.pi/agent/auth.json); there is no
      // separate sign-in step the harness can probe, so treat it as authed.
      return { state: "available", version, authenticated: true };
    };

    return {
      instanceId,
      driverKind: DRIVER_KIND,
      displayName: input.displayName,
      enabled: input.enabled,
      get models() {
        return models;
      },
      refreshModels,
      ...(startupModelRefresh ? { startupModelRefresh } : {}),
      snapshot,
      adapter: {
        provider: DRIVER_KIND,
        capabilities: {
          // model is set per turn via set_model before prompt
          sessionModelSwitch: "in-session",
          // Integrations arrive as stdio MCP servers mounted by the
          // pi-mcp-extension (pi core has no MCP client of its own).
          agentsMcp: true,
          computerMcp: true,
          phoneMcp: true,
          customMcp: true, ownComputerMcp: true,
          // #1276: a warm on a local model computes the shared prompt ahead
          // (prefillPiFresh); on any other model it does nothing
          warmSession: true,
          browserMcp: true,
          dataMcp: true,
          // Host control (the user's real Mac) rides the pi-native permission
          // card (`ctx.ui.confirm` → extension_ui_request) gated in the
          // extension, so it is offered exactly when the other engines offer
          // it: enabled unless the bot is in full-auto.
          localComputerMcp: true,
          // Images ride pi's native RPC prompt as base64 content blocks, so a
          // vision model can inspect them without a separate file-read tool.
          images: true,
          nativeImageInput: true,
          // Reasoning effort pins pi's thinking level per turn (none → off).
          // xhigh/max only land on models that expose them; pi rejects an
          // unsupported level and the turn keeps the engine default.
          effortLevels: NATIVE_EFFORT_LEVELS,
          // The flags are added only when the turn sets withholdHostTools,
          // which an organization server always does for this capability.
          withholdsHostTools: true,
          // pi's RPC mode takes a mid-turn steer frame the runtime queues
          // into the running agent without aborting the current step.
          queueing: true,
        },
        sendTurn,
        // #1373: this engine keeps no copy of Ask, Edits or Auto (only Full
        // is read at launch). Every other call asks Sagax, which answers at
        // the live level, so a change applies to the next tool call as is.
        applyApprovalMode: async () => true,
        interruptTurn: async (threadId) => active.get(threadId)?.stop(),
        respondToRequest: async (threadId, requestId, decision) => {
          const entry = active.get(threadId);
          const answer = entry?.pending.get(requestId);
          if (!entry || !answer) return "unavailable";
          entry.pending.delete(requestId);
          answer({ behavior: decision.behavior, message: decision.message });
          emit({
            ...base(threadId, entry.turnId),
            requestId,
            type: "request.resolved",
            behavior: decision.behavior,
            source: harnessAnswerSource(decision),
          });
          return decision.behavior === "allow" ? "allowed-once" : decision.behavior === "answer" ? "answered" : "rejected";
        },
        steer: async (threadId, text, options) => {
          const entry = active.get(threadId);
          return entry?.steer ? await entry.steer(text, options?.steerId) : "refused";
        },
        hasSession: (threadId) => active.has(threadId),
        stopAll: async () => {
          for (const { stop } of active.values()) stop();
        },
        onEvent: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      dispose: async () => {
        for (const { stop } of active.values()) stop();
        listeners.clear();
      },
    };
  },
};
