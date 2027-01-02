import { promptProgress } from "./progress.ts";
/** Spawn an ACP child and wire its JSON-RPC session for its whole lifetime. */
import { constants, lstat, mkdir, open, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { describeSpawnFailure, spawnCli } from "../../procs.ts";
import { retireClosedWarmProcess } from "../../resources/warm-process.ts";
import { appendNative } from "../native.ts";
import { permissionLaunchCwd } from "../permission-command.ts";
import {
  ACP_COMPACTION_COLLAPSE_RATIO,
  CLIENT_FILE_MAX_BYTES,
} from "./constants.ts";
import {
  acpNativeIncomingLogMessage,
  acpRpcError,
  acpSignInStderr,
} from "./helpers.ts";
import { questionRequestFor } from "./question-requests.ts";
import { noteEngineExited } from "./turn-latency.ts";
import { createPermissionHandler } from "./session-permission.ts";
import { createStreamHandlers } from "./session-stream.ts";
import type {
  AcpConnection,
  AcpSession,
  AcpSupport,
} from "./types.ts";

async function readAcpWorkspaceFile(path: string): Promise<string> {
  const info = await stat(path);
  if (!info.isFile() || info.size > CLIENT_FILE_MAX_BYTES) {
    throw new Error(`ACP can only read text files under ${CLIENT_FILE_MAX_BYTES} bytes.`);
  }
  return readFile(path, "utf8");
}

async function readAcpStagedFile(path: string, original: import("node:fs").BigIntStats | undefined): Promise<string> {
  if (!original) throw new Error("ACP file is not part of the staged skill.");
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile() || info.dev !== original.dev || info.ino !== original.ino || info.size !== original.size
        || info.mtimeNs !== original.mtimeNs || info.size > CLIENT_FILE_MAX_BYTES) {
      throw new Error("ACP staged skill file changed.");
    }
    return await file.readFile("utf8");
  } finally { await file.close(); }
}

export type OpenSessionDeps = {
  support: AcpSupport;
  DRIVER_KIND: string;
  SOURCE: string;
  DENY_TIMEOUT_NOTE: string;
  QUESTION_NO_MATCH_NOTE: string;
  emit: (event: any) => void;
  base: (threadId: string, turnId: string) => Record<string, unknown>;
  sessionAllows: Map<string, Set<string>>;
  active: Map<string, { interrupt: () => void }>;
  sessions: Map<string, AcpSession>;
  settle: (threadId: string, session: AcpSession, ok: boolean, stopReason: string | null) => void;
  nativeLogMessage: (msg: any) => unknown;
};

export function createOpenSession(deps: OpenSessionDeps) {
  const {
    support, DRIVER_KIND, SOURCE, DENY_TIMEOUT_NOTE, QUESTION_NO_MATCH_NOTE,
    emit, base, sessionAllows, active, sessions, settle, nativeLogMessage,
  } = deps;

  return (
    threadId: string,
    launch: { command: string; args?: string[] },
    argv: string[],
    env: Record<string, string | undefined>,
    cwd: string,
    contractKey: string,
    settingsProfile?: string,
  ): AcpSession => {

    const commandCwd = permissionLaunchCwd(cwd);
    support.beforeSpawn?.();
    const child = spawnCli(launch.command, argv, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    }, "bot", settingsProfile);
    support.processStarted?.(child);
    let signInRequired: Error | undefined;
    const rejectSignIn = () => {
      if (signInRequired) return signInRequired;
      signInRequired = new Error(support.loginNote);
      support.signInRequest?.required(env);
      return signInRequired;
    };
    let nextId = 1;
    const privateResponses = new Set<number>();
    const rpcPending = new Map<
      number,
      {
        method: string;
        resolve: (v: any) => void;
        reject: (e: Error) => void;
        timer: ReturnType<typeof setTimeout> | null;
        idleTimer: ReturnType<typeof setTimeout> | null;
        armIdle: () => void;
      }
    >();

    let progress = promptProgress();
    let lastProgressAt = Date.now();
    const resume = () => {
      lastProgressAt = Date.now();
      for (const pending of rpcPending.values()) pending.armIdle();
    };
    const send = (obj: unknown) => {
      // A permission/file response resumes an agent that was waiting on us.
      const message = obj as { id?: unknown; result?: unknown; error?: unknown };
      if (message.id !== undefined && (message.result !== undefined || message.error !== undefined)) {
        if (message.error === undefined) resume();
      }
      try {
        child.stdin.write(JSON.stringify(obj) + "\n");
      } catch {}
      appendNative(threadId, { dir: "out", source: SOURCE, msg: nativeLogMessage(obj) });
    };
    const request = (
      method: string,
      params: unknown,
      timeoutMs?: number,
      receive?: (result: any) => void,
      idleMs?: number,
      idleMessage?: string | (() => string),
    ) =>
      new Promise<any>((resolve, reject) => {
        if (signInRequired) { reject(signInRequired); return; }
        const id = nextId++;
        if (method === "_x.ai/mcp/list") privateResponses.add(id);
        let timer: ReturnType<typeof setTimeout> | null = null;
        if (timeoutMs) {
          timer = setTimeout(() => {
            rpcPending.delete(id);
            reject(Object.assign(new Error(`${method} timed out`), { acpSessionFailure: true }));
          }, timeoutMs);
          timer.unref?.();
        }
        if (method === "session/prompt") {
          progress = promptProgress();
          lastProgressAt = Date.now();
        }
        let idleTimer: ReturnType<typeof setTimeout> | null = null;
        const armIdle = () => {
          if (!(idleMs && idleMs > 0)) return;
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            // Preserve silent builds, but repeated empty updates are no
            // evidence that a tool is advancing.
            if (session.current?.asks.size || (session.current?.runningTools.size && lastInboundAt <= lastProgressAt)) { armIdle(); return; }
            rpcPending.delete(id);
            const error = new Error((typeof idleMessage === "function" ? idleMessage() : idleMessage) ?? `${method} stopped responding`);
            Object.assign(error, { acpPromptStall: true });
            reject(error);
          }, idleMs);
          idleTimer.unref?.();
        };
        armIdle();
        rpcPending.set(id, {
          method,
          // Consume configuration in wire order: an update following this
          // response may arrive before the awaiting continuation resumes.
          resolve: (result) => { receive?.(result); resolve(result); },
          reject,
          timer,
          get idleTimer() { return idleTimer; },
          armIdle,
        });
        send({ jsonrpc: "2.0", id, method, params });
      });
    let lastInboundAt = Date.now();
    const acp: AcpConnection = {
      send,
      request,
      get lastProgressAt() { return lastProgressAt; },
      get lastInboundAt() { return lastInboundAt; },
      touch: () => { for (const p of rpcPending.values()) p.armIdle(); },
      failAll: (error: Error) => {
        for (const p of rpcPending.values()) {
          if (p.timer) clearTimeout(p.timer);
          if (p.idleTimer) clearTimeout(p.idleTimer);
          p.reject(error);
        }
        rpcPending.clear();
      },
      close: () => {
        acp.failAll(new Error("session closed"));
        session.mcpHttp?.close();
        child.stdout.removeAllListeners("data");
      },
    };

    const inside = (root: string, path: string) => {
      const rel = relative(root, path);
      return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
    };
    const resolveClientPath = async (requestPath: unknown, reading: boolean): Promise<string> => {
      if (typeof requestPath !== "string" || !isAbsolute(requestPath)) {
        throw new Error("ACP file paths must be absolute.");
      }
      const requested = resolve(requestPath);
      const stagedRoot = sessionRef.current?.stagedSkills?.root;
      if (stagedRoot && inside(stagedRoot, requested)) {
        if (!reading || await realpath(stagedRoot) !== stagedRoot || await realpath(requested) !== requested) {
          throw new Error("ACP staged skill files are read-only and cannot use symbolic links.");
        }
        return requested;
      }
      const sessionId = sessionRef.sessionId;
      if (reading && sessionId && support.sessionOutputRoot) {
        const root = await support.sessionOutputRoot(env, sessionId);
        if (root) {
          const candidate = inside(root.path, requested) ? resolve(root.canonical, relative(root.path, requested)) : requested;
          if (inside(root.canonical, candidate) && await realpath(candidate) === candidate) return candidate;
        }
      }
      const workspace = await realpath(cwd).catch(() => resolve(cwd));
      const lexical = relative(resolve(cwd), requested);
      if (lexical === ".." || lexical.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(lexical)) {
        throw new Error("ACP file path is outside the session workspace.");
      }
      const suffix = [basename(requested)];
      let ancestor = dirname(requested);
      while (!(await lstat(ancestor).catch(() => null))) {
        const parent = dirname(ancestor);
        if (parent === ancestor) throw new Error("ACP file path has no accessible parent.");
        suffix.unshift(basename(ancestor));
        ancestor = parent;
      }
      const candidate = resolve(await realpath(ancestor), ...suffix);
      const rel = relative(workspace, candidate);
      if (rel === ".." || rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(rel)) {
        throw new Error("ACP file path is outside the session workspace.");
      }
      if (stagedRoot && inside(stagedRoot, candidate)) {
        throw new Error("ACP staged skill paths must use their original spelling.");
      }
      const existing = await lstat(candidate).catch(() => null);
      if (existing?.isSymbolicLink()) throw new Error("ACP file path cannot be a symbolic link.");
      return candidate;
    };

    const handleClientFileRequest = async (msg: any): Promise<void> => {
      const fail = (error: unknown) => send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32602, message: error instanceof Error ? error.message : String(error) },
      });
      try {
        if (!support.clientFileSystem) throw new Error("Client file access is disabled.");
        const params = msg.params ?? {};
        const path = await resolveClientPath(params.path, msg.method === "fs/read_text_file");
        if (msg.method === "fs/read_text_file") {
          const staged = sessionRef.current?.stagedSkills;
          const content = staged && inside(staged.root, path)
            ? await readAcpStagedFile(path, staged.files.get(path))
            : await readAcpWorkspaceFile(path);
          if (params.line == null && params.limit == null) {
            send({ jsonrpc: "2.0", id: msg.id, result: { content } });
            return;
          }
          const line = typeof params.line === "number" && Number.isInteger(params.line) && params.line > 0 ? params.line : 1;
          const limit = typeof params.limit === "number" && Number.isInteger(params.limit) && params.limit >= 0 ? params.limit : undefined;
          const lines = content.split("\n");
          const start = line - 1;
          send({
            jsonrpc: "2.0",
            id: msg.id,
            result: { content: lines.slice(start, limit === undefined ? undefined : start + limit).join("\n") },
          });
          return;
        }
        if (typeof params.content !== "string" || Buffer.byteLength(params.content) > CLIENT_FILE_MAX_BYTES) {
          throw new Error(`ACP can only write text files under ${CLIENT_FILE_MAX_BYTES} bytes.`);
        }
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, params.content, "utf8");
        send({ jsonrpc: "2.0", id: msg.id, result: {} });
      } catch (error) {
        fail(error);
      }
    };

    let sessionRef: AcpSession;
    const handleServerRequest = createPermissionHandler({
      support, DRIVER_KIND, DENY_TIMEOUT_NOTE, QUESTION_NO_MATCH_NOTE,
      threadId, commandCwd, send, emit, base, sessionAllows, handleClientFileRequest,
      getSession: () => sessionRef,
      active,
    });

    // stream handlers close over the session binding via getSession
    const { handleNotification } = createStreamHandlers({
      support, threadId, emit, base, ACP_COMPACTION_COLLAPSE_RATIO,
      getSession: () => sessionRef,
    });

    const session: AcpSession = {
      child,
      acp,
      launch,
      env,
      cwd,
      contractKey,
      sessionKey: null,
      sessionId: null,
      sessionConfigResult: null,
      initResult: null,
      authenticated: false,
      idleTimer: null,
      closing: false,
      dead: false,
      stderr: "",
      current: null,
    };
    sessionRef = session;
    let buf = "";
    // decode as UTF-8 across chunk boundaries — a raw `buf += chunk` splits
    // multibyte characters that straddle two reads and corrupts the text
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        appendNative(threadId, { dir: "in", source: SOURCE, msg: nativeLogMessage(acpNativeIncomingLogMessage(msg, privateResponses)) });
        lastInboundAt = Date.now();
        if (!msg || typeof msg !== "object") continue;
        if ((!msg.params?.sessionId || msg.params.sessionId === session.sessionId) && progress(msg)) resume();
        if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
          const pend = rpcPending.get(msg.id);
          if (pend) {
            rpcPending.delete(msg.id);
            if (pend.timer) clearTimeout(pend.timer);
            if (pend.idleTimer) clearTimeout(pend.idleTimer);
            if (msg.error) {
              const error = acpRpcError(msg.error, pend.method);
              pend.reject(support.signInRequest?.rpcError(msg.error) ? rejectSignIn() : error);
            } else {
              pend.resolve(msg.result);
            }
          }
        } else if (msg.id !== undefined && msg.method) {
          const current = session.current;
          if (!current) {
            // between turns nothing is brokered: cancel a permission
            // request or a question and refuse anything else — the agent
            // must never block on an unanswered request
            const questionRequest = questionRequestFor(support.questionRequests, msg.method);
            send(msg.method === "session/request_permission"
              ? { jsonrpc: "2.0", id: msg.id, result: { outcome: { outcome: "cancelled" } } }
              : questionRequest
                ? { jsonrpc: "2.0", id: msg.id, result: questionRequest.cancelled }
                : { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } });
          } else {
            handleServerRequest(msg, current);
          }
        } else if (msg.method) {
          handleNotification(msg);
        }
      }
    });

    if (support.signInRequest) {
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", acpSignInStderr(support.signInRequest.stderrLine, () => acp.failAll(rejectSignIn())));
    }
    child.stderr.on("data", (c) => {
      if (!support.redactStderr) session.stderr += c;
      if (session.stderr.length > 8192) session.stderr = session.stderr.slice(-8192);
    });
    child.on("error", (e) => {
      // #4394: the next turn's spawn says how this process went (spawnWhy)
      if (!session.closing && !session.dead && sessions.get(threadId) === session) noteEngineExited(threadId, null, "error");
      session.dead = true;
      session.mcpHttp?.close();
      retireClosedWarmProcess(session.budget, child);
      // A call warm has pending RPCs but no current turn. Reject them
      // too, so the first real turn never waits for a dead handshake.
      session.acp.failAll(e);
      const current = session.current;
      if (!current) return;
      emit({ ...base(threadId, current.turnId), type: "runtime.error", ...describeSpawnFailure(e, launch.command, cwd), ...(!current.state.promptSent && { setup: true }) });
      settle(threadId, session, false, "spawn_error");
    });
    child.on("close", (code, signal) => {
      retireClosedWarmProcess(session.budget, child);
      if (process.env.SAGAX_ACP_REUSE_DIAG === "1") console.error(`[acp-reuse-diag] child-close thread=${threadId.slice(0, 8)} code=${code} closing=${session.closing}`);
      // #4394: a process that ended on its own (not closed by Sagax) leaves
      // its exit code or signal for the next turn's spawn (spawnWhy)
      if (!session.closing && !session.dead && sessions.get(threadId) === session) noteEngineExited(threadId, code, signal);
      session.dead = true;
      session.mcpHttp?.close();
      session.acp.failAll(new Error(`${DRIVER_KIND} exited ${code} before the prompt result${session.stderr ? `: ${session.stderr.trim().slice(-300)}` : ""}`));
      const current = session.current;
      // Cancel-timeout owns settle (cancelled or stop_failed) after it awaits the kill.
      if (current?.state.cancelling) return;
      // #2632: a clean exit (code 0) after the agent already streamed its
      // answer is the end of that turn, not a crash: the reply stands and
      // no error step is added. A clean exit with nothing shown still fails
      // below (and endTurn refuses an empty success anyway).
      if (current && code === 0 && (current.state.text.trim() || current.state.producedItem)) {
        settle(threadId, session, true, "end_turn");
        return;
      }
      if (current) {
        emit({
          ...base(threadId, current.turnId),
          type: "runtime.error",
          ...(!current.state.promptSent && { setup: true }),
          message: `${DRIVER_KIND} exited ${code} before the prompt result${session.stderr ? `: ${session.stderr.trim().slice(-300)}` : ""}`,
        });
        settle(threadId, session, false, "exit_before_result");
      } else if (sessions.get(threadId) === session) {
        // drop the record between turns; a later turn respawns. The
        // identity check keeps an old child's exit from unlinking a
        // session that already replaced this one.
        sessions.delete(threadId);
      }
    });
    return session;


  };
}
