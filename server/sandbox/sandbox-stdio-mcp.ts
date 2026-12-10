// A person's own MCP server command, run in their server environment and
// relayed to a turn's engine (organization mode). The engine starts the
// usual stdio proxy on the Sagax host (server/user-sandbox-proxy.ts as the
// "sagax-stdio" tool server) holding only a turn capability that names the
// person and the server; every JSON-RPC frame it reads is posted here, and
// this file keeps one live process per person, server and thread inside the
// person's sandbox (sagax-sandboxd's signed stdio stream). The command never
// runs on the Sagax host, and nobody else's turn can reach it.
//
// Frames from the engine pass through as they are. Requests the server makes
// of its client (sampling, roots, elicitation) are answered "not supported";
// its notifications are dropped: the relay is request and answer only.
//
// #3623: a turn that starts an engine process starts the server again (a new
// initialize is a new client), and the engine waits for its tool list before
// the prompt leaves. So the relay keeps, per person, bot, server and command
// (with its variables), the server's last answer to initialize and to an
// unpaged tools/list. A later engine gets both at once from that copy when the
// kept protocol version is at most what the engine asked. M-20261207-063: the
// process (and with it the person's server environment) then starts only at
// the first frame that needs the server itself, a tool call for example, with
// that same kept protocol version so tools/call stay on one version; the
// engine's handshake alone starts nothing. An engine that asks an older version than the kept one goes
// through a fresh handshake. #5976: Claude also asks prompts/list,
// resources/list, resources/templates/list and ping (and probes with
// server/discover) in parallel. Those answer from the kept path like
// tools/list so a slow beside-the-turn open cannot hit the engine's 30 s MCP
// connect timeout: warm keeps each list the server advertised; when the kept
// initialize does not advertise prompts or resources the answer is empty at
// once; when it advertises them and no copy is kept yet the live process is
// waited on within a short bound. Ping answers {} only while the
// beside-the-turn open is still pending and passes a failed open through.
// Every other frame waits for that start, then reaches the server as before.
// A list served from the copy is checked again in the background only while
// the server runs (never a start for it), and when such a start happens, and
// so is a list the server says changed (notifications/tools/list_changed). The copy is never shared between two people,
// and goes with a changed command or variable (a new sign-in in the server's
// variables), a removed, changed or stopped server, the person's sign-out, a
// start that failed and a check that failed. A call to a tool the server no
// longer serves gets the server's own answer, as before.
import { createHash } from "node:crypto";
import type { Duplex } from "node:stream";

import { wholeToolList } from "../mcp/whole-tool-list.ts";
import type { SandboxStdioSpec } from "./sandboxd-core.ts";
import {
  formatStdioStartWhy,
  stdioStartFailureParts,
  stdioStartSecrets,
  type StdioStartEndDetail,
  type StdioStartFailureDetail,
} from "./stdio-mcp-start-detail.ts";

type RpcId = string | number;
interface Frame {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

const MAX_LINE_BYTES = 16 * 1024 * 1024;
const DEFAULT_IDLE_MS = 10 * 60_000;
const CALL_TIMEOUT_MS = 10 * 60_000;
const OTHER_TIMEOUT_MS = 2 * 60_000;
/** A server that stopped before its first answer is not started again for
 * this long (same command and variables); a changed spec retries at once. */
export const START_FAILURE_MS = 30 * 60_000;
/** How long a background warm may take for open, initialize and tools/list
 * before the start is remembered as failed (#5976). Same budget a turn
 * used to wait on the server's own answers (OTHER_TIMEOUT_MS): a slow cold
 * start must not be killed at 8 s and locked out for 30 min. */
export const START_WARM_MS = OTHER_TIMEOUT_MS;
/** How long a person's attended turn waits on a warm before leaving the
 * server out for this turn (#5976): most servers answer well under a
 * second; the warm keeps going and joins the next turn. */
export const START_WARM_WAIT_PERSON_MS = 1_500;
/** Protocol version a background warm asks for (mcp-stdio-test.ts). */
const WARM_PROTOCOL_VERSION = "2025-06-18";

/** Whether a failed warm was refused by the person's server environment and
 * not by the MCP server: the environment could not open the command at all
 * (no such environment, a socket that never came up), or answered with one of
 * its own refusal codes. The server never got a chance to answer (#3181). */
function refusedByEnvironment(session: Session | undefined, error: unknown): boolean {
  if (error instanceof StdioRelayError) return ENVIRONMENT_REFUSAL_CODES.has(error.code);
  return session === undefined;
}
/** Closes that say something about the server itself: its process ended
 * (or broke the stream) before any answer, or the environment refused this
 * command as such. A refusal of the environment (busy, capacity, paused,
 * not_running, image_missing, egress_policy, pool_full, internal) passes and
 * is never remembered: the next frame tries again (#3181). */
const START_FAILURE_REASONS = new Set(["exited", "error", "a line too long", "bad_stdio", "too_large"]);
/** A warm the person's server environment itself refused (not up yet, busy,
 * paused, unreachable): nothing to do with the MCP server, and the next
 * frame tries again (#3181). Kept briefly so the turn that asked for it can
 * still mount the server: its first call starts the environment, like before
 * #5976, and the turn itself never waited for that. */
const ENVIRONMENT_REFUSAL_CODES = new Set(["busy", "capacity", "paused", "not_running", "image_missing", "egress_policy", "pool_full", "internal"]);
/** How long one environment refusal lets a turn mount that server: a fresh
 * or sleeping environment comes up in seconds, and the next turn warms again. */
export const ENVIRONMENT_REFUSAL_MS = 60_000;

/** The protocol version in an initialize result (#5976). */
function resultProtocolVersion(result: unknown): string | undefined {
  if (!result || typeof result !== "object" || Array.isArray(result)) return undefined;
  const version = (result as { protocolVersion?: unknown }).protocolVersion;
  return typeof version === "string" ? version : undefined;
}

/** Serve a kept initialize only when its protocol version is at most what
 * the engine asked (ISO date strings; #5976). An older ask must renegotiate. */
function canServeKeptProtocol(keptProtocol: string | undefined, asked: unknown): boolean {
  return keptProtocol !== undefined && typeof asked === "string" && keptProtocol <= asked;
}

/** Whether the kept initialize advertised prompts and/or resources (#5976). */
function initLists(result: unknown): { prompts: boolean; resources: boolean } {
  if (!result || typeof result !== "object" || Array.isArray(result)) return { prompts: false, resources: false };
  const caps = (result as { capabilities?: unknown }).capabilities;
  if (!caps || typeof caps !== "object" || Array.isArray(caps)) return { prompts: false, resources: false };
  const row = caps as Record<string, unknown>;
  return { prompts: row.prompts != null, resources: row.resources != null };
}

type KeptListField = "list" | "prompts" | "resources" | "resourceTemplates";

export class StdioRelayError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

/** Where a start is, for the failure line when it never answers. */
interface StartTrace {
  startedAt: number;
  stage: "plugin files" | "environment" | "first answer";
  stageAt: number;
  /** Seconds spent in each finished stage. */
  spent: string[];
}

function startTrace(now: number): StartTrace {
  return { startedAt: now, stage: "plugin files", stageAt: now, spent: [] };
}

function traceStage(trace: StartTrace | undefined, stage: StartTrace["stage"], now: number): void {
  if (!trace) return;
  trace.spent.push(`${trace.stage} ${Math.max(0, Math.round((now - trace.stageAt) / 1000))} s`);
  trace.stage = stage;
  trace.stageAt = now;
}

/** One short sentence: the stage it was in and what the earlier ones took. */
export function describeStartTrace(trace: StartTrace, now: number): string {
  const total = Math.max(0, Math.round((now - trace.startedAt) / 1000));
  const earlier = trace.spent.length ? ` (${trace.spent.join(", ")})` : "";
  return `${total} s in, stopped at: ${trace.stage}${earlier}`;
}

interface Session {
  stream: Duplex;
  fingerprint: string;
  pending: Map<string, { resolve: (frame: Frame) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>;
  buffer: Buffer;
  lastUsed: number;
  closed: boolean;
  firstLine: boolean;
  /** The server answered at least one frame: it started. */
  answered: boolean;
  principalId: string;
  server: string;
  /** Why it closed, for a frame that arrives just after. */
  failure?: StdioRelayError;
  /** Exit code and stderr from sagaxStdioEnded (before the first answer). */
  endDetail?: StdioStartEndDetail;
  /** Values to mask in endDetail (env values and long args). */
  secrets: string[];
  /** #3623: the server's answer to the engine's initialize, sent when the
   * session opened; every later frame waits for it. */
  ready?: Promise<Frame>;
  /** #3623: the kept copy this session's answers refresh. */
  keptKey: string;
  /** The warm's progress, for a failure that leaves no exit code. */
  trace?: StartTrace;
}

/** #3623: what the relay keeps of one server of one person between turns. */
interface Kept {
  /** the server's initialize result, for the protocol version asked */
  init?: { version: unknown; result: unknown };
  /** the server's unpaged tools/list result */
  list?: unknown;
  /** #5976: prompts/list, resources/list and resources/templates/list */
  prompts?: unknown;
  resources?: unknown;
  resourceTemplates?: unknown;
  refreshing?: boolean;
}

/** #3623: a part of a tool list's path, for the turn's latency line:
 * open, hello, list (ms) and kb (the list's size). */
export type StdioRelayPart = (part: string, value: number) => void;

export interface SandboxStdioRelayOptions {
  open: (principalId: string, spec: SandboxStdioSpec, botId?: string) => Promise<Duplex>;
  idleMs?: number;
  now?: () => number;
  /** Override START_WARM_MS (tests). */
  warmMs?: number;
  /** Told once when a server stops before its first answer (#3181, #5976). */
  onStartFailure?: (input: {
    principalId: string;
    server: string;
    botId?: string;
    threadId?: string;
    error: StdioRelayError;
    /** Structured status and scrubbed tail for the notice and connections row. */
    detail: StdioStartFailureDetail;
    /** Raw end detail for the server log fragment (exit + first stderr line). */
    endDetail?: StdioStartEndDetail;
    secrets?: string[];
  }) => void;
}

const idKey = (id: unknown) => `${typeof id}:${String(id)}`;

/** A spec's identity: a changed command or variable is a new process. */
export function stdioFingerprint(spec: SandboxStdioSpec): string {
  return createHash("sha256").update(JSON.stringify([spec.argv, Object.entries(spec.env ?? {}).sort()])).digest("hex");
}

export class SandboxStdioRelay {
  private readonly options: SandboxStdioRelayOptions;
  private readonly sessions = new Map<string, Session>();
  private readonly opening = new Map<string, { promise: Promise<Session>; fingerprint: string }>();
  /** principal\0server\0fingerprint: a start that failed, kept
   * START_FAILURE_MS (#3181). Two servers of the same name with different
   * commands keep a mark each. */
  private readonly startFailures = new Map<string, { at: number; error: StdioRelayError; detail: StdioStartFailureDetail; endDetail?: StdioStartEndDetail; secrets: string[] }>();
  /** #3623: principal\0bot\0server\0fingerprint -> the kept answers. */
  private readonly kept = new Map<string, Kept>();
  /** #5976: principal\0bot\0server\0fingerprint -> a warm in flight. */
  private readonly warming = new Map<string, Promise<void>>();
  /** principal\0server\0fingerprint: the last warm the person's server
   * environment refused, kept ENVIRONMENT_REFUSAL_MS. A turn still mounts
   * that server: the refusal is the environment's, not the server's. */
  private readonly environmentRefusals = new Map<string, number>();
  /** M-20261207-063: per session key, an engine's handshake answered from
   * the kept copy, its process not started: the first frame that needs the
   * server starts it with `hello` (and `initialized` once the engine sent it). */
  private readonly handshakes = new Map<string, { hello: Frame; protocol: string; initialized: boolean }>();
  private readonly lazyStarts = new Map<string, Promise<Session>>();
  private relayIds = 0;
  private readonly now: () => number;
  private sweeper: ReturnType<typeof setInterval> | null = null;

  constructor(options: SandboxStdioRelayOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  private sessionKey(input: { principalId: string; botId: string; threadId: string; server: string }): string {
    return [input.principalId, input.botId, input.threadId, input.server].join("\u0000");
  }

  private keptKey(input: { principalId: string; botId: string; server: string }, fingerprint: string): string {
    return [input.principalId, input.botId, input.server, fingerprint].join("\u0000");
  }

  /** An id of the relay's own requests, never one an engine sends. */
  private relayId(): string {
    this.relayIds += 1;
    return `sagax-relay-${this.relayIds}`;
  }

  /** The kept answers of one server, made when missing; a copy for another
   * command of the same server goes (only the current one is ever served). */
  private keep(keptKey: string): Kept {
    let entry = this.kept.get(keptKey);
    if (entry) return entry;
    const prefix = keptKey.slice(0, keptKey.lastIndexOf("\u0000") + 1);
    for (const old of this.kept.keys()) if (old.startsWith(prefix)) this.kept.delete(old);
    entry = {};
    this.kept.set(keptKey, entry);
    return entry;
  }

  /** Drops the kept answers of one person (or one of their servers): a
   * removed, changed or stopped server, or the person signed out. */
  forgetKept(principalId: string, server?: string): void {
    for (const key of this.kept.keys()) {
      const [person, , name] = key.split("\u0000");
      if (person === principalId && (!server || name === server)) this.kept.delete(key);
    }
  }

  /** Asks the server for one kept list again (#3623, #5976): after a list
   * served from the copy, and when the server says tools changed. A failed
   * check drops only that list: the kept initialize (started-once) stays so
   * a mount mid-conversation is not torn down. */
  private async refreshKeptField(
    keptKey: string,
    field: KeptListField,
    method: string,
    open: () => Promise<Session>,
    accept?: (result: unknown) => boolean,
  ): Promise<void> {
    const entry = this.kept.get(keptKey);
    if (!entry || entry.refreshing) return;
    entry.refreshing = true;
    try {
      const session = await open();
      if (session.closed) throw session.failure ?? new StdioRelayError("The MCP server stopped.", "stopped");
      if (session.ready) await session.ready;
      const answer = await this.request(session, { jsonrpc: "2.0", id: this.relayId(), method, params: {} });
      if (this.kept.get(keptKey) !== entry) return;
      if (answer.error === undefined && (!accept || accept(answer.result))) entry[field] = answer.result;
      else delete entry[field];
    } catch {
      if (this.kept.get(keptKey) === entry) delete entry[field];
    } finally {
      entry.refreshing = false;
    }
  }

  private async refreshList(keptKey: string, open: () => Promise<Session>): Promise<void> {
    return this.refreshKeptField(keptKey, "list", "tools/list", open, wholeToolList);
  }

  private ensureSweeper(): void {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref?.();
  }

  /** Close sessions idle past the limit (their sandbox may then idle out). */
  sweep(): void {
    const limit = this.options.idleMs ?? DEFAULT_IDLE_MS;
    for (const [key, session] of this.sessions) {
      if (!session.pending.size && this.now() - session.lastUsed > limit) this.close(key, session, "idle");
    }
    for (const [key, at] of this.environmentRefusals) {
      if (this.now() - at >= ENVIRONMENT_REFUSAL_MS) this.environmentRefusals.delete(key);
    }
  }

  private close(key: string, session: Session, why: string): void {
    if (this.sessions.get(key) === session) this.sessions.delete(key);
    if (session.closed) return;
    session.closed = true;
    if (!session.failure) {
      if (why === "idle") {
        session.failure = new StdioRelayError("The MCP server was stopped.", "stopped");
      } else if (why === "exited" && session.endDetail) {
        session.failure = new StdioRelayError(
          `The MCP server in your server environment stopped (${formatStdioStartWhy(session.endDetail, session.secrets)}).`,
          "stopped",
        );
      } else {
        session.failure = new StdioRelayError(`The MCP server in your server environment stopped (${why}).`, "stopped");
      }
    }
    if (!session.answered && START_FAILURE_REASONS.has(why)) {
      // It died before answering anything: remembered, so the next turns do
      // not start it again and again (#3181). Old marks (another command
      // that is no longer asked for) go once expired.
      for (const [old, mark] of this.startFailures) {
        if (this.now() - mark.at >= START_FAILURE_MS) this.startFailures.delete(old);
      }
      const detail = session.endDetail
        ? stdioStartFailureParts(session.endDetail, session.secrets)
        : { status: why === "exited" ? "exited" : why };
      this.startFailures.set(this.failureKey(session.principalId, session.server, session.fingerprint), {
        at: this.now(),
        error: session.failure,
        detail,
        ...(session.endDetail ? { endDetail: session.endDetail } : {}),
        secrets: session.secrets,
      });
      this.kept.delete(session.keptKey);
      const [, botId, threadId] = key.split("\u0000");
      this.options.onStartFailure?.({
        principalId: session.principalId,
        server: session.server,
        botId,
        // a warm uses threadId::warm: tell the conversation that asked
        threadId: threadId?.endsWith("::warm") ? threadId.slice(0, -"::warm".length) : threadId,
        error: session.failure,
        detail,
        ...(session.endDetail ? { endDetail: session.endDetail } : {}),
        secrets: session.secrets,
      });
    }
    for (const { reject, timer } of session.pending.values()) {
      clearTimeout(timer);
      reject(session.failure);
    }
    session.pending.clear();
    session.stream.destroy();
  }

  private failureKey(principalId: string, server: string, fingerprint: string): string {
    return `${principalId}\u0000${server}\u0000${fingerprint}`;
  }

  private recentStartFailure(principalId: string, server: string, fingerprint: string): { error: StdioRelayError; detail: StdioStartFailureDetail; endDetail?: StdioStartEndDetail; secrets: string[] } | undefined {
    const key = this.failureKey(principalId, server, fingerprint);
    const failed = this.startFailures.get(key);
    if (!failed) return undefined;
    if (this.now() - failed.at >= START_FAILURE_MS) {
      this.startFailures.delete(key);
      return undefined;
    }
    return failed;
  }

  /** Whether this server, with this command and these variables, stopped
   * before its first answer in the last START_FAILURE_MS: a turn does not
   * mount it (#3181). */
  startFailed(principalId: string, server: string, spec: SandboxStdioSpec): boolean {
    return this.recentStartFailure(principalId, server, stdioFingerprint(spec)) !== undefined;
  }

  /** Whether the last warm of this server was refused by the person's own
   * server environment (not up yet, busy, paused, unreachable) within
   * ENVIRONMENT_REFUSAL_MS. That is not the server's fault, so a turn still
   * mounts it: the first call opens the environment, as before #5976, while
   * the turn itself waits for nothing (#3181). */
  environmentRefused(principalId: string, server: string, spec: SandboxStdioSpec): boolean {
    const key = this.failureKey(principalId, server, stdioFingerprint(spec));
    const at = this.environmentRefusals.get(key);
    if (at === undefined) return false;
    if (this.now() - at >= ENVIRONMENT_REFUSAL_MS) {
      this.environmentRefusals.delete(key);
      return false;
    }
    return true;
  }

  /** Structured status and scrubbed tail of a remembered start failure, for
   * the person's connections row (same parts as the notice). */
  startFailureDetail(principalId: string, server: string, spec: SandboxStdioSpec): StdioStartFailureDetail | undefined {
    return this.recentStartFailure(principalId, server, stdioFingerprint(spec))?.detail;
  }

  /** Whether this server already has a kept initialize for this person,
   * bot and command (#3623, #5976): a started-once mark. Mount once that
   * is ready; a paged list or no tools must not block the mount, and a
   * refresh that drops the list must not unmount mid-conversation. */
  hasKept(principalId: string, botId: string, server: string, spec: SandboxStdioSpec): boolean {
    const entry = this.kept.get(this.keptKey({ principalId, botId, server }, stdioFingerprint(spec)));
    return Boolean(entry?.init);
  }

  /** Start this server in the background and keep its initialize (and a
   * whole tool list when it has one) for later turns (#5976). One warm at
   * a time per person, bot, server and command. A turn may await it for a
   * short budget via waitKept. */
  warm(input: { principalId: string; botId: string; threadId: string; server: string; spec: SandboxStdioSpec; before?: () => Promise<void> }): void {
    const fingerprint = stdioFingerprint(input.spec);
    if (this.recentStartFailure(input.principalId, input.server, fingerprint)) return;
    const keptKey = this.keptKey(input, fingerprint);
    if (this.kept.get(keptKey)?.init) return;
    if (this.warming.has(keptKey)) return;
    // a fresh start: what the environment refused last time is forgotten
    this.environmentRefusals.delete(this.failureKey(input.principalId, input.server, fingerprint));
    const work = this.runWarm(input, keptKey, fingerprint).finally(() => {
      if (this.warming.get(keptKey) === work) this.warming.delete(keptKey);
    });
    this.warming.set(keptKey, work);
  }

  /** Wait up to `budgetMs` for a warm of this server to keep its
   * initialize (#5976). True once kept; false on a remembered failure or
   * when the budget ends (the warm may still finish for the next turn). */
  async waitKept(principalId: string, botId: string, server: string, spec: SandboxStdioSpec, budgetMs: number): Promise<boolean> {
    if (this.hasKept(principalId, botId, server, spec)) return true;
    if (this.startFailed(principalId, server, spec)) return false;
    const keptKey = this.keptKey({ principalId, botId, server }, stdioFingerprint(spec));
    const work = this.warming.get(keptKey);
    if (!work) return false;
    const budget = Math.max(0, budgetMs);
    await Promise.race([
      work.then(() => undefined, () => undefined),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, budget);
        timer.unref?.();
      }),
    ]);
    return this.hasKept(principalId, botId, server, spec);
  }

  private async runWarm(input: { principalId: string; botId: string; threadId: string; server: string; spec: SandboxStdioSpec; before?: () => Promise<void> }, keptKey: string, fingerprint: string): Promise<void> {
    // A synthetic thread key so a warm never shares a live session with an
    // engine turn of the same conversation (the engine's own initialize
    // is a new client).
    const key = this.sessionKey({ ...input, threadId: `${input.threadId}::warm` });
    const hello: Frame = {
      jsonrpc: "2.0",
      id: this.relayId(),
      method: "initialize",
      params: { protocolVersion: WARM_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "sagax-warm", version: "1" } },
    };
    let session: Session | undefined;
    let timedOut = false;
    const warmMs = this.options.warmMs ?? START_WARM_MS;
    const startedAt = this.now();
    const trace = startTrace(startedAt);
    const rememberTimeout = () => {
      if (this.recentStartFailure(input.principalId, input.server, fingerprint)) return;
      const failure = new StdioRelayError("The MCP server did not answer in time.", "timeout");
      const endDetail: StdioStartEndDetail = { phase: describeStartTrace(trace, this.now()) };
      const detail: StdioStartFailureDetail = stdioStartFailureParts(endDetail);
      this.startFailures.set(this.failureKey(input.principalId, input.server, fingerprint), {
        at: this.now(),
        error: failure,
        detail,
        endDetail,
        secrets: stdioStartSecrets(input.spec),
      });
      this.kept.delete(keptKey);
      this.options.onStartFailure?.({
        principalId: input.principalId,
        server: input.server,
        botId: input.botId,
        threadId: input.threadId,
        error: failure,
        detail,
        endDetail,
        secrets: stdioStartSecrets(input.spec),
      });
    };
    // A process that was never heard from leaves no exit report: say where
    // the start was instead, so the close is not a bare "exited".
    const closeUnanswered = (live: Session, why: string) => {
      if (!live.closed && !live.answered && !live.endDetail) live.endDetail = { phase: describeStartTrace(trace, this.now()) };
      this.close(key, live, why);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      // End a hung tools/list after initialize answered (#6000): close so
      // pending requests reject, without marking a start failure (answered).
      if (session && !session.closed) closeUnanswered(session, session.answered ? "warm budget" : "exited");
      // open() still pending: remember now so turns leave the server out
      // without waiting for a hung environment (#5976).
      else if (!session) rememberTimeout();
    }, warmMs);
    timer.unref?.();
    const pastBudget = () => timedOut || this.now() - startedAt >= warmMs;
    try {
      // The timer covers open() too: a hung environment must not sit forever
      // and then still count as a fresh start (#5976).
      session = await this.session(key, keptKey, input.principalId, input.server, input.spec, true, input.botId, hello, input.before, trace);
      if (pastBudget()) {
        if (session && !session.closed) closeUnanswered(session, "exited");
        throw new StdioRelayError("The MCP server did not answer in time.", "timeout");
      }
      if (session.closed) throw session.failure ?? new StdioRelayError("The MCP server stopped.", "stopped");
      let answer: Frame;
      try { answer = await session.ready!; } catch (error) { throw session.failure ?? error; }
      if (pastBudget()) throw new StdioRelayError("The MCP server did not answer in time.", "timeout");
      if (answer.error !== undefined || answer.result === undefined) {
        throw new StdioRelayError("The MCP server refused its initialize.", "error");
      }
      this.keep(keptKey).init = { version: WARM_PROTOCOL_VERSION, result: answer.result };
      // MCP handshake: notifications/initialized before tools/list, or a
      // server that enforces the order never answers the list and is never
      // kept (#5976).
      if (!session.closed) {
        session.stream.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
      }
      const list = await this.request(session, { jsonrpc: "2.0", id: this.relayId(), method: "tools/list", params: {} });
      if (list.error === undefined && wholeToolList(list.result)) this.keep(keptKey).list = list.result;
      else delete this.keep(keptKey).list;
      // #5976: keep prompts / resources / templates the server advertised,
      // same shape as tools/list, so a relaunch never answers empty for a
      // server that had them.
      if (!pastBudget() && !session.closed) {
        const caps = initLists(answer.result);
        if (caps.prompts) {
          const prompts = await this.request(session, { jsonrpc: "2.0", id: this.relayId(), method: "prompts/list", params: {} });
          if (prompts.error === undefined) this.keep(keptKey).prompts = prompts.result;
          else delete this.keep(keptKey).prompts;
        }
        if (caps.resources && !session.closed) {
          const resources = await this.request(session, { jsonrpc: "2.0", id: this.relayId(), method: "resources/list", params: {} });
          if (resources.error === undefined) this.keep(keptKey).resources = resources.result;
          else delete this.keep(keptKey).resources;
          if (!session.closed) {
            const templates = await this.request(session, { jsonrpc: "2.0", id: this.relayId(), method: "resources/templates/list", params: {} });
            if (templates.error === undefined) this.keep(keptKey).resourceTemplates = templates.result;
            else delete this.keep(keptKey).resourceTemplates;
          }
        }
      }
      // The warm's own session is done: drop it so an engine turn opens a
      // fresh process with the engine's initialize (kept answers the
      // handshake; the new process starts in the background).
      this.close(key, session, "warm done");
    } catch (error) {
      if (session && !session.closed) this.close(key, session, "exited");
      // close() already remembered what START_FAILURE_REASONS covers
      // (exited, error, bad_stdio, …). Environment refusals (paused, busy,
      // not_running, …) must not be remembered (#3181). Only the warm's
      // own timeout is recorded here when close() left no mark (#5976).
      if (this.recentStartFailure(input.principalId, input.server, fingerprint)) return;
      // #6000: initialize answered but tools/list hung or failed: keep the
      // started-once mark so the next turn still mounts; never lock out for
      // 30 min or drop the kept initialize.
      if (this.kept.get(keptKey)?.init) return;
      const isTimeout = timedOut
        || (error instanceof StdioRelayError && error.code === "timeout")
        || pastBudget();
      // The environment refused the start: the server never answered to
      // anything, so nothing is learned about it. Remember the refusal
      // briefly so this turn mounts the server anyway and its first call
      // starts the environment.
      if (!isTimeout && refusedByEnvironment(session, error)) {
        this.environmentRefusals.set(this.failureKey(input.principalId, input.server, fingerprint), this.now());
      }
      if (!isTimeout) return;
      rememberTimeout();
    } finally {
      clearTimeout(timer);
    }
  }

  /** The latest frame of one person's open session, for an admin's list. */
  lastUsed(principalId: string, server?: string): number | undefined {
    let latest: number | undefined;
    for (const [key, session] of this.sessions) {
      if (session.closed) continue;
      const [person, , , name] = key.split("\u0000");
      if (person !== principalId || (server && name !== server)) continue;
      if (latest === undefined || session.lastUsed > latest) latest = session.lastUsed;
    }
    return latest;
  }

  /** Every session of one person (they removed or changed a server, or signed out). */
  closePerson(principalId: string, server?: string): void {
    this.forgetKept(principalId, server);
    for (const key of this.startFailures.keys()) {
      const [person, name] = key.split("\u0000");
      if (person === principalId && (!server || name === server)) this.startFailures.delete(key);
    }
    for (const [key, session] of this.sessions) {
      const [person, , , name] = key.split("\u0000");
      if (person === principalId && (!server || name === server)) this.close(key, session, "removed");
    }
    for (const key of this.handshakes.keys()) {
      const [person, , , name] = key.split("\u0000");
      if (person === principalId && (!server || name === server)) this.handshakes.delete(key);
    }
  }

  /** Every session of one thread (its engine process ended). */
  closeThread(threadId: string): void {
    for (const [key, session] of this.sessions) {
      if (key.split("\u0000")[2] === threadId) this.close(key, session, "thread ended");
    }
    for (const key of this.handshakes.keys()) if (key.split("\u0000")[2] === threadId) this.handshakes.delete(key);
  }

  get size(): number {
    return this.sessions.size;
  }

  /** The live session of `key`, opened when missing. `hello`: the engine's
   * initialize (under a relay id), sent first on a new process; the
   * session's `ready` is its answer. */
  private async session(key: string, keptKey: string, principalId: string, server: string, spec: SandboxStdioSpec, fresh: boolean, botId?: string, hello?: Frame, before?: () => Promise<void>, trace?: StartTrace): Promise<Session> {
    const fingerprint = stdioFingerprint(spec);
    const current = this.sessions.get(key);
    if (current && !current.closed && current.fingerprint === fingerprint && !fresh && !hello) return current;
    if (current) this.close(key, current, "restarted");
    const inFlight = this.opening.get(key);
    if (inFlight && inFlight.fingerprint === fingerprint && !fresh && !hello) return inFlight.promise;
    const opening = { fingerprint } as { promise: Promise<Session>; fingerprint: string };
    opening.promise = (async () => {
      // #4394: what the process needs in the environment first (a plugin's
      // files): only a start waits for it, never a kept answer
      if (before) await before();
      traceStage(trace, "environment", this.now());
      const stream = await this.options.open(principalId, spec, botId);
      traceStage(trace, "first answer", this.now());
      const session: Session = {
        stream, fingerprint, pending: new Map(), buffer: Buffer.alloc(0), lastUsed: this.now(), closed: false, firstLine: true, answered: false,
        principalId, server, keptKey, secrets: stdioStartSecrets(spec),
        ...(trace ? { trace } : {}),
      };
      if (this.opening.get(key) !== opening) {
        // a newer start (another initialize or command) took this key meanwhile
        this.close(key, session, "restarted");
        return session;
      }
      stream.on("data", (chunk: Buffer) => this.onData(key, session, chunk));
      stream.on("close", () => this.close(key, session, "exited"));
      stream.on("error", () => this.close(key, session, "error"));
      this.sessions.set(key, session);
      this.ensureSweeper();
      if (hello) {
        session.ready = this.request(session, hello);
        session.ready.catch(() => undefined);
      }
      return session;
    })();
    this.opening.set(key, opening);
    try {
      return await opening.promise;
    } finally {
      if (this.opening.get(key) === opening) this.opening.delete(key);
    }
  }

  private onData(key: string, session: Session, chunk: Buffer): void {
    // a closed session reads nothing more: a late frame never counts as an answer
    if (session.closed) return;
    session.buffer = session.buffer.length ? Buffer.concat([session.buffer, chunk]) : chunk;
    let newline: number;
    while ((newline = session.buffer.indexOf(10)) !== -1) {
      const line = session.buffer.subarray(0, newline).toString("utf8").trim();
      session.buffer = session.buffer.subarray(newline + 1);
      if (!line) continue;
      let frame: Frame & { sagaxStdioError?: unknown; message?: unknown; sagaxStdioEnded?: unknown; exitCode?: unknown; signal?: unknown; stderr?: unknown };
      try { frame = JSON.parse(line) as typeof frame; } catch { continue; }
      if (session.firstLine && typeof frame.sagaxStdioError === "string") {
        const message = typeof frame.message === "string" ? frame.message : "the server environment refused the command";
        session.failure = new StdioRelayError(`The MCP server could not start in your server environment: ${message}.`, frame.sagaxStdioError);
        this.close(key, session, frame.sagaxStdioError);
        return;
      }
      // Exit report from the provisioner (sandboxd-docker, non-desktop exec):
      // keep it for close("exited"); never treat it as an MCP answer.
      if (frame.sagaxStdioEnded === true) {
        session.endDetail = {
          ...(typeof frame.exitCode === "number" || frame.exitCode === null ? { exitCode: frame.exitCode as number | null } : {}),
          ...(typeof frame.signal === "string" ? { signal: frame.signal } : {}),
          ...(typeof frame.stderr === "string" ? { stderr: frame.stderr } : {}),
        };
        continue;
      }
      session.firstLine = false;
      if (!session.answered) {
        session.answered = true;
        const failedKey = this.failureKey(session.principalId, session.server, session.fingerprint);
        this.startFailures.delete(failedKey);
        this.environmentRefusals.delete(failedKey);
      }
      const hasId = frame.id !== undefined && frame.id !== null;
      // #3623: the server's tools changed: the kept list is checked again
      if (!hasId && frame.method === "notifications/tools/list_changed") {
        void this.refreshList(session.keptKey, async () => session);
        continue;
      }
      if (hasId && typeof frame.method === "string") {
        // The server asks something of its client: not supported here.
        session.stream.write(`${JSON.stringify({ jsonrpc: "2.0", id: frame.id, error: { code: -32601, message: "Not supported by Sagax." } })}\n`);
        continue;
      }
      if (hasId) {
        const waiting = session.pending.get(idKey(frame.id));
        if (waiting) {
          clearTimeout(waiting.timer);
          session.pending.delete(idKey(frame.id));
          waiting.resolve(frame);
        }
      }
    }
    if (session.buffer.length > MAX_LINE_BYTES) this.close(key, session, "a line too long");
  }

  /** Writes one request to the server and waits for its answer. */
  private request(session: Session, frame: Frame): Promise<Frame> {
    const id = frame.id as RpcId;
    if (session.pending.has(idKey(id))) return Promise.reject(new StdioRelayError("A request with this id is already waiting.", "invalid"));
    return new Promise<Frame>((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(idKey(id));
        reject(new StdioRelayError("The MCP server did not answer in time.", "timeout"));
      }, frame.method === "tools/call" ? CALL_TIMEOUT_MS : OTHER_TIMEOUT_MS);
      timer.unref?.();
      session.pending.set(idKey(id), { resolve, reject, timer });
      session.stream.write(`${JSON.stringify(frame)}\n`);
    }).finally(() => { session.lastUsed = this.now(); });
  }

  /** Relay one frame from the engine. A request resolves with the server's
   * answer; a notification or an answer to the server resolves with null.
   * `onPart`: the parts of a tool list's path (#3623, toolsSlow). `before`:
   * awaited before the server's process starts (#4394: its plugin's copy),
   * so a kept initialize and tool list are answered without it. */
  async relay(input: { principalId: string; botId: string; threadId: string; server: string; spec: SandboxStdioSpec; frame: unknown; onPart?: StdioRelayPart; before?: () => Promise<void> }): Promise<Frame | null> {
    const frame = input.frame as Frame | null;
    if (!frame || typeof frame !== "object" || Array.isArray(frame) || frame.jsonrpc !== "2.0") throw new StdioRelayError("Invalid request.", "invalid");
    const key = this.sessionKey(input);
    const isRequest = typeof frame.method === "string" && frame.id !== undefined && frame.id !== null;
    if (isRequest && typeof frame.id !== "string" && typeof frame.id !== "number") throw new StdioRelayError("Invalid request.", "invalid");
    const fingerprint = stdioFingerprint(input.spec);
    const failed = this.recentStartFailure(input.principalId, input.server, fingerprint);
    if (failed) throw failed.error;
    const keptKey = this.keptKey(input, fingerprint);
    const part = input.onPart ?? (() => undefined);
    const open = (fresh: boolean, hello?: Frame) => this.session(key, keptKey, input.principalId, input.server, input.spec, fresh, input.botId, hello, input.before);
    const live = (session: Session) => {
      if (session.closed) throw session.failure ?? new StdioRelayError("The MCP server stopped.", "stopped");
      session.lastUsed = this.now();
      return session;
    };
    // M-20261207-063: the server runs now (or is starting): a background
    // check may use it; otherwise it would start the environment for nothing
    const running = () => this.opening.has(key) || this.lazyStarts.has(key) || this.sessions.get(key)?.closed === false;
    const handshake = this.handshakes.get(key);
    // the first frame that needs the server itself: a handshake answered from
    // the kept copy starts its process now, once for every frame that waits
    const need = (): Promise<Session> => {
      const shake = this.handshakes.get(key);
      const current = this.sessions.get(key);
      if (!shake || (current && !current.closed) || this.opening.has(key)) return this.lazyStarts.get(key) ?? open(false);
      const started = this.lazyStarts.get(key);
      if (started) return started;
      const work = (async () => {
        const session = await open(true, { ...shake.hello, id: this.relayId() });
        if (session.ready) {
          let answer: Frame;
          try { answer = await session.ready; } catch (error) { throw session.failure ?? error; }
          if (answer.error === undefined && resultProtocolVersion(answer.result) !== shake.protocol) this.close(key, session, "protocol mismatch");
        }
        if (shake.initialized && !session.closed) session.stream.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
        if (!session.closed) void this.refreshList(keptKey, async () => session);
        return live(session);
      })().finally(() => { if (this.lazyStarts.get(key) === work) this.lazyStarts.delete(key); });
      this.lazyStarts.set(key, work);
      return work;
    };

    // #5976: Claude's MCP client (2.1.x) probes with server/discover before
    // initialize. A normal MCP server does not implement that probe; answer
    // method-not-found at once so a slow beside-the-turn open cannot burn
    // the 30 s connect timeout before the handshake starts. Limit: a server
    // that does implement server/discover never receives that request
    // through this relay.
    if (isRequest && frame.method === "server/discover") {
      return { jsonrpc: "2.0", id: frame.id, error: { code: -32601, message: "Method not found: server/discover" } };
    }

    if (isRequest && frame.method === "initialize") {
      // A new initialize is a new client (the engine relaunched): a new
      // process. When the kept copy can answer, that process starts later
      // with the kept protocol version so the engine and the server stay aligned.
      const version = (frame as { params?: { protocolVersion?: unknown } }).params?.protocolVersion;
      const kept = this.kept.get(keptKey)?.init;
      // #5976 turn 2: answer from the kept copy when its protocol version is
      // at most what the engine asked (warm keeps under WARM_PROTOCOL_VERSION;
      // Claude may ask a newer one). Waiting on a fresh process hit the
      // engine's 30 s MCP_TIMEOUT. An older ask than the kept version
      // renegotiates on the live path below.
      const keptProtocol = kept ? resultProtocolVersion(kept.result) : undefined;
      if (kept && keptProtocol !== undefined && canServeKeptProtocol(keptProtocol, version)) {
        const baseParams = frame.params && typeof frame.params === "object" && !Array.isArray(frame.params)
          ? frame.params as Record<string, unknown>
          : {};
        // M-20261207-063: a new client; its process starts at its first
        // frame that needs the server (need), never with the handshake
        const current = this.sessions.get(key);
        if (current) this.close(key, current, "restarted");
        this.lazyStarts.delete(key);
        this.handshakes.set(key, { hello: { ...frame, params: { ...baseParams, protocolVersion: keptProtocol } }, protocol: keptProtocol, initialized: false });
        // #5976: name the kept handshake on the relaunch path (toolsSlow)
        part("open", 0);
        part("hello", 0);
        return { jsonrpc: "2.0", id: frame.id, result: kept.result };
      }
      this.handshakes.delete(key);
      const opened = open(this.sessions.has(key), { ...frame, id: this.relayId() });
      let at = this.now();
      const session = live(await opened);
      part("open", this.now() - at);
      at = this.now();
      let answer: Frame;
      try { answer = await session.ready!; } catch (error) { throw session.failure ?? error; }
      part("hello", this.now() - at);
      if (answer.error === undefined && answer.result !== undefined) this.keep(keptKey).init = { version, result: answer.result };
      return { ...answer, id: frame.id };
    }

    const cursor = (frame as { params?: { cursor?: unknown } }).params?.cursor;
    const listing = isRequest && frame.method === "tools/list" && (cursor === undefined || cursor === null);
    if (listing) {
      const kept = this.kept.get(keptKey)?.list;
      if (kept !== undefined) {
        if (running()) void this.refreshList(keptKey, () => need());
        return { jsonrpc: "2.0", id: frame.id, result: kept };
      }
    }

    // #5976 turn 2: a real Claude CLI, right after initialize, asks
    // prompts/list, resources/list, resources/templates/list and sometimes
    // ping in parallel with tools/list. Serve kept copies (and empty when
    // the kept initialize did not advertise them) so a slow beside-the-turn
    // open cannot burn the engine's 30 s MCP_TIMEOUT.
    const keptInit = this.kept.get(keptKey)?.init;
    if (keptInit && isRequest) {
      if (frame.method === "ping") {
        // {} only while the beside-the-turn open is still pending; once that
        // open has failed, pass the failure through.
        const current = this.sessions.get(key);
        if (current?.closed && current.failure && !handshake) throw current.failure;
        if (this.opening.has(key) || (handshake && !running())) {
          return { jsonrpc: "2.0", id: frame.id, result: {} };
        }
      } else if (frame.method === "prompts/list" || frame.method === "resources/list" || frame.method === "resources/templates/list") {
        const field: KeptListField = frame.method === "prompts/list" ? "prompts"
          : frame.method === "resources/list" ? "resources"
          : "resourceTemplates";
        const empty = frame.method === "prompts/list" ? { prompts: [] }
          : frame.method === "resources/list" ? { resources: [] }
          : { resourceTemplates: [] };
        const entry = this.kept.get(keptKey);
        const keptList = entry?.[field];
        if (keptList !== undefined) {
          if (running()) void this.refreshKeptField(keptKey, field, frame.method, () => need());
          return { jsonrpc: "2.0", id: frame.id, result: keptList };
        }
        const caps = initLists(keptInit.result);
        const advertised = frame.method === "prompts/list" ? caps.prompts : caps.resources;
        // nothing kept and the server not running: no start for a list
        if (!advertised || (handshake && !running())) {
          return { jsonrpc: "2.0", id: frame.id, result: empty };
        }
        // Advertised and no copy yet: wait for the live process within a
        // short bound so a first spawn still returns the real lists, without
        // holding a relaunch for the engine's full MCP timeout.
        const boundMs = START_WARM_WAIT_PERSON_MS;
        const opened = need().then(async (session) => {
          live(session);
          if (session.ready) {
            try { await session.ready; } catch (error) { throw session.failure ?? error; }
          }
          return live(session);
        });
        const timed = new Promise<"timeout">((resolve) => {
          const timer = setTimeout(() => resolve("timeout"), boundMs);
          timer.unref?.();
        });
        const raced = await Promise.race([opened, timed]);
        if (raced === "timeout") return { jsonrpc: "2.0", id: frame.id, result: empty };
        const answer = await this.request(raced, frame);
        if (answer.error === undefined) this.keep(keptKey)[field] = answer.result;
        return answer;
      }
    }

    if (!isRequest) {
      // M-20261207-063: before its process starts, a handshake's
      // `initialized` waits for that start and any other notice has no one
      // to reach: neither starts the server
      if (handshake && !running()) {
        if (frame.method === "notifications/initialized") handshake.initialized = true;
        return null;
      }
      // a notification never holds the engine: it reaches the server once
      // the server's start is answered, in the order it came
      void need().then(async (session) => {
        if (session.ready) await session.ready;
        if (!session.closed) session.stream.write(`${JSON.stringify(frame)}\n`);
      }).catch(() => undefined);
      return null;
    }
    const session = live(await need());
    if (session.ready) {
      try { await session.ready; } catch (error) { throw session.failure ?? error; }
      live(session);
    }
    const at = this.now();
    const answer = await this.request(session, frame);
    if (listing) {
      part("list", this.now() - at);
      if (input.onPart) part("kb", Math.round(Buffer.byteLength(JSON.stringify(answer)) / 1024));
      if (answer.error === undefined && wholeToolList(answer.result)) this.keep(keptKey).list = answer.result;
    } else if (isRequest && answer.error === undefined && keptInit) {
      if (frame.method === "prompts/list") this.keep(keptKey).prompts = answer.result;
      else if (frame.method === "resources/list") this.keep(keptKey).resources = answer.result;
      else if (frame.method === "resources/templates/list") this.keep(keptKey).resourceTemplates = answer.result;
    }
    return answer;
  }

  stop(): void {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = null;
    for (const [key, session] of this.sessions) this.close(key, session, "server stopping");
  }
}
