#!/usr/bin/env node
// Fake of the codex CLI's `app-server` JSON-RPC surface, for driver
// tests. Speaks newline-delimited JSON-RPC on stdio: answers the
// initialize/thread/turn handshake, then plays a scripted turn. Like the
// real app-server, it never exits on its own — the driver kills it.
//
//   FAKE_CODEX_MODE   happy (default) | approval | resume | stream | windows-command |
//                     review-text | review-tool |
//                     mcp-elicitation | mcp-app-approval | mcp-form | permissions-approval | question |
//                     multi-question | mixed-question | empty-question | malformed-question | config-profile |
//                     config-profile-unsupported | config-read-error | image |
//                     logged-in-stdout | logged-out | unauthorized | late-request |
//                     retry-then-complete | signin-refused | auth-recovery | mcp-401 | legacy-error |
//                     key-401 | recovered-403 | recovered-401 | recovering-403 | usage-limit | async-question |
//                     context-full (one shell step, then contextWindowExceeded; a prompt that
//                     already carries Sagax's fresh-session note answers normally unless
//                     FAKE_CODEX_CONTEXT_FULL_AGAIN=1)
//   A turn/start whose text carries [fake:context-full] behaves like context-full mode.
//   FAKE_CODEX_CONNECTOR_REPLAY  the folder of the 0.166.0 captures (fixtures/connectors/, issue #3343):
//                              mcpServerStatus/list answers codex-mcp-server-status.json (the ChatGPT apps
//                              as one server, codex_apps); mcpServer/tool/call answers the captured result for
//                              the captured call, a marker result for any other listed tool, and an error result
//                              for a tool the server does not list. Neither starts a turn or asks the client.
//   FAKE_CODEX_METHOD_LOG      append {pid, method} for every method the client sends (the Codex connector host
//                              test counts turn/start: zero, issue #3353)
//   FAKE_CODEX_CONNECTOR_ASK   "1": before it answers mcpServer/tool/call, ask the client the MCP tool approval
//                              of that call (an mcpServer/elicitation/request) and record the answer in the dump
//   FAKE_CODEX_MISSING_BEARER  the first N launches fail their turn as codex-cli 0.160.1 holding no login does
//                              (count in FAKE_CODEX_STATE)
//   FAKE_CODEX_LAUNCH_CRASHES  die at turn/start (before ack) with transient stderr,
//                               exit 1, for the first N launches (launch count kept in
//                               FAKE_CODEX_STATE)
//   FAKE_CODEX_LAUNCH_KILLS    like LAUNCH_CRASHES but die by SIGKILL (signal exit;
//                               POSIX-shaped — win32 reports exit 1, signal null), for
//                               the first N launches (launch count in FAKE_CODEX_STATE)
//   FAKE_CODEX_LAUNCH_SILENT   die at turn/start (before ack) with exit 1 and no stderr
//                               at all, for the first N launches (launch count in
//                               FAKE_CODEX_STATE)
//   FAKE_CODEX_ACK_CRASH       gate file path: hold the post-ack crash until the
//                              test confirms the driver parsed the ack
//   FAKE_CODEX_EXIT_MID_TURN   gate file path: hold the ack/delta stdout until the
//                              test confirms the stale websocket-426 stderr was read
//   FAKE_CODEX_EXIT_MID_TURN_KILL  gate file path: hold the SIGKILL until the test
//                              confirms the reasoning delta was parsed
//   FAKE_CODEX_ASK_HOLD        question modes: record the ask reply and hold the turn open, for
//                              timeout tests that advance the clock
//   FAKE_CODEX_ASYNC_QUESTIONS  async-question mode: JSON replacing the message's `questions`
//   FAKE_CODEX_ASYNC_QUESTION_GATE  async-question mode: the turn keeps running until this file exists (default 300 ms)
//   FAKE_CODEX_ACTION_LOG  early-tool-timeout/error: append an action before turn/start times out or fails
//   FAKE_CODEX_DUMP   path to write {pid, argv, env, calls, decision} as JSON
//   FAKE_CODEX_IGNORE_FEATURES  "1": config/read reports no `-c features.*` override
//                     (a Codex that did not take them)
//   FAKE_CODEX_SHELL_ENVIRONMENT_POLICY  JSON the config/read shell_environment_policy
//                     reports. Like codex-cli 0.160, every field is present and null
//                     unless set (an object fills in its fields, `filters` table
//                     included); a non-object (null, false, []) is reported as-is.
//   FAKE_CODEX_APPROVAL_REQUEST JSON {method, params} override in approval mode
//   FAKE_CODEX_RUN_COMMANDS JSON array of commands: in approval mode, each is asked for in turn, as an item of its own,
//                     and really runs, with sh in this process's folder, when it is approved
//   FAKE_CODEX_ACCOUNT_EMAIL  synthetic ChatGPT identity (default ada@example.test)
//   FAKE_CODEX_ACCOUNT_MODE   chatgpt (default) | api-key | none | unsupported | error | hang
//   FAKE_CODEX_RESUME_ERROR   JSON-RPC error object to reject thread/resume
//   FAKE_CODEX_START_ERROR    JSON-RPC error object to reject thread/start
//   FAKE_CODEX_UPDATED_FILE   while this file exists, the CLI was updated in place: --version answers
//                             codex-cli 0.162.1 and model/list also offers gpt-6.1-sol
//   FAKE_CODEX_ARCHIVED  "1": thread/resume says the session is archived until thread/unarchive;
//                        "unarchive-fails": unarchive is refused too
//   FAKE_CODEX_STARTUP_DELAY_MS  hold the initialize reply this long, like a loaded host
//   FAKE_CODEX_STARTUP_LOG  append {pid, at, event: "initialize" | "turn/start"} per launch
//   FAKE_CODEX_RESTORED_USAGE report 100/50/10 tokens already used before turn/start, as a resumed thread can
//   FAKE_CODEX_STEER_ERROR  JSON-RPC error object to reject turn/steer (queue fallback)
//   FAKE_CODEX_STEER_ERROR_FILE  gate file path: reject turn/steer only while the file exists
//   FAKE_CODEX_STEER_HANG  accept turn/steer and never answer (delivery happened, the
//                          reply is lost — the driver must report indeterminate)
//   FAKE_CODEX_INTERRUPT_SILENT  ignore turn/interrupt entirely (wedged server; driver must escalate)
//   FAKE_CODEX_INTERRUPT_GRACE_MS  driver-side grace before escalating an interrupt (tests)
//   FAKE_CODEX_ROOM_PLAN  plan path: each turn runs the scripted room agent
//                         (room-handoff-agent.ts) against the mounted agents
//                         MCP server and replies with its text
//   FAKE_CODEX_MCP_ROWS  "1", with FAKE_CODEX_ROOM_PLAN: stream each scripted
//                         agents call as an mcpToolCall item (started, completed)
//   FAKE_CODEX_COMPLETE_BEFORE_ACK  with FAKE_CODEX_ROOM_PLAN: stream the whole
//                         turn, completion included, before acknowledging turn/start
//   FAKE_CODEX_TEXT_*  `codex exec` (the background one-shot, server/drivers/codex-background-text.ts):
//     FAKE_CODEX_TEXT_ROUTES  JSON file {"marker": "reply"}, re-read each run; the first
//                             marker the stdin prompt contains picks the reply
//     FAKE_CODEX_TEXT_REPLY   the reply when no route matches (default "fake background answer")
//     FAKE_CODEX_TEXT_LOG     append {argv, cwd, prompt, env} per call, one JSON object per line
//     FAKE_CODEX_TEXT_MODE    ok (default) | fail (turn.failed) | exit (exit 1, stderr only) |
//                             hang (never answer) | tool (a command_execution item first) |
//                             noisy (a non-JSON line, a non-fatal error item, reasoning)
//     FAKE_CODEX_TEXT_BLOCK   comma-separated models answered with the 403 OpenAI sends a region it does not serve
//   FAKE_CODEX_CATALOG_FAILURES  the first N model/list requests with no cursor answer the error a
//                              Codex that is still starting sends (count in FAKE_CODEX_STATE)
//   FAKE_CODEX_LUNA   "1": model/list also offers gpt-6-luna (the background calls' model)
//   FAKE_CODEX_MCP_START  "1": on thread/start, start every `-c mcp_servers.*` mount
//                         the way codex-cli 0.160.1 does (a command with only PATH,
//                         HOME, its env_vars and its env table; a url with its
//                         bearer/header variables), send Codex's own initialize
//                         (FAKE_CODEX_MCP_HANDSHAKE JSON overrides it), list the
//                         tools, and dump each result as mcpStartup[name]:
//                         {status: "ready", tools} | {status: "failed", error}
//   FAKE_CODEX_MCP_CALLS  JSON array of {server, tool, arguments, when}: a turn whose text holds
//                         `when` (or every turn, without it) starts the `-c mcp_servers.<server>`
//                         command mount as Codex does (above), lists its tools and calls the tool,
//                         in order; the reply carries mcp:<tool>:ok|error (mcp:absent: not mounted)
//                         and the dump records this turn's mcpCalls [{server, tool, listed, ok, text}]
//   FAKE_CODEX_MCP_READY_MS  each `-c mcp_servers.*` mount is reported starting after the thread/start or
//                         thread/resume reply and ready at once, as codex-cli 0.166.0 does; with this, ready only this many ms
//                         later, and the dump records mcpReadyAtTurnStart
//   FAKE_CODEX_USER_AGENT  initialize reply's userAgent (default codex_cli_rs/0.166.0)
//
// Keep this file dependency-free — it runs as a bare `node` subprocess.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";


const mode = process.env.FAKE_CODEX_MODE ?? "happy";

// Follow the spawning server down, including on Windows where ppid does
// not change after parent exit. Inline: fakes must stay self-contained.
{
  const spawner = process.ppid;
  const orphanWatch = setInterval(() => {
    if (process.ppid !== spawner) process.exit(0);
    try { process.kill(spawner, 0); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") process.exit(0);
    }
  }, 500);
  orphanWatch.unref();
}

// stdout and stderr are separate pipes: the writer cannot order them for
// the reader, and a fixed sleep only pretends to. These knobs synchronize
// on the test instead — it watches the driver consume the earlier stream
// and creates the gate file at that moment; the fake holds the scripted
// write until the gate appears (a later event-loop turn at the earliest,
// so the ordering is real, not a timing guess). Resolves after a long
// timeout so a broken gate still surfaces as a failing test, not a hang.
const waitForGate = (path: string | undefined, timeoutMs = 15_000): Promise<void> =>
  new Promise((resolve) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if ((path !== undefined && existsSync(path)) || Date.now() - startedAt > timeoutMs) {
        clearInterval(timer);
        resolve();
      }
    }, 2);
  });

const updated = Boolean(process.env.FAKE_CODEX_UPDATED_FILE && existsSync(process.env.FAKE_CODEX_UPDATED_FILE));
const tiers = process.env.FAKE_CODEX_TIERS === "1";
const ultrafastTier = process.env.FAKE_CODEX_ULTRAFAST === "1";
const FAST_TIERS = [
  { id: "priority", name: "Fast", description: "Fastest inference with increased plan usage" },
  ...(ultrafastTier
    ? [
        { id: "flex", name: "Flex", description: "Non-fast tier should not be emitted." },
        { id: "bad tier", name: "Fast", description: "Invalid tier id should be ignored." },
        { id: "blank", name: "   ", description: "Whitespace-only tier name should be ignored." },
        { id: "ultrafast", name: "Ultrafast", description: "The fastest available responses for latency-sensitive work." },
        { id: "ultrafast", name: "Ultrafast", description: "Duplicate entry to verify deduplication." },
      ]
    : []),
];

if (process.argv[2] === "--version") {
  process.stdout.write(`${updated ? "codex-cli 0.162.1" : process.env.FAKE_CODEX_VERSION ?? "codex-cli 0.147.0"}\n`);
  process.exit(0);
}
if (process.argv[2] === "logout") {
  if (process.env.FAKE_CODEX_SIGNOUT_FILE) writeFileSync(process.env.FAKE_CODEX_SIGNOUT_FILE, "1");
  process.exit(0);
}
if (process.argv[2] === "login" && process.argv[3] === "status") {
  if (mode === "logged-out" || (process.env.FAKE_CODEX_SIGNOUT_FILE && existsSync(process.env.FAKE_CODEX_SIGNOUT_FILE))) {
    process.stderr.write("Not logged in\n");
    process.exit(1);
  }
  // Codex 0.147.0 reports a successful login on stderr; retain a mode for
  // older versions that wrote the same status on stdout.
  const statusStream = mode === "logged-in-stdout" ? process.stdout : process.stderr;
  statusStream.write(mode === "api-key-configured"
    ? "API key configured - sk-fixture\n"
    : "Logged in using ChatGPT\n");
  process.exit(0);
}
if (process.argv[2] === "exec") {
  // `codex exec --json … -`: the prompt arrives on stdin, the answer as
  // exec's JSONL events (codex-cli 0.160.1), then the process exits.
  const prompt = await new Promise<string>((resolve) => {
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { input += chunk; });
    process.stdin.on("end", () => resolve(input));
  });
  const textMode = process.env.FAKE_CODEX_TEXT_MODE ?? "ok";
  const execArgv = process.argv.slice(2);
  const modelAt = execArgv.indexOf("--model");
  const model = modelAt >= 0 ? execArgv[modelAt + 1] ?? "" : "";
  if (process.env.FAKE_CODEX_TEXT_LOG) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(?:HOME|CODEX_HOME|OPENAI_API_KEY|SAGAX_.*)$/.test(key)));
    appendFileSync(process.env.FAKE_CODEX_TEXT_LOG, `${JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), prompt, env })}\n`);
  }
  const event = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);
  if (textMode === "hang") {
    // a repeating timer keeps the loop alive without settling the
    // top-level await, which Node would otherwise treat as fatal
    await new Promise(() => setInterval(() => {}, 1 << 30));
  }
  if (textMode === "exit") {
    process.stderr.write("Error: stream disconnected before completion\n");
    process.exit(1);
  }
  event({ type: "thread.started", thread_id: "fake-exec-thread" });
  event({ type: "turn.started" });
  if (process.env.FAKE_CODEX_TEXT_BLOCK?.split(",").includes(model)) {
    // OpenAI's refusal of a region it does not serve, as codex-cli reports the status line.
    const message = 'unexpected status 403 Forbidden: {"error":{"code":"unsupported_country_region_territory",'
      + '"message":"Country, region, or territory not supported","param":null,"type":"request_forbidden"}}';
    event({ type: "error", message });
    event({ type: "turn.failed", error: { message } });
    process.exit(1);
  }
  if (textMode === "fail") {
    event({ type: "error", message: "unexpected status 401 Unauthorized" });
    event({ type: "turn.failed", error: { message: "unexpected status 401 Unauthorized" } });
    process.exit(1);
  }
  if (textMode === "tool") {
    event({ type: "item.started", item: { id: "item_0", type: "command_execution", command: "ls", aggregated_output: "", status: "in_progress" } });
  }
  if (textMode === "noisy") {
    process.stdout.write("Reading prompt from stdin...\n");
    event({ type: "item.completed", item: { id: "item_0", type: "error", message: "a non-fatal notice" } });
    event({ type: "item.completed", item: { id: "item_1", type: "reasoning", text: "thinking" } });
  }
  let reply = process.env.FAKE_CODEX_TEXT_REPLY ?? "fake background answer";
  if (process.env.FAKE_CODEX_TEXT_ROUTES && existsSync(process.env.FAKE_CODEX_TEXT_ROUTES)) {
    try {
      const routes = JSON.parse(readFileSync(process.env.FAKE_CODEX_TEXT_ROUTES, "utf8")) as Record<string, string>;
      const hit = Object.entries(routes).find(([marker]) => prompt.includes(marker));
      if (hit) reply = hit[1];
    } catch {
      // a malformed routes file falls back to the plain reply
    }
  }
  event({ type: "item.completed", item: { id: "item_2", type: "agent_message", text: reply } });
  event({ type: "turn.completed", usage: { input_tokens: 120, cached_input_tokens: 20, output_tokens: 7 } });
  process.exit(0);
}
const calls: Array<{ method: string; params: unknown }> = [];
/** FAKE_CODEX_CONNECTOR_ASK: runs once the client answered the call's ask. */
let connectorAsked: (() => void) | undefined;
// Opt-in config resolution for scope tests; mirror the native -c precedence.
const mcpOverrides: Record<string, Record<string, unknown>> = {};
for (let index = 0; process.env.FAKE_CODEX_MCP_OVERRIDES === "1" && index < process.argv.length; index++) {
  const approval = process.argv[index - 1] === "-c" && /^mcp_servers\.([^.]+)\.tools\.([^.]+)\.approval_mode=(.*)$/.exec(process.argv[index]!);
  if (approval) {
    const server = mcpOverrides[approval[1]!] ??= {};
    const tools = (server.tools ??= {}) as Record<string, unknown>;
    tools[approval[2]!] = { approval_mode: JSON.parse(approval[3]!) };
    continue;
  }
  const match = process.argv[index - 1] === "-c" ? /^mcp_servers\.([^.]+)\.([^.=]+)=(.*)$/.exec(process.argv[index]!) : null;
  // an inline table (`{ "K" = "V" }`) becomes an object, as in mcpMounts
  const raw = match?.[3];
  if (match && raw !== undefined) (mcpOverrides[match[1]!] ??= {})[match[2]!] = raw.startsWith("{")
    ? Object.fromEntries([...raw.matchAll(/("(?:[^"\\]|\\.)*")\s*=\s*("(?:[^"\\]|\\.)*")/g)].map((pair) => [JSON.parse(pair[1]!), JSON.parse(pair[2]!)]))
    : JSON.parse(raw);
}
// FAKE_CODEX_MCP_AMBIENT: JSON of servers another config layer declares (a
// project's .codex/config.toml); `-c` overrides merge over them, as natively.
function withAmbientMcp(overrides: Record<string, Record<string, unknown>>): Record<string, Record<string, unknown>> {
  const ambient = process.env.FAKE_CODEX_MCP_AMBIENT ? JSON.parse(process.env.FAKE_CODEX_MCP_AMBIENT) as Record<string, Record<string, unknown>> : {};
  const merged: Record<string, Record<string, unknown>> = {};
  for (const [name, entry] of Object.entries(ambient)) merged[name] = { ...entry };
  for (const [name, entry] of Object.entries(overrides)) merged[name] = { ...merged[name], ...entry };
  return merged;
}
// codex-cli 0.160 config/read reports every shell_environment_policy field,
// null when unset, even for an empty config.toml. A `-c
// shell_environment_policy.exclude=[…]` override replaces the list and, as
// there (codex-cli 0.160.1), drops the lower layers' `filters` table; their
// `include_only` list stays.
const shellExcludeOverride = process.argv.reduce<unknown>((found, arg, index) => {
  const match = process.argv[index - 1] === "-c" ? /^shell_environment_policy\.exclude=(.*)$/.exec(arg) : null;
  return match ? JSON.parse(match[1]!) : found;
}, undefined);
const shellEnvironmentPolicy = (): unknown => {
  const unset = { inherit: null, ignore_default_excludes: null, exclude: null, set: null,
    include_only: null, filters: null, experimental_use_profile: null };
  const supplied: unknown = process.env.FAKE_CODEX_SHELL_ENVIRONMENT_POLICY ? JSON.parse(process.env.FAKE_CODEX_SHELL_ENVIRONMENT_POLICY) : {};
  if (!supplied || typeof supplied !== "object" || Array.isArray(supplied)) return supplied;
  return { ...unset, ...supplied, ...(shellExcludeOverride !== undefined ? { exclude: shellExcludeOverride, filters: null } : {}) };
};
let developerInstructions = "";
let resumedThread: string | null = null;
let unarchived = false;
const logStartup = (event: string) => {
  if (process.env.FAKE_CODEX_STARTUP_LOG) appendFileSync(process.env.FAKE_CODEX_STARTUP_LOG, `${JSON.stringify({ pid: process.pid, at: Date.now(), event })}\n`);
};
let decision: unknown = null;
let experimentalApi = false;

const out = (obj: unknown) => process.stdout.write(JSON.stringify(obj) + "\n");
let nativeThreadId = "codex-thread-1";
let nativeTurnId = "turn-1";
let turnsStarted = 0;
const notify = (method: string, params: any) => out({
  jsonrpc: "2.0", method,
  params: {
    threadId: nativeThreadId,
    ...(method.startsWith("turn/") ? {} : { turnId: nativeTurnId }),
    ...params,
    ...(params.turn ? { turn: { id: nativeTurnId, ...params.turn } } : {}),
  },
});

// The response and restored usage notification may arrive in one stdout
// chunk. Force that ordering for the baseline fixture instead of relying on
// the OS to coalesce two writes under load.
// Model the resolved policy returned by native start/resume, including fields
// absent from the client's short sandbox selector.
const resolvedSandbox = (params: Record<string, unknown>) => {
  if (process.env.FAKE_CODEX_RESOLVED_SANDBOX) return JSON.parse(process.env.FAKE_CODEX_RESOLVED_SANDBOX);
  if (params.sandbox === "danger-full-access") return { type: "dangerFullAccess" };
  if (params.sandbox === "workspace-write") return {
    type: "workspaceWrite", networkAccess: false, writableRoots: [],
    excludeTmpdirEnvVar: false, excludeSlashTmp: false,
  };
  return { type: "readOnly" };
};

// ── FAKE_CODEX_MCP_START: Codex's own MCP client, as far as startup goes ──
type McpStartup = { status: "ready"; tools: string[] } | { status: "failed"; error: string };
let mcpStartup: Record<string, McpStartup> | undefined;
/** codex-cli 0.160.1's initialize for every server it connects (captured Oct 8 2026). */
const CODEX_MCP_HANDSHAKE = { protocolVersion: "2025-06-18", capabilities: { elicitation: { form: {}, url: {} } }, clientInfo: { name: "codex-mcp-client", title: "Codex", version: "0.160.1" } };
/** `-c mcp_servers.<name>.<key>=<value>` mounts, values parsed. An inline
 * table (`{ "K" = "V" }`, JSON-quoted on both sides) becomes an object. */
const mcpMounts = (): Record<string, Record<string, unknown>> => {
  const mounts: Record<string, Record<string, unknown>> = {};
  process.argv.forEach((arg, index) => {
    const match = process.argv[index - 1] === "-c" ? /^mcp_servers\.([^.]+)\.([^.=]+)=(.*)$/.exec(arg) : null;
    if (!match) return;
    const raw = match[3]!;
    const value = raw.startsWith("{")
      ? Object.fromEntries([...raw.matchAll(/("(?:[^"\\]|\\.)*")\s*=\s*("(?:[^"\\]|\\.)*")/g)].map((pair) => [JSON.parse(pair[1]!), JSON.parse(pair[2]!)]))
      : JSON.parse(raw);
    (mounts[match[1]!] ??= {})[match[2]!] = value;
  });
  return mounts;
};
const mcpError = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);
/** initialize, notifications/initialized, tools/list over stdio. */
/** A command mount's environment as Codex gives it: PATH, HOME, its env_vars, its env table. */
const mcpChildEnv = (mount: Record<string, unknown>): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const name of ["PATH", "HOME"]) if (process.env[name]) env[name] = process.env[name]!;
  for (const name of (mount.env_vars ?? []) as string[]) if (process.env[name] !== undefined) env[name] = process.env[name]!;
  Object.assign(env, mount.env ?? {});
  return env;
};
const startStdioMcp = (mount: Record<string, unknown>, handshake: unknown): Promise<McpStartup> => new Promise((resolve) => {
  const child = spawn(mount.command as string, (mount.args ?? []) as string[], { env: mcpChildEnv(mount), stdio: ["pipe", "pipe", "ignore"] });
  const done = (result: McpStartup) => { clearTimeout(timer); child.kill(); resolve(result); };
  const timer = setTimeout(() => done({ status: "failed", error: "startup timed out" }), 20_000);
  child.on("error", (error) => done({ status: "failed", error: mcpError(error) }));
  const write = (frame: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
  let pending = "";
  child.stdout.on("data", (chunk) => {
    pending += chunk;
    for (let nl = pending.indexOf("\n"); nl !== -1; nl = pending.indexOf("\n")) {
      const line = pending.slice(0, nl);
      pending = pending.slice(nl + 1);
      let frame: any;
      try { frame = JSON.parse(line); } catch { continue; }
      if (frame.error) return done({ status: "failed", error: mcpError(frame.error.message) });
      if (frame.id === 1) { write({ method: "notifications/initialized" }); write({ id: 2, method: "tools/list", params: {} }); }
      if (frame.id === 2) return done({ status: "ready", tools: (frame.result?.tools ?? []).map((tool: { name: string }) => tool.name) });
    }
  });
  write({ id: 1, method: "initialize", params: handshake });
});
/** The same over streamable HTTP, Codex's own headers included. */
const startUrlMcp = async (mount: Record<string, unknown>, handshake: unknown): Promise<McpStartup> => {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (typeof mount.bearer_token_env_var === "string") headers.authorization = `Bearer ${process.env[mount.bearer_token_env_var] ?? ""}`;
  for (const [header, variable] of Object.entries((mount.env_http_headers ?? {}) as Record<string, string>)) headers[header] = process.env[variable] ?? "";
  const post = async (frame: object) => {
    const response = await fetch(mount.url as string, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...frame }), signal: AbortSignal.timeout(20_000) });
    const session = response.headers.get("mcp-session-id");
    if (session) headers["mcp-session-id"] = session;
    const text = await response.text();
    const body = text.split("\n").find((line) => line.startsWith("data:"))?.slice(5) ?? text;
    const parsed = body.trim() ? JSON.parse(body) : {};
    if (!response.ok || parsed.error) throw new Error(`HTTP ${response.status}: ${parsed.error?.message ?? ""}`);
    return parsed.result;
  };
  try {
    await post({ id: 1, method: "initialize", params: handshake });
    await post({ method: "notifications/initialized" });
    const listed = await post({ id: 2, method: "tools/list", params: {} });
    return { status: "ready", tools: (listed?.tools ?? []).map((tool: { name: string }) => tool.name) };
  } catch (error) { return { status: "failed", error: mcpError(error) }; }
};
const startMcpServers = async (): Promise<Record<string, McpStartup>> => {
  const handshake = process.env.FAKE_CODEX_MCP_HANDSHAKE ? JSON.parse(process.env.FAKE_CODEX_MCP_HANDSHAKE) : CODEX_MCP_HANDSHAKE;
  const entries = await Promise.all(Object.entries(mcpMounts()).filter(([, mount]) => mount.enabled !== false).map(async ([name, mount]) =>
    [name, typeof mount.url === "string" ? await startUrlMcp(mount, handshake) : await startStdioMcp(mount, handshake)] as const));
  return Object.fromEntries(entries);
};

// ── FAKE_CODEX_MCP_CALLS: the model calls a tool of a started mount ──
type McpCall = { server: string; tool: string; arguments?: Record<string, unknown>; when?: string };
const mcpCallResults: Array<{ server: string; tool: string; listed: boolean; ok: boolean; text: string }> = [];
/** One stdio session with a command mount, started as Codex starts it (mcpChildEnv). */
const mcpSession = (mount: Record<string, unknown>) => {
  const child = spawn(mount.command as string, (mount.args ?? []) as string[], { env: mcpChildEnv(mount), stdio: ["pipe", "pipe", "ignore"] });
  const waiting = new Map<unknown, (frame: any) => void>();
  let pending = "";
  child.stdout.on("data", (chunk) => {
    pending += chunk;
    for (let nl = pending.indexOf("\n"); nl !== -1; nl = pending.indexOf("\n")) {
      const line = pending.slice(0, nl);
      pending = pending.slice(nl + 1);
      try { const frame = JSON.parse(line); waiting.get(frame.id)?.(frame); waiting.delete(frame.id); } catch { /* not a frame */ }
    }
  });
  let next = 0;
  const request = (method: string, params: unknown) => new Promise<any>((resolve) => {
    const id = ++next;
    const timer = setTimeout(() => { waiting.delete(id); resolve({ id, error: { message: "timeout" } }); }, 30_000);
    waiting.set(id, (frame) => { clearTimeout(timer); resolve(frame); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  const notifyServer = (method: string) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
  return { request, notify: notifyServer, close: () => child.kill() };
};
/** The calls whose `when` the turn's text holds, in order; mcp:<tool>:ok|error, or mcp:absent for a server not mounted. */
const runMcpCalls = async (text: string): Promise<string> => {
  const calls = JSON.parse(process.env.FAKE_CODEX_MCP_CALLS ?? "[]") as McpCall[];
  const mounts = mcpMounts();
  mcpCallResults.length = 0;
  const notes: string[] = [];
  for (const call of calls.filter((entry) => !entry.when || text.includes(entry.when))) {
    const mount = mounts[call.server];
    if (!mount || typeof mount.command !== "string" || mount.enabled === false) { notes.push("mcp:absent"); continue; }
    const session = mcpSession(mount);
    try {
      await session.request("initialize", CODEX_MCP_HANDSHAKE);
      session.notify("notifications/initialized");
      const listed = await session.request("tools/list", {});
      const answer = await session.request("tools/call", { name: call.tool, arguments: call.arguments ?? {} });
      const ok = Boolean(answer.result) && answer.result.isError !== true && !answer.error;
      const said = answer.error ? String(answer.error.message ?? "error") : (answer.result?.content ?? []).map((part: { text?: string }) => part.text ?? "").join(" ");
      mcpCallResults.push({ server: call.server, tool: call.tool, listed: (listed.result?.tools ?? []).some((tool: { name: string }) => tool.name === call.tool), ok, text: said.slice(0, 500) });
      notes.push(`mcp:${call.tool}:${ok ? "ok" : "error"}`);
    } finally { session.close(); }
  }
  return notes.join(" ");
};

let mcpPending: string[] = [];
let mcpReadyAtTurnStart: boolean | undefined;
// codex-cli 0.166.0 answers the thread request first and reports each server's startup after it.
const announceMcpStartup = () => {
  const report = (name: string, status: string, error: string | null = null) =>
    out({ jsonrpc: "2.0", method: "mcpServer/startupStatus/updated", params: { threadId: null, name, status, error, failureReason: null } });
  mcpPending = Object.entries(mcpMounts())
    .filter(([name, fields]) => "command" in fields && fields.enabled !== false && name !== process.env.FAKE_CODEX_MCP_FAILED)
    .map(([name]) => name);
  for (const name of mcpPending) report(name, "starting");
  const settle = (name: string) => {
    mcpPending = mcpPending.filter((pending) => pending !== name);
    const started = mcpStartup?.[name];
    if (started?.status === "failed") report(name, "failed", started.error);
    else report(name, "ready");
  };
  const delayMs = Number(process.env.FAKE_CODEX_MCP_READY_MS) || 0;
  for (const [index, name] of [...mcpPending].entries()) {
    const delay = delayMs * (process.env.FAKE_CODEX_MCP_STAGGER === "1" ? index + 1 : 1);
    if (delay > 0) setTimeout(() => settle(name), delay);
    else settle(name);
  }
};
const threadReply = (response: unknown) => {
  replyToThread(response);
  announceMcpStartup();
};
const replyToThread = (response: unknown) => {
  if (!process.env.FAKE_CODEX_RESTORED_USAGE) return out(response);
  const restored = {
    jsonrpc: "2.0", method: "thread/tokenUsage/updated",
    params: { threadId: nativeThreadId, turnId: nativeTurnId,
      tokenUsage: { total: { inputTokens: 100 + 7 * turnsStarted, cachedInputTokens: 50 + 4 * turnsStarted, outputTokens: 10 + 3 * turnsStarted } } },
  };
  process.stdout.write(`${JSON.stringify(response)}\n${JSON.stringify(restored)}\n`);
};

// Every call rewrites the whole dump, and it is large (it carries the entire
// environment). A test reading it on a slow disk could catch the truncated
// middle of that rewrite — Windows CI failed "Unexpected end of JSON input"
// exactly there. Write it whole or not at all: a sibling temp file, then a
// rename over the target, which is atomic on one filesystem.
//
// Inlined rather than imported from ../atomic.ts on purpose. This file is
// dependency-free because tests copy it out of the repo — the browser PATH
// test strips it to a plain .mjs in a temp bin dir and runs it as `codex` —
// and a relative import dies there at ESM link time, taking the whole turn
// with it (#1372 broke main exactly so). Windows may refuse the rename for a
// few milliseconds while an indexer holds the just-written file; retry those
// codes briefly, as atomic.ts does.
const RENAME_RETRY_DELAYS_MS = [5, 10, 20, 40, 80];
const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const writeDumpAtomic = (path: string, contents: string): void => {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, contents);
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(tmp, path);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (!RETRYABLE_RENAME_CODES.has(code) || attempt >= RENAME_RETRY_DELAYS_MS.length) {
        try { unlinkSync(tmp); } catch {}
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_RETRY_DELAYS_MS[attempt]);
    }
  }
};
const dump = () => {
  // Account probes run in a separate process with the same environment.
  // Turn-focused fixtures must not lose their transport evidence when a
  // later account/read overwrites the shared dump. Catalog/identity tests
  // keep the default behavior so they can still inspect those probes.
  if (process.env.FAKE_CODEX_DUMP_TURNS_ONLY === "1" && !calls.some(call => call.method === "turn/start")) return;
  if (process.env.FAKE_CODEX_DUMP) {
    writeDumpAtomic(
      process.env.FAKE_CODEX_DUMP,
      JSON.stringify({ pid: process.pid, argv: process.argv.slice(2), env: process.env, calls, decision, ...(mcpStartup ? { mcpStartup } : {}),
        ...(mcpCallResults.length ? { mcpCalls: mcpCallResults } : {}),
        ...(mcpReadyAtTurnStart !== undefined ? { mcpReadyAtTurnStart } : {}) }, null, 2),
    );
  }
};

/** FAKE_CODEX_RUN_COMMANDS: what is still to be asked for. */
let runsLeft: Array<{ id: string; command: string }> | undefined;
function askNextRun(): void {
  const next = runsLeft?.[0];
  if (!next) { runsLeft = undefined; finishTurn(); return; }
  const item = { id: next.id, type: "commandExecution", command: next.command, cwd: process.cwd(), status: "inProgress" };
  notify("item/started", { item });
  out({ jsonrpc: "2.0", id: 100, method: "item/commandExecution/requestApproval", params: { itemId: next.id, command: next.command, cwd: process.cwd() } });
}
const finishTurn = () => {
  notify("item/completed", { item: { id: "i1", type: "commandExecution", status: "completed", aggregatedOutput: "README.md\nAPI_KEY=codex-output-secret", exitCode: 0 } });
  notify("item/completed", { item: { id: "w1", type: "webSearch", status: "completed" } });
  if (mode === "stream") {
    // token deltas, then the whole message — the driver must not double-emit
    notify("item/agentMessage/delta", { itemId: "m1", delta: "done from " });
    notify("item/agentMessage/delta", { itemId: "m1", delta: "fake codex" });
  }
  if (mode === "image") {
    notify("item/completed", {
      item: {
        id: "img1",
        type: "imageGeneration",
        status: "completed",
        result: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        revisedPrompt: "a tiny green mouse",
        savedPath: "/tmp/provider-owned-path-must-not-be-read.png",
      },
    });
  }
  notify("item/completed", { item: { id: "m1", type: "agentMessage", text: "done from fake codex" } });
  // `total` is the process so far, `last` the final model call. With
  // FAKE_CODEX_RESTORED_USAGE the process already carried 100/50/10 before
  // turn/start (a resumed thread restoring earlier usage), so the driver's
  // per-turn figure must still come out as 7/4/3.
  const carried = process.env.FAKE_CODEX_RESTORED_USAGE ? { inputTokens: 100, cachedInputTokens: 50, outputTokens: 10 } : { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
  notify("thread/tokenUsage/updated", { tokenUsage: {
    total: { inputTokens: carried.inputTokens + 7 * turnsStarted, cachedInputTokens: carried.cachedInputTokens + 4 * turnsStarted, outputTokens: carried.outputTokens + 3 * turnsStarted },
    last: { inputTokens: 7, cachedInputTokens: 4, outputTokens: 3 },
    modelContextWindow: 272000,
  } });
  dump();
  if (mode === "late-request") process.stdout.cork();
  notify("turn/completed", { turn: { status: "completed" } });
  if (mode === "late-request") {
    out({ jsonrpc: "2.0", id: 100, method: "execCommandApproval", params: { command: "echo too late" } });
    process.stdout.uncork();
  }
};

const playRoomPlanTurn = (msg: any, planPath: string) => {
  const ack = () => out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
  const early = process.env.FAKE_CODEX_COMPLETE_BEFORE_ACK === "1";
  const setting = (key: string) => {
    const entry = process.argv.find((arg) => arg.startsWith(`mcp_servers.agents.${key}=`));
    return entry ? JSON.parse(entry.slice(entry.indexOf("=") + 1)) : undefined;
  };
  const integration = {
    command: setting("command"),
    args: setting("args") ?? [],
    env: Object.fromEntries((setting("env_vars") ?? []).map((key: string) => [key, process.env[key] ?? ""])),
  };
  const text = (msg.params?.input ?? []).filter((item: any) => item?.type === "text").map((item: any) => item.text).join("\n");
  if (!early) ack();
  // Loaded only in this mode: other tests run a copy of this file on its own.
  void import("./room-handoff-agent.ts").then(({ runRoomHandoffAgent }) => runRoomHandoffAgent(process.argv.slice(2), planPath, { message: { content: text } },
    { integration, system: developerInstructions, evidence: { resumedThread } }, undefined, process.env.FAKE_CODEX_MCP_ROWS === "1" ? {
      started: (id, step) => notify("item/started", { item: { id, type: "mcpToolCall", server: "agents", tool: step.tool ?? "coordinate_bots", arguments: step.arguments, status: "inProgress" } }),
      completed: (id, step, response) => {
        const failed = Boolean(response.error || response.result?.isError);
        notify("item/completed", { item: { id, type: "mcpToolCall", server: "agents", tool: step.tool ?? "coordinate_bots", arguments: step.arguments,
          status: failed ? "failed" : "completed", ...(failed ? { error: { message: JSON.stringify(response.error ?? response.result) } } : { result: response.result }) } });
      },
    } : undefined))
    .then((reply) => {
      notify("item/completed", { item: { id: "m1", type: "agentMessage", text: reply } });
      notify("turn/completed", { turn: { status: "completed" } });
    })
    .catch((error) => notify("turn/completed", { turn: { status: "failed", error: { message: String(error) } } }))
    .finally(() => { if (early) ack(); });
};

let buf = "";
process.stdin.on("data", (chunk) => {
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

    if (msg.id === 102 && (msg.result !== undefined || msg.error !== undefined)) {
      decision = msg.result ?? { error: msg.error };
      dump();
      continue;
    }
    // response to our own server->client request (approval decision)
    if ((msg.id === 100 || msg.id === 101) && (msg.result !== undefined || msg.error !== undefined)) {
      decision = msg.result ?? { error: msg.error };
      if (runsLeft) {
        const { id, command } = runsLeft.shift()!;
        const approved = /^(?:accept|approved)/.test(String((decision as { decision?: unknown }).decision));
        if (approved) spawnSync("/bin/sh", ["-c", command], { stdio: "ignore", timeout: 60_000 });
        notify("item/completed", { item: { id, type: "commandExecution", command, cwd: process.cwd(), status: approved ? "completed" : "declined", aggregatedOutput: "", exitCode: approved ? 0 : 1 } });
        askNextRun();
        continue;
      }
      if ((mode === "question" || mode === "multi-question" || mode === "empty-question") && process.env.FAKE_CODEX_ASK_HOLD === "1") {
        // Hold: completing the turn would start the driver's child-reap
        // timers, which freeze on a test's fake clock.
        dump();
      } else {
        finishTurn();
      }
      continue;
    }

    if (msg.method) calls.push({ method: msg.method, params: msg.params ?? null });
    if (msg.method && process.env.FAKE_CODEX_METHOD_LOG) appendFileSync(process.env.FAKE_CODEX_METHOD_LOG, `${JSON.stringify({ pid: process.pid, method: msg.method })}\n`);
    // the client's answer to the connector call's own ask
    if (msg.id === 103 && msg.method === undefined && connectorAsked) {
      decision = msg.result ?? { error: msg.error };
      const answer = connectorAsked;
      connectorAsked = undefined;
      dump();
      answer();
      continue;
    }

    switch (msg.method) {
      case "initialize": {
        if (process.env.FAKE_CODEX_LAUNCH_LOG) appendFileSync(process.env.FAKE_CODEX_LAUNCH_LOG, `${JSON.stringify({ pid: process.pid })}\n`);
        experimentalApi = msg.params?.capabilities?.experimentalApi === true;
        logStartup("initialize");
        const reply = () => out({ jsonrpc: "2.0", id: msg.id, result: { ok: true, userAgent: process.env.FAKE_CODEX_USER_AGENT ?? "codex_cli_rs/0.166.0" } });
        if (process.env.FAKE_CODEX_STARTUP_DELAY_MS) setTimeout(reply, Number(process.env.FAKE_CODEX_STARTUP_DELAY_MS));
        else reply();
        break;
      }
      case "thread/unarchive":
        dump();
        if (process.env.FAKE_CODEX_ARCHIVED === "unarchive-fails") {
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32600, message: `cannot unarchive session ${msg.params?.threadId}` } });
          break;
        }
        unarchived = true;
        out({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: msg.params?.threadId } } });
        break;
      // FAKE_CODEX_SKILLS: path of a skills/list result to answer with.
      case "skills/list": {
        dump();
        const result = process.env.FAKE_CODEX_SKILLS
          ? JSON.parse(readFileSync(process.env.FAKE_CODEX_SKILLS, "utf8"))
          : { data: [{ cwd: msg.params?.cwds?.[0] ?? process.cwd(), errors: [], skills: [] }] };
        out({ jsonrpc: "2.0", id: msg.id, result });
        break;
      }
      case "account/read": {
        dump();
        const accountMode = process.env.FAKE_CODEX_ACCOUNT_MODE;
        if (accountMode === "hang") break;
        if (accountMode === "unsupported" || accountMode === "error") {
          out({ jsonrpc: "2.0", id: msg.id, error: {
            code: accountMode === "unsupported" ? -32601 : -32000,
            message: "Offline fixture account read unavailable",
          } });
          break;
        }
        const account = accountMode === "none" || mode === "logged-out" ? null
          : accountMode === "api-key" ? { type: "apiKey" }
          : { type: "chatgpt", email: process.env.FAKE_CODEX_ACCOUNT_EMAIL ?? "ada@example.test", planType: "pro" };
        out({ jsonrpc: "2.0", id: msg.id, result: { account, requiresOpenaiAuth: true } });
        break;
      }
      case "model/list": {
        // The first N requests with no cursor get the error a Codex that is
        // still starting sends; the count rides FAKE_CODEX_STATE.
        if ((msg.params?.cursor ?? null) === null && process.env.FAKE_CODEX_CATALOG_FAILURES && process.env.FAKE_CODEX_STATE) {
          let listed = 0;
          try {
            listed = Number(readFileSync(process.env.FAKE_CODEX_STATE, "utf8")) || 0;
          } catch {}
          const quota = Number(process.env.FAKE_CODEX_CATALOG_FAILURES) || 0;
          writeFileSync(process.env.FAKE_CODEX_STATE, String(listed + 1));
          if (listed < quota) {
            out({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: "model catalog unavailable" } });
            break;
          }
        }
        if (msg.params?.cursor === "page-2") {
          out({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              data: [
                { id: "gpt-hidden", displayName: "Hidden", hidden: true, isDefault: false },
                { id: "gpt-page-two", displayName: "GPT Page Two", hidden: false, isDefault: false,
                  ...(tiers ? { serviceTiers: FAST_TIERS, defaultServiceTier: "priority" } : {}) },
              ],
              nextCursor: null,
            },
          });
        } else {
          const hasAstra = process.env.FAKE_CODEX_ASTRA === "1";
          out({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              data: [
                ...(hasAstra
                  ? [{ id: "gpt-6-astra", displayName: "GPT-6 Astra", hidden: false, isDefault: true }]
                  : []),
                ...(updated ? [{ id: "gpt-6.1-sol", displayName: "GPT-6.1 Sol", hidden: false, isDefault: false }] : []),
                { id: "gpt-fake-default", displayName: "GPT Fake Default", hidden: false, isDefault: !hasAstra,
                  ...(tiers ? { serviceTiers: FAST_TIERS, defaultServiceTier: null } : {}) },
                ...(process.env.FAKE_CODEX_LUNA === "1"
                  ? [{ id: "gpt-6-luna", displayName: "GPT-6 Luna", hidden: false, isDefault: false }]
                  : []),
              ],
              nextCursor: "page-2",
            },
          });
        }
        break;
      }
      case "config/read":
        if (mode === "config-read-error") {
          dump();
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "config unavailable" } });
          break;
        }
        out({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            config: {
              ...(mode === "config-profile" || mode === "config-profile-unsupported"
              ? {
                  default_permissions: "private-operator-profile",
                  permissions: {
                    "private-operator-profile": { extends: ":danger-full-access" },
                  },
                  // These conflicting legacy values prove the profile wins.
                  approval_policy: null,
                  approvals_reviewer: null,
                  sandbox_mode: "read-only",
                }
              : {
                  approval_policy: "never",
                  approvals_reviewer: "auto_review",
                  sandbox_mode: "read-only",
                  mcp_servers: process.env.FAKE_CODEX_MCP_OVERRIDES === "1" ? withAmbientMcp(mcpOverrides) : process.env.FAKE_CODEX_MCP_CONFIG ? JSON.parse(process.env.FAKE_CODEX_MCP_CONFIG) : {
                    harmless_name: { env: { DISPLAY_LABEL: "innocuous-config-secret-7a9c" } },
                  },
                }),
              developer_instructions: process.env.FAKE_CODEX_INSTRUCTIONS ?? null,
              shell_environment_policy: shellEnvironmentPolicy(),
              // `-c features.<name>=<bool>` overrides, as the real config/read reports them.
              features: Object.fromEntries(process.argv.flatMap((arg, index) => {
                const match = process.argv[index - 1] === "-c" ? /^features\.(\w+)=(true|false)$/.exec(arg) : null;
                return match && process.env.FAKE_CODEX_IGNORE_FEATURES !== "1" ? [[match[1], match[2] === "true"]] : [];
              })),
            },
            origins: {},
          },
        });
        break;
      case "thread/resume":
        dump();
        developerInstructions = msg.params?.developerInstructions ?? "";
        resumedThread = msg.params?.threadId ?? null;
        if (process.env.FAKE_CODEX_RESUME_ERROR) {
          out({ jsonrpc: "2.0", id: msg.id, error: JSON.parse(process.env.FAKE_CODEX_RESUME_ERROR) });
        } else if (process.env.FAKE_CODEX_ARCHIVED && !unarchived) {
          const id = msg.params?.threadId;
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32600, message: `session ${id} is archived. Run \`codex unarchive ${id}\` to unarchive it first.` } });
        } else if (process.env.FAKE_CODEX_ARCHIVED) {
          threadReply({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: msg.params?.threadId }, sandbox: resolvedSandbox(msg.params ?? {}) } });
        } else if (msg.params?.permissions && (!experimentalApi || mode === "config-profile-unsupported")) {
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "experimental API required for permissions" } });
        } else if (mode === "voice" || mode === "resume" || mode === "review-events" || mode === "helper-events" || mode === "instructions-unsupported" || mode === "config-profile" || mode === "config-profile-unsupported" || mode === "async-question" ||
            (mode === "resume-then-missing" && !existsSync(process.env.FAKE_CODEX_STATE ?? ""))) {
          threadReply({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: msg.params?.threadId }, sandbox: resolvedSandbox(msg.params ?? {}) } });
        } else {
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32600, message: `no rollout found for thread id ${msg.params?.threadId}` } });
        }
        break;
      case "thread/inject_items":
        if (mode === "instructions-unsupported") {
          dump();
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } });
          break;
        }
        out({ jsonrpc: "2.0", id: msg.id, result: {} });
        break;
      case "turn/steer": {
        dump();
        const refused = (message: string) =>
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message } });
        if (process.env.FAKE_CODEX_STEER_ERROR) {
          out({ jsonrpc: "2.0", id: msg.id, error: JSON.parse(process.env.FAKE_CODEX_STEER_ERROR) });
          break;
        }
        if (process.env.FAKE_CODEX_STEER_ERROR_FILE && existsSync(process.env.FAKE_CODEX_STEER_ERROR_FILE)) {
          refused("active turn is not steerable");
          break;
        }
        if (process.env.FAKE_CODEX_STEER_HANG) break; // accepted, never answered
        if (msg.params?.expectedTurnId !== nativeTurnId) {
          refused("active turn is not steerable");
          break;
        }
        out({ jsonrpc: "2.0", id: msg.id, result: { turnId: nativeTurnId } });
        break;
      }
      case "turn/interrupt":
        dump();
        // SILENT models a server that accepts stdin but never acts: the
        // driver must escalate to a kill after its grace window.
        if (process.env.FAKE_CODEX_INTERRUPT_SILENT) break;
        out({ jsonrpc: "2.0", id: msg.id, result: {} });
        notify("turn/completed", { turn: { status: "interrupted" } });
        break;
      case "thread/start":
        dump();
        developerInstructions = msg.params?.developerInstructions ?? "";
        if (process.env.FAKE_CODEX_START_ERROR) {
          out({ jsonrpc: "2.0", id: msg.id, error: JSON.parse(process.env.FAKE_CODEX_START_ERROR) });
        } else if (msg.params?.permissions && (!experimentalApi || mode === "config-profile-unsupported")) {
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "experimental API required for permissions" } });
        } else if (process.env.FAKE_CODEX_MCP_START === "1") {
          // Codex starts its MCP servers with the thread; a server that fails
          // to start leaves the thread running without its tools.
          const reply = { jsonrpc: "2.0", id: msg.id, result: { thread: { id: "codex-thread-1" }, model: "fake-codex-model", sandbox: resolvedSandbox(msg.params ?? {}) } };
          void startMcpServers().then((startup) => { mcpStartup = startup; dump(); threadReply(reply); });
        } else {
          threadReply({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: "codex-thread-1" }, model: "fake-codex-model", sandbox: resolvedSandbox(msg.params ?? {}) } });
        }
        break;
      case "turn/start": {
        nativeTurnId = `turn-${++turnsStarted}`;
        if (process.env.FAKE_CODEX_CRASH_ONCE && !existsSync(process.env.FAKE_CODEX_CRASH_ONCE)) {
          writeFileSync(process.env.FAKE_CODEX_CRASH_ONCE, "1");
          if (process.env.FAKE_CODEX_CRASH_PHASE !== "before-ack") {
            if (process.env.FAKE_CODEX_CRASH_PHASE !== "before-ack-output") out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
            notify("item/started", { item: { id: "crash-step", type: "commandExecution", command: "echo fixture" } });
            notify("item/completed", { item: { id: "crash-step", type: "commandExecution", status: "completed", aggregatedOutput: "fixture" } });
          }
          setTimeout(() => process.exit(1), 25);
          break;
        }
        if (process.env.FAKE_CODEX_MCP_READY_MS) mcpReadyAtTurnStart = mcpPending.length === 0;
        dump();
        logStartup("turn/start");
        if (mode === "early-tool-timeout" || mode === "early-tool-error") {
          if (process.env.FAKE_CODEX_ACTION_LOG) appendFileSync(process.env.FAKE_CODEX_ACTION_LOG, `${JSON.stringify({ action: "record", pid: process.pid })}\n`);
          notify("item/completed", { item: { id: "early-tool", type: "commandExecution", command: "record", status: "completed", aggregatedOutput: "recorded" } });
          if (mode === "early-tool-error") out({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: "connection reset by peer" } });
          break;
        }
        if (mode === "voice") {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          const text = process.env.FAKE_CODEX_VOICE_REPLY ?? "done from fake codex";
          void (async () => {
            await new Promise(resolve => setTimeout(resolve, Number(process.env.FAKE_CODEX_FIRST_TOKEN_MS ?? 600)));
            for (const delta of text.match(/\S+\s*/g) ?? [text]) {
              notify("item/agentMessage/delta", { itemId: "m1", delta });
              await new Promise(resolve => setTimeout(resolve, Number(process.env.FAKE_CODEX_TOKEN_MS ?? 25)));
            }
            notify("item/completed", { item: { id: "m1", type: "agentMessage", text } });
            notify("turn/completed", { turn: { status: "completed" } });
          })();
          break;
        }
        nativeThreadId = msg.params?.threadId ?? nativeThreadId;
        // crash script for close-path retry tests: die before
        // acknowledging turn/start. The launch count lives in a state
        // FILE for the same reason as the TRANSIENTS script below; it
        // must count only turn launches, not the catalog spawn during
        // create(), which is why this sits here and not on initialize.
        if (process.env.FAKE_CODEX_LAUNCH_CRASHES && process.env.FAKE_CODEX_STATE) {
          let launched = 0;
          try {
            launched = Number(readFileSync(process.env.FAKE_CODEX_STATE, "utf8")) || 0;
          } catch {}
          const crashes = Number(process.env.FAKE_CODEX_LAUNCH_CRASHES) || 0;
          writeFileSync(process.env.FAKE_CODEX_STATE, String(launched + 1));
          if (launched < crashes) {
            console.error("Error: connection reset by peer");
            process.exit(1);
          }
        }
        if (process.env.FAKE_CODEX_LAUNCH_KILLS && process.env.FAKE_CODEX_STATE) {
          let launched = 0;
          try {
            launched = Number(readFileSync(process.env.FAKE_CODEX_STATE, "utf8")) || 0;
          } catch {}
          const kills = Number(process.env.FAKE_CODEX_LAUNCH_KILLS) || 0;
          writeFileSync(process.env.FAKE_CODEX_STATE, String(launched + 1));
          if (launched < kills) {
            // signal death: transient-looking stderr, then SIGKILL. The
            // driver must treat the signal itself as terminal and never
            // classify its way into a retry off the stderr text. The kill
            // is delayed a tick so the stderr write reaches the pipe, and
            // turn/start is never acknowledged, keeping the death pre-ack
            // like a real OOM or kill -9.
            console.error("Error: connection reset by peer");
            setTimeout(() => process.kill(process.pid, "SIGKILL"), 15);
            break;
          }
        }
        if (process.env.FAKE_CODEX_LAUNCH_SILENT && process.env.FAKE_CODEX_STATE) {
          let launched = 0;
          try {
            launched = Number(readFileSync(process.env.FAKE_CODEX_STATE, "utf8")) || 0;
          } catch {}
          const silent = Number(process.env.FAKE_CODEX_LAUNCH_SILENT) || 0;
          writeFileSync(process.env.FAKE_CODEX_STATE, String(launched + 1));
          if (launched < silent) {
            // silent death: exit 1 before ack with no stderr at all. The
            // driver must settle from what actually happened, never by
            // digging into the lifetime stderr buffer for a retry excuse.
            process.exit(1);
          }
        }
        if (mode === "safety-rpc") {
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: "HTTP 503: This task was blocked by our safety systems." } });
          break;
        }
        if (mode === "safety-completion" || mode === "safety-notification") {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          const message = "This task was blocked by our safety systems.";
          if (mode === "safety-notification") notify("error", { message });
          notify("turn/completed", { turn: { status: "failed", error: { message } } });
          break;
        }
        if (msg.params?.permissions && (!experimentalApi || mode === "config-profile-unsupported")) {
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "experimental API required for permissions" } });
          break;
        }
        // Codex 0.160's ErrorNotification: {error: TurnError, willRetry}.
        // Its own reconnects come first with willRetry: true; signin-refused
        // replays an expired ChatGPT login (the 2026-10-07 report),
        // auth-recovery a provider 401 after Codex tried to recover the
        // sign-in, mcp-401 a tool's 401 inside an otherwise good turn, and
        // legacy-error the bare {message} of Codex 0.144. key-401 replays a
        // refused API key (a custom provider's, or an API-key login), and
        // recovered-40x a recovery that succeeded before that failure,
        // recovering-403 a 403 while the recovery is still unfinished.
        if (mode === "retry-then-complete" || mode === "signin-refused") {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          for (let attempt = 1; attempt <= 5; attempt++) {
            notify("error", { willRetry: true, error: { message: `Reconnecting... ${attempt}/5`, codexErrorInfo: null, additionalDetails: "workspace routing discovery unauthorized (401)" } });
          }
          if (mode === "retry-then-complete") { finishTurn(); break; }
          const error = { message: "workspace routing discovery unauthorized (401)", codexErrorInfo: "unauthorized", additionalDetails: null };
          notify("error", { willRetry: false, error });
          notify("turn/completed", { turn: { status: "failed", error } });
          break;
        }
        if (mode === "auth-recovery") {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          notify("modelProvider/authRecoveryStarted", { provider: "openai", message: "Refreshing sign-in" });
          notify("turn/completed", { turn: { status: "failed", error: { message: "unexpected status 401 Unauthorized", codexErrorInfo: null } } });
          break;
        }
        if (mode === "key-401") {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          const error = { message: "unexpected status 401 Unauthorized: Incorrect API key provided", codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } }, additionalDetails: null };
          notify("error", { willRetry: false, error });
          notify("turn/completed", { turn: { status: "failed", error } });
          break;
        }
        const recovery = /^(recovered|recovering)-(401|403)$/.exec(mode);
        if (recovery) {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          notify("modelProvider/authRecoveryStarted", { provider: "openai", message: "Refreshing sign-in" });
          if (recovery[1] === "recovered") notify("modelProvider/authRecoveryCompleted", { provider: "openai", message: "Signed in" });
          const message = recovery[2] === "403" ? "unexpected status 403 Forbidden: unauthorized client" : "unexpected status 401 Unauthorized";
          notify("turn/completed", { turn: { status: "failed", error: { message, codexErrorInfo: recovery[2] === "403" ? { responseStreamConnectionFailed: { httpStatusCode: 403 } } : null } } });
          break;
        }
        if (mode === "mcp-401") {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          notify("item/completed", { item: { id: "t1", type: "mcpToolCall", tool: "fetch", status: "failed", error: { message: "HTTP 401 Unauthorized: Please sign in again" } } });
          finishTurn();
          break;
        }
        if (mode === "legacy-error") {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          notify("error", { message: "stream disconnected before completion" });
          notify("turn/completed", { turn: { status: "failed", error: { message: "stream disconnected before completion" } } });
          break;
        }
        if (process.env.FAKE_CODEX_MISSING_BEARER && process.env.FAKE_CODEX_STATE) {
          let launched = 0;
          try {
            launched = Number(readFileSync(process.env.FAKE_CODEX_STATE, "utf8")) || 0;
          } catch {}
          writeFileSync(process.env.FAKE_CODEX_STATE, String(launched + 1));
          if (launched < (Number(process.env.FAKE_CODEX_MISSING_BEARER) || 0)) {
            out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
            const prompt = { type: "userMessage", id: "u1", content: msg.params?.input ?? [] };
            notify("item/started", { item: prompt });
            notify("item/completed", { item: prompt });
            const said = "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses";
            notify("error", { willRetry: true, error: { message: "Reconnecting... 1/5", codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 401 } }, additionalDetails: said } });
            const error = { message: said, codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } }, additionalDetails: null };
            notify("error", { willRetry: false, error });
            notify("turn/completed", { turn: { status: "failed", error } });
            break;
          }
        }
        if (mode === "usage-limit") {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          const error = { message: "You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at 5:23 PM.", codexErrorInfo: "usageLimitExceeded", additionalDetails: null };
          notify("error", { willRetry: false, error });
          notify("turn/completed", { turn: { status: "failed", error } });
          break;
        }
        // Context filled mid-turn: one tool step, then contextWindowExceeded.
        // A prompt that already carries Sagax's fresh-session note is the
        // in-turn renewal and answers normally, unless the test asks for a
        // second overflow (FAKE_CODEX_CONTEXT_FULL_AGAIN=1).
        {
          const inputText = JSON.stringify(msg.params?.input ?? []);
          const wantsFull = mode === "context-full" || inputText.includes("[fake:context-full]");
          const renewed = inputText.includes("ran out of context space");
          if (wantsFull && (!renewed || process.env.FAKE_CODEX_CONTEXT_FULL_AGAIN === "1")) {
            out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
            notify("item/started", { item: { id: "i-full", type: "commandExecution", command: "nmap -p- 192.0.2.10" } });
            notify("item/completed", {
              item: {
                id: "i-full", type: "commandExecution", command: "nmap -p- 192.0.2.10",
                status: "completed", exitCode: 0,
                aggregatedOutput: "PORT STATE SERVICE\n22/tcp open ssh",
              },
            });
            const error = {
              message: "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.",
              codexErrorInfo: "contextWindowExceeded",
              additionalDetails: null,
            };
            notify("error", { willRetry: false, error });
            notify("turn/completed", { turn: { status: "failed", error } });
            break;
          }
        }
        if (mode === "unauthorized") {
          out({
            jsonrpc: "2.0",
            id: msg.id,
            error: {
              code: -32603,
              message: "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header",
            },
          });
          break;
        }
        // transient-failure script for retry tests. FAKE_CODEX_TRANSIENTS is
        // how many launches fail transiently; the launch count lives in a
        // state FILE because child processes cannot mutate the parent's env.
        // FAKE_CODEX_PARTIAL_FAILS makes the FIRST failing turn stream a text
        // delta first, so the partial-output guard has something to see.
        if (process.env.FAKE_CODEX_TRANSIENTS && process.env.FAKE_CODEX_STATE) {
          let launched = 0;
          try {
            launched = Number(readFileSync(process.env.FAKE_CODEX_STATE, "utf8")) || 0;
          } catch {}
          const quota = Number(process.env.FAKE_CODEX_TRANSIENTS) || 0;
          writeFileSync(process.env.FAKE_CODEX_STATE, String(launched + 1));
          if (launched < quota) {
            if (process.env.FAKE_CODEX_PARTIAL_FAILS) {
              out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
              notify("item/agentMessage/delta", { itemId: "m1", delta: "half an answer" });
              notify("turn/completed", { turn: { status: "failed", error: { message: "provider overloaded, try again" } } });
              break;
            }
            out({
              jsonrpc: "2.0",
              id: msg.id,
              error: { code: -32603, message: "provider returned 503: upstream capacity exceeded" },
            });
            break;
          }
        }
        if (process.env.FAKE_CODEX_ACK_CRASH) {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          // Crash only once the test confirms the ack above was parsed
          // (the env var is the gate file path). stderr that races ahead
          // of the parsed ack gets reset as pre-output and the message
          // assertion flakes (seen on windows-latest, where pipe delivery
          // order varies).
          void waitForGate(process.env.FAKE_CODEX_ACK_CRASH).then(() => {
            console.error("Error: connection reset by peer");
            process.exit(1);
          });
          break;
        }
        if (process.env.FAKE_CODEX_EXIT_MID_TURN) {
          // replay of the 2026-09-14 incident: a websocket 426 on stderr
          // at turn start, output keeps flowing, and the process is then
          // killed by a signal long after the stale line
          console.error("2026-09-14T20:24:19Z ERROR codex_api::endpoint::responses_websocket: failed to connect to websocket: HTTP error: 426 Upgrade Required, url: ws://127.0.0.1:10100/v1/responses");
          // Hold the stdout writes back until the test confirms the stale
          // stderr above was read. If the driver parses stdout first, the
          // stderr chunk lands after the last parse and the stale 426 is
          // blamed at close — the same windows pipe-ordering flake class
          // as ACK_CRASH above. The kill waits for its own gate so the
          // delta is parsed before the close event fires.
          void waitForGate(process.env.FAKE_CODEX_EXIT_MID_TURN).then(() => {
            out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
            notify("item/reasoning/textDelta", { itemId: "m1", delta: "still thinking" });
            void waitForGate(process.env.FAKE_CODEX_EXIT_MID_TURN_KILL).then(() =>
              process.kill(process.pid, "SIGKILL"),
            );
          });
          break;
        }
        if (process.env.FAKE_CODEX_ROOM_PLAN) {
          playRoomPlanTurn(msg, process.env.FAKE_CODEX_ROOM_PLAN);
          break;
        }
        if (process.env.FAKE_CODEX_MCP_CALLS) {
          out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
          const text = (msg.params?.input ?? []).filter((item: any) => item?.type === "text").map((item: any) => item.text).join("\n");
          void runMcpCalls(text).then((notes) => {
            notify("item/completed", { item: { id: "m1", type: "agentMessage", text: notes ? `done from fake codex\n${notes}` : "done from fake codex" } });
            dump();
            notify("turn/completed", { turn: { status: "completed" } });
          });
          break;
        }
        if (mode === "early-turn-events") finishTurn();
        out({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: nativeTurnId } } });
        if (mode === "early-turn-events") break;
        if (process.env.FAKE_CODEX_STALE_REQUEST && turnsStarted > 1) {
          out({ jsonrpc: "2.0", id: 102, method: "execCommandApproval", params: {
            threadId: nativeThreadId, turnId: `turn-${turnsStarted - 1}`, command: "stale fixture action",
          } });
        }
        if (mode === "helper-events") {
          // Interleave child and stale-parent traffic with the active parent.
          // A child completion must not kill the process or answer for the parent.
          for (const scope of [
            { threadId: "helper-thread", turnId: "helper-turn" },
            { threadId: nativeThreadId, turnId: "previous-turn" },
            { threadId: null, turnId: null },
          ]) {
            notify("item/agentMessage/delta", { ...scope, delta: "FOREIGN answer" });
            notify("item/reasoning/textDelta", { ...scope, delta: "FOREIGN reasoning" });
            notify("item/started", { ...scope, item: { id: "foreign-tool", type: "commandExecution", command: "FOREIGN command" } });
            notify("item/completed", { ...scope, item: { type: "agentMessage", text: "FOREIGN final" } });
            notify("thread/tokenUsage/updated", { ...scope, tokenUsage: { total: { inputTokens: 999, outputTokens: 999 } } });
            notify("error", { ...scope, message: "FOREIGN error" });
            notify("turn/completed", { ...scope, turn: { id: scope.turnId, status: "completed" } });
            notify("turn/completed", { ...scope, turn: { id: scope.turnId, status: "failed" } });
          }
          // This request proves that the parent is still able to do work after
          // the child finished. Wait for the real adapter approval response.
          out({ jsonrpc: "2.0", id: 100, method: "execCommandApproval", params: { command: "echo parent continues" } });
          break;
        }
        if (mode === "review-text" || mode === "review-tool") {
          if (mode === "review-tool") {
            out({ jsonrpc: "2.0", id: 100, method: "execCommandApproval", params: { command: "id" } });
            break;
          }
          notify("item/agentMessage/delta", { itemId: "m1", delta: process.env.FAKE_CODEX_REVIEW_TEXT ?? "{\"decision\":\"none\"}" });
          notify("turn/completed", { turn: { status: "completed" } });
          break;
        }
        const command = mode === "windows-command"
          ? [
              "\"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\"",
              "-Command",
              `"Get-Content -Raw -LiteralPath 'C:\\Users\\Ada\\workspaces\\${"very-long-folder\\".repeat(8)}NOTES.md'"`,
            ].join(" ")
          : "ls -la";
        notify("item/started", { item: { id: "i1", type: "commandExecution", command } });
        notify("item/started", { item: { id: "w1", type: "webSearch", query: "Sagax" } });
        const reviewOnce = process.env.FAKE_CODEX_REVIEW_ONCE_FILE;
        if (process.env.FAKE_CODEX_REVIEW_EVENTS && (!reviewOnce || !existsSync(reviewOnce))) {
          if (reviewOnce) writeFileSync(reviewOnce, "1");
          for (const event of JSON.parse(process.env.FAKE_CODEX_REVIEW_EVENTS)) {
            out({ jsonrpc: "2.0", method: event.method, params: event.params });
          }
        }
        if (mode === "mcp-elicitation") {
          out({
            jsonrpc: "2.0",
            id: 101,
            method: "mcpServer/elicitation/request",
            params: {
              serverName: "agents",
              mode: "form",
              _meta: { codex_approval_kind: "mcp_tool_call", tool_params: {} },
              message: 'Allow the agents MCP server to run tool "list_bots"?',
              requestedSchema: { type: "object", properties: {} },
            },
          });
        } else if (mode === "mcp-app-approval") {
          out({
            jsonrpc: "2.0",
            id: 101,
            method: "mcpServer/elicitation/request",
            params: {
              serverName: "computer-use",
              mode: "form",
              message: "Allow ChatGPT to use Safari?",
              _meta: { app_name: "Safari", persist: ["session", "always"] },
              requestedSchema: {
                type: "object",
                properties: {
                  approval: {
                    type: "string",
                    oneOf: [
                      { const: "once", title: "Allow once" },
                      { const: "session", title: "Allow for this session" },
                      { const: "always", title: "Always allow Safari" },
                    ],
                  },
                },
                required: ["approval"],
              },
            },
          });
        } else if (mode === "mcp-form") {
          out({
            jsonrpc: "2.0",
            id: 101,
            method: "mcpServer/elicitation/request",
            params: {
              serverName: "example",
              mode: "form",
              message: "Enter a city",
              requestedSchema: {
                type: "object",
                properties: { city: { type: "string" } },
                required: ["city"],
              },
            },
          });
        } else if (mode === "permissions-approval") {
          out({
            jsonrpc: "2.0",
            id: 101,
            method: "item/permissions/requestApproval",
            params: {
              threadId: "codex-thread-1",
              turnId: "turn-1",
              itemId: "permission-1",
              cwd: "/tmp",
              startedAtMs: Date.now(),
              reason: "Needs network access",
              permissions: {
                network: { enabled: true },
                fileSystem: null,
              },
            },
          });
        } else if (
          mode === "question" ||
          mode === "multi-question" ||
          mode === "mixed-question" ||
          mode === "empty-question" ||
          mode === "malformed-question"
        ) {
          // one card per ask: a single question vs a bundled pair vs a
          // broken-plus-valid pair vs none vs a malformed shape
          out({
            jsonrpc: "2.0",
            id: 101,
            method: "item/tool/requestUserInput",
            params: {
              questions: mode === "malformed-question"
                ? "please"
                : mode === "question"
                ? [{
                    id: "q-ship",
                    question: "Ship today?",
                    options: ["Yes", "No", "Maybe", "Later", "Soon", "Never"].map((label) => ({ label })),
                  }]
                : mode === "mixed-question"
                ? [
                    { id: "q-broken", question: "   ", options: [{ label: "Broken choice" }] },
                    { id: "q-review", question: "Who reviews?", options: [{ label: "Ada" }, { label: "Lin" }] },
                  ]
                : mode === "empty-question"
                ? []
                : [
                    { id: "q-ship", question: "Ship today?", options: [{ label: "Yes" }, { label: "No" }] },
                    { id: "q-review", question: "Who reviews?", options: [{ label: "Ada" }, { label: "Lin" }] },
                  ],
            },
          });
        } else if (mode === "async-question") {
          // request_user_input_async: no server request, an agentMessage
          // carrying the questions, and the turn keeps running after.
          const item = {
            type: "agentMessage",
            id: "call_async_question",
            text: "Which source should I use?\n- Directly in Sagax\n- The official server in Executor",
            phase: "final_answer",
            memoryCitation: null,
            delivery: "async",
            questions: process.env.FAKE_CODEX_ASYNC_QUESTIONS
              ? JSON.parse(process.env.FAKE_CODEX_ASYNC_QUESTIONS)
              : [{ title: "Which source should I use?", options: ["Directly in Sagax", "The official server in Executor"] }],
          };
          notify("item/started", { item, startedAtMs: Date.now() });
          notify("item/completed", { item, completedAtMs: Date.now() });
          const gate = process.env.FAKE_CODEX_ASYNC_QUESTION_GATE;
          void waitForGate(gate, gate ? 15_000 : 300).then(() => {
            dump();
            finishTurn();
          });
        } else if (mode === "approval" && process.env.FAKE_CODEX_RUN_COMMANDS) {
          runsLeft = (JSON.parse(process.env.FAKE_CODEX_RUN_COMMANDS) as string[]).map((one, index) => ({ id: `run-${index}`, command: one }));
          askNextRun();
        } else if (mode === "approval" || mode === "windows-command") {
          const approvalCommand = mode === "windows-command" ? command : "rm -rf scratch";
          const approval = process.env.FAKE_CODEX_APPROVAL_REQUEST
            ? JSON.parse(process.env.FAKE_CODEX_APPROVAL_REQUEST)
            : { method: "execCommandApproval", params: { command: approvalCommand } };
          out({ jsonrpc: "2.0", id: 100, ...approval });
          // turn continues from the approval response handler above
        } else {
          finishTurn();
          if (process.env.FAKE_CODEX_REVIEW_AFTER_COMPLETION) {
            const event = JSON.parse(process.env.FAKE_CODEX_REVIEW_AFTER_COMPLETION);
            out({ jsonrpc: "2.0", method: event.method, params: event.params });
          }
        }
        break;
      }
      case "mcpServerStatus/list":
      case "mcpServer/tool/call": {
        dump();
        const folder = process.env.FAKE_CODEX_CONNECTOR_REPLAY;
        if (!folder) {
          out({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } });
          break;
        }
        const status = JSON.parse(readFileSync(join(folder, "codex-mcp-server-status.json"), "utf8")) as { result: { data: Array<{ name: string; tools: Record<string, unknown> }> } };
        if (msg.method === "mcpServerStatus/list") {
          out({ jsonrpc: "2.0", id: msg.id, result: status.result });
          break;
        }
        const captured = JSON.parse(readFileSync(join(folder, "codex-tool-call.json"), "utf8")) as { request: { server: string; tool: string; arguments: unknown }; result: unknown };
        const server = status.result.data.find((entry) => entry.name === msg.params?.server);
        const tool = String(msg.params?.tool ?? "");
        const answerCall = () => {
          if (!server) {
            out({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: `unknown MCP server: ${msg.params?.server}` } });
          } else if (!(tool in server.tools)) {
            out({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `unknown tool: ${tool}` }], isError: true } });
          } else if (tool === captured.request.tool && JSON.stringify(msg.params?.arguments ?? {}) === JSON.stringify(captured.request.arguments)) {
            out({ jsonrpc: "2.0", id: msg.id, result: captured.result });
          } else {
            out({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `FAKE_CODEX_APP ${tool} ${JSON.stringify(msg.params?.arguments ?? {})}` }], isError: false } });
          }
        };
        if (process.env.FAKE_CODEX_CONNECTOR_ASK === "1" && server && tool in server.tools) {
          connectorAsked = () => {
            const accepted = (decision as { action?: unknown } | undefined)?.action === "accept";
            if (accepted) answerCall();
            else out({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "user rejected MCP tool call" }], isError: true } });
          };
          out({ jsonrpc: "2.0", id: 103, method: "mcpServer/elicitation/request", params: {
            threadId: msg.params?.threadId, serverName: msg.params?.server, mode: "form",
            message: `Allow the ${msg.params?.server} MCP server to run tool "${tool}"?`,
            _meta: { codex_approval_kind: "mcp_tool_call" }, requestedSchema: { type: "object", properties: {} },
          } });
        } else {
          answerCall();
        }
        break;
      }
      default:
        if (msg.id !== undefined) out({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});

// match the real app-server: stay alive until killed
setInterval(() => {}, 1_000);
