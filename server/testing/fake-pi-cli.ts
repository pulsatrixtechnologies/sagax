#!/usr/bin/env node
// Fake of the pi coding agent's `--mode rpc --no-session` stdio surface, for
// driver contract tests of server/drivers/pi.ts. Speaks pi's JSON-RPC-over-
// stdio protocol: answers get_available_models / new_session / switch_session
// / set_model / steer, and streams a scripted turn in response to `prompt`. Failure
// modes mirror how the real CLI misbehaves:
//
//   FAKE_PI_MODE   happy (default) | tooluse | mcpgateway | permission | interleave | question-select | question-input
//                  | mcp-call (#3286: connect the "agents" server of SAGAX_MCP_CONFIG
//                  as pi's own MCP client, call FAKE_PI_MCP_CALLS="tool,tool" in order
//                  with FAKE_PI_MCP_CALL_ARGS='{"tool":{...}}', each as a tool row, and
//                  reply "agents:<tool> -> <result>" per call)
//                  | turn-error | no-models | exit-early | compaction | compaction-recovery
//                  | compaction-recovery-upstream | prompt-reject | omp-chunk | stderr-flood
//                  | old-rpc (get_state is an unknown command and new_session carries
//                  no session file; with FAKE_PI_SESSIONS set it writes the session
//                  file for the folder at boot, as pi's session-manager does, so the
//                  driver can still learn which session this turn opened)
//                  | extension-load-error (pi cannot load the `-e` extension whose
//                  file name is FAKE_PI_BAD_EXTENSION and exits) | extension-load-error-always
//                  (pi cannot load an extension outside the kit and exits)
//   FAKE_PI_STDIN_FIRST with extension-load-error: pi answers the handshake, drops
//                  its stdin, and exits a moment later, so the driver's next write
//                  breaks (EPIPE) before the close arrives
//   FAKE_PI_MODELS comma-separated provider/model pairs (default "ollama-cloud/glm-5.2,openai/gpt-4o")
//   FAKE_PI_ERROR  the turn-error mode's errorMessage
//   FAKE_PI_SET_MODEL_REFUSE refuse every set_model
//   FAKE_PI_DUMP   path to append {argv, env} JSON, so a test can assert argv shape
//                  and env hygiene (no leaked secrets into the pi child).
//   FAKE_PI_SESSION_DELAY_MS answer new_session only after that many milliseconds, like a
//                  pi still starting when the next input arrives
//   FAKE_PI_STEER_REFUSE script an explicit success:false steer refusal
//   FAKE_PI_STEER_OUT_OF_ORDER hold the first steer's refusal until a second
//                  frame arrives, then answer refusal-for-first / success-for-second

import { appendFileSync, closeSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { probeSettingsWrite } from "./settings-probe.ts";
import { callMcp, scriptedCalls } from "./fake-mcp-stdio-client.ts";

const mode = process.env.FAKE_PI_MODE ?? "happy";
const modelPairs = (process.env.FAKE_PI_MODELS ?? "ollama-cloud/glm-5.2,openai/gpt-4o")
  .split(",")
  .filter(Boolean)
  .map((pair) => {
    const [provider, id] = pair.split("/");
    return { provider: provider ?? "x", id: id ?? "m", name: id ?? "m" };
  });

const argv = process.argv.slice(2);

// The driver probes `<cli> --version` for snapshot(); answer and exit clean.
if (argv.includes("--version") || argv.includes("-v")) {
  process.stdout.write("pi 0.84.2 (fake)\n");
  process.exit(0);
}

if (process.env.FAKE_PI_DUMP) {
  try {
    // When the driver mounts integrations it hands the MCP config through
    // SAGAX_MCP_CONFIG; read it here so a test can assert the mount contract
    // (servers, proxy wrap, credential hygiene) without racing the temp file
    // cleanup the driver runs at turn settle.
    let mcpConfig: unknown = null;
    if (process.env.SAGAX_MCP_CONFIG) {
      try {
        mcpConfig = JSON.parse(readFileSync(process.env.SAGAX_MCP_CONFIG, "utf8"));
      } catch {
        /* unreadable config dumps as null */
      }
    }
    appendFileSync(
      process.env.FAKE_PI_DUMP,
      JSON.stringify({
        argv,
        envConfigured: ["PATH", "HOME", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "XAI_API_KEY", "BOX_TOKEN", "EXAMPLE_API_KEY", "ANTHROPIC_OAUTH_TOKEN"].filter(
          (k) => process.env[k] !== undefined,
        ),
        mcpConfig,
      }) + "\n",
    );
  } catch {
    /* never let dumping break a run */
  }
}

// Explicit model refresh is a short-lived command, separate from RPC mode.
if (argv[0] === "update" && argv.includes("--models")) {
  process.exit(mode === "update-error" ? 1 : 0);
}

// exit-early: die before saying anything — a failed spawn surfaces as a
// runtime.error + failed turn, never a hang.
if (mode === "exit-early") {
  process.stderr.write("fake-pi: simulated startup failure\n");
  process.exit(1);
}
// #3063: pi parses every extension at startup and exits on the first that
// fails, as it did on an AppleDouble `._voice-guard.ts`.
if (mode === "extension-load-error-always") {
  process.stderr.write("Failed to load extension ParseError Unexpected character '\\u0000' /data/principals/p/piAgent-key/extensions/._voice-guard.ts\n");
  process.exit(1);
}
if (mode === "extension-load-error") {
  const bad = process.env.FAKE_PI_BAD_EXTENSION ?? "";
  const loaded = argv.filter((_, index) => argv[index - 1] === "-e");
  const failing = bad ? loaded.find((path) => path.replace(/\\/g, "/").endsWith(`/${bad}`)) : undefined;
  if (failing) {
    if (process.env.FAKE_PI_STDIN_FIRST) {
      // #3063: a dying pi drops its stdin before it exits
      await new Promise<void>((resolve) => {
        let buffered = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (chunk: string) => {
          buffered += chunk;
          const lines = buffered.split("\n");
          buffered = lines.pop() ?? "";
          for (const line of lines.filter(Boolean)) {
            const command = (JSON.parse(line) as { type?: string }).type ?? "";
            process.stdout.write(JSON.stringify({ type: "response", command, success: true, data: {} }) + "\n");
            // answered the session handshake: the driver writes next
            if (command === "new_session" || command === "switch_session") {
              // destroy alone keeps fd 0 open; closing it breaks the driver's pipe
              process.stdin.destroy();
              closeSync(0);
              resolve();
              return;
            }
          }
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    process.stderr.write(`Failed to load extension SyntaxError Unexpected token ${failing}\n`);
    process.exit(1);
  }
}
if (mode === "stderr-flood") {
  // Exceed a pipe's capacity before answering any RPC. A driver that does
  // not drain stderr cannot reach the normal happy response below.
  await new Promise<void>((resolve) => process.stderr.write("diagnostic line\n".repeat(32_768), () => resolve()));
}

const send = (obj: any) => process.stdout.write(JSON.stringify(obj) + "\n");
// omp-chunk: omp's RPC v2 transport. The runtime announces protocol v1 with a
// 1 MiB frame cap; a response larger than that is replaced by an overflow stub
// unless the client negotiated protocol 2 first, and v2 responses arrive as
// `rpc_chunk` frames the client must reassemble before parsing.
const ompChunkMode = mode === "omp-chunk";
let negotiatedV2 = false;
let chunkSeq = 0;
const sendChunked = (frame: any) => {
  const bytes = Buffer.from(JSON.stringify(frame), "utf8");
  const size = Math.ceil(bytes.length / 3);
  const count = Math.max(2, Math.ceil(bytes.length / size));
  const chunkId = `rpc-${++chunkSeq}`;
  for (let index = 0; index < count; index++) {
    send({
      type: "rpc_chunk",
      chunkId,
      index,
      count,
      byteLength: bytes.length,
      data: bytes.subarray(index * size, (index + 1) * size).toString("base64"),
    });
  }
};
if (ompChunkMode) {
  send({ type: "ready", protocolVersion: 1, supportedProtocolVersions: [1, 2], maxFrameBytes: 1048576, maxReassembledFrameBytes: 67108864 });
}
let sessionCounter = 0;
/** The MCP configuration as it reads now (a warm rewrites it). */
const readConfig = (): { warmOnly?: unknown } | null => {
  try { return process.env.SAGAX_MCP_CONFIG ? JSON.parse(readFileSync(process.env.SAGAX_MCP_CONFIG, "utf8")) : null; } catch { return null; }
};
let currentSessionFile: string | null = null;
/** A persisted pi (no --no-session) names its session file at boot and writes
 * it on the first user message. --no-session and old-rpc name nothing. */
const persistedSession = !argv.includes("--no-session") && mode !== "old-rpc";
let persistedSessionId: string | null = null;
function sessionFolderName(cwd: string): string {
  return `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}
function namePersistedSession(): void {
  if (!persistedSession || currentSessionFile || !process.env.FAKE_PI_SESSIONS) return;
  persistedSessionId = `s-${process.pid}-${sessionCounter + 1}`;
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  currentSessionFile = join(process.env.FAKE_PI_SESSIONS, sessionFolderName(process.cwd()), `${timestamp}_${persistedSessionId}.jsonl`);
}
namePersistedSession();
// old-rpc: like pi's session-manager, the session opens at boot and its file
// is written for the folder right away; get_state is the only command that
// would name it, and an older surface does not know it.
if (mode === "old-rpc" && process.env.FAKE_PI_SESSIONS) {
  try {
    const dir = join(process.env.FAKE_PI_SESSIONS, sessionFolderName(process.cwd()));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const id = `old-session-${process.pid}-${Date.now()}`;
    const timestamp = new Date().toISOString();
    writeFileSync(join(dir, `${timestamp.replace(/[:.]/g, "-")}_${id}.jsonl`),
      JSON.stringify({ type: "session", version: 3, id, timestamp, cwd: process.cwd() }) + "\n", { mode: 0o600 });
  } catch {
    /* never let writing a session file break a run */
  }
}
/** User messages already in the session file, then this prompt. The file is
 * created here, not at boot: until a user message exists, pi has only the
 * path from get_state. */
function rememberUserPrompt(message: string): Array<{ role: string; content: string }> {
  const prior: Array<{ role: string; content: string }> = [];
  if (currentSessionFile && existsSync(currentSessionFile)) {
    for (const line of readFileSync(currentSessionFile, "utf8").split("\n")) {
      if (!line) continue;
      try {
        const row = JSON.parse(line) as { type?: string; message?: { role?: string; content?: unknown } };
        if (row.type === "message" && typeof row.message?.content === "string") prior.push({ role: String(row.message.role), content: row.message.content });
      } catch { /* a torn line is not a message */ }
    }
  }
  if (persistedSession && currentSessionFile) {
    try {
      if (!existsSync(currentSessionFile)) {
        mkdirSync(dirname(currentSessionFile), { recursive: true });
        writeFileSync(currentSessionFile, JSON.stringify({ type: "session", version: 3, id: persistedSessionId, timestamp: new Date().toISOString(), cwd: process.cwd() }) + "\n", { mode: 0o600 });
      }
      appendFileSync(currentSessionFile, JSON.stringify({ type: "message", message: { role: "user", content: message } }) + "\n");
    } catch { /* the prompt dump still records what this turn sent */ }
  }
  return [...prior, { role: "user", content: message }];
}
// FAKE_PI_STEER_OUT_OF_ORDER parks the first steer frame until a second one
// arrives, so a test can force both waiters to exist before any response.
const heldSteerFrames: any[] = [];

// A faithful happy turn: a couple of text deltas then a terminal turn_end.
const streamTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_start", contentIndex: 0 } });
  for (const delta of ["Hello", " from", " pi"]) {
    send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta } });
  }
  send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 12, output: 3 } }, usage: { input: 12, output: 3 } });
  send({ type: "agent_end" });
};

// omp-chunk: the happy turn with every stream frame arriving as an
// `rpc_chunk` sequence, the way a v2 runtime chunks any frame over 1 MiB.
// Without the protocol-2 negotiation the v1 transport cannot frame them
// and replaces each one with the bounded `rpc_frame_error` stub, so a
// client that never negotiated sees neither turn_end nor agent_end. The
// process exits shortly after so such a client fails fast instead of
// hanging on a run that never completes.
const streamChunkedTurn = () => {
  for (const frame of [
    { type: "agent_start" },
    { type: "turn_start" },
    { type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_start", contentIndex: 0 } },
    { type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "Hello" } },
    { type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: " from" } },
    { type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: " pi" } },
    { type: "turn_end", message: { stopReason: "end_turn", usage: { input: 12, output: 3 } }, usage: { input: 12, output: 3 } },
    { type: "agent_end" },
  ]) {
    if (negotiatedV2) sendChunked(frame);
    else send({ type: "rpc_frame_error", originalType: frame.type, error: "RPC frame exceeded the transport limit" });
  }
  setTimeout(() => process.exit(0), 50);
};

const streamErrorTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({
    type: "turn_end",
    message: {
      stopReason: "error",
      errorMessage: process.env.FAKE_PI_ERROR ?? "Invalid schema for function 'computer_browser_prepare'",
      usage: { input: 0, output: 0 },
    },
    usage: { input: 0, output: 0 },
  });
  send({ type: "agent_end" });
};

// compaction: a happy turn whose context crosses the auto-compaction
// threshold mid-run - compaction_start/end fire after the prompt ack and
// before turn_end, the exact moment a receipt-based prompt split must
// notice its delivery being summarized away.
const streamCompactionTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "compaction_start", reason: "threshold" });
  send({ type: "compaction_end", reason: "threshold", result: undefined, aborted: false, willRetry: false });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "compacted" } });
  send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 12, output: 3 } }, usage: { input: 12, output: 3 } });
  send({ type: "agent_end" });
};

// compaction-recovery: post-run overflow recovery — the run "ends"
// (turn_end + a non-terminal agent_end), then compaction summarises the
// session and the run resumes for one more turn before the terminal
// agent_end. The second half is delayed so it lands after the first
// agent_end, exactly the sequence a driver must not treat as finished at
// turn_end: killing the child there would silence the late compaction
// events that invalidate the prompt-split receipt.
const streamCompactionRecoveryTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "recovered" } });
  send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 12, output: 3 } }, usage: { input: 12, output: 3 } });
  send({ type: "agent_end", isTerminal: false });
  setTimeout(() => {
    send({ type: "compaction_start", reason: "overflow" });
    send({ type: "compaction_end", reason: "overflow", result: undefined, aborted: false, willRetry: false });
    send({ type: "agent_start" });
    send({ type: "turn_start" });
    send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "ok" } });
    send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 4, output: 1 } }, usage: { input: 4, output: 1 } });
    send({ type: "agent_end", isTerminal: true });
  }, 30);
};

// compaction-recovery-upstream: the same post-run overflow recovery in
// upstream pi's dialect — agent_end frames carry willRetry instead of
// isTerminal, and the run closes with agent_settled after the final
// agent_end.
const streamCompactionRecoveryUpstreamTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "recovered" } });
  send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 12, output: 3 } }, usage: { input: 12, output: 3 } });
  send({ type: "agent_end", willRetry: true });
  setTimeout(() => {
    send({ type: "compaction_start", reason: "overflow" });
    send({ type: "compaction_end", reason: "overflow", result: undefined, aborted: false, willRetry: true });
    send({ type: "agent_start" });
    send({ type: "turn_start" });
    send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "ok" } });
    send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 4, output: 1 } }, usage: { input: 4, output: 1 } });
    send({ type: "agent_end", willRetry: false });
    send({ type: "agent_settled" });
  }, 30);
};

// mcpgateway: pi-mcp-adapter's single `mcp` tool, as pi reports it: a call
// to a server's tool (one failed) and a status check without a tool.
const streamGatewayTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "tool_execution_start", toolCallId: "g1", toolName: "mcp", args: { server: "pulsatrix-psa", tool: "cw_psa_query", args: { resource: "service.tickets", id: "296221" } } });
  send({ type: "tool_execution_end", toolCallId: "g1", toolName: "mcp", isError: false, result: { content: [{ type: "text", text: "{}" }] } });
  send({ type: "tool_execution_start", toolCallId: "g2", toolName: "mcp", args: { tool: "pulsatrix-psa_api_search", args: "{\"query\": \"schedule today\"}" } });
  send({ type: "tool_execution_end", toolCallId: "g2", toolName: "mcp", isError: true, result: { content: [{ type: "text", text: "Error" }] } });
  send({ type: "tool_execution_start", toolCallId: "g3", toolName: "mcp", args: { server: "pulsatrix-psa" } });
  send({ type: "tool_execution_end", toolCallId: "g3", toolName: "mcp", isError: false });
  send({ type: "turn_end", message: { stopReason: "toolUse", usage: { input: 5, output: 1 } }, usage: { input: 5, output: 1 } });
  send({ type: "turn_start" });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "done" } });
  send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 12, output: 2 } }, usage: { input: 12, output: 2 } });
  send({ type: "agent_end" });
};

const streamMcpCallTurn = async () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  const config = readConfig() as { mcpServers?: Record<string, { command?: string; args?: string[]; env?: Record<string, string> }> } | null;
  const agents = config?.mcpServers?.agents;
  const calls = scriptedCalls("FAKE_PI");
  const lines: string[] = [];
  if (!agents?.command) {
    lines.push(...calls.map((call) => `agents:${call.name} -> error not mounted`));
  } else {
    for (const [index, call] of calls.entries()) {
      const id = `mcp_${index}`;
      send({ type: "tool_execution_start", toolCallId: id, toolName: `agents_${call.name}`, args: call.args });
      const [result = ""] = await callMcp({ command: agents.command, args: agents.args, env: agents.env }, [call]);
      const failed = result.startsWith("error ");
      send({ type: "tool_execution_end", toolCallId: id, toolName: `agents_${call.name}`, isError: failed, result: { content: [{ type: "text", text: result }] } });
      lines.push(`agents:${call.name} -> ${result}`);
    }
  }
  send({ type: "turn_end", message: { stopReason: "toolUse", usage: { input: 5, output: 1 } }, usage: { input: 5, output: 1 } });
  send({ type: "turn_start" });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: lines.join("\n") } });
  send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 12, output: 2 } }, usage: { input: 12, output: 2 } });
  send({ type: "agent_end" });
};

// tooluse: one tool turn (stopReason toolUse, pi auto-continues) then a text
// turn — exactly the sequence that broke the settle-on-toolUse bug.
const streamToolTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "tool_execution_start", toolCallId: "call_1", toolName: "bash", args: { command: "echo hi", password: "pi-input-secret" } });
  send({ type: "tool_execution_end", toolCallId: "call_1", toolName: "bash", isError: false, result: { content: [{ type: "text", text: "hi" }], api_key: "pi-output-secret" } });
  send({ type: "turn_end", message: { stopReason: "toolUse", usage: { input: 5, output: 1 } }, usage: { input: 5, output: 1 } });
  // pi auto-continues within the same prompt to synthesize the reply
  send({ type: "turn_start" });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "done" } });
  send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 12, output: 2 } }, usage: { input: 12, output: 2 } });
  send({ type: "agent_end" });
};

// permission: open a select ask, hold the turn until extension_ui_response
// arrives, then stream the reply.
const streamPermissionTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "extension_ui_request", id: "ask-1", method: "select", title: "Run bash: echo hi?", options: ["Allow once", "Deny"] });
  // wait for the answer before finishing
};

// question-select: a select ask that is genuinely a question — named
// options the driver must surface as choices + a structured question.
const streamQuestionSelectTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "extension_ui_request", id: "ask-select", method: "select", title: "Which color?",
    options: process.env.FAKE_PI_QUESTION_OPTIONS ? JSON.parse(process.env.FAKE_PI_QUESTION_OPTIONS) : ["Blue", "Green"] });
  // wait for the answer before finishing
};

// question-input: a free-text ask — no options, the typed answer returns
// verbatim.
const streamQuestionInputTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "extension_ui_request", id: "ask-input", method: "input", title: "Which city?" });
  // wait for the answer before finishing
};

/** Scripted text → tool → text → tool → text turn for order-contract tests. */
const streamInterleaveTurn = () => {
  send({ type: "agent_start" });
  send({ type: "turn_start" });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "before one" } });
  send({ type: "tool_execution_start", toolCallId: "call_1", toolName: "bash", args: { command: "echo one" } });
  send({ type: "tool_execution_end", toolCallId: "call_1", toolName: "bash", isError: false });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "before two" } });
  send({ type: "tool_execution_start", toolCallId: "call_2", toolName: "bash", args: { command: "echo two" } });
  send({ type: "tool_execution_end", toolCallId: "call_2", toolName: "bash", isError: false });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "after" } });
  send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 12, output: 3 } }, usage: { input: 12, output: 3 } });
  send({ type: "agent_end" });
};

const finishPermissionTurn = () => {
  send({ type: "tool_execution_start", toolCallId: "call_1", toolName: "bash", args: { command: "echo hi" } });
  send({ type: "tool_execution_end", toolCallId: "call_1", toolName: "bash", isError: false });
  send({ type: "message_update", usage: { input: 0, output: 0 }, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "ok" } });
  send({ type: "turn_end", message: { stopReason: "end_turn", usage: { input: 8, output: 1 } }, usage: { input: 8, output: 1 } });
  send({ type: "agent_end" });
};

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\n")) !== -1) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    let cmd;
    try {
      cmd = JSON.parse(line);
    } catch {
      continue;
    }
    handle(cmd);
  }
});
process.stdin.on("end", () => process.exit(0));

function handle(cmd: any) {
  switch (cmd.type) {
    case "negotiate_protocol":
      // Vanilla pi 1.0.2 answers the unknown command with an explicit
      // refusal and keeps working; only omp-chunk negotiates v2.
      if (!ompChunkMode) {
        send({ id: cmd.id, type: "response", command: "negotiate_protocol", success: false, error: "Unknown command: negotiate_protocol" });
        return;
      }
      if (cmd.protocolVersion === 2) {
        negotiatedV2 = true;
        send({ type: "response", command: "negotiate_protocol", success: true, data: { protocolVersion: 2 } });
      } else {
        send({ type: "response", command: "negotiate_protocol", success: false, error: "fake pi: only protocol version 2 is supported" });
      }
      return;
    case "get_available_models": {
      const response = {
        type: "response",
        command: "get_available_models",
        success: true,
        data: { models: mode === "no-models" ? [] : modelPairs },
      };
      if (ompChunkMode && !negotiatedV2) {
        // The un-negotiated v1 transport cannot frame this response and
        // replaces it with the bounded overflow stub.
        send({ type: "response", command: "get_available_models", success: false, error: "RPC response exceeded the transport limit" });
        return;
      }
      if (ompChunkMode) sendChunked(response);
      else send(response);
      return;
    }
    case "new_session":
      if (mode === "session-error") {
        send({ type: "response", command: "new_session", success: false, error: "fake pi: session unavailable" });
        return;
      }
      sessionCounter += 1;
      currentSessionFile = `/fake/pi-session-${sessionCounter}.json`;
      if (mode === "old-rpc") {
        // An older pi (RPC surface before get_state): the response carries no
        // session file; the file written at boot is the only trace.
        send({ type: "response", command: "new_session", success: true, data: { sessionId: `s-${sessionCounter}` } });
        return;
      }
      {
        const response = { type: "response", command: "new_session", success: true, data: { sessionId: `s-${sessionCounter}`, sessionFile: currentSessionFile } };
        const delayMs = Number(process.env.FAKE_PI_SESSION_DELAY_MS ?? 0);
        if (delayMs > 0) setTimeout(() => send(response), delayMs);
        else send(response);
      }
      return;
    case "get_state": {
      if (mode === "old-rpc") {
        // get_state is an unknown command, refused like every other command
        // this mode does not know. No session file is invented in its place.
        send({ type: "response", command: "get_state", success: false, error: "Unknown command: get_state" });
        return;
      }
      namePersistedSession();
      const named = persistedSession ? currentSessionFile : null;
      if (process.env.FAKE_PI_DUMP) {
        try {
          appendFileSync(process.env.FAKE_PI_DUMP, JSON.stringify({ getState: { sessionFile: named, fileExisted: Boolean(named && existsSync(named)) } }) + "\n");
        } catch { /* never let dumping break a run */ }
      }
      // The path is named before the file exists. --no-session has no file.
      send({ type: "response", command: "get_state", success: true, data: { sessionFile: named, sessionId: persistedSession ? persistedSessionId : undefined } });
      return;
    }
    case "switch_session":
      if (mode === "session-error") {
        send({ type: "response", command: "switch_session", success: false, error: "fake pi: session unavailable" });
        return;
      }
      currentSessionFile = cmd.sessionPath ?? currentSessionFile;
      send({ type: "response", command: "switch_session", success: true, data: { sessionId: "s-resumed", sessionFile: currentSessionFile } });
      return;
    case "set_model": {
      if (process.env.FAKE_PI_DUMP) {
        try {
          appendFileSync(process.env.FAKE_PI_DUMP, JSON.stringify({ setModel: { provider: cmd.provider, modelId: cmd.modelId } }) + "\n");
        } catch {
          /* never let dumping break a run */
        }
      }
      // FAKE_PI_SET_MODEL_REFUSE: like pi when models.json does not list the provider
      if (process.env.FAKE_PI_SET_MODEL_REFUSE) {
        send({ type: "response", command: "set_model", success: false, error: `Model not found: ${cmd.provider}/${cmd.modelId}` });
        return;
      }
      send({ type: "response", command: "set_model", success: true, data: { id: cmd.modelId, provider: cmd.provider } });
      return;
    }
    case "set_thinking_level":
      // record the level so a test can assert what the driver pinned
      if (process.env.FAKE_PI_DUMP) {
        try {
          appendFileSync(process.env.FAKE_PI_DUMP, JSON.stringify({ thinkingLevel: cmd.level }) + "\n");
        } catch {
          /* never let dumping break a run */
        }
      }
      send({ type: "response", command: "set_thinking_level", success: true });
      return;
    case "prompt":
      probeSettingsWrite();
      if (mode === "prompt-reject") {
        // mirrors pi rejecting a prompt submitted while a compaction runs
        send({ type: "response", command: "prompt", success: false, error: "fake pi: compaction in progress" });
        return;
      }
      const modelMessages = rememberUserPrompt(typeof cmd.message === "string" ? cmd.message : "");
      if (process.env.FAKE_PI_DUMP) {
        try {
          appendFileSync(
            process.env.FAKE_PI_DUMP,
            JSON.stringify({ prompt: { message: cmd.message, ...(Array.isArray(cmd.images) ? { images: cmd.images } : {}) }, session: currentSessionFile, modelMessages, warmOnly: readConfig()?.warmOnly === true }) + "\n",
          );
        } catch {
          /* never let dumping break a run */
        }
      }
      // acknowledge acceptance; the completion comes via events
      send({ type: "response", command: "prompt", success: true });
      if (mode === "tooluse") streamToolTurn();
      else if (mode === "mcpgateway") streamGatewayTurn();
      else if (mode === "mcp-call") void streamMcpCallTurn();
      else if (mode === "permission") streamPermissionTurn();
      else if (mode === "question-select") streamQuestionSelectTurn();
      else if (mode === "question-input") streamQuestionInputTurn();
      else if (mode === "interleave") streamInterleaveTurn();
      else if (mode === "turn-error") streamErrorTurn();
      else if (mode === "compaction") streamCompactionTurn();
      else if (mode === "compaction-recovery") streamCompactionRecoveryTurn();
      else if (mode === "compaction-recovery-upstream") streamCompactionRecoveryUpstreamTurn();
      else if (mode === "omp-chunk") streamChunkedTurn();
      else streamTurn();
      return;
    case "steer": {
      // Mid-turn input frame: ack like the real runtime (success only after
      // session.steer accepted it), echoing the frame's correlation id the
      // way the real RPC runtime does. FAKE_PI_STEER_REFUSE scripts an
      // explicit success:false refusal so the driver's tri-state mapping is
      // testable.
      if (process.env.FAKE_PI_DUMP) {
        try {
          appendFileSync(process.env.FAKE_PI_DUMP, JSON.stringify({ steer: { id: cmd.id, message: cmd.message } }) + "\n");
        } catch {
          /* never let dumping break a run */
        }
      }
      const steerAck = (frame: any, success: boolean) =>
        send({
          type: "response",
          command: "steer",
          ...(frame.id !== undefined ? { id: frame.id } : {}),
          ...(success ? { success: true } : { success: false, error: "fake pi: nothing to steer" }),
        });
      if (process.env.FAKE_PI_STEER_OUT_OF_ORDER) {
        if (heldSteerFrames.length === 0) {
          heldSteerFrames.push(cmd);
          return;
        }
        // Both frames are now in flight: answer the FIRST with an explicit
        // refusal and the SECOND with success, in that order, so a driver
        // that keys waiters by command name alone hands the refusal to the
        // wrong caller.
        steerAck(heldSteerFrames[0], false);
        steerAck(cmd, true);
        heldSteerFrames.length = 0;
        return;
      }
      steerAck(cmd, !process.env.FAKE_PI_STEER_REFUSE);
      return;
    }
    case "extension_ui_response":
      if (process.env.FAKE_PI_DUMP) {
        try {
          appendFileSync(process.env.FAKE_PI_DUMP, JSON.stringify({ uiResponse: cmd }) + "\n");
        } catch {
          /* never let dumping break a run */
        }
      }
      if (cmd.id === "ask-1") finishPermissionTurn();
      else if (cmd.id === "ask-select" || cmd.id === "ask-input") finishPermissionTurn();
      return;
    case "abort":
      send({ type: "turn_end", message: { stopReason: "cancelled", usage: { input: 0, output: 0 } }, usage: { input: 0, output: 0 } });
      return;
    default:
      return;
  }
}
