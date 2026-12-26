// Live Tailcat sessions for one Sagax server. The tunnel address stays in
// the session folder on disk (0600). This store and every API answer carry
// only what the chat may show.
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Duplex } from "node:stream";

import {
  formatDisk,
  formatGigabytes,
  parseInventory,
  publicText,
  safeRemotePath,
  safeUploadName,
  type RemoteInventoryState,
  type RemoteSessionClient,
  type RemoteSessionFacts,
  type RemoteSessionOs,
  type RemoteSessionView,
} from "../../shared/remote-session.ts";
import { reportBackgroundError } from "../background-error.ts";
import { createControlStats, openSessionControl, type OpenSessionControlInput } from "./remote-control-stats.ts";
import { createTunnelPings } from "./remote-session-latency.ts";
import { viewOf, type StoredSession } from "./remote-session-view.ts";
import { TERMINAL_DEFAULT_COLS, TERMINAL_DEFAULT_ROWS, terminalResourceKey } from "../../shared/terminal-resources.ts";
import type { Store } from "../store.ts";
import type { TerminalAccess } from "../terminal-resources/types.ts";
import type { TerminalResourceRegistry } from "../terminal-resources/registry.ts";
import type { createTerminalSessionManager } from "../terminal/terminal-sessions.ts";
import { createTailcatAdapter } from "../terminal-resources/adapters/tailcat.ts";
import { resolveSystemSsh, resolveTailcatBinary } from "../tailcat-bin.ts";
import { markSessionClosed, recallSupportSession } from "./remote-support-local.ts";
import { asksEachStream, createRemoteControlSessions, type ScreenSession, type ControlAuditEvent, type ControlHandle, type SpawnControl } from "./remote-control-session.ts";
import { createRemoteControlAudit } from "./remote-control-audit.ts";
import {
  bindFlowOwner,
  deleteRemoteCommand,
  flowHome as defaultFlowHome,
  inventoryCommand,
  normPrincipal,
  OS_PROBE_UNIX,
  OS_PROBE_WINDOWS,
  osFromProbe,
  applyDesktop,
  pruneSupportSessions,
  readTunnel,
  runCommand,
  screenshotPlan,
  SCREEN_PERMISSION,
  sessionDir,
  snapshotCommand,
  stopCommand,
  supportOwnersOfId,
  removeSupportSessionsOf,
  tailcatCopyArgv,
  tailcatEnv,
  tailcatSshArgv,
  TRANSPORT_FAILED,
  transferDirCommand,
  type CommandResult,
  type RunCommand,
} from "./remote-session-probe.ts";
import { existsCommand, LIST_TIMEOUT_MS, listDirCommand, readExists, readListing, type ListResult } from "./remote-session-files.ts";
import { remoteJoin, safeRemoteDir, scpSafePath, sensitiveRemoteDir } from "../../shared/remote-files.ts";
import type { AdminSessionInput } from "../../shared/remote-session-admin.ts";
import type { RemoteSessionActionEvent } from "./remote-session-actions-audit.ts";
import { remoteCommandReadOnly } from "./remote-session-exec.ts";
import { HOST_SESSION_LIFE_MS, HOST_GATEWAY_CLOSE_MS, HOST_OS_READ_WAIT_MAX_MS, withinLimit } from "./host-gateway-bound.ts";
import { spawnChild } from "../process/spawn-helper.ts";
import { openPortStream, portForwardCommand, type SpawnPortStream } from "./remote-port-stream.ts";
import { createTunnelQueue, isTunnelRefusal, SESSION_STOP_TIME_MS, TUNNEL_PROBE_WAIT_MAX_MS, type TunnelRefusal } from "./tunnel-queue.ts";

/** A call the tunnel queue never sent. `closed` starts with the words the
 * host router reads as "not sent" (host-computer-router.ts NOT_SENT), so it
 * opens a new session and sends the command once there (#3404). */
export function refusalText(refusal: TunnelRefusal): string {
  return refusal.notSent === "closed"
    ? "No remote session is connected any more: it closed before this command's turn, so the command was not sent."
    : "The host is busy with other bots' commands, so this command was not sent. Try again in a moment.";
}

const FILE = "remote-sessions.json";
/** How long a computer may take to open one of its ports: the tunnel's
 * handshake, its shell and the port itself. */
const PORT_OPEN_MS = 30_000;
const UPLOAD_MAX = 8 * 1024 * 1024;
const DOWNLOAD_MAX = 32 * 1024 * 1024;

export interface PublishedRemoteSession {
  view: RemoteSessionView;
  /** The tunnel folder is on this host. Never the address itself. */
  reachable: boolean;
}

export interface PublishRemoteSession {
  id: string;
  botId: string;
  threadId: string;
  principalId: string;
  code: string;
  /** Absent when nobody named it (the support page detected it): Sagax asks
   * the computer through the tunnel, and says Windows when it cannot. */
  os?: RemoteSessionOs;
  /** How the computer joined; absent when Perspicax did not say. */
  client?: RemoteSessionClient;
  elevated: boolean;
  endAt: string;
  facts?: RemoteSessionFacts;
}

/** How long a computer that did not answer waits before Sagax asks again. */
export const INVENTORY_RETRY_MS = 30_000;
/** The most a command run for the bot gives back, per stream. */
export const EXEC_OUTPUT_MAX = 64 * 1024;
export const EXEC_TIMEOUT_DEFAULT_MS = 30_000;
export const EXEC_TIMEOUT_MAX_MS = 120_000;

/** `uname -s` answers Darwin or Linux. Anything else is not an answer: the
 * OS stays unknown (null) and is asked again, never Windows by default. */
function capped(text: string): string {
  return text.length > EXEC_OUTPUT_MAX ? `${text.slice(0, EXEC_OUTPUT_MAX)}\n[cut at ${EXEC_OUTPUT_MAX / 1024} KB]` : text;
}

/** The answer of a command run for the bot. Never carries the address. */
export interface RemoteExecResult {
  host: string;
  os: RemoteSessionOs;
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function applyFacts(session: StoredSession, facts: RemoteSessionFacts | undefined) {
  if (!facts) return;
  const text = (value: string | undefined) => publicText(value);
  if (text(facts.hostname)) session.hostname = text(facts.hostname);
  if (text(facts.osName)) session.osName = text(facts.osName);
  if (text(facts.user)) session.user = text(facts.user);
  if (text(facts.model)) session.model = text(facts.model);
  if (text(facts.serial)) session.serial = text(facts.serial);
  if (text(facts.cpu)) session.cpu = text(facts.cpu);
  if (text(facts.ram)) session.ram = text(facts.ram);
  if (text(facts.disk)) session.disk = text(facts.disk);
  if (typeof facts.diskFreePercent === "number" && facts.diskFreePercent >= 0 && facts.diskFreePercent <= 100) {
    session.diskFreePercent = facts.diskFreePercent;
  }
  if (typeof facts.ramGb === "number" && facts.ramGb > 0 && facts.ramGb < 4096) session.ramGb = facts.ramGb;
}

export type RemoteSessionDeps = {
  dataDir: string;
  store: Store;
  registry: TerminalResourceRegistry;
  sessions: ReturnType<typeof createTerminalSessionManager>;
  access(principalId: string, botId: string): TerminalAccess;
  owner(botId: string, threadId: string): string;
  now?: () => number;
  run?: RunCommand;
  home?: () => string;
  /** The folder where remote_support_open keeps the sessions Sagax opened. */
  supportDir?: () => string;
  /** remote_support_close at Perspicax for a session Sagax opened, as the
   * person closing it (their own credentials). Best effort. */
  closeRemote?(input: { principalId: string; botId: string; threadId: string; code: string }): Promise<unknown>;
  /** The live-control audit sink (default: a JSONL file in dataDir). */
  controlAudit?: { write(event: ControlAuditEvent): void };
  /** How the control helper is spawned (default: tailcat ssh over the tunnel). Tests inject a fake. */
  controlSpawn?: SpawnControl;
  /** The same for a stream to a port of the computer (`connectPort`). */
  portSpawn?: SpawnPortStream;
  /** The system ssh client tailcat execs (default: looked up on this host). */
  systemSsh?: () => string | null;
  /** How long a tailcat call waits for its turn on a busy tunnel (tests). */
  tunnelWaitMaxMs?: number;
  /** How long a tunnel probe waits for its turn (tests). */
  tunnelProbeWaitMaxMs?: number;
  /** The longest the gateway close inside a session close is waited for
   * (#3518; default `HOST_GATEWAY_CLOSE_MS`). */
  gatewayCallMaxMs?: number;
  /** The longest an exec waits for the first read of an unknown OS (#3518;
   * default `HOST_OS_READ_WAIT_MAX_MS`). */
  osReadWaitMaxMs?: number;
  /** The per-session action audit (exec, file transfers), for the Remote
   * Sessions logs view. The command is redacted again at the sink. */
  actionsAudit?: { write(event: RemoteSessionActionEvent): void };
};

export type RemoteSessionEnv = {
  deps: RemoteSessionDeps;
  systemSsh: () => string | null;
  actionsAudit: RemoteSessionDeps["actionsAudit"];
  now: () => number;
  /** The per-session screen statistics (remote-control-stats.ts). */
  stats: ReturnType<typeof createControlStats>;
  run: RunCommand;
  home: () => string;
  supportDir: RemoteSessionDeps["supportDir"];
  controls: ReturnType<typeof createRemoteControlSessions>;
  tunnelOf: (row: Pick<StoredSession, "id" | "code" | "principalId" | "botId">) => ReturnType<typeof readTunnel>;
  sagaxOpened: (row: StoredSession) => boolean;
  /** What the control manager needs to say whose agreement covers its screen. */
  screenSession: (row: StoredSession) => ScreenSession;
  /** The card view, with the session's screen statistics (remote-control-stats.ts). */
  viewWithStats: (row: StoredSession) => RemoteSessionView;
  readonly rows: StoredSession[];
  prune: () => boolean;
  persist: () => void;
  exclusive: <T>(work: () => Promise<T> | T) => Promise<T>;
  owned: (principalId: string, botId: string, id: string) => StoredSession | null;
  hostLabel: (session: StoredSession) => string;
  tailcatBin: () => string;
  ssh: (session: StoredSession, command: string, timeoutMs: number, force?: boolean) => Promise<CommandResult | null>;
  /** The same, telling a refusal of the queue (never sent) apart. */
  sshQueued: (session: StoredSession, command: string, timeoutMs: number, force?: boolean) => Promise<CommandResult | TunnelRefusal | null>;
  /** One tailcat call for a session, after the ones already on its tunnel. */
  tunnelRun: (session: StoredSession, argv: (tunnel: { keyPath: string; address: string }) => string[], timeoutMs: number, force?: boolean, ownWaitMs?: number) => Promise<CommandResult | TunnelRefusal | null>;
  /** The tunnel held for a stream that stays open (`connectPort`). */
  holdTunnel: (session: StoredSession, keyPath: string) => ReturnType<ReturnType<typeof createTunnelQueue>["hold"]>;
  /** The session closed: drop its queue and stop its running call. */
  endTunnel: (session: StoredSession) => Promise<void>;
  reading: Map<string, Promise<void>>;
  inspect: (session: StoredSession) => Promise<void>;
  refresh: (session: StoredSession) => void;
  writeCard: (session: StoredSession) => void;
  quietIds: Set<string>;
  inheritedQuiet: Set<string>;
  /** Leftover id: gateway close tries that failed so far (#3564). */
  leftoverTries: Map<string, number>;
};

function buildRemoteSessionEnv(deps: RemoteSessionDeps): RemoteSessionEnv {
  const systemSsh = deps.systemSsh ?? (() => resolveSystemSsh());
  const actionsAudit = deps.actionsAudit;
  const now = deps.now ?? (() => Date.now());
  const stats = createControlStats(now);
  const run = deps.run ?? runCommand;
  const home = deps.home ?? defaultFlowHome;
  const supportDir = deps.supportDir;
  const controls = createRemoteControlSessions({
    audit: deps.controlAudit ?? createRemoteControlAudit(deps.dataDir),
    now,
    ...(deps.controlSpawn ? { spawn: deps.controlSpawn } : {}),
  });
  // The tunnel of a row: its Flow folder, or the support folder of its code
  // when that folder names the row's person and bot as the opener.
  const tunnelOf = (row: Pick<StoredSession, "id" | "code" | "principalId" | "botId">) => readTunnel(home(), row, supportDir?.(), now());
  /** Sagax opened it (its support folder names this row's owner). */
  const sagaxOpened = (row: StoredSession) => {
    const dir = supportDir?.();
    if (!dir) return false;
    return supportOwnersOfId(dir, row.id).some((owner) => owner.code === row.code && owner.principalId === row.principalId && owner.botId === row.botId);
  };
  // The folder that gives the session its tunnel also says if it was opened on an enrolled computer.
  const screenSession = (row: StoredSession): ScreenSession => {
    const dir = supportDir?.();
    return { id: row.id, client: row.client, enrolled: Boolean(dir && recallSupportSession(dir, row.code)?.hostId) };
  };
  const viewWithStats = (row: StoredSession) => viewOf(row, stats.statsOf(row.id), asksEachStream(screenSession(row)));
  const file = path.join(deps.dataDir, FILE);
  let rows: StoredSession[] = [];
  /** Sessions opened for a bot computer, marked before their first publish. */
  const quietIds = new Set<string>();
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { sessions?: StoredSession[] };
    if (Array.isArray(parsed.sessions)) rows = parsed.sessions.filter((row) => row && typeof row.id === "string");
  } catch {
    rows = [];
  }
  // The bot-computer sessions an earlier run of this server left connected:
  // nothing in this process holds them (#3564).
  const leftoverTries = new Map<string, number>();
  const inheritedQuiet = new Set(rows.filter((row) => row.quiet && row.state === "connected").map((row) => row.id));
  // An ended row older than 48 hours, and a support folder untouched that long,
  // are dropped so neither grows without bound.
  const PRUNE_MS = 48 * 60 * 60 * 1000;
  let lastSweep = 0;
  const prune = (): boolean => {
    const cutoff = now() - PRUNE_MS;
    const kept = rows.filter((row) => !(row.state === "ended" && row.createdAt < cutoff));
    const changed = kept.length !== rows.length;
    if (changed) { stats.forgetExcept(new Set(kept.map((row) => row.id))); rows.length = 0; rows.push(...kept); }
    if (now() - lastSweep > 60_000) {
      lastSweep = now();
      const dir = supportDir?.();
      if (dir) pruneSupportSessions(dir, now(), PRUNE_MS);
    }
    return changed;
  };
  prune();
  let chain: Promise<unknown> = Promise.resolve();
  const persist = () => {
    mkdirSync(deps.dataDir, { recursive: true });
    writeFileSync(file, JSON.stringify({ sessions: rows }), { mode: 0o600 });
    try { chmodSync(file, 0o600); } catch { /* windows */ }
  };
  const exclusive = <T>(work: () => Promise<T> | T): Promise<T> => {
    const runWork = chain.then(work, work);
    chain = runWork.then(() => undefined, () => undefined);
    return runWork;
  };

  const owned = (principalId: string, botId: string, id: string) =>
    rows.find((row) => row.id === id && row.botId === botId && row.principalId === principalId) ?? null;

  const hostLabel = (session: StoredSession) => session.hostname || session.code;

  const tailcatBin = () => resolveTailcatBinary() ?? "tailcat";

  // One tailcat call at a time per tunnel key (#3430): see tunnel-queue.ts.
  const queue = createTunnelQueue({ run, ...(deps.tunnelWaitMaxMs ? { waitMaxMs: deps.tunnelWaitMaxMs } : {}) });
  /** The row is still the live session behind that key when the call's
   * turn comes: connected, same tunnel, and its end time did not pass while
   * the call waited (one already past when the call came is the caller's
   * to judge: the host router replaces it before sending, #3404). */
  const stillLive = (session: StoredSession, keyPath: string) => {
    const endedAlready = (row: StoredSession) => {
      const end = Date.parse(row.endAt);
      return Number.isFinite(end) && end <= now();
    };
    const pastAtSubmit = endedAlready(session);
    return () => {
      const row = rows.find((candidate) => candidate.id === session.id && candidate.principalId === session.principalId && candidate.botId === session.botId);
      if (!row || row.state !== "connected") return false;
      if (!pastAtSubmit && endedAlready(row)) return false;
      return tunnelOf(row)?.keyPath === keyPath;
    };
  };
  /** One tailcat call for a session, in its tunnel's queue. `force`: the
   * session's own stop command, sent while it closes. `ownWaitMs`: a wait
   * for its turn shorter than a command's (the tunnel probe, #3505). */
  const tunnelRun = (session: StoredSession, argv: (tunnel: { keyPath: string; address: string }) => string[], timeoutMs: number, force = false, ownWaitMs?: number): Promise<CommandResult | TunnelRefusal | null> => {
    const tunnel = tunnelOf(session);
    if (!tunnel) return Promise.resolve(null);
    return queue.submit(tunnel.keyPath, argv(tunnel), timeoutMs, force ? () => true : stillLive(session, tunnel.keyPath), ownWaitMs);
  };
  /** The tunnel itself, for a stream that stays open: same queue, same rule. */
  const holdTunnel = (session: StoredSession, keyPath: string) => queue.hold(keyPath, stillLive(session, keyPath));
  /** The session closed: its waiting calls are refused (never sent) and the
   * running one stopped; resolves once the tunnel is free. */
  const endTunnel = async (session: StoredSession): Promise<void> => {
    const tunnel = tunnelOf(session);
    if (tunnel) await queue.end(tunnel.keyPath);
  };

  /** A call through the queue; null when it was not sent (no tunnel, or
   * refused: the caller reads both as "could not reach"). */
  async function ssh(session: StoredSession, command: string, timeoutMs: number, force = false): Promise<CommandResult | null> {
    const out = await sshQueued(session, command, timeoutMs, force);
    return isTunnelRefusal(out) ? null : out;
  }

  function sshQueued(session: StoredSession, command: string, timeoutMs: number, force = false) {
    return tunnelRun(session, (tunnel) => tailcatSshArgv(tailcatBin(), tunnel.keyPath, tunnel.address, command), timeoutMs, force);
  }

  /** Ask the computer its OS: uname, then PowerShell. Sets osGuessed off only
   * on a clear answer. Returns the inventory state when it could not tell. */
  async function detectOs(session: StoredSession): Promise<RemoteInventoryState | null> {
    const unix = await ssh(session, OS_PROBE_UNIX, 20_000);
    if (!unix) return "no-tunnel";
    if (unix.code === TRANSPORT_FAILED || unix.timedOut) return "no-answer";
    let os = osFromProbe(unix, null);
    let windows: CommandResult | null = null;
    if (!os) {
      windows = await ssh(session, OS_PROBE_WINDOWS, 20_000);
      os = osFromProbe(unix, windows);
    }
    if (!os) return windows && (windows.code === TRANSPORT_FAILED || windows.timedOut) ? "no-answer" : "os-unknown";
    session.os = os;
    delete session.osGuessed;
    return null;
  }

  async function probe(session: StoredSession): Promise<RemoteInventoryState> {
    const result = await ssh(session, inventoryCommand(session.os), 30_000);
    if (!result) return "no-tunnel";
    if (result.code === TRANSPORT_FAILED || result.timedOut) return "no-answer";
    if (!result.stdout.trim()) return "no-answer";
    const parsed = parseInventory(result.stdout);
    applyDesktop(session, parsed);
    if (parsed.hostname) session.hostname = parsed.hostname;
    if (parsed.user) session.user = parsed.user;
    if (parsed.model) session.model = parsed.model;
    if (parsed.serial) session.serial = parsed.serial;
    if (parsed.cpu) session.cpu = parsed.cpu;
    if (parsed.osName) session.osName = parsed.osName;
    if (parsed.ramGb) {
      session.ramGb = parsed.ramGb;
      session.ram = formatGigabytes(parsed.ramGb);
    }
    if (parsed.diskFreeGb !== undefined && parsed.diskTotalGb !== undefined) {
      const disk = formatDisk(parsed.diskFreeGb, parsed.diskTotalGb);
      if (disk.text) session.disk = disk.text;
      if (disk.freePercent !== undefined) session.diskFreePercent = disk.freePercent;
    }
    return parsed.hostname || parsed.osName || parsed.cpu ? "ready" : "no-answer";
  }

  /** Read the computer (its OS when unknown, then the inventory) on a copy,
   * outside the critical section, and fold the answer back in. */
  const reading = new Map<string, Promise<void>>();
  const READ_FIELDS = ["os", "osGuessed", "hostname", "user", "model", "serial", "cpu", "osName", "ramGb", "ram", "disk", "diskFreePercent", "headless", "screenReadOnly", "inventory", "checkedAt"] as const;
  function inspect(session: StoredSession): Promise<void> {
    const running = reading.get(session.id);
    if (running) return running;
    const job = (async () => {
      const work: StoredSession = { ...session };
      work.checkedAt = now();
      try {
        if (!tunnelOf(work)) work.inventory = "no-tunnel";
        else if (!systemSsh()) work.inventory = "no-client";
        else {
          const unknown = work.osGuessed ? await detectOs(work) : null;
          work.inventory = unknown ?? await probe(work);
        }
      } catch {
        work.inventory = "no-answer";
      }
      await exclusive(() => {
        if (session.state !== "connected") return;
        for (const field of READ_FIELDS) {
          if (work[field] !== undefined) (session as unknown as Record<string, unknown>)[field] = work[field];
          else if (field === "osGuessed" || field === "screenReadOnly") delete (session as unknown as Record<string, unknown>)[field];
        }
        writeCard(session);
        persist();
      });
    })().finally(() => reading.delete(session.id));
    reading.set(session.id, job);
    return job;
  }

  /** A card not read yet (the tunnel came after the card, the computer was
   * slow, the OS was unknown) is read again, at most every INVENTORY_RETRY_MS. */
  function refresh(session: StoredSession) {
    if (session.state !== "connected" || session.inventory === "ready" || reading.has(session.id)) return;
    if (session.checkedAt !== undefined && now() - session.checkedAt < INVENTORY_RETRY_MS) return;
    void inspect(session).catch(() => {});
  }

  function writeCard(session: StoredSession) {
    // a bot computer works without a Remote session card (host-computer-router.ts)
    if (session.quiet || quietIds.has(session.id)) { session.quiet = true; return; }
    const view = viewWithStats(session);
    const bot = deps.store.bot(session.botId);
    const from = bot ? { botId: bot.id, name: bot.name, color: bot.color } : undefined;
    if (session.messageId) {
      deps.store.patchMessage(session.threadId, session.messageId, { remoteSession: view });
      return;
    }
    const message = deps.store.appendMessage(session.threadId, {
      role: "bot",
      kind: "text",
      text: "",
      ...(from ? { from } : {}),
      remoteSession: view,
    });
    session.messageId = message.id;
  }

  deps.registry.register(createTailcatAdapter({
    targets(principalId, botId) {
      return rows
        .filter((row) => row.state === "connected" && row.principalId === principalId && (!botId || row.botId === botId))
        .filter((row) => tunnelOf(row))
        .map((row) => ({ id: row.id, hostLabel: hostLabel(row), label: "Session à distance" }));
    },
    tunnel(principalId, botId, id) {
      const row = rows.find((candidate) => candidate.id === id && candidate.state === "connected" && candidate.principalId === principalId && (!botId || candidate.botId === botId));
      return row ? tunnelOf(row) : null;
    },
  }));


  return {
    deps,
    systemSsh,
    actionsAudit,
    now,
    stats,
    run,
    home,
    supportDir,
    controls,
    tunnelOf,
    sagaxOpened,
    screenSession,
    viewWithStats,
    get rows() { return rows; },
    set rows(next: StoredSession[]) { rows = next; },
    prune,
    persist,
    exclusive,
    owned,
    hostLabel,
    tailcatBin,
    ssh,
    sshQueued,
    tunnelRun,
    holdTunnel,
    endTunnel,
    reading,
    inspect,
    refresh,
    writeCard,
    quietIds,
    inheritedQuiet,
    leftoverTries,
  };
}

function createRemoteSessionLifecycle(env: RemoteSessionEnv) {
  const {
    deps, rows, prune, persist, exclusive, owned, tunnelOf, refresh, writeCard, inspect,
    sagaxOpened, controls, ssh, supportDir, home, now, endTunnel, viewWithStats,
  } = env;
  return {
    viewWithStats,
    // A closed or hidden row must never be treated as a lost registration.
    missingForResume(id: string): boolean {
      return !env.quietIds.has(id) && !rows.some((row) => row.id === id);
    },
    principalFor(botId: string, threadId: string): string {
      return deps.owner(botId, threadId).trim().toLowerCase();
    },
    /** The session opened for a bot computer stays out of the chat and the
     * panel: no card, no row (server/remote-support/host-computer-router.ts). */
    markQuiet(id: string): void {
      env.quietIds.add(id.trim().toLowerCase());
    },
    /** The person's bot-computer sessions an earlier run of this server left
     * connected (#3564), to be closed by `close` before a new one opens. */
    inherited(principalId: string): { botId: string; id: string; stale: boolean }[] {
      return rows
        .filter((row) => row.principalId === principalId && env.inheritedQuiet.has(row.id) && (row.state === "connected" || env.leftoverTries.get(row.id) === 1))
        .map((row) => ({ botId: row.botId, id: row.id, stale: now() - row.createdAt >= HOST_SESSION_LIFE_MS }));
    },
    list(principalId: string, botId: string): RemoteSessionView[] {
      const mine = rows.filter((row) => row.principalId === principalId && row.botId === botId && row.state === "connected" && !row.quiet && !env.quietIds.has(row.id));
      for (const row of mine) refresh(row);
      return mine.map((row) => viewWithStats(row));
    },
    active(principalId: string, botId: string, threadId: string): StoredSession | null {
      const mine = rows.filter((row) => row.principalId === principalId && row.botId === botId && row.threadId === threadId && row.state === "connected");
      return mine.find((row) => row.focused) ?? mine[mine.length - 1] ?? null;
    },
    async publish(input: PublishRemoteSession): Promise<PublishedRemoteSession> {
      const principalId = normPrincipal(input.principalId);
      const session = await exclusive(() => {
        prune();
        // The id is on the chat card: it never gives a session to someone
        // other than the person (and bot) who opened it.
        const theirs = rows.find((row) => row.id === input.id && (row.principalId !== principalId || row.botId !== input.botId));
        const dir = supportDir?.();
        const foreign = dir
          ? supportOwnersOfId(dir, input.id).some((owner) => owner.principalId !== principalId || owner.botId !== input.botId)
          : false;
        if (theirs || foreign) {
          throw Object.assign(new Error("That remote session belongs to someone else."), { status: 403 });
        }
        // A Flow session folder has no owner until its first publish: bind it
        // to this person and bot now, and refuse a later publish by anyone else.
        if (bindFlowOwner(home(), input.id, { principalId, botId: input.botId }) === "other") {
          throw Object.assign(new Error("That remote session belongs to someone else."), { status: 403 });
        }
        let row = rows.find((candidate) => candidate.id === input.id && candidate.botId === input.botId);
        if (row && row.state === "ended") {
          // closed from the panel or by remote_support_close: a late or
          // repeated "connected" never re-opens the card
          throw Object.assign(new Error("That remote session was closed."), { status: 409 });
        }
        if (!row) {
          row = {
            id: input.id,
            botId: input.botId,
            threadId: input.threadId,
            principalId,
            code: input.code,
            os: input.os ?? "windows",
            ...(input.os ? {} : { osGuessed: true }),
            ...(input.client ? { client: input.client } : {}),
            elevated: input.elevated,
            endAt: input.endAt,
            state: "connected",
            inventory: "pending",
            createdAt: now(),
            focused: false,
          };
          rows.push(row);
        } else {
          row.threadId = input.threadId;
          row.code = input.code;
          if (input.os) {
            row.os = input.os;
            delete row.osGuessed;
          }
          if (input.client) row.client = input.client;
          row.elevated = input.elevated;
          row.endAt = input.endAt;
          row.state = "connected";
          // a refresh reads the computer again at once
          if (row.inventory !== "ready") delete row.checkedAt;
        }
        for (const other of rows) {
          if (other.threadId === input.threadId) other.focused = other.id === row.id;
        }
        applyFacts(row, input.facts);
        writeCard(row);
        persist();
        return row;
      });
      const reachable = Boolean(tunnelOf(session));
      // Asking the remote computer happens outside the critical section, so a
      // slow or dead tunnel never holds another publish or a close. Without
      // the tunnel yet, the card says so and is read again once it is here.
      await inspect(session);
      return { view: viewWithStats(session), reachable };
    },
    /** End a session. `gatewayFirst` (a server stop, #3564) sends the gateway
     * close at once, beside the tunnel stop, so a stop that comes mid-command
     * does not exit before it. `stale` (a session of an earlier run past its
     * life, #3564) needs neither the stop command nor the gateway: it only
     * clears the row. A leftover whose gateway close failed once stays
     * eligible for one more gateway close (`close` again), then is let go. */
    async close(principalId: string, botId: string, id: string, options: { gatewayFirst?: boolean; stale?: boolean; onGatewayFailed?: () => void } = {}): Promise<RemoteSessionView | null> {
      const closing = await exclusive(() => {
        prune();
        const session = owned(principalId, botId, id);
        if (!session) return null;
        const wasConnected = session.state === "connected";
        session.state = "ended";
        session.focused = false;
        writeCard(session);
        persist();
        return { session, wasConnected };
      });
      if (!closing) return null;
      const { session, wasConnected } = closing;
      controls.closeSession(session.id);
      const retry = !wasConnected && (env.leftoverTries.get(session.id) ?? 0) === 1;
      if (!wasConnected && !retry) return viewWithStats(session);
      if (options.stale) {
        env.leftoverTries.delete(session.id);
        await endTunnel(session);
        const dir = supportDir?.();
        if (dir) await markSessionClosed(dir, session.code).catch(() => {});
        return viewWithStats(session);
      }
      const ours = sagaxOpened(session);
      const gateway = async (): Promise<void> => {
        if (!ours || !deps.closeRemote) return;
        const gaveUp = Symbol("gave up");
        let failed = false;
        try {
          // its own short limit (#3518): a gateway that does not answer never holds a close
          const done = await withinLimit<unknown>(Promise.resolve(deps.closeRemote({ principalId: session.principalId, botId: session.botId, threadId: session.threadId, code: session.code })), deps.gatewayCallMaxMs ?? HOST_GATEWAY_CLOSE_MS, gaveUp);
          failed = done === gaveUp;
        } catch { /* Perspicax ends it at its end time; the address is already gone */ failed = true; }
        if (failed && env.inheritedQuiet.has(session.id)) {
          // one later try, then let go (no loop)
          const tries = (env.leftoverTries.get(session.id) ?? 0) + 1;
          if (tries === 1) env.leftoverTries.set(session.id, 1); else env.leftoverTries.delete(session.id);
          options.onGatewayFailed?.();
        } else {
          env.leftoverTries.delete(session.id);
        }
      };
      if (retry) { await gateway(); return viewWithStats(session); }
      // Delete the address and leave a `closed` marker first, so even if
      // Perspicax cannot be reached the tunnel no longer resolves here and
      // a late "connected" status cannot write the address back.
      const marking = async () => {
        if (!ours) return;
        const dir = supportDir?.();
        if (dir) await markSessionClosed(dir, session.code).catch(() => {});
      };
      const stopping = async () => {
        // the waiting calls are refused and the running one stopped first,
        // so the stop command never waits behind them (#3430)
        await endTunnel(session);
        try { if (!session.osGuessed) await ssh(session, stopCommand(session.id, session.os), SESSION_STOP_TIME_MS, true); } catch { /* the screen still closes */ }
      };
      if (options.gatewayFirst) {
        await marking();
        await Promise.all([gateway(), stopping()]);
      } else {
        await stopping();
        await marking();
        await gateway();
      }
      return viewWithStats(session);
    },
    /** The session behind a support code was closed elsewhere (remote_support_close):
     * mark its card closed. The end user's script already stops by itself. */
    async endByCode(principalId: string, botId: string, code: string): Promise<RemoteSessionView | null> {
      return exclusive(async () => {
        const session = rows.find((row) => row.code === code && row.botId === botId && row.principalId === principalId && row.state === "connected");
        if (!session) return null;
        session.state = "ended";
        session.focused = false;
        controls.closeSession(session.id);
        writeCard(session);
        persist();
        void endTunnel(session);
        return viewWithStats(session);
      });
    },
    /** Account deletion: their sessions end (tunnel and live control cut),
     * their rows go and so does the support folder each one named them in. */
    async forgetPerson(principalId: string): Promise<void> {
      const who = principalId.trim().toLowerCase();
      const theirs = rows.filter((row) => row.principalId.trim().toLowerCase() === who);
      for (const row of theirs) {
        if (row.state !== "connected") continue;
        row.state = "ended";
        controls.closeSession(row.id);
        await endTunnel(row).catch(reportBackgroundError);
      }
      await exclusive(() => {
        for (let index = rows.length - 1; index >= 0; index--) if (rows[index]!.principalId.trim().toLowerCase() === who) rows.splice(index, 1);
        persist();
      });
      const dir = supportDir?.();
      if (dir) removeSupportSessionsOf(dir, who);
    },

    /** Every session this server knows, for the admin Remote Sessions page
     * (server/remote-support/remote-sessions-admin.ts). The page, not this store, decides who
     * may see each row. No address or key leaves here. */
    adminRows(): AdminSessionInput[] {
      return rows.map((row) => ({
        id: row.id,
        code: row.code,
        os: row.os,
        ...(row.osGuessed ? { osGuessed: true } : {}),
        elevated: row.elevated,
        endAt: row.endAt,
        state: row.state,
        createdAt: row.createdAt,
        ...(row.hostname ? { hostname: row.hostname } : {}),
        ...(row.user ? { user: row.user } : {}),
        ...(row.serial ? { serial: row.serial } : {}),
        ownerId: row.principalId,
        openedBy: row.principalId,
        botId: row.botId,
        ...(row.inventory ? { inventory: row.inventory } : {}),
        reachable: Boolean(tunnelOf(row)),
        ...(asksEachStream(env.screenSession(row)) ? { screenAsks: true } : {}),
      }));
    },
    /** End any session by id, for the admin page (a workspace admin ends a
     * session they do not own). Cuts live control and the tunnel, like close. */
    async adminClose(id: string): Promise<boolean> {
      const closing = await exclusive(() => {
        prune();
        const session = rows.find((row) => row.id === id);
        if (!session) return null;
        const wasConnected = session.state === "connected";
        session.state = "ended";
        session.focused = false;
        writeCard(session);
        persist();
        return { session, wasConnected };
      });
      if (!closing) return false;
      const { session, wasConnected } = closing;
      controls.closeSession(session.id);
      if (wasConnected) {
        // the waiting calls are refused and the running one stopped first,
        // so the stop command never waits behind them (#3430)
        await endTunnel(session);
        try { if (!session.osGuessed) await ssh(session, stopCommand(session.id, session.os), SESSION_STOP_TIME_MS, true); } catch { /* the screen still closes */ }
        if (sagaxOpened(session)) {
          const dir = supportDir?.();
          if (dir) await markSessionClosed(dir, session.code).catch(() => {});
          try { await deps.closeRemote?.({ principalId: session.principalId, botId: session.botId, threadId: session.threadId, code: session.code }); } catch { /* Perspicax ends it at its end time */ }
        }
      }
      return true;
    },
    /** Open live control (screen + mouse + keyboard) for a session this
     * person owns and that is connected and reachable. Windows only for now;
     * the control manager answers an error otherwise. */
    focus(principalId: string, botId: string, id: string): RemoteSessionView | null {
      const session = owned(principalId, botId, id);
      if (!session || session.state !== "connected") return null;
      for (const row of rows) {
        if (row.botId === botId && row.principalId === principalId) row.focused = row.id === id;
      }
      persist();
      return viewWithStats(session);
    },
    async setOs(principalId: string, botId: string, id: string, os: RemoteSessionOs): Promise<RemoteSessionView | null> {
      const session = owned(principalId, botId, id);
      if (!session || session.state !== "connected") return null;
      await exclusive(() => {
        session.os = os;
        delete session.osGuessed;
        delete session.screenDenied;
        session.inventory = "pending";
        delete session.checkedAt;
        writeCard(session);
        persist();
      });
      void inspect(session).catch(() => {});
      return viewWithStats(session);
    },
    /** Run one command on the connected computer for the bot, through the
     * tunnel, and give back its exit code and output (capped). `id` names
     * the session; without it, the session in focus in this conversation.
     * The approval gate decides before this runs (server/remote-support/remote-session-exec.ts). */
  };
}

function activeFromEnv(env: RemoteSessionEnv, principalId: string, botId: string, threadId: string) {
  const mine = env.rows.filter((row) => row.principalId === principalId && row.botId === botId && row.threadId === threadId && row.state === "connected");
  return mine.find((row) => row.focused) ?? mine[mine.length - 1] ?? null;
}

function createRemoteSessionOps(env: RemoteSessionEnv, endByCode: ReturnType<typeof createRemoteSessionLifecycle>["endByCode"]) {
  const {
    deps, rows, persist, exclusive, owned, tunnelOf, refresh, writeCard, inspect,
    hostLabel, tailcatBin, ssh, sshQueued, tunnelRun, now, actionsAudit, systemSsh, home, viewWithStats,
  } = env;

  // One bounded tailcat ping per ask, in the tunnel's queue like every call
  // on that key (#3430): see remote-session-latency.ts.
  const pings = createTunnelPings({
    owned, tunnelRun, bin: tailcatBin,
    probeWaitMaxMs: deps.tunnelProbeWaitMaxMs ?? TUNNEL_PROBE_WAIT_MAX_MS,
    keep: (session, latency) => { session.latency = latency; persist(); writeCard(session); },
  });

  const ops = {
    /** Open live control for one session, counting what streams
     * (remote-control-stats.ts), then measure the path once. */
    openControl(input: OpenSessionControlInput): ControlHandle | { error: string } {
      const onClosed = input.onClosed;
      input.onClosed = (reason) => {
        if (reason === "remote_stop") {
          const session = owned(input.principalId, input.botId, input.id);
          if (session) void endByCode(input.principalId, input.botId, session.code).catch(reportBackgroundError);
        }
        onClosed(reason);
      };
      const handle = openSessionControl(env, input);
      if (!("error" in handle)) void ops.measureLatency(input.principalId, input.botId, input.id).catch(() => {});
      return handle;
    },
    async openShell(args: { principalId: string; botId: string; threadId: string; id?: string }): Promise<{ hostLabel: string; messageId: string } | { error: string } | null> {
      const session = args.id
        ? owned(args.principalId, args.botId, args.id)
        : activeFromEnv(env, args.principalId, args.botId, args.threadId);
      if (!session || session.state !== "connected") return null;
      if (!tunnelOf(session)) return { error: "The tunnel for this remote computer is not on this server yet." };
      const access: TerminalAccess = {
        ...deps.access(args.principalId, args.botId),
        ownsConversation: deps.owner(args.botId, args.threadId).trim().toLowerCase() === args.principalId || session.principalId === args.principalId,
      };
      try {
        const opened = await deps.sessions.open({
          principalId: args.principalId,
          botId: args.botId,
          threadId: session.threadId,
          resourceKey: terminalResourceKey("tailcat", session.id),
          label: "Session à distance",
          hostLabel: hostLabel(session),
          access,
          cols: TERMINAL_DEFAULT_COLS,
          rows: TERMINAL_DEFAULT_ROWS,
        });
        const bot = deps.store.bot(args.botId);
        const message = deps.store.appendMessage(session.threadId, {
          role: "bot",
          kind: "text",
          text: "",
          ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
          terminalEmbed: {
            sessionId: opened.id,
            resourceId: session.id,
            provider: "tailcat",
            hostLabel: hostLabel(session),
            label: "Session à distance",
            status: opened.status,
            openedAt: opened.openedAt,
          },
        });
        return { hostLabel: hostLabel(session), messageId: message.id };
      } catch (error) {
        const text = error instanceof Error ? error.message : "";
        if (text === "session_limit") return { error: "Three terminals are already open. Close one, then ask again." };
        return { error: "This remote computer did not open a shell." };
      }
    },
    /** `dir`: the folder the person chose in the remote file browser; without
     * it the file goes to the transfer folder. A file already there is never
     * replaced unless `overwrite` says so (the person confirmed it). System
     * folders (shared/remote-files.ts sensitiveRemoteDir) are refused. */
    async upload(principalId: string, botId: string, id: string, name: string, bytes: Buffer, options: { dir?: string; overwrite?: boolean } = {}): Promise<{ name: string } | { error: string; code?: "exists" | "sensitive" }> {
      const safeName = safeUploadName(name);
      const session = owned(principalId, botId, id);
      if (!session || session.state !== "connected") return { error: "That remote session is not open." };
      if (!safeName) return { error: "Choose a simple file name." };
      if (bytes.length === 0 || bytes.length > UPLOAD_MAX) return { error: "The file must be under 8 MB." };
      const chosen = options.dir === undefined ? "" : safeRemoteDir(options.dir, session.os);
      if (chosen === null || (chosen && !scpSafePath(chosen))) return { error: "That folder cannot receive a file. Choose a folder whose name has no quotes or symbols." };
      if (chosen && sensitiveRemoteDir(chosen, session.os)) return { error: "Sagax does not send files into this system folder.", code: "sensitive" };
      if (!tunnelOf(session)) return { error: "The tunnel for this remote computer is not on this server yet." };
      let remoteDir = chosen;
      if (!remoteDir) {
        const listed = await ssh(session, transferDirCommand(session.os), 15_000);
        remoteDir = safeRemotePath(listed?.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop() ?? "") ?? "";
        if (!listed || listed.code !== 0 || !remoteDir || !scpSafePath(remoteDir)) return { error: "The remote computer did not accept a folder for the file." };
      }
      const remotePath = remoteJoin(remoteDir, safeName, session.os);
      if (!options.overwrite) {
        const there = readExists(await ssh(session, existsCommand(session.os, remotePath), 15_000));
        if (there === null) return { error: "The remote computer did not say whether that file already exists, so nothing was sent." };
        if (there) return { error: `${safeName} is already in that folder.`, code: "exists" };
      }
      const localDir = path.join(deps.dataDir, "remote-session-transfers");
      mkdirSync(localDir, { recursive: true, mode: 0o700 });
      const local = path.join(localDir, `${randomBytes(8).toString("hex")}-${safeName.replaceAll(" ", "_")}`);
      writeFileSync(local, bytes, { mode: 0o600 });
      try {
        const copied = await tunnelRun(session, (tunnel) => tailcatCopyArgv(tailcatBin(), tunnel.keyPath, local, `${tunnel.address}:${remotePath}`), 60_000);
        if (!copied) return { error: "The tunnel for this remote computer is not on this server yet." };
        if (isTunnelRefusal(copied)) return { error: refusalText(copied) };
        if (copied.code !== 0) return { error: "The file did not arrive on the remote computer." };
        actionsAudit?.write({ at: now(), sessionId: session.id, principalId: session.principalId, botId: session.botId, kind: "transfer", direction: "upload", file: safeName });
        return { name: safeName };
      } finally {
        rmSync(local, { force: true });
      }
    },
    async download(principalId: string, botId: string, id: string, remotePath: string): Promise<{ name: string; bytes: Buffer } | { error: string }> {
      const safe = safeRemotePath(remotePath);
      const session = owned(principalId, botId, id);
      if (!session || session.state !== "connected") return { error: "That remote session is not open." };
      if (!safe || !scpSafePath(safe)) return { error: "That path cannot be downloaded." };
      if (!tunnelOf(session)) return { error: "The tunnel for this remote computer is not on this server yet." };
      const localDir = path.join(deps.dataDir, "remote-session-transfers");
      mkdirSync(localDir, { recursive: true, mode: 0o700 });
      const name = safe.split(/[\\/]/).pop() || "download";
      const local = path.join(localDir, `${randomBytes(8).toString("hex")}`);
      const copied = await tunnelRun(session, (tunnel) => tailcatCopyArgv(tailcatBin(), tunnel.keyPath, `${tunnel.address}:${safe}`, local), 60_000);
      try {
        if (!copied) return { error: "The tunnel for this remote computer is not on this server yet." };
        if (isTunnelRefusal(copied)) return { error: refusalText(copied) };
        if (copied.code !== 0) return { error: "That file could not be read on the remote computer." };
        const bytes = readFileSync(local);
        if (bytes.length > DOWNLOAD_MAX) return { error: "That file is over 32 MB." };
        // A real download is audited; the internal screenshot pull is not noise.
        if (!safe.endsWith("px-sagax-shot.png")) {
          actionsAudit?.write({ at: now(), sessionId: session.id, principalId: session.principalId, botId: session.botId, kind: "transfer", direction: "download", file: name });
        }
        return { name, bytes };
      } catch {
        return { error: "That file could not be read on the remote computer." };
      } finally {
        rmSync(local, { force: true });
      }
    },
    /** One folder of the remote computer, read only, for its owner. */
    async listDir(principalId: string, botId: string, id: string, requested: unknown): Promise<ListResult> {
      const session = owned(principalId, botId, id);
      if (!session || session.state !== "connected") return { status: 403, error: "That remote session is not open for you." };
      const dir = safeRemoteDir(requested, session.os);
      if (dir === null) return { status: 400, error: "That folder path cannot be listed." };
      if (!tunnelOf(session)) return { status: 409, error: "The tunnel for this remote computer is not on this server yet." };
      const result = await ssh(session, listDirCommand(session.os, dir), LIST_TIMEOUT_MS);
      return readListing(result, session.os);
    },
    async screen(principalId: string, botId: string, id: string): Promise<Buffer | null> {
      const session = owned(principalId, botId, id);
      if (!session || session.state !== "connected") return null;
      refresh(session);
      // never a Windows screenshot on a computer whose OS is not known yet
      if (session.osGuessed || session.headless) return null;
      const agreement = env.controls.agreement(env.screenSession(session));
      if (!agreement) return null;
      const plan = screenshotPlan(session.os);
      const shot = await ssh(session, plan.command, 20_000);
      if (shot && shot.stdout.includes(SCREEN_PERMISSION)) {
        if (!session.screenDenied) {
          await exclusive(() => { session.screenDenied = true; writeCard(session); persist(); });
        }
        return null;
      }
      const remotePath = safeRemotePath(shot?.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop() ?? "");
      if (!shot || shot.code !== 0 || !remotePath || !remotePath.endsWith("px-sagax-shot.png")) return null;
      const pulled = await ops.download(principalId, botId, id, remotePath);
      try { await ssh(session, deleteRemoteCommand(session.os, remotePath), 8_000); } catch { /* the png is already local */ }
      if ("error" in pulled) return null;
      if (pulled.bytes.length < 8 || pulled.bytes[0] !== 0x89) return null;
      if (session.screenDenied) await exclusive(() => { delete session.screenDenied; writeCard(session); persist(); });
      // the agreement it was taken under may have ended on the way
      return env.controls.agreement(env.screenSession(session)) === agreement ? pulled.bytes : null;
    },
    /** The technician says which OS it is (the computer could not tell, or it
     * told wrong): the card is read again with that OS's commands. */
    /** `actor`: the bot that asked for the command when it is not the
     * session's own (a bot computer's session serves every bot of the
     * person, #3393); the audit names it. */
    async exec(input: { principalId: string; botId: string; threadId: string; id?: string; command: string; timeoutMs?: number; actor?: string }): Promise<RemoteExecResult | { error: string }> {
      const session = ops.target(input);
      if (!session) return { error: "No remote session is connected in this conversation." };
      if (!tunnelOf(session)) return { error: "This server does not have the tunnel of that session (it was opened outside Sagax). Open it with remote_support_open." };
      if (!systemSsh()) return { error: "This Sagax server has no ssh client (openssh-client), so it cannot reach the remote computer. Tell the person; an administrator installs it on the server." };
      // the first read of an unknown OS is waited for a few seconds only (#3518):
      // it goes on in the background, and the next call finds it done
      if (session.osGuessed) await withinLimit(inspect(session), deps.osReadWaitMaxMs ?? HOST_OS_READ_WAIT_MAX_MS, undefined);
      // never a command written for a guessed OS (review of #965)
      if (session.osGuessed) return { error: "The OS of that computer is not known yet, so no command runs there. Ask the person which OS it is (the card has Windows, macOS and Linux buttons), or try again in a moment." };
      const command = input.command.trim();
      if (!command || command.length > 8000) return { error: "command: one command line, under 8,000 characters." };
      const timeout = Math.min(EXEC_TIMEOUT_MAX_MS, Math.max(1000, input.timeoutMs ?? EXEC_TIMEOUT_DEFAULT_MS));
      const result = await sshQueued(session, command, timeout);
      if (!result) return { error: "This server does not have the tunnel of that session." };
      if (isTunnelRefusal(result)) return { error: refusalText(result) };
      if (result.code === TRANSPORT_FAILED && !result.stdout) return { error: "The remote computer did not answer (the tunnel is down or the session ended)." };
      // Audit what ran (never the output): a read-only command needs no card;
      // a write that reached here was approved (the route gates it first).
      const readOnly = remoteCommandReadOnly(command, { os: session.os, known: !session.osGuessed });
      actionsAudit?.write({ at: now(), sessionId: session.id, principalId: session.principalId, botId: input.actor?.trim() || session.botId, kind: "exec", command, readOnly, approved: !readOnly, exitCode: result.code });
      return {
        host: hostLabel(session),
        os: session.os,
        exitCode: result.code,
        stdout: capped(result.stdout),
        stderr: capped(result.stderr),
        timedOut: Boolean(result.timedOut),
      };
    },
    /** One byte stream to a port of that computer's own loopback (#9928): the
     * MCP server a person runs there. It holds the tunnel, like a command, until
     * it closes. */
    async connectPort(input: { principalId: string; botId: string; id: string; port: number; actor?: string }): Promise<Duplex | { error: string }> {
      const session = ops.target({ ...input, threadId: "" });
      if (!session) return { error: "No remote session is connected in this conversation." };
      const tunnel = tunnelOf(session);
      if (!tunnel) return { error: "This server does not have the tunnel of that session." };
      if (!systemSsh()) return { error: "This Sagax server has no ssh client (openssh-client), so it cannot reach that computer. An administrator installs it on the server." };
      if (session.osGuessed) await withinLimit(inspect(session), deps.osReadWaitMaxMs ?? HOST_OS_READ_WAIT_MAX_MS, undefined);
      if (session.osGuessed) return { error: "The OS of that computer is not known yet. Try again in a moment." };
      const held = await env.holdTunnel(session, tunnel.keyPath);
      if (isTunnelRefusal(held)) return { error: refusalText(held) };
      const argv = tailcatSshArgv(tailcatBin(), tunnel.keyPath, tunnel.address, portForwardCommand(session.os, input.port));
      const spawn = deps.portSpawn ?? ((line: string[]) => spawnChild(line[0]!, line.slice(1), { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, env: tailcatEnv() }));
      actionsAudit?.write({ at: now(), sessionId: session.id, principalId: session.principalId, botId: input.actor?.trim() || session.botId, kind: "exec", command: `connect 127.0.0.1:${input.port}` });
      try {
        return await openPortStream({ spawn: () => spawn(argv), openMs: PORT_OPEN_MS, signal: held.signal, onGone: held.release });
      } catch (error) {
        return { error: error instanceof Error ? error.message : "That computer did not open a path to its MCP server." };
      }
    },
    /** Whether the tunnel still answers (#3492) and the card's bounded
     * measurement (remote-session-latency.ts): one tailcat ping per ask. */
    reachable: (input: { principalId: string; botId: string; id: string }) => pings.reachable(input),
    async measureLatency(principalId: string, botId: string, id: string): Promise<RemoteSessionView | null> {
      const measured = await pings.latency({ principalId, botId, id });
      return measured ? viewWithStats(measured.session) : null;
    },
    /** OS, uptime, CPU, memory, disk and the busiest processes in one call. */
    async snapshot(input: { principalId: string; botId: string; threadId: string; id?: string }): Promise<RemoteExecResult | { error: string }> {
      const session = ops.target(input);
      if (!session) return { error: "No remote session is connected in this conversation." };
      if (session.osGuessed && tunnelOf(session)) await inspect(session);
      if (session.osGuessed) return { error: "The OS of that computer is not known yet, so Sagax does not guess its commands. Ask the person which OS it is, or try again in a moment." };
      return ops.exec({ ...input, id: session.id, command: snapshotCommand(session.os), timeoutMs: 45_000 });
    },
    /** The connected session a turn would reach, for the turn's reach line
     * (server/remote-support/remote-session-reach.ts): its name and OS, never the address. */
    reachFor(input: { principalId: string; botId: string; threadId: string }): { host: string; os: RemoteSessionOs; known: boolean } | null {
      const session = ops.target(input);
      return session ? { host: publicText(hostLabel(session)) ?? session.code, os: session.os, known: !session.osGuessed } : null;
    },
    /** The OS of the session a bot tool means, for the approval rule
     * (server/remote-support/remote-session-exec.ts); `known` false while it is guessed. */
    osFor(input: { principalId: string; botId: string; threadId: string; id?: string }): { os: RemoteSessionOs; known: boolean } | null {
      const session = ops.target(input);
      return session ? { os: session.os, known: !session.osGuessed } : null;
    },
    /** The session a bot tool means: by id (12 hex) or code, else the one in
     * focus in this conversation, else this bot's only connected one. */
    target(input: { principalId: string; botId: string; threadId: string; id?: string }): StoredSession | null {
      const principalId = normPrincipal(input.principalId);
      const wanted = input.id?.trim();
      const mine = rows.filter((row) => row.principalId === principalId && row.botId === input.botId && row.state === "connected");
      if (wanted) return mine.find((row) => row.id === wanted.toLowerCase() || row.code === wanted.toUpperCase().replace(/-/g, "")) ?? null;
      // a bot computer's session is reached by its id only, never by default
      const here = mine.filter((row) => row.threadId === input.threadId && !row.quiet);
      const open = mine.filter((row) => !row.quiet);
      return here.find((row) => row.focused) ?? here[here.length - 1] ?? (open.length === 1 ? open[0]! : null);
    },
    sessionDir(id: string) {
      return sessionDir(home(), id);
    },
  };
  return ops;
}

export function createRemoteSessionService(deps: RemoteSessionDeps) {
  const env = buildRemoteSessionEnv(deps);
  const lifecycle = createRemoteSessionLifecycle(env);
  return {
    ...lifecycle,
    ...createRemoteSessionOps(env, lifecycle.endByCode),
  };
}

export type RemoteSessionService = ReturnType<typeof createRemoteSessionService>;
