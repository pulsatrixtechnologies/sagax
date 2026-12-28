// The shared stdio bridge for the host computer, Local VM, and BYO VPS.
//
// It is almost transparent — bytes in, bytes out — with three deliberate
// near-side exceptions:
//
//   1. `ping`. The bundled cua-driver (through at least v0.22.1) does not
//      implement this MCP method and would answer with -32601. Answering it
//      here keeps the handshake alive without reaching the driver.
//   2. The who-is-driving `gate` (opt-in via `gate`). Before a `tools/call`
//      reaches the driver, the harness says whether this turn may act now —
//      it waits there while the computer is busy — and a call it holds back
//      is answered here, in its words, and never forwarded.
//   3. `tools/list` schemas. Every engine passes a tool's inputSchema to its
//      model provider, and strict providers refuse a root that is not a plain
//      object — failing the whole turn. The answer to a tools/list is
//      rewritten to a provider-safe root (see mcp-tool-schema.ts); the far
//      end still validates each call against its own schema.
//
// Both behaviors live here so neither entry point can drift:
//   1. Exit without truncation. `process.exit()` in a close/error handler
//      discards whatever is still buffered on stdout — a final MCP result
//      would be cut mid-frame. The bridge sets exitCode and unpipes instead,
//      letting stdio drain before the process ends on its own.
//   2. A dead-transport watchdog (opt-in via `liveness`). docker's ssh
//      connection helper accepts no ConnectTimeout/ServerAlive options, so a
//      VPS dropping mid-turn leaves the exec silently wedged until the OS
//      gives up — the harness sees a hung tool call, not an error.
import { spawn } from "node:child_process";

import { CONTROL_ACT_WITHIN_MS, CONTROL_UNCONFIRMED, CONTROL_WAITED, controlRefusal, createControlClient, type ControlState } from "../control-client.ts";
import { augmentedPath, resolveCliSpawn } from "../env-path.ts";
import { createToolListNormalizer } from "./mcp-tool-schema.ts";
import { reportBackgroundError } from "../background-error.ts";
import { attachStdioFrameReader } from "./stdio-frame-reader.ts";
import { toolSchemaProfileFromEnv } from "../tool-schema-profile.ts";

// 45s of TOTAL silence before the bridge even probes. An MCP session is
// legitimately quiet between tool calls and a slow screenshot can take tens
// of seconds, so silence alone never kills anything — it only triggers a
// liveness probe, and only a probe that FAILS ends the bridge. Any byte on
// stdin/stdout/stderr resets the window.
export const BRIDGE_INACTIVITY_MS = 45_000;
const PROBE_TIMEOUT_MS = 10_000;

export interface BridgeLiveness {
  command: string;
  args: string[];
}

/** Run the liveness command; alive means "exited 0 within the timeout". A
 * separate bounded command checks the transport without waiting for an
 * answer on the possibly wedged MCP stream. */
export function runLivenessProbe(probe: BridgeLiveness, timeoutMs = PROBE_TIMEOUT_MS, env?: NodeJS.ProcessEnv): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(probe.command, probe.args, {
      shell: false,
      env: env ?? { ...process.env, PATH: augmentedPath() },
      stdio: ["ignore", "ignore", "ignore"],
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(false);
    }, timeoutMs);
    timer.unref?.();
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

export interface WatchdogHandle {
  /** Any traffic in either direction — resets the inactivity window. */
  touch: () => void;
  stop: () => void;
}

/** Inactivity → probe → (only then) declare dead. Traffic arriving while a
 * probe is in flight vetoes even a failed probe: bytes are better evidence
 * of life than a health command racing a congested link. */
export function createInactivityWatchdog(options: {
  inactivityMs: number;
  probe: () => Promise<boolean>;
  onDead: () => void;
}): WatchdogHandle {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let probing = false;
  let touchedWhileProbing = false;

  const arm = () => {
    if (stopped) return;
    timer = setTimeout(fire, options.inactivityMs);
    timer.unref?.();
  };
  const settleProbe = (alive: boolean) => {
    probing = false;
    if (stopped) return;
    if (alive || touchedWhileProbing) {
      arm();
      return;
    }
    options.onDead();
  };
  const fire = () => {
    probing = true;
    touchedWhileProbing = false;
    void options.probe().then(settleProbe, () => settleProbe(false)).catch(reportBackgroundError);
  };

  arm();
  return {
    touch() {
      if (stopped) return;
      if (probing) {
        touchedWhileProbing = true;
        return;
      }
      if (timer) clearTimeout(timer);
      arm();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

export interface BridgeOptions {
  command: string;
  args: string[];
  /** Explicit child environment; absent preserves the existing PATH setup. */
  env?: NodeJS.ProcessEnv;
  /** Names the far end in stderr messages, e.g. "Cua Driver". */
  label: string;
  /** Enables the dead-transport watchdog. Omitted for the Local VM, whose
   * runtime CLI talks to a local daemon and fails fast on its own. */
  liveness?: BridgeLiveness;
  /** Enables the who-is-driving gate: the harness's loopback control
   * endpoint plus its per-boot token. Absent → fully transparent bridge. */
  gate?: { url: string; token: string };
  /** A last look at each whole frame from the child before it reaches the
   * agent (local-computer-guidance.ts). Absent: frames pass as they are. */
  rewriteResponse?: (line: string) => string;
  /** The child can die and come back behind this bridge (the app restarts the
   * driver's helper), so the agent's connection stays up: calls that were
   * waiting are answered with `stopped`, and the next call starts a new child
   * past the same initialize handshake. Absent: the bridge ends with its child. */
  respawn?: { stopped: string; deferredTools?: readonly unknown[] };
}

/** How long a call waits, in steps, for a dead child to come back before the
 * agent is told it stopped. */
const RESPAWN_WAITS_MS = [0, 500, 1_500, 3_000];
const RESPAWN_INITIALIZE_MS = 5_000;
const OWN_ID = "sagax-bridge-";

/** The answer a request gets when the child it was sent to is gone: a tool
 * call ends as a failed tool result the model can read, anything else as a
 * JSON-RPC error. A notification gets nothing. */
export function stoppedAnswer(frame: { id?: unknown; method?: unknown }, text: string): string | null {
  if (frame.id === undefined || frame.id === null) return null;
  return JSON.stringify(frame.method === "tools/call"
    ? { jsonrpc: "2.0", id: frame.id, result: { content: [{ type: "text", text }], isError: true } }
    : { jsonrpc: "2.0", id: frame.id, error: { code: -32000, message: text } });
}

/** The gate itself, factored free of process wiring so a test can drive it
 * with plain strings. Frames are handled on a serialized queue: the
 * check is async, and answering frame N+1 before frame N would
 * reorder the agent's protocol stream. Only a `tools/call` is ever
 * refused; every other frame — handshakes, tools/list, notifications,
 * lines that are not JSON — passes through untouched. A check that throws
 * refuses as unconfirmed, never as a person's hold. A call answered free
 * only after `actWithinMs` from reaching the bridge — the harness held its
 * check while the computer was busy, or it sat in this queue behind another
 * call's — is not forwarded either (CONTROL_ACT_WITHIN_MS). */
export function createGateInterceptor(options: {
  check: () => Promise<ControlState>;
  forward: (line: string) => void;
  refuse: (line: string) => void;
  actWithinMs?: number;
}): (line: string) => Promise<void> {
  const actWithinMs = options.actWithinMs ?? CONTROL_ACT_WITHIN_MS;
  let queue: Promise<void> = Promise.resolve();
  return (line: string) => {
    const arrivedAt = Date.now();
    queue = queue.then(async () => {
      let frame: any = null;
      try {
        frame = JSON.parse(line);
      } catch {
        // not a frame this gate understands — never stand between the
        // agent and its driver on anything but a recognized tool call
      }
      if (!frame || frame.method !== "tools/call") {
        options.forward(line);
        return;
      }
      const state = await options.check().catch((): ControlState => ({ held: true, helpOpen: false, blockedReason: CONTROL_UNCONFIRMED }));
      if (!state.held && Date.now() - arrivedAt <= actWithinMs) {
        options.forward(line);
        return;
      }
      options.refuse(
        JSON.stringify({
          jsonrpc: "2.0",
          id: frame.id ?? null,
          result: { content: [{ type: "text", text: state.held ? controlRefusal(state) : CONTROL_WAITED }], isError: true },
        }),
      );
    });
    return queue;
  };
}

export interface McpBridgeInterceptorOptions {
  /** Writes a JSON-RPC response line to the agent's stdout. */
  answer: (line: string) => void;
  /** Forwards a line to the far-end child. */
  forward: (line: string) => void;
  /** Optional who-is-driving gate; when set, `tools/call` may be refused. */
  gate?: { check: () => Promise<ControlState> };
}

/** The near-side MCP method filter. `ping` is answered here so the bundled
 * cua-driver is never invoked for it; everything else is delegated to the
 * gate (if configured) or forwarded untouched. */
export function createMcpBridgeInterceptor(
  options: McpBridgeInterceptorOptions,
): (line: string) => void | Promise<void> {
  const afterPing = options.gate
    ? createGateInterceptor({ check: options.gate.check, forward: options.forward, refuse: options.answer })
    : (line: string) => { options.forward(line); };
  return (line: string) => {
    let frame: any = null;
    try {
      frame = JSON.parse(line);
    } catch {
      // not a frame this bridge understands — forward untouched
    }
    if (frame && frame.method === "ping") {
      // Notifications have no `id` and require no response.
      if (frame.id !== undefined) {
        options.answer(JSON.stringify({ jsonrpc: "2.0", id: frame.id, result: {} }));
      }
      return;
    }
    return afterPing(line);
  };
}

/** Keep blank lines in wire order, outside response rewriting. */
export function wireBridgeOutput(
  stdout: NodeJS.ReadableStream,
  rewrite: (line: string) => string | undefined,
  write: (text: string) => void,
): void {
  attachStdioFrameReader(stdout, (line) => {
    const response = rewrite(line);
    if (response !== undefined) write(response + "\n");
  }, undefined, { onBlankLine: write });
}

export function runMcpBridge(options: BridgeOptions): void {
  const env = options.env ?? { ...process.env, PATH: augmentedPath() };
  const { command, args } = resolveCliSpawn(options.command, options.args, env);
  const respawn = options.respawn;
  const spawnChild = () => {
    const proc = spawn(command, args, {
      shell: false,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    // docker may exit before it drains stdin; pipe() leaves this error unhandled.
    proc.stdin.on("error", () => {});
    proc.stderr.pipe(process.stderr, { end: false });
    return proc;
  };
  const deferredTools = respawn?.deferredTools;
  if (deferredTools && !options.gate) throw new Error("Deferred computer tools require a control gate");
  let child = deferredTools ? undefined : spawnChild();

  const client = options.gate
    ? createControlClient({ url: options.gate.url, token: options.gate.token })
    : null;

  const answer = (line: string) => process.stdout.write(line + "\n");

  // Respawn bookkeeping: the agent's initialize (replayed to a new child), and
  // the requests a child has not answered yet (answered for it if it dies).
  let childGone = !child;
  let stopping = false;
  let revival: Promise<boolean> | null = null;
  let initializeParams: unknown;
  const waitingOnChild = new Map<string, { id: unknown; method: unknown }>();
  const parseFrame = (line: string): any => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  };
  const noteRequest = (frame: any) => {
    if (frame?.method === "initialize") initializeParams = frame.params;
    if (frame?.id !== undefined && frame.id !== null && frame.method) {
      waitingOnChild.set(JSON.stringify(frame.id), { id: frame.id, method: frame.method });
    }
  };
  const noteResponse = (line: string) => {
    if (waitingOnChild.size === 0) return;
    const id = parseFrame(line)?.id;
    if (id !== undefined) waitingOnChild.delete(JSON.stringify(id));
  };
  const answerStopped = (frame: { id?: unknown; method?: unknown }) => {
    const line = stoppedAnswer(frame, respawn!.stopped);
    if (line) answer(line);
  };

  /** A new child past its initialize handshake (the driver's proxy refuses
   * calls before it), or false when it did not come up in time. */
  const startChild = () => new Promise<boolean>((resolve) => {
    const proc = spawnChild();
    const handshake = `${OWN_ID}init-${Date.now()}`;
    let settled = false;
    const finish = (up: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!up) proc.kill("SIGKILL");
      resolve(up);
    };
    const timer = setTimeout(() => finish(false), RESPAWN_INITIALIZE_MS);
    timer.unref?.();
    const adopt = () => {
      child = proc;
      childGone = false;
      watchChild(proc);
      finish(true);
    };
    proc.once("error", () => finish(false));
    proc.once("close", () => finish(false));
    wireChildOutput(proc, (line) => {
      if (settled || !line.includes(handshake)) return false;
      proc.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
      adopt();
      return true;
    });
    if (initializeParams === undefined) {
      adopt();
      return;
    }
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: handshake, method: "initialize", params: initializeParams }) + "\n");
  });
  const reviveChild = async () => {
    for (const wait of RESPAWN_WAITS_MS) {
      await new Promise((settle) => setTimeout(settle, wait));
      if (await startChild()) return true;
    }
    return false;
  };
  /** Waits for a dead child to come back. Frames are sent one at a time, so
   * at most one revival runs. */
  const childAlive = () =>
    childGone ? (revival ??= reviveChild().finally(() => { revival = null; })) : Promise.resolve(true);

  const send = async (line: string) => {
    const frame = parseFrame(line);
    // Discovery must work while the container is stopped. Only a call
    // admitted by the gate below may replay initialize into a new driver.
    if (deferredTools && childGone && frame?.method !== "tools/call") {
      if (frame?.method === "initialize") initializeParams = frame.params;
      if (frame?.id == null) return;
      const result = frame.method === "initialize"
        ? { protocolVersion: frame.params?.protocolVersion ?? "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: options.label, version: "1" } }
        : frame.method === "tools/list" ? { tools: deferredTools } : undefined;
      answer(toolLists.rewriteResponse(JSON.stringify({
        jsonrpc: "2.0", id: frame.id,
        ...(result ? { result } : { error: { code: -32601, message: "Method not found" } }),
      })));
      return;
    }
    if (!(await childAlive()) || !child) {
      if (frame) answerStopped(frame);
      return;
    }
    noteRequest(frame);
    child.stdin.write(line + "\n");
  };
  let sending: Promise<void> = Promise.resolve();
  const forward = (line: string): void | Promise<void> => {
    if (!respawn && child) {
      child.stdin.write(line + "\n");
      return;
    }
    // In order: a frame waits for the one before it, and for a revival.
    sending = sending.then(() => send(line)).catch(reportBackgroundError);
    return sending;
  };
  const intercept = createMcpBridgeInterceptor({
    answer,
    forward,
    ...(client ? { gate: { check: () => client.state(true) } } : {}),
  });
  const toolLists = createToolListNormalizer(toolSchemaProfileFromEnv(), (line) => process.stderr.write(`${options.label}: ${line}\n`));
  let pendingInput = Promise.resolve();
  const inbound = attachStdioFrameReader(process.stdin, (line) => {
    toolLists.observeRequest(line);
    const completion = intercept(line);
    if (completion) pendingInput = completion;
  }, () => {
    // A final tools/call can still be awaiting the control endpoint. Do not
    // close the far end before the serialized gate has forwarded it.
    void pendingInput.then(() => sending).finally(() => child?.stdin.end()).catch(reportBackgroundError);
  });

  // Injected responses and refusals must never land inside one of the
  // child's half-written frames, so the child's stdout is re-emitted through
  // the shared reader (#6093), including the output of a replacement child.
  const rewrite = options.rewriteResponse ?? ((line: string) => line);
  const wireChildOutput = (proc: ReturnType<typeof spawnChild>, take: (line: string) => boolean) => {
    wireBridgeOutput(proc.stdout, (line) => {
      if (take(line)) return undefined;
      if (respawn) noteResponse(line);
      return rewrite(toolLists.rewriteResponse(line));
    }, (text) => process.stdout.write(text));
  };
  if (child) wireChildOutput(child, () => false);

  const detach = () => {
    inbound.close();
    process.stdin.pause();
  };

  let watchdog: WatchdogHandle | null = null;
  if (options.liveness && child) {
    const liveness = options.liveness;
    watchdog = createInactivityWatchdog({
      inactivityMs: BRIDGE_INACTIVITY_MS,
      probe: () => runLivenessProbe(liveness, PROBE_TIMEOUT_MS, options.env),
      onDead: () => {
        process.stderr.write(
          `${options.label} transport went silent and stopped answering liveness probes; ending the bridge\n`,
        );
        process.exitCode = 1;
        detach();
        child?.kill("SIGKILL");
        // A docker wedged on a dead ssh connection may never deliver close.
        // Nothing can be buffered on stdout after 45 quiet seconds, so this
        // hard exit — unlike the close-handler one this file exists to avoid —
        // cannot truncate anything.
        const failsafe = setTimeout(() => process.exit(1), 2_000);
        failsafe.unref?.();
      },
    });
    const touch = () => watchdog?.touch();
    process.stdin.on("data", touch);
    child.stdout.on("data", touch);
    child.stderr.on("data", touch);
  }

  /** With respawn, a dead child ends no connection: what it still owed the
   * agent is answered here, and the next frame starts a new one. */
  const childLost = (proc: ReturnType<typeof spawnChild>) => {
    if (proc !== child || childGone) return;
    childGone = true;
    for (const waiting of waitingOnChild.values()) answerStopped(waiting);
    waitingOnChild.clear();
    process.stderr.write(`${options.label}: its helper stopped; a new one starts on the next call\n`);
    if (stopping) detach();
  };
  function watchChild(proc: ReturnType<typeof spawnChild>) {
    proc.on("error", (error) => {
      process.stderr.write(`could not connect to ${options.label}: ${error.message}\n`);
      if (respawn) {
        childLost(proc);
        return;
      }
      process.exitCode = 1;
      watchdog?.stop();
      detach();
    });
    proc.on("close", (code, signal) => {
      if (respawn) {
        childLost(proc);
        return;
      }
      if (signal) process.stderr.write(`${options.label} connection ended with ${signal}\n`);
      // Let stdout and stderr drain before the bridge exits.
      process.exitCode = process.exitCode ?? code ?? 1;
      watchdog?.stop();
      detach();
    });
  }
  if (child) watchChild(child);

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      stopping = true;
      if (childGone) process.exit(0);
      child?.kill(signal);
    });
  }
}
