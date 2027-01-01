#!/usr/bin/env node
// Fake of the claude CLI's stream-json surface, for driver tests.
// Reads the prompt from stdin (one stream-json line), then plays a
// scripted session. Failure modes are toggled by env var, mirroring how
// the real thing misbehaves:
//
//   FAKE_CLAUDE_MODE   happy (default) | exit-early | hang | malformed |
//                      dead-session (fails only when --resume is passed)
//                      | stale-session (a --resume launch answers each
//                        message with the error result 2.1.295 gives a
//                        session it no longer has, with no init, and stays
//                        up until stdin ends) | error-result (every launch
//                        answers that way, resumed or not)
//                      | resume-dies-after-init (a --resume launch emits
//                        init, then exits without result or output)
//                      | stream (partial-message text deltas before the
//                        whole-message frame, plus subagent noise to drop)
//                      | not-logged-in (the frames a signed-out CLI really
//                        sends, captured from 2.1.263)
//                      | api-error (the CLI reports a non-auth API error as
//                        assistant text, then an error result; no model output)
//                      | usage-limit (the account's usage limit refused the
//                        call: the api-error frame and result 2.1.295 sends,
//                        code usage_limit_reached, carrying the refused window)
//                      | signal-after-delta (one text delta, then SIGTERM:
//                        the close carries a signal and no exit code)
//   A prompt carrying [fake:api-error] plays that one turn as api-error.
//   A prompt carrying [fake:subagent-api-error] starts a sub-agent (Agent)
//                      that never reports back, then fails as api-error.
//   A prompt carrying [fake:context-thrash] (or FAKE_CLAUDE_MODE=context-thrash)
//                      runs one Bash call, then stops the turn the way 2.1.312's
//                      compaction breaker does: an api-error frame with
//                      api_error "autocompact_thrashing" and its words, then an
//                      error result (terminal_reason rapid_refill_breaker).
//                      A prompt that carries Sagax's fresh-session note
//                      ("ran out of context space") answers normally, unless
//                      FAKE_CLAUDE_THRASH_AGAIN=1.
//   FAKE_CLAUDE_API_ERROR_KIND the api-error frame's `error` (default: unknown); FAKE_CLAUDE_API_ERROR_STATUS its
//                      result's api_error_status; FAKE_CLAUDE_NO_TERMINAL_REASON=1: the result has no terminal_reason,
//                      only stop_reason "stop_sequence".
//   FAKE_CLAUDE_API_ERROR text for the api-error frame (default: overloaded;
//                      for usage-limit, the weekly limit's words).
//   FAKE_CLAUDE_LIMITED_FILE path: while it exists, every turn plays
//                      usage-limit with the file's JSON rate_limit_info
//                      (port of upstream's fixture).
//   FAKE_CLAUDE_LIMIT_MID_TURN_FILE path: the first turn to run (on whatever
//                      --model) takes one Bash step, then that model's own
//                      weekly window refuses it (a usage limit mid-turn); the
//                      model is written to the file and refuses every later
//                      turn at once. Any other model answers as usual.
//   FAKE_CLAUDE_RATE_LIMIT JSON rate_limit_info: each turn reports it in a
//                      `rate_limit_event` after init, as the CLI does from the
//                      API's headers ({status, rateLimitType, resetsAt, …}).
//   FAKE_CLAUDE_GATE_DIR with slow: a prompt carrying [gate:NAME] holds its
//                      reply until <dir>/NAME exists (its last marker).
//   FAKE_CLAUDE_AUTH_AFTER_TURN  1: from the second turn, answer as not-logged-in; FAKE_CLAUDE_AUTH_AFTER_WORK  1: not-logged-in
//     calls a tool first
//   FAKE_CLAUDE_RELEASE with hang: the turn ends normally once this file exists; the file is removed when consumed,
//                      by one process only when several wait for it.
//   FAKE_CLAUDE_ELICIT  JSON request body: a "hang" turn (or a failing FAKE_CLAUDE_TRANSIENTS launch) first asks it
//     as control_request "elicit-1"
//   FAKE_CLAUDE_CONTROL_LOG  JSON-lines file every control_response the host writes is appended to
//   FAKE_CLAUDE_REJECT_AUTOCOMPACT  a file: --help still lists --autocompact, but a turn given it appends its argv
//     there as a JSON line and exits 1 with "error: unknown option '--autocompact'" (a CLI that changed under a running app)
//   FAKE_CLAUDE_REJECT_STDERR  replaces that refusal's message (another unknown option, say)
//   FAKE_CLAUDE_REJECT_GATE  path: that refusal first writes `<path>.waiting`, then waits until <path> exists
//   FAKE_CLAUDE_CONNECTOR_REPLAY  a JSONL fixture of a real one-shot call (fixtures/connectors/claude-*.jsonl):
//     a `-p` launch (prompt on argv or stdin) prints its frames as they are and exits 0
//   FAKE_CLAUDE_CONNECTOR_REACH  with the replay, the measured reach table (fixtures/connectors/claude-connector-reach.json):
//     the launch's --setting-sources, --strict-mcp-config and ENABLE_CLAUDEAI_MCP_SERVERS pick the measured case; when it
//     loads no claude.ai connector, init lists none and the connector call is replaced by the real CLI's "No such tool" text
//   FAKE_CLAUDE_MCP_SERVE_REPLAY  a fixture (fixtures/connectors/claude-mcp-serve.json): `claude mcp serve` answers
//     initialize and tools/list with what 2.1.322 served (its own tools only, never a configured server's)
//   FAKE_CLAUDE_CONNECTOR_MODE  the Claude connector host's pinned call (#3352, L9): a `-p` launch reads the
//     prompt "Call the tool <id> exactly once with this input JSON, then stop:" from stdin and plays it as M1 and M2
//     measured: init (the connector as `claude.ai <Name>`), ToolSearch, then the tool, asked through the
//     --permission-prompt-tool of the --mcp-config unless pre-allowed. obey | alter-input (the model adds a field) |
//     other-tool (the model calls another tool of the server) | needs-sign-in (init lists the connector as needs-auth,
//     no such tool) | wrapped-input (Claude Code 2.1.335+ shape: the tool is asked {"input":"<arguments JSON>"}
//     whatever its arguments; the ask carries the wrap, the run gets the unwrapped arguments) |
//     wrapped-then-plain (the first ask carries {"input":"<arguments JSON>"} and the tool is asked again with the
//     plain arguments; #6287). A launch with --strict-mcp-config, --setting-sources or
//     ENABLE_CLAUDEAI_MCP_SERVERS=false loads no claude.ai connector (M8).
//   FAKE_CLAUDE_CONNECTOR_CALLS  JSON-lines file: each connector tool that RAN appends {tool, input, pid, configDir, cwd}
//   FAKE_CLAUDE_CONNECTOR_TRACE  JSON-lines file: each connector launch appends {pid, cwd, configDir}
//   FAKE_CLAUDE_USER_ALLOW  comma list of tool ids the account's own settings allow (they run unasked, unless the
//     launch's --settings file lists them under permissions.ask)
//   FAKE_CLAUDE_DUMP   path to write {argv, env, cwd, prompt, systemPrompt,
//                      mcpConfig} as JSON at each turn this process is given
//                      (the latest turn wins), so the test can assert on argv
//                      shape and env hygiene. mcpConfig and systemPrompt are
//                      read once, at the first turn, the way the real CLI
//                      reads its launch files — the driver writes them to a
//                      private temp dir and deletes it when that turn
//                      settles, so a test cannot open them after the fact.
//                      A process kept warm for later turns still has them.
//   FAKE_CLAUDE_DUMP_LOG path of a JSON-lines file every turn's dump record
//                      (the same record as FAKE_CLAUDE_DUMP) is appended to,
//                      one line per turn, for a test that asserts on one
//                      turn's prompt while other turns can still run and
//                      overwrite the dump (testing/turn-dump-log.ts reads it).
//   FAKE_CLAUDE_TRANSCRIPTS 1: keep the session on disk as the real CLI
//                      does: each prompt is a line of
//                      <CLAUDE_CONFIG_DIR or ~/.claude>/projects/<cwd with
//                      every non-alphanumeric as "-">/<session>.jsonl and of
//                      its history.jsonl ({display, project, sessionId}); a
//                      --resume of a session whose file is gone answers like
//                      stale-session ("No conversation found").
//   FAKE_CLAUDE_EXIT_AFTER_TURN 1: the process exits once its turn is
//                      answered, like a CLI that ended between turns, so
//                      every later turn launches again (with --resume).
//   FAKE_CLAUDE_GONE_AFTER_TURN path: once its turn is answered, the process
//                      stops reading stdin, so a write to it fails (POSIX;
//                      on Windows Node's stdin holds a duplicate handle, so
//                      the write can still land), writes <path>.closed, and
//                      exits once <path> exists — a CLI that ended between
//                      turns before the driver saw it go.
//   FAKE_CLAUDE_TEXT_FILE path whose contents are the one-shot text mode's
//                      reply, read fresh each run so a suite sharing one
//                      server can vary it per test. A missing file, or a body
//                      of exactly __FAIL__, makes the call fail outright —
//                      the shape a caller's fallback path has to survive.
//   FAKE_CLAUDE_CACHE_READ_TOKENS cache_read_input_tokens each ordinary
//                      turn's model calls report (default 2).
//   FAKE_CLAUDE_PING_DUMP path: a keep-warm ping (one-shot json run with
//                      --fork-session) writes {argv, env, prompt, mcpConfig,
//                      settings, systemPrompt} here, read while its private
//                      files still exist.
//   FAKE_CLAUDE_PING_USAGE JSON usage for a keep-warm ping's result
//                      (default: a warm read of 150000, write of 40).
//   FAKE_CLAUDE_PING_RESULT raw json result for a keep-warm ping, verbatim.
//   FAKE_CLAUDE_TEXT_ROUTES path of a JSON object {"marker": "reply"}, read
//                      fresh each run: a one-shot prompt containing a marker
//                      gets that reply (first match wins), before
//                      FAKE_CLAUDE_TEXT_FILE is consulted.
//   FAKE_CLAUDE_CACHE_READ_TOKENS cache_read_input_tokens each ordinary
//                      turn's model calls report (default 2).
//   FAKE_CLAUDE_PING_DUMP path: a keep-warm ping (one-shot json run with
//                      --fork-session) writes {argv, env, prompt, mcpConfig,
//                      settings, systemPrompt} here, read while its private
//                      files still exist.
//   FAKE_CLAUDE_PING_USAGE JSON usage for a keep-warm ping's result
//                      (default: a warm read of 150000, write of 40).
//   FAKE_CLAUDE_PING_RESULT raw json result for a keep-warm ping, verbatim.
//   FAKE_CLAUDE_TEXT_DUMP like FAKE_CLAUDE_DUMP, but for one-shot text runs,
//                      so they never overwrite a turn's dump mid-test.
//   FAKE_CLAUDE_TEXT_LOG path of a JSON-lines file every one-shot prompt is
//                      appended to, for a test that needs one step's prompt
//                      when later background steps overwrite the dump.
//   FAKE_CLAUDE_TEXT_HANG when set, the one-shot text mode never replies —
//                      the caller's abort signal is the only way it ends,
//                      which is exactly what its tests need to prove.
//   FAKE_CLAUDE_TEXT_RESULT raw --output-format json one-shot response;
//                      unset, wraps the text reply with synthetic usage.
//   FAKE_CLAUDE_REPLIES JSON array of strings (or string arrays for multiple
//                      assistant items) used in order across turns. This makes
//                      bounded multi-turn orchestration deterministic.
//   FAKE_CLAUDE_REPEAT    a pattern: what matches it in the turn's whole prompt
//                      is said again in the reply ("REPEATED <match>")
//   FAKE_CLAUDE_REPLY_STATE Optional counter file shared by fresh CLI
//                      processes so scripted replies keep their order.
//   FAKE_CLAUDE_TOOL_CALLS JSON array of {name, input?, ok?}: the tool calls
//                      each turn makes, in order and before its reply text —
//                      one tool_use (fresh id, that name and input) followed
//                      by its tool_result (is_error unless ok, default true).
//                      Unset, a turn makes the single default Bash call.
//                      `parent` (another call's id) makes it a sub-agent's
//                      call (parent_tool_use_id); that parent settles last.
//   FAKE_CLAUDE_CAN_USE_TOOL JSON array of {tool_name, input?, when?,
//                      description?}: before its reply, a turn (whose prompt
//                      holds `when`, if set) calls each tool the way the real
//                      CLI does under --permission-prompt-tool stdio (#4547):
//                      it runs at once when the launch allows it unasked
//                      (bypassPermissions, an --allowedTools name or its
//                      mcp__<server>, acceptEdits for Edit/Write), is refused
//                      when --disallowedTools names it, and otherwise writes a
//                      control_request can_use_tool on stdout and waits for the
//                      host's control_response on stdin. Allowed, the call
//                      runs with the answer's updatedInput.
//   FAKE_CLAUDE_TOOL_RUNS 1: an allowed call that has a `command` really runs
//                      it, with sh, in this process's folder.
//   FAKE_CLAUDE_TOOL_RAN path of a JSON-lines file each of those calls that
//                      RAN appends {tool, input, asked} to.
//   FAKE_CLAUDE_USES_CLOUD_COMPUTER 1: a turn launched with the cloud
//                      computer's tools (the harness-mcp-proxy `computer`
//                      server in --mcp-config) first takes one screenshot
//                      through them, over stdio, the way a model's first
//                      computer call does; the call and its result are
//                      reported like any tool call before the reply.
//   FAKE_CLAUDE_HOOKS  1: honour the `hooks` block of the --settings file the
//                      way the real CLI does — after each tool_result run
//                      every PostToolUse command with the event JSON on
//                      stdin (synchronously, inheriting this env), and once
//                      at the end run the Stop commands.
//   FAKE_CLAUDE_COMPACT 1: on this process's second and later turns, play a
//                      compaction the way the CLI does — run the PreCompact
//                      hooks (trigger auto), then the SessionStart hooks with
//                      source "compact", and treat whatever SessionStart's
//                      stdout said as context by echoing it into the reply.
//   FAKE_CLAUDE_COMPACT_AT tool: play that compaction while the turn's
//                      first scripted tool call is in flight instead.
//   FAKE_CLAUDE_COMPACT_SILENT 1: the turn that compacts ends on the CLI's
//                      own "No response requested." with no tool call, once
//                      per process; the turns after it reply as usual and
//                      compact no more.
//   FAKE_CLAUDE_TURN_STATE path of a counter file shared by fresh CLI
//                      processes, so FAKE_CLAUDE_COMPACT's "second turn"
//                      survives a respawn between turns.
//   FAKE_CLAUDE_CONTEXT_TOKENS report this latest-prompt size in a scripted
//                      room-plan reply, for automatic compaction fixtures.
//   FAKE_CLAUDE_MCP_LIST what `claude mcp list` prints (claude.ai connectors).
//   FAKE_CLAUDE_MCP_FAILED comma-separated server names the `system/init`
//                      frame lists with status "failed", as when a server of
//                      the person's own never connected at process start.
//   FAKE_CLAUDE_AUTH   in (default) | out | unsupported | malformed |
//                      inherited-api-key | file (signed in while fake-auth.json
//                      exists in the Claude config dir; `auth logout` removes it)
//                      - what `auth status` reports
//   FAKE_CLAUDE_AUTO_UNAVAILABLE_MODELS comma-separated --model values for
//                      which `--permission-mode auto` starts in "default",
//                      the way the real CLI (2.1.266) does for Haiku 4.5 and
//                      Sonnet 4.5: init reports the mode it actually runs in.
//   FAKE_CLAUDE_LATE_STEER_GATE path: a message that arrives mid-turn landed
//                      after the turn's last model call began. The real CLI
//                      (2.1.282) cannot fold it then: it finishes the turn
//                      with `result` and runs the message as its NEXT turn on
//                      the same stdin — init, tool call, reply. In `slow`
//                      mode that reply waits for this file, so a test can
//                      probe the harness while the continuation is running.
//   FAKE_CLAUDE_LATE_STEER_INIT_GATE path: with the gate above, the late
//                      turn's `init` waits for this file too, so a test can
//                      act while the first result is held and nothing has
//                      announced the continuation yet.
//   FAKE_CLAUDE_LATE_STEER_SILENT 1: the late turn prints `init` and then
//                      nothing at all — a continuation that never speaks.
//   FAKE_CLAUDE_SLOW_FINISH_GATE path: `slow` replies once this file exists;
//                      a body of exactly "fail" then ends the turn as an
//                      engine error (is_error) instead of a success.
//   FAKE_CLAUDE_HOLD_TOOL JSON {name, input}: the call FAKE_CLAUDE_HOLD_AFTER_TOOL
//                      holds open, in place of `Bash sleep 30`.
//   FAKE_CLAUDE_SLOW_TAIL_TOOL 1: `slow` makes one more tool call right
//                      before its reply — a fold seam the harness sees after
//                      a steer that was already too late to be folded.
//   FAKE_CLAUDE_QUEUED_TURN_COUNT unset | zero | count — whether a result
//                      carries queued_turn_count. Unset: absent, an older
//                      CLI. zero: always 0, what 2.1.282 reports for words
//                      waiting on stdin (they are not in its command queue,
//                      yet it runs them next). count: the late steers still
//                      queued, the field's documented meaning.
//   Every result's total_cost_usd is the process's running total (0.01 per
//   result), the way the real CLI reports it: read the latest, never sum.
//   Its modelUsage is the same running count per model (tokens and costUSD).
//   FAKE_CLAUDE_COST_STATE dir: the real CLI (2.1.282) restores a session's
//                      running cost on --resume, so a resumed process's first
//                      total already counts the earlier turns. The fake saves
//                      its running cost per session id here, and a --resume
//                      launch starts from it.
//   FAKE_CLAUDE_ROUTER_PING 1: before each turn's reply, send one POST to
//                      $ANTHROPIC_BASE_URL/v1/messages carrying the headers
//                      the real CLI derives from its env (ANTHROPIC_AUTH_TOKEN
//                      as a Bearer token, ANTHROPIC_API_KEY as x-api-key), so a
//                      test's stub router sees what a real turn would send.
//                      Nothing is sent when ANTHROPIC_BASE_URL is unset.
//   FAKE_CLAUDE_RESUMED_API_ERROR 1: a --resume launch plays its first turn
//                      the `api-error` way — an error result with no cost
//                      figure — and its later turns normally.
//   FAKE_CLAUDE_MCP_CALLS JSON array of {server, tool, arguments}: before its
//                      reply, each turn really talks to the stdio MCP servers
//                      of its --mcp-config whose name matches `server` (a
//                      name, or a prefix ending with *): spawn command, args
//                      and env, then initialize, notifications/initialized,
//                      tools/list and tools/call. The reply then carries
//                      mcp:<tool>:ok, mcp:<tool>:error or mcp:absent.
//                      A call with `when` runs only on a turn whose prompt
//                      contains that text; one with `unless` never on a
//                      turn whose prompt contains one of those texts (a
//                      room's prompt also holds the earlier lines).
//   FAKE_CLAUDE_MCP_ROWS 1: each of those calls is also played as the real
//                      CLI streams it, a tool_use frame (mcp__<server>__<tool>,
//                      its arguments) then its tool_result, before the reply
//                      text, so the turn's chat holds one tool row per call.
//                      An argument "$ATTACHED_FILE" becomes the path the
//                      prompt's first <attached-file> tag names.
//                      An argument "$PROMPT_ID" becomes the id the prompt
//                      names after "PROMPT_ID=" ("$PROMPT_ID2": after
//                      "PROMPT_ID2=").
//                      A call with `onSteer: true` never runs at a turn's
//                      start: it runs when a message steered into the
//                      running turn contains `when` (the model reading it
//                      mid-turn), with "$ROUTE_HANDLE" the handle its
//                      "[Sent while you work · route <handle>" note names.
//   FAKE_CLAUDE_PROXY_FETCH an http URL each such turn GETs through
//                      HTTP_PROXY first; the reply carries proxy:<status>:<body>.
//   FAKE_CLAUDE_MCP_PAUSE_MS a pause between two calls (a test can change
//                      the world in between).
//   FAKE_CLAUDE_MCP_SAY_FIRST a pattern: what matches it in all a turn with
//                      calls was given is said in a line of its own before them.
//   FAKE_CLAUDE_MCP_DUMP path to write {servers, calls:[{server, tool, listed,
//                      ok, text}]} as JSON after the calls (text cut at
//                      FAKE_CLAUDE_MCP_TEXT_LIMIT characters, default 500).
//   FAKE_CLAUDE_MCP_DUMP_CALLS_ONLY=1 a turn with no call to make (no `when`
//                      in its prompt, such as the server's follow-up nudge
//                      after a tool-only reply) leaves the dump as it is,
//                      instead of overwriting the last turn's calls with none.
//   FAKE_CLAUDE_EXIT_DELAY_MS ms this process keeps running after SIGTERM
//                      before it exits: a CLI that is slow to stop, as one
//                      can be on Windows, where taskkill is asynchronous.
//   FAKE_CLAUDE_MODE=voice a spoken answer with a real CLI's timing
//                      (docs/voice-mode-xai.md, "Latency"): the process
//                      waits FAKE_CLAUDE_COLD_MS at boot, before any prompt
//                      (process boot, MCP servers, the session read back),
//                      and answers mcp_status only after it.
//                      A prompt that arrives during that wait pays only what
//                      remains. Every turn waits FAKE_CLAUDE_FIRST_TOKEN_MS
//                      before its first text delta (the model's time to
//                      first token), then streams FAKE_CLAUDE_VOICE_REPLY
//                      word by word, FAKE_CLAUDE_TOKEN_MS apart, and settles.
//                      No tool call.
//   FAKE_CLAUDE_LAUNCH_LOG path to append one JSON line {pid, at} when a
//                      pooled process (--input-format) starts, before any
//                      prompt. Absent: nothing is written.
//   FAKE_CLAUDE_PROBE_LOG path: each snapshot probe appends one line,
//                      `<version|help|auth> <pid>`, as it starts, so a test
//                      can count the probes and find one it is holding.
//   FAKE_CLAUDE_HOLD_VERSION / _HELP / _AUTH path: that snapshot probe
//                      (`--version`, `--help`, `auth status`) answers only
//                      once <path> exists — a CLI that is slow to answer
//                      (the real `auth status` can take a second).
//
// Keep this file dependency-free — it runs as a bare `node` subprocess.
import { probeSettingsWrite } from "./settings-probe.ts";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { runRoomHandoffAgent } from "./room-handoff-agent.ts";
import { splitLaunchNote, volatileNoteIn } from "./launch-note.ts";
import { isBackgroundStepPrompt } from "./background-steps.ts";

const mode = process.env.FAKE_CLAUDE_MODE ?? "happy";

// Concurrent bot/room turns share a capture path. Publish whole JSON in one
// rename so neither another writer nor a test reader can see a partial dump.
// Kept local like the Codex fake: subprocess fixtures cannot import ../atomic.
const writeDumpAtomic = (path: string, contents: string): void => {
  const tmp = `${path}.${process.pid}.tmp`;
  const delays = [5, 10, 20, 40, 80];
  try {
    writeFileSync(tmp, contents);
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(tmp, path);
        return;
      } catch (error) {
        // Windows indexers can briefly hold either file open.
        const code = (error as NodeJS.ErrnoException).code ?? "";
        if (!["EPERM", "EACCES", "EBUSY"].includes(code) || attempt >= delays.length) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delays[attempt]);
      }
    }
  } finally {
    try { unlinkSync(tmp); } catch { /* already renamed, or failed cleanup */ }
  }
};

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
{
  const exitDelay = Number(process.env.FAKE_CLAUDE_EXIT_DELAY_MS);
  if (Number.isFinite(exitDelay) && exitDelay > 0) {
    process.on("SIGTERM", () => { setTimeout(() => process.exit(0), exitDelay); });
  }
}
const scriptedReplies = (() => {
  try {
    const parsed = JSON.parse(process.env.FAKE_CLAUDE_REPLIES ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string | string[] =>
      typeof value === "string" || (Array.isArray(value) && value.every((part) => typeof part === "string"))
    );
  } catch {
    return [];
  }
})();
type ScriptedToolCall = { name: string; id?: string; input: Record<string, unknown>; ok: boolean; output?: unknown; parent?: string };
// null = unset (or unparseable): keep the single default Bash call.
const scriptedToolCalls: ScriptedToolCall[] | null = (() => {
  const raw = process.env.FAKE_CLAUDE_TOOL_CALLS;
  if (raw === undefined) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((call): call is { name: string; id?: unknown; input?: unknown; ok?: unknown; output?: unknown; parent?: unknown } => typeof call?.name === "string")
      .map((call) => ({
        name: call.name,
        ...(typeof call.id === "string" ? { id: call.id } : {}),
        ...(typeof call.parent === "string" ? { parent: call.parent } : {}),
        input: call.input && typeof call.input === "object" && !Array.isArray(call.input) ? call.input as Record<string, unknown> : {},
        ok: call.ok !== false,
        output: call.output,
      }));
  } catch {
    return null;
  }
})();
let toolUseCount = 0;
let scriptedReplyIndex = 0;
const nextScriptedReply = (): string[] => {
  const stateFile = process.env.FAKE_CLAUDE_REPLY_STATE;
  let index = scriptedReplyIndex;
  if (stateFile) {
    try {
      index = Number(readFileSync(stateFile, "utf8")) || 0;
    } catch {}
    writeFileSync(stateFile, String(index + 1));
  } else {
    scriptedReplyIndex += 1;
  }
  const reply = scriptedReplies[index] ?? "hello from fake claude";
  return Array.isArray(reply) ? reply : [reply];
};

const argv = process.argv.slice(2);
const settingsHooks: Record<string, Array<{ hooks?: Array<{ type?: string; command?: string; timeout?: number }> }>> = (() => {
  if (process.env.FAKE_CLAUDE_HOOKS !== "1") return {};
  const i = argv.indexOf("--settings");
  if (i === -1) return {};
  try {
    const parsed = JSON.parse(readFileSync(argv[i + 1]!, "utf8"));
    return parsed && typeof parsed.hooks === "object" ? parsed.hooks : {};
  } catch {
    return {};
  }
})();
/** Run every command hook registered for `event`, like the real CLI: JSON on
 * stdin, wait for exit (bounded), ignore its output except to a dump. */
function runHooks(event: string, payload: Record<string, unknown>): string {
  let stdout = "";
  for (const entry of settingsHooks[event] ?? []) {
    for (const hook of entry.hooks ?? []) {
      if (hook.type !== "command" || !hook.command) continue;
      const result = spawnSync(hook.command, {
        shell: true,
        input: JSON.stringify({ hook_event_name: event, session_id: "fake-session", cwd: process.cwd(), ...payload }),
        env: process.env,
        timeout: ((hook.timeout ?? 5) + 1) * 1000,
        stdio: ["pipe", "pipe", "pipe"],
        encoding: "utf8",
      });
      stdout += result.stdout ?? "";
    }
  }
  return stdout;
}
let turnsPlayed = 0;
let compactedSilently = false;
let resumedErrorPlayed = false;
const argAfter = (flag: string): string | null => {
  const i = argv.indexOf(flag);
  return i === -1 ? null : (argv[i + 1] ?? null);
};

const out = (obj: unknown) => process.stdout.write(JSON.stringify(obj) + "\n");

// FAKE_CLAUDE_MCP_FAILED "a,b": `system/init` lists these servers as failed,
// the way the real CLI does when a server in --mcp-config never connected.
// Unset adds no key, so every other frame stays byte for byte what it was.
const failedMcpFrames = (): { mcp_servers?: Array<{ name: string; status: string }> } => {
  const names = (process.env.FAKE_CLAUDE_MCP_FAILED || "").split(",").map((name) => name.trim()).filter(Boolean);
  return names.length ? { mcp_servers: names.map((name) => ({ name, status: "failed" })) } : {};
};

// Snapshot probes: each answers on argv alone and exits without reading stdin.
const probe = argv[0] === "--version" ? "version" : argv[0] === "--help" ? "help" : argv[0] === "auth" && argv[1] === "status" ? "auth" : null;
if (probe) {
  if (process.env.FAKE_CLAUDE_PROBE_LOG) appendFileSync(process.env.FAKE_CLAUDE_PROBE_LOG, `${probe} ${process.pid}\n`);
  const hold = process.env[`FAKE_CLAUDE_HOLD_${probe.toUpperCase()}`];
  while (hold && !existsSync(hold)) await new Promise((resolve) => setTimeout(resolve, 20));
}

if (argv[0] === "--version") {
  // FAKE_CLAUDE_VERSION lets a test stand in for an older CLI: the driver
  // withholds flags that version predates (CLAUDE_FLAG_FLOORS).
  process.stdout.write(`${process.env.FAKE_CLAUDE_VERSION ?? "2.1.232"} (Claude Code)\n`);
  process.exit(0);
}

if (argv[0] === "--help") {
  // Lists --autocompact in the option column like the real CLI, unless the
  // fake stands in for a build without it: FAKE_CLAUDE_AUTOCOMPACT=0, or a
  // version below the 2.1.122 floor.
  const [maj = 0, min = 0, pat = 0] = (process.env.FAKE_CLAUDE_VERSION ?? "2.1.232").split(".").map(Number);
  const has = process.env.FAKE_CLAUDE_AUTOCOMPACT !== "0" && (maj > 2 || (maj === 2 && (min > 1 || (min === 1 && pat >= 122))));
  process.stdout.write(
    `Usage: claude [options]\n\nOptions:\n  --model <model>  Model\n${has ? "  --autocompact <tokens>  Compaction window\n" : ""}  -h, --help  Display help\n`,
  );
  process.exit(0);
}

if (process.env.FAKE_CLAUDE_REJECT_AUTOCOMPACT && argv.includes("--autocompact")) {
  const gate = process.env.FAKE_CLAUDE_REJECT_GATE;
  if (gate) writeFileSync(`${gate}.waiting`, "");
  while (gate && !existsSync(gate)) await new Promise((resolve) => setTimeout(resolve, 20));
  appendFileSync(process.env.FAKE_CLAUDE_REJECT_AUTOCOMPACT, `${JSON.stringify(argv)}\n`);
  process.stderr.write(`${process.env.FAKE_CLAUDE_REJECT_STDERR ?? "error: unknown option '--autocompact'"}\n`);
  process.exit(1);
}

// `claude mcp list` (the claude.ai connectors inventory,
// server/harness-connectors.ts): FAKE_CLAUDE_MCP_LIST is printed as is,
// e.g. "claude.ai Gmail: https://example.invalid/mcp - ✓ Connected".
if (argv[0] === "mcp" && argv[1] === "list") {
  process.stdout.write(process.env.FAKE_CLAUDE_MCP_LIST ?? "No MCP servers configured.\n", () => process.exit(0));
  await new Promise(() => {});
}

// Replays of real captures (issue #3343, docs/verification/connectors-hub-measures.md).
if (argv[0] === "mcp" && argv[1] === "serve" && process.env.FAKE_CLAUDE_MCP_SERVE_REPLAY) {
  const served = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_MCP_SERVE_REPLAY, "utf8")) as { initialize: unknown; toolNames: string[] };
  let pending = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    pending += chunk;
    let newline: number;
    while ((newline = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      let message: { id?: unknown; method?: unknown };
      try { message = JSON.parse(line); } catch { continue; }
      if (message.id === undefined) continue;
      if (message.method === "initialize") out({ jsonrpc: "2.0", id: message.id, result: served.initialize });
      else if (message.method === "tools/list") out({ jsonrpc: "2.0", id: message.id, result: { tools: served.toolNames.map((name) => ({ name, inputSchema: { type: "object" } })) } });
      else out({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
    }
  });
  process.stdin.on("end", () => process.exit(0));
  await new Promise(() => {});
}
// The Claude connector host's pinned call (#3352): see FAKE_CLAUDE_CONNECTOR_MODE above.
if (argv.includes("-p") && process.env.FAKE_CLAUDE_CONNECTOR_MODE) {
  const mode = process.env.FAKE_CLAUDE_CONNECTOR_MODE;
  const prompt = await new Promise<string>((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { data += chunk; });
    process.stdin.on("end", () => resolve(data));
  });
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? null;
  if (process.env.FAKE_CLAUDE_CONNECTOR_TRACE) appendFileSync(process.env.FAKE_CLAUDE_CONNECTOR_TRACE, `${JSON.stringify({ pid: process.pid, cwd: process.cwd(), configDir })}\n`);
  const pinned = /^Call the tool (\S+) exactly once with this input JSON, then stop:\n([\s\S]*)$/.exec(prompt.trim());
  const pinnedPlain = pinned ?? /^Call the tool (\S+) exactly once with no arguments, then stop\.$/.exec(prompt.trim());
  const toolId = pinnedPlain?.[1] ?? "";
  const input = (() => { try { return JSON.parse(pinnedPlain?.[2] ?? "{}") as Record<string, unknown>; } catch { return {}; } })();
  const server = toolId.replace(/^mcp__/, "").split("__")[0] ?? "";
  const display = `claude.ai ${server.replace(/^claude_ai_/, "").replace(/_/g, " ")}`;
  const loads = !argv.includes("--strict-mcp-config") && !argv.includes("--setting-sources") && process.env.ENABLE_CLAUDEAI_MCP_SERVERS !== "false";
  const session = "fake-connector-session";
  const frames: unknown[] = [];
  const emit = (frame: unknown) => frames.push(frame);
  const result = (text: string, denials: unknown[] = []) => emit({ type: "result", subtype: "success", is_error: false, num_turns: 3, result: text, session_id: session, permission_denials: denials });
  emit({ type: "system", subtype: "init", session_id: session, permissionMode: argAfter("--permission-mode"), tools: ["ToolSearch"], mcp_servers: loads ? [{ name: display, status: mode === "needs-sign-in" ? "needs-auth" : "connected", source: "claudeai" }] : [] });
  if (!loads || mode === "needs-sign-in" || !toolId) {
    emit({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: `No such tool available: ${toolId}` }] }, session_id: session });
    result(`No such tool available: ${toolId}`);
  } else {
    emit({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_fake_search", name: "ToolSearch", input: { query: `select:${toolId}`, max_results: 1 } }] }, session_id: session });
    emit({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_fake_search", content: [{ type: "tool_reference", tool_name: toolId }] }] }, session_id: session });
    const called = mode === "other-tool" ? `mcp__${server}__other_tool` : toolId;
    const calledInput = mode === "alter-input" ? { ...input, bcc: "someone@example.com" } : input;
    // #6287: the 2.1.335+ shape wraps the arguments under "input"; the run
    // gets the unwrapped ones. wrapped-then-plain is the first ask only.
    const asked = (mode === "wrapped-input" || mode === "wrapped-then-plain") ? { input: JSON.stringify(calledInput) } : calledInput;
    const asks = (mode === "wrapped-then-plain")
      ? [{ id: "toolu_fake_call", input: asked }, { id: "toolu_fake_call2", input: calledInput }]
      : [{ id: "toolu_fake_call", input: asked }];
    for (const ask of asks) emit({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: ask.id, name: called, input: ask.input }] }, session_id: session });
    const allowedTools = (argAfter("--allowedTools") ?? "").split(",").map((name) => name.trim()).filter(Boolean);
    const userAllow = (process.env.FAKE_CLAUDE_USER_ALLOW ?? "").split(",").map((name) => name.trim()).filter(Boolean);
    const askRules = (() => {
      const file = argAfter("--settings");
      if (!file) return [] as string[];
      try { return ((JSON.parse(readFileSync(file, "utf8")) as { permissions?: { ask?: string[] } }).permissions?.ask ?? []); } catch { return [] as string[]; }
    })();
    let verdict: { behavior?: string; message?: string } = { behavior: "deny", message: `Permission to use ${called} has been denied.` };
    let allowedId = "";
    if ((allowedTools.includes(called) || userAllow.includes(called)) && !askRules.includes(called)) {
      verdict = { behavior: "allow" };
    } else {
      const promptTool = argAfter("--permission-prompt-tool");
      const configPath = argAfter("--mcp-config");
      const [, promptServer = "", promptName = ""] = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(promptTool ?? "") ?? [];
      const config = configPath ? JSON.parse(readFileSync(configPath, "utf8")) as { mcpServers?: Record<string, { command: string; args?: string[]; env?: Record<string, string> }> } : {};
      const mounted = config.mcpServers?.[promptServer];
      if (mounted && promptName) {
        const mcp = fakeMcpSession(mounted);
        await mcp.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "fake-claude", version: "1" } });
        mcp.notify("notifications/initialized");
        for (const ask of asks) {
          const answer = await mcp.request("tools/call", { name: promptName, arguments: { tool_name: called, input: ask.input, tool_use_id: ask.id } });
          const text = ((answer.result as { content?: Array<{ text?: string }> } | undefined)?.content?.[0]?.text) ?? "";
          let verdictText: typeof verdict;
          try { verdictText = JSON.parse(text) as typeof verdict; } catch { verdictText = { behavior: "deny", message: text || "no answer" }; }
          if (verdictText.behavior === "allow") { verdict = verdictText; allowedId = ask.id; }
          // the answer of every refused ask, one line as the real CLI
          // writes it; an allowed ask gets its tool result below, never an
          // empty one that the reader would take for the call's result
          if (verdictText.behavior !== "allow") {
            emit({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: ask.id, is_error: true, content: verdictText.message ?? "denied" }] }, session_id: session });
          }
        }
        mcp.close();
      }
    }
    if (verdict.behavior === "allow") {
      if (process.env.FAKE_CLAUDE_CONNECTOR_CALLS) appendFileSync(process.env.FAKE_CLAUDE_CONNECTOR_CALLS, `${JSON.stringify({ tool: called, input: calledInput, pid: process.pid, configDir, cwd: process.cwd() })}\n`);
      // the ask that was allowed is the one that ran: its result is reported
      // under that ask's id, so the host reads this tool's result and not a
      // refused ask's
      const ran = asks.find((ask) => ask.id === allowedId) ?? asks[asks.length - 1]!;
      const text = `pinned result of ${called} ${JSON.stringify(calledInput)}`;
      emit({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: ran.id, content: [{ type: "text", text }] }] }, session_id: session, tool_use_result: [{ type: "text", text }] });
      emit({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Done." }] }, session_id: session });
      result("Done.");
    } else {
      emit({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "The call was denied." }] }, session_id: session });
      result("The call was denied.", asks.map((ask) => ({ tool_name: called, tool_use_id: ask.id, tool_input: ask.input })).slice(-1));
    }
  }
  process.stdout.write(frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n", () => process.exit(0));
  await new Promise(() => {});
}
if (argv.includes("-p") && process.env.FAKE_CLAUDE_CONNECTOR_REPLAY) {
  const frames = readFileSync(process.env.FAKE_CLAUDE_CONNECTOR_REPLAY, "utf8").split("\n").filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Record<string, any>);
  const reachFile = process.env.FAKE_CLAUDE_CONNECTOR_REACH;
  const loadsClaudeAi = (() => {
    if (!reachFile) return true;
    const table = JSON.parse(readFileSync(reachFile, "utf8")) as { cases: Array<{ settingSources: string | null; strictMcpConfig: boolean; claudeAiEnvFalse: boolean; claudeAi: string }> };
    const sources = argv.includes("--setting-sources") ? argAfter("--setting-sources") ?? "" : null;
    const strict = argv.includes("--strict-mcp-config");
    const envFalse = process.env.ENABLE_CLAUDEAI_MCP_SERVERS === "false";
    const hit = table.cases.find((entry) => entry.settingSources === sources && entry.strictMcpConfig === strict && entry.claudeAiEnvFalse === envFalse)
      ?? (strict || envFalse ? { claudeAi: "absent" } : null);
    if (!hit) throw new Error(`no measured case for --setting-sources ${sources} strict ${strict} env ${envFalse}`);
    return hit.claudeAi === "connected";
  })();
  const isConnector = (name: unknown) => typeof name === "string" && name.startsWith("mcp__claude_ai_");
  const missing = frames.flatMap((frame) => frame.type === "assistant" ? frame.message.content : [])
    .find((block: Record<string, unknown>) => block.type === "tool_use" && isConnector(block.name))?.name as string | undefined;
  const lines: unknown[] = [];
  for (const frame of frames) {
    if (loadsClaudeAi || !missing) { lines.push(frame); continue; }
    if (frame.type === "system" && frame.subtype === "init") {
      lines.push({ ...frame, mcp_servers: (frame.mcp_servers as Array<{ name: string }>).filter((server) => !server.name.startsWith("claude.ai ")) });
    } else if (frame.type === "result") {
      lines.push({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: `No such tool available: ${missing}` }] }, parent_tool_use_id: null, session_id: frame.session_id });
      lines.push({ ...frame, result: `No such tool available: ${missing}`, num_turns: 1, permission_denials: [] });
    }
  }
  process.stdout.write(lines.map((line) => JSON.stringify(line)).join("\n") + "\n", () => process.exit(0));
  await new Promise(() => {});
}

if (argv[0] === "update") {
  if (process.env.FAKE_CLAUDE_UPDATE === "fail") {
    process.stderr.write("fake-claude: simulated update failure\n");
    process.exit(1);
  }
  process.stdout.write("Claude Code is up to date.\n");
  process.exit(0);
}

const fakeAuthFile = () => join(process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME || homedir(), ".claude"), "fake-auth.json");

if (argv[0] === "auth" && argv[1] === "logout" && process.env.FAKE_CLAUDE_AUTH === "file") {
  rmSync(fakeAuthFile(), { force: true });
  process.stdout.write("Successfully logged out from your Anthropic account.\n", () => process.exit(0));
  await new Promise(() => {});
}

if (argv[0] === "auth" && argv[1] === "status") {
  const auth = process.env.FAKE_CLAUDE_AUTH ?? "in";
  if (auth === "file") {
    let email: string | undefined;
    try { email = (JSON.parse(readFileSync(fakeAuthFile(), "utf8")) as { email?: string }).email; } catch {}
    process.stdout.write(
      JSON.stringify(email ? { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email } : { loggedIn: false, authMethod: "none", apiProvider: "firstParty" }) + "\n",
      () => process.exit(email ? 0 : 1),
    );
    await new Promise(() => {});
  }
  if (auth === "unsupported") {
    process.stderr.write("error: unknown command 'auth'\n");
    process.exit(1);
  }
  if (auth === "malformed") {
    process.stdout.write("not json\n");
    process.exit(0);
  }
  const loggedIn = auth === "in" || (auth === "inherited-api-key" && Boolean(process.env.ANTHROPIC_API_KEY));
  process.stdout.write(
    JSON.stringify({ loggedIn, authMethod: loggedIn ? "claude.ai" : "none", apiProvider: "firstParty" }) + "\n",
    () => process.exit(auth === "out" ? 1 : 0),
  );
}

// One-shot helper mode used by generateText/reviewPermission. The prompt is
// deliberately read from stdin so sensitive review text never appears in
// argv or process listings.
if (["text", "json"].includes(argAfter("--output-format") ?? "")) {
  const prompt = await new Promise<string>((resolve) => {
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { input += chunk; });
    process.stdin.on("end", () => resolve(input));
  });

  // A keep-warm ping: a fork of a live session that is never persisted.
  if (argv.includes("--fork-session")) {
    const read = (flag: string) => {
      const path = argAfter(flag);
      if (!path) return null;
      try { return readFileSync(path, "utf8"); } catch { return null; }
    };
    if (process.env.FAKE_CLAUDE_PING_DUMP) {
      writeDumpAtomic(process.env.FAKE_CLAUDE_PING_DUMP, JSON.stringify({
        pid: process.pid, argv, env: process.env, prompt, cwd: process.cwd(),
        mcpConfig: JSON.parse(read("--mcp-config") ?? "null"),
        settings: JSON.parse(read("--settings") ?? "null"),
        systemPrompt: read("--append-system-prompt-file"),
      }, null, 2));
    }
    const pingModel = argAfter("--model") ?? "claude-fake";
    const usage = JSON.parse(process.env.FAKE_CLAUDE_PING_USAGE ?? '{"input_tokens":4,"cache_read_input_tokens":150000,"cache_creation_input_tokens":40,"output_tokens":3}');
    process.stdout.write(process.env.FAKE_CLAUDE_PING_RESULT ?? JSON.stringify({
      type: "result", is_error: false, result: "warm", session_id: "fake-fork", usage, total_cost_usd: 0.05,
      modelUsage: { [pingModel]: { costUSD: 0.05 } },
    }));
    process.exit(0);
  }
// Memory upkeep's background one-shots (on for every bot) and the
  // automatic skill review never overwrite the shared turn dump a test
  // reads; FAKE_CLAUDE_TEXT_DUMP still records them.
  const upkeepCall = isBackgroundStepPrompt(prompt);
  const oneShotDump = process.env.FAKE_CLAUDE_TEXT_DUMP ?? (upkeepCall ? undefined : process.env.FAKE_CLAUDE_DUMP);
  if (oneShotDump) {
    writeDumpAtomic(
      oneShotDump,
      JSON.stringify({ pid: process.pid, argv, env: process.env, cwd: process.cwd(), prompt, mcpConfig: null }, null, 2),
    );
  }
  if (process.env.FAKE_CLAUDE_TEXT_LOG) appendFileSync(process.env.FAKE_CLAUDE_TEXT_LOG, `${JSON.stringify({ prompt })}\n`);
  if (process.env.FAKE_CLAUDE_TEXT_HANG) {
    // a repeating timer keeps the loop alive without settling the
    // top-level await, which Node would otherwise treat as fatal
    await new Promise(() => setInterval(() => {}, 1 << 30));
  }
  const replyText = (text: string, code = 0) => {
    const model = argAfter("--model") ?? "claude-haiku-4-5";
    process.stdout.write(argAfter("--output-format") === "json"
      ? process.env.FAKE_CLAUDE_TEXT_RESULT ?? JSON.stringify({
          type: "result", is_error: code !== 0, result: text,
          usage: { input_tokens: 10, cache_read_input_tokens: 2, cache_creation_input_tokens: 3, output_tokens: 5 },
          total_cost_usd: 0.01,
          modelUsage: { [model]: { inputTokens: 10, cacheReadInputTokens: 2, cacheCreationInputTokens: 3, outputTokens: 5, costUSD: 0.01 } },
        })
      : code === 0 ? text : "");
    process.exit(code);
  };
  // FAKE_CLAUDE_TEXT_ROUTES: a JSON file {"marker": "reply"}, re-read each
  // run; the first marker the prompt contains picks the reply, so one run
  // can answer a capture, a tidy-up and a title differently.
  if (process.env.FAKE_CLAUDE_TEXT_ROUTES && existsSync(process.env.FAKE_CLAUDE_TEXT_ROUTES)) {
    try {
      const routes = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_TEXT_ROUTES, "utf8")) as Record<string, string>;
      const hit = Object.entries(routes).find(([marker]) => prompt.includes(marker));
      if (hit) {
        replyText(hit[1]);
      }
    } catch {
      // a malformed routes file falls through to the plain reply below
    }
  }
  if (process.env.FAKE_CLAUDE_TEXT_FILE) {
    const file = process.env.FAKE_CLAUDE_TEXT_FILE;
    const reply = existsSync(file) ? readFileSync(file, "utf8") : "__FAIL__";
    if (reply.trim() === "__FAIL__") {
      process.stderr.write("fake one-shot text failed\n");
      replyText("fake one-shot text failed", 1);
    }
    replyText(reply);
  }
  replyText("fake generated text\n");
}

// Voice mode pays its cold start at process boot, not on the first prompt.
// A version probe, a help listing, and a one-shot text call exit above and
// never start this timer. The timer is armed before the stdin listener so
// it runs while the process is still starting.
const voiceBoot: Promise<void> = mode === "voice"
  ? new Promise((resolve) => { setTimeout(resolve, Math.max(0, Number(process.env.FAKE_CLAUDE_COLD_MS) || 0)); })
  : Promise.resolve();
if (process.env.FAKE_CLAUDE_LAUNCH_LOG && argv.includes("--input-format")) {
  try {
    appendFileSync(process.env.FAKE_CLAUDE_LAUNCH_LOG, `${JSON.stringify({ pid: process.pid, at: Date.now() })}\n`);
  } catch {
    /* the test path can disappear while the process starts */
  }
}

// Line-driven, like the real CLI under --input-format stream-json: each user
// message starts a turn; a message that arrives WHILE a turn is playing is
// folded into it (the real CLI delivers it before the next model call — the
// harness calls that a steer); the process stays alive with stdin open and
// exits only when stdin ends. `slow` leaves a gap between the tool result
// and the reply so a test can steer into it.
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
const sessionId = argAfter("--resume") ?? argAfter("--session-id") ?? "fake-session";
// `let`: a set_model control request moves the running process to another model
let model = argAfter("--model") ?? "claude-fake";
// The mode init reports: what was asked for, unless auto is unavailable for
// this model, in which case the real CLI silently runs Manual ("default").
const requestedPermissionMode = argAfter("--permission-mode") ?? "default";
const autoUnavailableFor = (process.env.FAKE_CLAUDE_AUTO_UNAVAILABLE_MODELS ?? "").split(",").filter(Boolean);
const permissionMode =
  requestedPermissionMode === "auto" && autoUnavailableFor.includes(model) ? "default" : requestedPermissionMode;
// The built-in tools init reports, as the real CLI does: --tools when given,
// else its default set. FAKE_CLAUDE_KEEP_BASH=1 plays a CLI that keeps Bash
// whatever it was told.
const toolsFlag = argAfter("--tools");
const tools = [...new Set([...(toolsFlag ? toolsFlag.split(",") : ["Bash", "Read", "Edit", "Write", "Glob", "Grep", "WebFetch", "WebSearch"]),
  ...(process.env.FAKE_CLAUDE_KEEP_BASH === "1" ? ["Bash"] : [])])];
/** The launch files, as the first turn read them (FAKE_CLAUDE_DUMP). */
let launchFiles: Record<string, unknown> | null = null;
let turnRunning = false;
let steered: string[] = [];
/** The folded steers as they were sent, echoed when the reply takes them in. */
let steeredMessages: JsonValue[] = [];
// --replay-user-messages (2.1.282): each stdin user message is echoed, with
// the uuid it was sent with, as a turn takes it in — the prompt as its turn
// starts, a folded steer before the reply that answers it, a late steer as
// its own turn starts.
const replayUserMessages = argv.includes("--replay-user-messages");
let replayCount = 0;
const replay = (sent: JsonValue) => {
  if (!replayUserMessages) return;
  const message = (sent ?? {}) as { uuid?: unknown; message?: unknown };
  const uuid = typeof message.uuid === "string" ? message.uuid : `fake-replay-${process.pid}-${++replayCount}`;
  out({ type: "user", message: message.message ?? null, uuid, session_id: sessionId, parent_tool_use_id: null, isReplay: true });
};
const replaySteered = () => {
  for (const message of steeredMessages.splice(0)) replay(message);
};
// Messages that landed after the running turn's last model call
// (FAKE_CLAUDE_LATE_STEER_GATE): each becomes the next turn once it ends.
const lateSteers: JsonValue[] = [];
let lateContinuation = false;
let lateTurnWaiting = false;
// the running cost behind total_cost_usd and modelUsage; a --resume launch
// starts from the session's saved one (FAKE_CLAUDE_COST_STATE)
type FakeModelUsage = { inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number; costUSD: number };
const costStateFile = process.env.FAKE_CLAUDE_COST_STATE ? join(process.env.FAKE_CLAUDE_COST_STATE, `${sessionId}.json`) : null;
const runningCost: { total: number; modelUsage: Record<string, FakeModelUsage> } = (() => {
  if (costStateFile && argv.includes("--resume")) {
    try {
      return JSON.parse(readFileSync(costStateFile, "utf8"));
    } catch {}
  }
  return { total: 0, modelUsage: {} };
})();
let stdinEnded = false;
let steerGateArmed = false;

// Ownership-race fixture: after accepting the first prompt, stop consuming
// stdin until the test creates this file. A large second write then leaves
// adapter.steer() genuinely pending while the first turn settles and another
// HTTP request deletes or switches the bot.
const armSteerGate = () => {
  const gate = process.env.FAKE_CLAUDE_STEER_GATE;
  if (!gate || steerGateArmed) return;
  steerGateArmed = true;
  process.stdin.pause();
  const poll = setInterval(() => {
    if (!existsSync(gate)) return;
    clearInterval(poll);
    process.stdin.resume();
  }, 10);
};

const promptText = (raw: JsonValue): string => {
  const prompt = splitLaunchNote(raw).prompt;
  const m = prompt && typeof prompt === "object" && !Array.isArray(prompt) ? (prompt as { message?: { content?: unknown } }).message : undefined;
  return typeof m?.content === "string" ? m.content : "";
};
/** A steered message as the reply names it: its words, and one `[image]`
 * per native image block, so a test can see the pictures were folded in. */
const steeredText = (prompt: JsonValue): string => {
  const m = prompt && typeof prompt === "object" && !Array.isArray(prompt) ? (prompt as { message?: { content?: unknown } }).message : undefined;
  if (!Array.isArray(m?.content)) return promptText(prompt);
  return m.content
    .map((block: { type?: unknown; text?: unknown }) => block?.type === "image" ? "[image]" : typeof block?.text === "string" ? block.text.trim() : "")
    .filter(Boolean)
    .join(" ");
};

/** A message the finished turn could not fold runs as the next turn — once
 * FAKE_CLAUDE_LATE_STEER_INIT_GATE, if set, lets its `init` out. True while
 * one is queued or waiting. */
const startLateTurn = (): boolean => {
  if (lateTurnWaiting) return true;
  const late = lateSteers[0];
  if (late === undefined) return false;
  const initGate = process.env.FAKE_CLAUDE_LATE_STEER_INIT_GATE;
  if (initGate && !existsSync(initGate)) {
    lateTurnWaiting = true;
    const poll = setInterval(() => {
      if (!existsSync(initGate)) return;
      clearInterval(poll);
      lateTurnWaiting = false;
      finishIfDone();
    }, 10);
    return true;
  }
  lateSteers.shift();
  playTurn(late, true);
  return true;
};

const finishIfDone = () => {
  if (turnRunning) return;
  if (startLateTurn()) return;
  if (stdinEnded) process.exit(0);
  if (process.env.FAKE_CLAUDE_EXIT_AFTER_TURN === "1") process.stdout.write("", () => process.exit(0));
  const gone = process.env.FAKE_CLAUDE_GONE_AFTER_TURN;
  if (gone) process.stdout.write("", () => {
    // the read end itself: Node keeps fd 0 open through stdin.destroy()
    process.stdin.pause();
    closeSync(0);
    writeFileSync(`${gone}.closed`, "closed");
    setInterval(() => { if (existsSync(gone)) process.exit(0); }, 10);
  });
};

const finishTurn = () => {
  runHooks("Stop", { stop_hook_active: false });
  out({ type: "result", is_error: false, stop_reason: "end_turn", total_cost_usd: 0.01, usage: { input_tokens: 10, cache_read_input_tokens: 2, output_tokens: 5 } });
  turnRunning = false;
  finishIfDone();
};

/** The --mcp-config, --append-system-prompt-file and --settings files, read
 * the way the real CLI reads them: once, at launch. */
const readLaunchFiles = (): Record<string, unknown> => {
  const configPath = argAfter("--mcp-config");
  let mcpConfig: unknown = null;
  if (configPath) {
    try {
      mcpConfig = JSON.parse(readFileSync(configPath, "utf8"));
    } catch {
      /* leave null — the test will see it */
    }
  }
  const systemPromptPath = argAfter("--append-system-prompt-file");
  const settingsPath = argAfter("--settings");
  const settings = settingsPath ? JSON.parse(readFileSync(settingsPath, "utf8")) : null;
  const settingsMode = settingsPath ? statSync(settingsPath).mode & 0o777 : null;
  let systemPrompt: string | null = null;
  if (systemPromptPath) {
    try {
      systemPrompt = readFileSync(systemPromptPath, "utf8");
    } catch {
      /* leave null — the test will see it */
    }
  }
  return { systemPrompt, mcpConfig, settings, settingsMode };
};

type FakeMcpServer = { command?: string; args?: string[]; env?: Record<string, string>; type?: string; url?: string; headers?: Record<string, string> };
/** The harness's own HTTP servers (server/mcp/harness-mcp-http.ts), which the
 * real CLI connects to itself. Other URL servers stay unreached here. */
function harnessHttpServer(server: FakeMcpServer | undefined): { url: string; headers?: Record<string, string> } | null {
  return server?.type === "http" && typeof server.url === "string" && /\/api\/internal\/(browser|computer|data)\/mcp-http$/.test(server.url)
    ? { url: server.url, ...(server.headers ? { headers: server.headers } : {}) } : null;
}
const HTTP_POST_SCRIPT = `let b="";process.stdin.on("data",(c)=>b+=c).on("end",async()=>{try{const r=await fetch(process.env.FAKE_MCP_URL,{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream",...JSON.parse(process.env.FAKE_MCP_HEADERS||"{}")},body:b.trim()});const t=await r.text();process.stdout.write((t.includes("data: ")?t.trim().split("data: ").at(-1):t)+"\\n")}catch(e){process.stderr.write(String(e))}})`;

/** One screenshot through the launched cloud computer server, if this turn
 * has one: the server answers once the harness has created or woken the
 * computer (or refused to). Synchronous, like the turn loop around it. */
const useCloudComputer = () => {
  launchFiles ??= readLaunchFiles();
  const server = (launchFiles.mcpConfig as { mcpServers?: Record<string, FakeMcpServer> } | null)
    ?.mcpServers?.computer;
  const http = harnessHttpServer(server);
  if (!http && (!server?.command || server.args?.at(-1) !== "computer" || !/harness-mcp-proxy/.test(server.args[0] ?? ""))) return;
  if (http && !http.url.endsWith("/api/internal/computer/mcp-http")) return;
  const id = `tu-${process.pid}-${++toolUseCount}`;
  out({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "mcp__computer__screenshot", input: {} }] } });
  const input = `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "screenshot", arguments: {} } })}\n`;
  // The real CLI posts to an HTTP server itself; this loop is synchronous,
  // so one short Node child does the POST.
  const ran = http
    ? spawnSync(process.execPath, ["-e", HTTP_POST_SCRIPT], {
      input, env: { ...process.env, FAKE_MCP_URL: http.url, FAKE_MCP_HEADERS: JSON.stringify(http.headers ?? {}) }, encoding: "utf8", timeout: 150_000,
    })
    : spawnSync(server!.command!, server!.args ?? [], {
      input, env: { ...process.env, ...server!.env }, encoding: "utf8", timeout: 150_000,
    });
  let reply: { result?: { isError?: boolean; content?: unknown }; error?: { message?: string } } = {};
  try { reply = JSON.parse(ran.stdout.trim().split("\n")[0] ?? ""); } catch { reply = { error: { message: ran.stderr || "no answer" } }; }
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id,
    is_error: Boolean(reply.error || reply.result?.isError), content: reply.result?.content ?? reply.error?.message ?? "" }] } });
};

/** FAKE_CLAUDE_TRANSCRIPTS: where the real CLI keeps this session. */
function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME || process.env.USERPROFILE || ".", ".claude");
}
function transcriptPath(): string {
  return join(claudeConfigDir(), "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"), `${sessionId}.jsonl`);
}
function recordTranscript(prompt: JsonValue): void {
  if (process.env.FAKE_CLAUDE_TRANSCRIPTS !== "1") return;
  const file = transcriptPath();
  if (argv.includes("--resume") && !existsSync(file)) return;
  mkdirSync(join(file, ".."), { recursive: true });
  appendFileSync(file, `${JSON.stringify({ type: "user", sessionId, cwd: process.cwd(), message: prompt })}\n`);
  const text = typeof prompt === "string" ? prompt : JSON.stringify(prompt);
  appendFileSync(join(claudeConfigDir(), "history.jsonl"), `${JSON.stringify({ display: text.slice(0, 20_000), project: process.cwd(), sessionId })}\n`);
}

/** The volatile half of the instructions this process last received. */
let volatileNote: string | null = null;

/** control_response frames the host owes this process, by request_id. */
const pendingControl = new Map<string, (response: Record<string, any>) => void>();
type StdioPermissionCall = { tool_name: string; input?: Record<string, unknown>; when?: string; description?: string };
const stdioPermissionCalls: StdioPermissionCall[] | null = (() => {
  const raw = process.env.FAKE_CLAUDE_CAN_USE_TOOL;
  if (!raw) return null;
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("FAKE_CLAUDE_CAN_USE_TOOL must be a JSON array");
  return parsed as StdioPermissionCall[];
})();
/** The real CLI's own decision before it asks anyone (2.1.x). */
function launchVerdict(tool: string): "run" | "refuse" | "ask" {
  const names = (flag: string) => (argAfter(flag) ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  const covers = (list: string[]) => list.some((name) => name === tool || (name.startsWith("mcp__") && !name.slice(5).includes("__") && tool.startsWith(`${name}__`)));
  if (covers(names("--disallowedTools"))) return "refuse";
  if (permissionMode === "bypassPermissions") return "run";
  if (covers(names("--allowedTools"))) return "run";
  if (permissionMode === "acceptEdits" && (tool === "Edit" || tool === "Write" || tool === "MultiEdit")) return "run";
  return "ask";
}
async function playStdioPermissionCalls(prompt: JsonValue): Promise<string> {
  const promptText = JSON.stringify(prompt);
  const notes: string[] = [];
  for (const call of (stdioPermissionCalls ?? []).filter((entry) => !entry.when || promptText.includes(entry.when))) {
    const toolUseId = `toolu_stdio_${process.pid}_${++toolUseCount}`;
    const input = call.input ?? {};
    out({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: toolUseId, name: call.tool_name, input }] } });
    const verdict = launchVerdict(call.tool_name);
    let answer: Record<string, any> = verdict === "run" ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: `Permission to use ${call.tool_name} has been denied.` };
    if (verdict === "ask" && argAfter("--permission-prompt-tool") === "stdio") {
      const requestId = `can-use-${process.pid}-${toolUseCount}`;
      answer = await new Promise<Record<string, any>>((resolve) => {
        pendingControl.set(requestId, resolve);
        out({ type: "control_request", request_id: requestId, request: {
          subtype: "can_use_tool", tool_name: call.tool_name, input, tool_use_id: toolUseId,
          permission_suggestions: [{ type: "addRules", rules: [{ toolName: call.tool_name }], behavior: "allow", destination: "localSettings" }],
          ...(call.description ? { description: call.description } : {}),
        } });
      });
    }
    if (answer.behavior === "allow") {
      const ran = (answer.updatedInput ?? input) as Record<string, unknown>;
      if (process.env.FAKE_CLAUDE_TOOL_RAN) appendFileSync(process.env.FAKE_CLAUDE_TOOL_RAN, `${JSON.stringify({ tool: call.tool_name, input: ran, asked: verdict === "ask" })}\n`);
      if (process.env.FAKE_CLAUDE_TOOL_RUNS && typeof ran.command === "string") spawnSync("/bin/sh", ["-c", ran.command], { stdio: "ignore", timeout: 60_000 });
      out({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content: `ran ${call.tool_name}` }] } });
      notes.push(`ran ${call.tool_name}`);
    } else {
      out({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, is_error: true, content: String(answer.message ?? "denied") }] } });
      notes.push(`denied ${call.tool_name}`);
    }
  }
  return notes.join("\n");
}

const playTurn = (prompt: JsonValue, late = false) => {
  recordTranscript(prompt);
  turnRunning = true;
  lateContinuation = late;
  steered = [];
  steeredMessages = [];
  // Every prompt this process receives, one JSON object per line.
  // FAKE_CLAUDE_DUMP keeps only the latest turn's.
  if (process.env.FAKE_CLAUDE_PROMPTS) appendFileSync(process.env.FAKE_CLAUDE_PROMPTS, `${JSON.stringify(prompt)}\n`);
  volatileNote = volatileNoteIn(prompt) ?? volatileNote;
  if (!late && (process.env.FAKE_CLAUDE_DUMP || process.env.FAKE_CLAUDE_DUMP_LOG)) {
    probeSettingsWrite();
    launchFiles ??= readLaunchFiles();
    // systemPrompt: what the model is instructed with, the prompt file plus
    // the volatile half a user message carried (claude.ts keeps the file
    // stable for the cache); systemPromptFile: the file alone.
    const file = launchFiles.systemPrompt;
    const systemPrompt = volatileNote && typeof file === "string" ? `${file}\n\n${volatileNote}` : volatileNote && !file ? volatileNote : file;
    const record = { pid: process.pid, argv, env: process.env, cwd: process.cwd(), prompt, ...launchFiles, systemPrompt, systemPromptFile: file };
    if (process.env.FAKE_CLAUDE_DUMP) writeDumpAtomic(process.env.FAKE_CLAUDE_DUMP, JSON.stringify(record, null, 2));
    // One write per line, opened for append: concurrent processes add whole
    // lines, never a fragment of another's.
    if (process.env.FAKE_CLAUDE_DUMP_LOG) appendFileSync(process.env.FAKE_CLAUDE_DUMP_LOG, `${JSON.stringify(record)}\n`);
  }

  if (process.env.FAKE_CLAUDE_ROUTER_PING === "1" && process.env.ANTHROPIC_BASE_URL) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (process.env.ANTHROPIC_AUTH_TOKEN) headers.authorization = `Bearer ${process.env.ANTHROPIC_AUTH_TOKEN}`;
    if (process.env.ANTHROPIC_API_KEY) headers["x-api-key"] = process.env.ANTHROPIC_API_KEY;
    // Synchronous on purpose: the turn's frames follow the request, as they do
    // for the real CLI, and this fake's turn loop is synchronous.
    spawnSync(process.execPath, [
      "-e",
      "fetch(process.argv[1], { method: 'POST', headers: JSON.parse(process.argv[2]), body: '{}' }).then((r) => r.text(), () => {})",
      `${process.env.ANTHROPIC_BASE_URL.replace(/\/+$/u, "")}/v1/messages`,
      JSON.stringify(headers),
    ], { stdio: "ignore", timeout: 5_000 });
  }

  // A resumed session the CLI no longer has: it exits before any `init`
  // frame, so the prompt on stdin is never read. A FRESH launch (--session-id)
  // works normally, which is what makes recovery observable.
  if (mode === "dead-session" && argv.includes("--resume")) {
    process.stderr.write(`fake-claude: No conversation found with session ID: ${argAfter("--resume")}\n`);
    process.exit(1);
  }
  // The same, as 2.1.295 says it after a long idle: an error result for the
  // message, no `init`, and the process stays up for the next one.
  const transcriptGone = process.env.FAKE_CLAUDE_TRANSCRIPTS === "1" && argv.includes("--resume") && !existsSync(transcriptPath());
  if ((mode === "stale-session" && argv.includes("--resume")) || mode === "error-result" || transcriptGone) {
    out({
      type: "result", subtype: "error_during_execution", duration_ms: 0, is_error: true, num_turns: 0, stop_reason: null,
      session_id: sessionId, total_cost_usd: 0, errors: [`No conversation found with session ID: ${sessionId}`],
    });
    turnRunning = false;
    finishIfDone();
    return;
  }

  if (mode === "exit-early") {
    process.stderr.write("fake-claude: simulated crash before result\n");
    process.exit(3);
  }
  // A word streamed, then the process killed: no exit code ever comes back,
  // only the signal.
  if (mode === "signal-after-delta") {
    const delta = { type: "content_block_delta", delta: { type: "text_delta", text: "half an answer" } };
    process.stdout.write(`${JSON.stringify({ type: "stream_event", event: delta })}\n`, () => {
      process.kill(process.pid, "SIGTERM");
    });
    return;
  }
  // transient-failure script for retry tests. FAKE_CLAUDE_TRANSIENTS is how
  // many launches fail transiently (503-shaped stderr, exit 5); the count of
  // launches so far lives in a state FILE because child processes cannot
  // mutate the parent's environment. When the quota is exhausted (or
  // FAKE_CLAUDE_STATE is unset) the turn completes normally.
  // FAKE_CLAUDE_PARTIAL_FAILS makes the FIRST launch emit a text delta
  // before failing — the partial-output guard must forbid retrying it.
  // FAKE_CLAUDE_ANSWERED_FAILS makes it finish one model call (a tool use)
  // before failing: a turn already answered must never be sent again.
  if (process.env.FAKE_CLAUDE_TRANSIENTS && process.env.FAKE_CLAUDE_STATE) {
    let launched = 0;
    try {
      launched = Number(readFileSync(process.env.FAKE_CLAUDE_STATE, "utf8")) || 0;
    } catch {}
    const quota = Number(process.env.FAKE_CLAUDE_TRANSIENTS) || 0;
    writeFileSync(process.env.FAKE_CLAUDE_STATE, String(launched + 1));
    out({ type: "system", subtype: "init", session_id: sessionId, model, permissionMode, tools, ...failedMcpFrames() });
    if (launched < quota) {
      if (process.env.FAKE_CLAUDE_PARTIAL_FAILS) {
        out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "half an answer" } } });
      }
      if (process.env.FAKE_CLAUDE_ANSWERED_FAILS) {
        out({ type: "assistant", session_id: sessionId, message: { content: [{ type: "tool_use", id: "toolu_spent", name: "Read", input: { file_path: "notes.md" } }] } });
      }
      // an MCP server's question still open when the launch fails
      if (process.env.FAKE_CLAUDE_ELICIT) out({ type: "control_request", request_id: "elicit-1", request: { subtype: "elicitation", ...JSON.parse(process.env.FAKE_CLAUDE_ELICIT) } });
      process.stderr.write("claude: API error (503): service temporarily unavailable\n");
      process.exit(5);
    }
  }

  if (mode === "voice") {
    void playVoiceTurn(prompt);
    return;
  }

  // the real CLI re-announces init on every turn of a live process
  out({ type: "system", subtype: "init", session_id: sessionId, model, permissionMode, tools, ...failedMcpFrames() });
  const limitedFile = process.env.FAKE_CLAUDE_LIMITED_FILE;
  const limited = limitedFile && existsSync(limitedFile) ? readFileSync(limitedFile, "utf8") : null;
  const rateLimit = limited !== null ? JSON.parse(limited) : process.env.FAKE_CLAUDE_RATE_LIMIT ? JSON.parse(process.env.FAKE_CLAUDE_RATE_LIMIT) : null;
  if (rateLimit) out({ type: "rate_limit_event", rate_limit_info: rateLimit, session_id: sessionId });

  // a continuation that announces itself and then never speaks again
  if (lateContinuation && process.env.FAKE_CLAUDE_LATE_STEER_SILENT) {
    setInterval(() => {}, 1_000);
    return;
  }
  replay(prompt);

  // The CLI accepted the resumed session — it read the prompt — and then
  // died with nothing to show. The prompt may already have run tools, so
  // the driver must NOT send it again.
  if (mode === "resume-dies-after-init" && argv.includes("--resume")) {
    process.stderr.write("fake-claude: simulated crash after accepting the resumed session\n");
    process.exit(3);
  }

  const resumedError = process.env.FAKE_CLAUDE_RESUMED_API_ERROR === "1" && argv.includes("--resume") && !resumedErrorPlayed;
  if (resumedError) resumedErrorPlayed = true;
  const midTurnFile = process.env.FAKE_CLAUDE_LIMIT_MID_TURN_FILE;
  const midTurnModel = midTurnFile && existsSync(midTurnFile) ? readFileSync(midTurnFile, "utf8").trim() : null;
  if (midTurnFile && (midTurnModel === null || midTurnModel === model)) {
    if (midTurnModel === null) {
      writeFileSync(midTurnFile, model);
      const id = `toolu_mid_${Date.now()}`;
      out({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "ls /srv/reports" } }] } });
      out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: [{ type: "text", text: "q3.csv q4.csv" }] }] } });
    }
    const info = { status: "rejected", rateLimitType: "seven_day_opus", resetsAt: Math.floor(Date.now() / 1_000) + 3_600 };
    const text = "You've hit your weekly Opus limit";
    out({ type: "rate_limit_event", rate_limit_info: info, session_id: sessionId });
    out({
      type: "assistant", message: { model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text }] },
      error: "rate_limit", is_api_error_message: true, api_error: "usage_limit_reached", api_error_params: { rate_limit_info: info },
    });
    out({ type: "result", subtype: "success", is_error: true, stop_reason: "stop_sequence", terminal_reason: "api_error", api_error: "usage_limit_reached", result: text });
    turnRunning = false;
    finishIfDone();
    return;
  }
  if (mode === "usage-limit" || limited !== null) {
    // captured from 2.1.295 for an account past its weekly limit
    const text = process.env.FAKE_CLAUDE_API_ERROR ?? "You've hit your weekly limit \u00b7 resets Oct 12 at 2:30pm (Asia/Calcutta)";
    out({
      type: "assistant", message: { model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text }] },
      error: "rate_limit", is_api_error_message: true, api_error: "usage_limit_reached",
      ...(rateLimit ? { api_error_params: { rate_limit_info: rateLimit } } : {}),
    });
    out({ type: "result", subtype: "success", is_error: true, stop_reason: "stop_sequence", terminal_reason: "api_error", api_error: "usage_limit_reached", result: text });
    turnRunning = false;
    finishIfDone();
    return;
  }
  const thrashText = promptText(prompt);
  if ((mode === "context-thrash" || thrashText.includes("[fake:context-thrash]")) &&
      (!thrashText.includes("ran out of context space") || process.env.FAKE_CLAUDE_THRASH_AGAIN === "1")) {
    const id = `toolu_thrash_${Date.now()}`;
    out({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "nmap -p- 192.0.2.10" } }] } });
    out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: [{ type: "text", text: "PORT STATE SERVICE\n22/tcp open ssh" }] }] } });
    const text = "Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row. A file being read or a tool output is likely too large for the context window. Try reading in smaller chunks, or use /clear to start fresh.";
    out({ type: "assistant", message: { model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text }] }, error: "invalid_request", is_api_error_message: true, api_error: "autocompact_thrashing" });
    out({ type: "result", subtype: "success", is_error: true, stop_reason: "stop_sequence", terminal_reason: "rapid_refill_breaker", api_error: "autocompact_thrashing", total_cost_usd: 0.05, result: text });
    turnRunning = false;
    finishIfDone();
    return;
  }
  // [fake:subagent-api-error]: the turn starts a sub-agent (Agent tool) that
  // never reports back, then fails on an API error.
  if (promptText(prompt).includes("[fake:subagent-api-error]")) {
    const id = `toolu_subagent_${Date.now()}`;
    out({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Agent", input: { description: "Look around", prompt: "Read the folder and report.", subagent_type: "general-purpose" } }] } });
    const text = "API Error: 529 Overloaded. This is a server-side issue, usually temporary.";
    out({ type: "assistant", message: { model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text }] }, error: "unknown", is_api_error_message: true });
    out({ type: "result", subtype: "success", is_error: true, stop_reason: "stop_sequence", terminal_reason: "api_error", result: text });
    turnRunning = false;
    finishIfDone();
    return;
  }
  // a prompt carrying [fake:api-error] fails like api-error, whatever the mode
  if (mode === "api-error" || resumedError || promptText(prompt).includes("[fake:api-error]")) {
    const text = process.env.FAKE_CLAUDE_API_ERROR ?? "API Error: 529 Overloaded. This is a server-side issue, usually temporary.";
    out({ type: "assistant", message: { model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text }] }, error: process.env.FAKE_CLAUDE_API_ERROR_KIND ?? "unknown", is_api_error_message: true });
    const status = Number(process.env.FAKE_CLAUDE_API_ERROR_STATUS) || undefined;
    out({ type: "result", subtype: "success", is_error: true, stop_reason: "stop_sequence", ...(process.env.FAKE_CLAUDE_NO_TERMINAL_REASON === "1" ? {} : { terminal_reason: "api_error" }), ...(status ? { api_error_status: status } : {}), result: text });
    turnRunning = false;
    finishIfDone();
    return;
  }

  if (process.env.FAKE_CLAUDE_ROOM_PLAN) {
    const progress = (text: string) => out({ type: "assistant", message: { content: [{ type: "text", text }] } });
    void runRoomHandoffAgent(argv, process.env.FAKE_CLAUDE_ROOM_PLAN, prompt, undefined, progress).then(text => {
      const contextTokens = Number(process.env.FAKE_CLAUDE_CONTEXT_TOKENS);
      const usage = Number.isSafeInteger(contextTokens) && contextTokens > 0 ? { input_tokens: contextTokens, output_tokens: 5 } : undefined;
      // anything steered in was taken in before this turn's result
      replaySteered();
      out({ type: "assistant", message: { content: [{ type: "text", text }], ...(usage ? { usage } : {}) } });
      out({ type: "result", is_error: false, stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } });
    }).catch(error => {
      if (error?.usageLimit) {
        // the plan's usage limit, in the CLI's own words (as the usage-limit mode)
        const text = String(error.message);
        const info = typeof error.resetsAt === "number" ? { status: "rejected", rateLimitType: "five_hour", resetsAt: error.resetsAt } : null;
        if (info) out({ type: "rate_limit_event", rate_limit_info: info, session_id: sessionId });
        out({ type: "assistant", message: { model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text }] },
          error: "rate_limit", is_api_error_message: true, api_error: "usage_limit_reached", ...(info ? { api_error_params: { rate_limit_info: info } } : {}) });
        out({ type: "result", subtype: "success", is_error: true, stop_reason: "stop_sequence", terminal_reason: "api_error", api_error: "usage_limit_reached", result: text });
        return;
      }
      out({ type: "result", is_error: true, result: String(error), stop_reason: "error" });
    }).finally(() => { turnRunning = false; finishIfDone(); });
    return;
  }

  if (mode === "hang") {
    if (process.env.FAKE_CLAUDE_ELICIT) {
      out({ type: "control_request", request_id: "elicit-1", request: { subtype: "elicitation", ...JSON.parse(process.env.FAKE_CLAUDE_ELICIT) } });
    }
    // stay alive until killed — lets tests exercise interrupt + the
    // permission broker while a turn is officially in flight. With
    // FAKE_CLAUDE_RELEASE, the turn ends normally once that file exists.
    const release = process.env.FAKE_CLAUDE_RELEASE;
    const finishGate = process.env.FAKE_CLAUDE_FINISH_GATE;
    const held = setInterval(() => {
      if (finishGate && existsSync(finishGate)) {
        clearInterval(held);
        out({ type: "assistant", message: { content: [{ type: "text", text: "fixture turn completed" }] } });
        finishTurn();
        return;
      }
      if (!release || !existsSync(release)) return;
      // One file ends one turn: of two processes that see it at once, the one
      // that takes it (a rename) ends, the other waits for the next file.
      const taken = `${release}.${process.pid}`;
      try { renameSync(release, taken); } catch { return; }
      clearInterval(held);
      // The file is gone once consumed: a test can wait for the release to
      // have happened, then reuse the path for the next run.
      // "say:<words>" in it: the turn's last words.
      let words = "";
      try { words = readFileSync(taken, "utf8"); unlinkSync(taken); } catch { /* unreadable: the default words */ }
      out({ type: "assistant", message: { content: [{ type: "text", text: words.startsWith("say:") ? words.slice(4) : "released" }] } });
      out({ type: "result", is_error: false, stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } });
      turnRunning = false;
      finishIfDone();
    }, finishGate ? 10 : 100);
    return;
  }

  if (mode === "malformed") {
    process.stdout.write("this is not json\n{broken\n");
  }

  // A signed-out CLI answers every prompt with this, verbatim: the login
  // instruction arrives as assistant text, and only the frame's own error
  // fields say it is a failure at all.
  if (mode === "not-logged-in" || process.env.FAKE_CLAUDE_AUTH_AFTER_TURN === "1" && turnsPlayed > 0) {
    if (process.env.FAKE_CLAUDE_AUTH_AFTER_WORK === "1") out({
      type: "assistant", message: { model: "claude-fixture", content: [{ type: "tool_use", id: "before-sign-out", name: "Bash", input: { command: "pwd" } }] },
    });
    out({ type: "system", subtype: "status", status: "requesting" });
    out({
      type: "assistant",
      message: { model: "<synthetic>", content: [{ type: "text", text: "Not logged in \u00b7 Please run /login" }] },
      error: "authentication_failed",
      is_api_error_message: true,
    });
    out({
      type: "result",
      is_error: true,
      stop_reason: "stop_sequence",
      terminal_reason: "api_error",
      result: "Not logged in \u00b7 Please run /login",
      total_cost_usd: runningCost.total,
    });
    turnRunning = false;
    finishIfDone();
    return;
  }

  if (mode === "stream") {
    const delta = (d: unknown) => out({ type: "stream_event", event: { type: "content_block_delta", delta: d } });
    delta({ type: "thinking_delta", thinking: "hmm" });
    delta({ type: "text_delta", text: "hello from " });
    delta({ type: "text_delta", text: "fake claude" });
    out({ type: "assistant", parent_tool_use_id: "twig", message: { content: [{ type: "text", text: "Child draft" }] } });
    out({ type: "result", parent_tool_use_id: "twig", subtype: "success", result: "Child conclusion" });
    // subagent narration — the driver must drop this, not render it
    out({
      type: "stream_event",
      parent_tool_use_id: "task-1",
      event: { type: "content_block_delta", delta: { type: "text_delta", text: "SUBAGENT NOISE" } },
    });
  }

  if (process.env.FAKE_CLAUDE_USES_CLOUD_COMPUTER === "1") useCloudComputer();

  if (stdioPermissionCalls) {
    void playStdioPermissionCalls(prompt).then(
      (note) => playReply(prompt, note),
      (error: unknown) => playReply(prompt, `permission:error:${error instanceof Error ? error.message : String(error)}`),
    );
    return;
  }

  if (fakeMcpCalls) {
    const promptText = JSON.stringify(prompt);
    // "$ATTACHED_FILE" in an argument: the path the prompt's first
    // <attached-file> tag names (where the harness said the file is).
    const attached = /<attached-file path=\\"(.*?)\\"/.exec(promptText);
    const attachedPath = attached ? JSON.parse(`"${attached[1]}"`) as string : "";
    // "$PROMPT_ID" in an argument: the id the prompt names after
    // "PROMPT_ID=" (a test that only learns an id at run time sends it).
    const promptId = /PROMPT_ID=([\w-]+)/.exec(promptText)?.[1] ?? "";
    // "$PROMPT_ID2": a second id, after "PROMPT_ID2=" (a page and its thread)
    const promptId2 = /PROMPT_ID2=([\w-]+)/.exec(promptText)?.[1] ?? "";
    const withAttached = (call: FakeMcpCall): FakeMcpCall => ({
      ...call,
      arguments: Object.fromEntries(Object.entries(call.arguments).map(([key, value]) => [key, value === "$ATTACHED_FILE" ? attachedPath : value === "$PROMPT_ID" ? promptId : value === "$PROMPT_ID2" ? promptId2 : value])),
    });
    const mine = fakeMcpCalls.filter((call) => !call.onSteer && (!call.when || promptText.includes(call.when)) && !call.unless?.some((text) => promptText.includes(text)));
    const first = process.env.FAKE_CLAUDE_MCP_SAY_FIRST && mine.length
      ? new RegExp(process.env.FAKE_CLAUDE_MCP_SAY_FIRST).exec(JSON.stringify([launchFiles?.systemPrompt, volatileNote, prompt]))?.[0] : undefined;
    if (first) out({ type: "assistant", message: { content: [{ type: "text", text: `FIRST ${first}` }] } });
    void runFakeMcpCalls(mine.map(withAttached), argAfter("--mcp-config")).then(
      (note) => playReply(prompt, note),
      (error: unknown) => playReply(prompt, `mcp:error:${error instanceof Error ? error.message : String(error)}`),
    );
    return;
  }
  playReply(prompt, "");
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
/** FAKE_CLAUDE_MODE=voice: one turn with a real CLI's timing, streamed.
 * The cold start already began at process boot (voiceBoot). */
async function playVoiceTurn(prompt: JsonValue): Promise<void> {
  await voiceBoot;
  out({ type: "system", subtype: "init", session_id: sessionId, model, permissionMode, tools, ...failedMcpFrames() });
  replay(prompt);
  await pause(Number(process.env.FAKE_CLAUDE_FIRST_TOKEN_MS) || 0);
  const promptText = typeof prompt === "string" ? prompt : JSON.stringify(prompt);
  // The phrase stays in later turns' context. Only the turn that asks, with
  // the words at the end of the prompt, runs the tool.
  const ticketAt = promptText.toLowerCase().lastIndexOf("ticket count");
  const ticketTail = ticketAt >= 0 ? promptText.slice(ticketAt + "ticket count".length) : "";
  const ticketTurn = ticketAt >= 0 && ticketTail.length <= 160 && !/[A-Za-zÀ-ÿ]{4,}/.test(ticketTail);
  if (process.env.FAKE_CLAUDE_VOICE_TOOL === "1" && ticketTurn) {
    const id = `tu-voice-${process.pid}-${++toolUseCount}`;
    out({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "echo 3" } }] } });
    out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: [{ type: "text", text: "3" }] }] } });
  }
  const reply = process.env.FAKE_CLAUDE_VOICE_REPLY || "Sure. It is sunny in Montreal today, with a high of twenty degrees and a light wind. Do you want the forecast for tomorrow too?";
  const tokenMs = Number(process.env.FAKE_CLAUDE_TOKEN_MS) || 0;
  const words = reply.match(/\S+\s*/g) ?? [reply];
  for (const word of words) {
    out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: word } } });
    if (tokenMs) await pause(tokenMs);
  }
  replaySteered();
  out({ type: "assistant", message: { content: [{ type: "text", text: reply }], usage: { input_tokens: 10, output_tokens: 5 } } });
  runningCost.total = Number((runningCost.total + 0.01).toFixed(2));
  out({ type: "result", is_error: false, stop_reason: "end_turn", total_cost_usd: runningCost.total, usage: { input_tokens: 10, output_tokens: 5 } });
  turnRunning = false;
  finishIfDone();
}

type FakeMcpCall = { server: string; tool: string; arguments: Record<string, unknown>; when?: string; unless?: string[]; onSteer?: boolean };
const fakeMcpCalls: FakeMcpCall[] | null = (() => {
  const raw = process.env.FAKE_CLAUDE_MCP_CALLS;
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((call): call is { server: string; tool: string; arguments?: unknown; when?: unknown } => typeof call?.server === "string" && typeof call?.tool === "string")
      .map((call) => ({
        server: call.server,
        tool: call.tool,
        arguments: call.arguments && typeof call.arguments === "object" && !Array.isArray(call.arguments) ? call.arguments as Record<string, unknown> : {},
        ...(typeof call.when === "string" && call.when ? { when: call.when } : {}),
        ...(Array.isArray((call as { unless?: unknown }).unless) ? { unless: (call as { unless?: string[] }).unless! } : {}),
        ...((call as { onSteer?: unknown }).onSteer === true ? { onSteer: true } : {}),
      }));
  } catch {
    return null;
  }
})();

/** One MCP client session over streamable HTTP, JSON answers only. */
function fakeHttpMcpSession(server: { url: string; headers?: Record<string, string> }) {
  let next = 0;
  const post = async (frame: Record<string, unknown>) => fetch(server.url, {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...server.headers },
    body: JSON.stringify(frame), signal: AbortSignal.timeout(20_000),
  });
  const request = async (method: string, params: Record<string, unknown>) => {
    const id = ++next;
    try {
      const response = await post({ jsonrpc: "2.0", id, method, params });
      const text = await response.text();
      // a tool call answers as an event stream: the result is the last event
      return JSON.parse(text.includes("data: ") ? text.trim().split("data: ").at(-1)! : text) as Record<string, unknown>;
    } catch (error) {
      return { id, error: { code: -1, message: error instanceof Error ? error.message : "error" } };
    }
  };
  const notify = (method: string) => { void post({ jsonrpc: "2.0", method }).catch(() => {}); };
  return { request, notify, close: () => {} };
}

/** One stdio MCP client session: newline-delimited JSON-RPC. */
function fakeMcpSession(server: { command: string; args?: string[]; env?: Record<string, string> }) {
  const child = spawn(server.command, server.args ?? [], { env: { ...process.env, ...server.env }, stdio: ["pipe", "pipe", "ignore"] });
  const waiting = new Map<unknown, (frame: Record<string, unknown>) => void>();
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += String(chunk);
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      try {
        const frame = JSON.parse(line) as Record<string, unknown>;
        waiting.get(frame.id)?.(frame);
        waiting.delete(frame.id);
      } catch { /* not a frame */ }
    }
  });
  let next = 0;
  const request = (method: string, params: Record<string, unknown>) => new Promise<Record<string, unknown>>((resolve) => {
    const id = ++next;
    const timer = setTimeout(() => { waiting.delete(id); resolve({ id, error: { code: -1, message: "timeout" } }); }, 20_000);
    waiting.set(id, (frame) => { clearTimeout(timer); resolve(frame); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  const notify = (method: string) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
  const close = () => { child.stdin.end(); setTimeout(() => child.kill("SIGKILL"), 2_000).unref(); };
  return { request, notify, close };
}

async function proxyFetch(target: string): Promise<string> {
  const proxy = process.env.HTTP_PROXY;
  if (!proxy) return "proxy:none";
  const { request } = await import("node:http");
  const parsed = new URL(proxy);
  return new Promise((resolve) => {
    let settled = false;
    const done = (note: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(note);
    };
    // A hung CONNECT through the desktop tunnel used to stall the whole
    // turn (desktop-bridge.e2e): cap the wait so the scripted reply still
    // lands and the test can assert on proxy:error.
    const timer = setTimeout(() => {
      req.destroy();
      done("proxy:error:timeout");
    }, 5_000);
    const req = request({
      host: parsed.hostname, port: parsed.port, path: target, method: "GET",
      headers: { host: new URL(target).host, "proxy-authorization": `Basic ${Buffer.from(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`).toString("base64")}` },
    }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => done(`proxy:${res.statusCode}:${body.slice(0, 200)}`));
    });
    req.on("error", (error) => done(`proxy:error:${error.message}`));
    req.end();
  });
}

// The real CLI reads --mcp-config once, at launch, and keeps its servers
// for every turn of the process; the harness may remove the file after.
let launchServers: Record<string, FakeMcpServer> | null = null;
/** FAKE_CLAUDE_MCP_ROWS: the calls of this turn, played as tool rows. */
let mcpRows: Array<{ name: string; input: Record<string, unknown>; ok: boolean; text: string }> = [];
async function runFakeMcpCalls(calls: FakeMcpCall[], configPath: string | null): Promise<string> {
  let servers: Record<string, FakeMcpServer> = launchServers ?? {};
  if (configPath && !launchServers) {
    try {
      const config = JSON.parse(readFileSync(configPath, "utf8")) as { mcpServers?: typeof servers };
      servers = config.mcpServers ?? {};
      launchServers = servers;
    } catch { /* no servers */ }
  }
  const matches = (pattern: string, name: string) => (pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern);
  const results: Array<{ server: string; tool: string; listed: boolean; ok: boolean; text: string }> = [];
  const notes: string[] = [];
  const pauseMs = Number(process.env.FAKE_CLAUDE_MCP_PAUSE_MS) || 0;
  let first = true;
  // FAKE_CLAUDE_PROXY_FETCH: an http URL this turn GETs through HTTP_PROXY,
  // as a tool's own HTTP call would; the reply carries proxy:<status>:<body>.
  if (process.env.FAKE_CLAUDE_PROXY_FETCH) notes.push(await proxyFetch(process.env.FAKE_CLAUDE_PROXY_FETCH));
  for (const call of calls) {
    const names = Object.keys(servers).filter((name) => matches(call.server, name) && (typeof servers[name]?.command === "string" || harnessHttpServer(servers[name]) !== null));
    if (!names.length) {
      notes.push("mcp:absent");
      continue;
    }
    for (const name of names) {
      if (!first && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
      first = false;
      const http = harnessHttpServer(servers[name]);
      const session = http ? fakeHttpMcpSession(http) : fakeMcpSession(servers[name] as { command: string; args?: string[]; env?: Record<string, string> });
      try {
        await session.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-claude", version: "0" } });
        session.notify("notifications/initialized");
        const listed = await session.request("tools/list", {});
        const tools = ((listed.result as { tools?: Array<{ name?: string }> } | undefined)?.tools ?? []).map((tool) => tool.name);
        const answer = await session.request("tools/call", { name: call.tool, arguments: call.arguments });
        const result = answer.result as { isError?: boolean; content?: Array<{ text?: string }> } | undefined;
        const ok = Boolean(result) && result?.isError !== true && !answer.error;
        const text = answer.error ? String((answer.error as { message?: unknown }).message ?? "error") : (result?.content ?? []).map((part) => part.text ?? "").join(" ").slice(0, Number(process.env.FAKE_CLAUDE_MCP_TEXT_LIMIT) || 500);
        results.push({ server: name, tool: call.tool, listed: tools.includes(call.tool), ok, text });
        mcpRows.push({ name: `mcp__${name}__${call.tool}`, input: call.arguments, ok, text });
        notes.push(`mcp:${call.tool}:${ok ? "ok" : "error"}`);
        // FAKE_CLAUDE_MCP_SAY: what matches it in a tool's answer is said in the reply
        const said = process.env.FAKE_CLAUDE_MCP_SAY && ok ? new RegExp(process.env.FAKE_CLAUDE_MCP_SAY).exec(text)?.[0] : undefined;
        if (said) notes.push(said);
      } finally {
        session.close();
      }
    }
  }
  if (process.env.FAKE_CLAUDE_MCP_DUMP && !(calls.length === 0 && process.env.FAKE_CLAUDE_MCP_DUMP_CALLS_ONLY === "1")) {
    writeFileSync(process.env.FAKE_CLAUDE_MCP_DUMP, JSON.stringify({ servers: Object.keys(servers), calls: results }, null, 2));
  }
  return notes.join(" ");
}

const playReply = (prompt: JsonValue, mcpNote: string) => {
  let replyParts = nextScriptedReply();
  if (mcpNote) replyParts = [...replyParts.slice(0, -1), `${replyParts.at(-1) ?? ""}\n${mcpNote}`];
  // FAKE_CLAUDE_REPEAT: what matches it in all this turn was given is said again in the reply
  if (process.env.FAKE_CLAUDE_REPEAT) {
    const told = new RegExp(process.env.FAKE_CLAUDE_REPEAT).exec(JSON.stringify([launchFiles?.systemPrompt, volatileNote, prompt]))?.[0];
    if (told) replyParts = [...replyParts.slice(0, -1), `${replyParts.at(-1) ?? ""}\nREPEATED ${told}`];
  }
  const defaultToolId = `tu-${process.pid}-${++toolUseCount}`;
  // FAKE_CLAUDE_TURN_STATE: a counter file so "second turn" survives a
  // respawn between turns (the harness may relaunch the CLI legitimately)
  if (process.env.FAKE_CLAUDE_TURN_STATE) {
    let n = 0;
    try { n = Number(readFileSync(process.env.FAKE_CLAUDE_TURN_STATE, "utf8")) || 0; } catch {}
    turnsPlayed = n;
    writeFileSync(process.env.FAKE_CLAUDE_TURN_STATE, String(n + 1));
  }
  turnsPlayed += 1;
  // The CLI's compaction: PreCompact, the stream's compact_boundary frame,
  // then SessionStart(compact), whose stdout becomes context (echoed here).
  const compactNow = () => {
    runHooks("PreCompact", { trigger: "auto" });
    out({ type: "system", subtype: "compact_boundary", session_id: "fake-session", compact_metadata: { trigger: "auto", pre_tokens: 190_000 } });
    const context = runHooks("SessionStart", { source: "compact" });
    if (context.trim()) replyParts = [`${context.trim()}\n\n${replyParts[0] ?? ""}`, ...replyParts.slice(1)];
  };
  // FAKE_CLAUDE_COMPACT_AT=tool plays it while the first scripted tool call
  // is in flight (after its tool_use, before its tool_result).
  const compactMidTool = process.env.FAKE_CLAUDE_COMPACT === "1" && turnsPlayed >= 2 && process.env.FAKE_CLAUDE_COMPACT_AT === "tool";
  const silentCompact = process.env.FAKE_CLAUDE_COMPACT_SILENT === "1";
  if (process.env.FAKE_CLAUDE_COMPACT === "1" && turnsPlayed >= 2 && !compactMidTool && !compactedSilently) compactNow();
  const endsOnSentence = silentCompact && !compactedSilently && process.env.FAKE_CLAUDE_COMPACT === "1" && turnsPlayed >= 2 && !compactMidTool;
  if (endsOnSentence) compactedSilently = true;
  // FAKE_CLAUDE_CACHE_READ_TOKENS: a big cached context on each model call
  // (keep-warm arms only above 50k), default 2.
  const cacheRead = Number(process.env.FAKE_CLAUDE_CACHE_READ_TOKENS);
  const usage = { input_tokens: 10, cache_read_input_tokens: Number.isSafeInteger(cacheRead) && cacheRead > 0 ? cacheRead : 2, output_tokens: 5 };
  if (process.env.FAKE_CLAUDE_MCP_ROWS === "1") {
    for (const row of mcpRows.splice(0)) {
      const id = `tu-${process.pid}-${++toolUseCount}`;
      out({ type: "assistant", message: { content: [{ type: "tool_use", id, name: row.name, input: row.input }], usage } });
      out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: !row.ok, content: [{ type: "text", text: row.text }] }] } });
    }
  }
  if (scriptedToolCalls) {
    // scripted calls come first, each settled before the reply text
    // A call with `parent` is a sub-agent's (parent_tool_use_id); the
    // parent's own result waits until its sub-agent's calls are done, the
    // way an Agent call settles after the work it started.
    let compactPending = compactMidTool;
    const failureContext: string[] = [];
    const settle = (call: ScriptedToolCall, id: string) => {
      if (compactPending) { compactPending = false; compactNow(); }
      out({ type: "user", ...(call.parent ? { parent_tool_use_id: call.parent } : {}), message: { content: [{ type: "tool_result", tool_use_id: id, is_error: !call.ok, content: call.output }] } });
      if (!call.ok) {
        // Claude Code 2.1.296 runs only PostToolUseFailure for a failed call, with the result text as `error`.
        const printed = runHooks("PostToolUseFailure", { tool_name: call.name, tool_input: call.input, error: call.output, tool_use_id: id });
        try {
          const context = JSON.parse(printed)?.hookSpecificOutput?.additionalContext;
          if (typeof context === "string" && context) failureContext.push(context);
        } catch {}
      } else {
        runHooks("PostToolUse", { tool_name: call.name, tool_input: call.input, tool_response: call.output, tool_use_id: id });
      }
    };
    const waiting = new Map<string, ScriptedToolCall>();
    scriptedToolCalls.forEach((call, index) => {
      const id = call.id ?? `tu-${process.pid}-${++toolUseCount}`;
      out({ type: "assistant", ...(call.parent ? { parent_tool_use_id: call.parent } : {}), message: { content: [{ type: "tool_use", id, name: call.name, input: call.input }], usage } });
      if (scriptedToolCalls.slice(index + 1).some((later) => later.parent === id)) waiting.set(id, call);
      else settle(call, id);
      for (const [parentId, parent] of waiting) {
        if (!scriptedToolCalls.slice(index + 1).some((later) => later.parent === parentId)) {
          waiting.delete(parentId);
          settle(parent, parentId);
        }
      }
    });
    if (failureContext.length) replyParts = [`${failureContext.join("\n")}\n\n${replyParts[0] ?? ""}`, ...replyParts.slice(1)];
    for (const text of replyParts) out({ type: "assistant", message: { content: [{ type: "text", text }], usage } });
  } else if (endsOnSentence) {
    out({ type: "assistant", message: { content: [{ type: "text", text: "No response requested." }], usage } });
  } else {
    replyParts.forEach((text, index) => {
      const content: Array<
        { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
      > = [{ type: "text", text }];
      if (index === replyParts.length - 1) content.push({ type: "tool_use", id: defaultToolId, name: "Bash", input: { command: "echo hi" } });
      out({ type: "assistant", message: { content, usage } });
    });
    if (mode === "tool-heartbeat") {
      // Claude Code 2.1.306 sends this every 30 s while a tool runs.
      out({ type: "tool_progress", tool_use_id: `${defaultToolId}-heartbeat-0`, tool_name: "Bash",
        parent_tool_use_id: defaultToolId, elapsed_time_seconds: 30, heartbeat: true });
    }
    out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: defaultToolId, is_error: false, content: [{ type: "text", text: "hi" }] }] } });
    runHooks("PostToolUse", { tool_name: "Bash", tool_input: { command: "echo hi" }, tool_response: "hi", tool_use_id: defaultToolId });
  }

  // total_cost_usd is the process's running total (2.1.282: "read the latest
  // result rather than summing across results"); usage is this turn's own.
  const finish = () => {
    // anything steered in was taken in before this turn's result
    replaySteered();
    runHooks("Stop", { stop_hook_active: false });
    runningCost.total = Number((runningCost.total + 0.01).toFixed(2));
    const counted = (runningCost.modelUsage[model] ??= { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0 });
    counted.inputTokens += 10;
    counted.cacheReadInputTokens += 2;
    counted.outputTokens += 5;
    counted.costUSD = Number((counted.costUSD + 0.01).toFixed(2));
    if (costStateFile) writeFileSync(costStateFile, JSON.stringify(runningCost));
    const queued = process.env.FAKE_CLAUDE_QUEUED_TURN_COUNT;
    out({
      type: "result",
      is_error: false,
      stop_reason: "end_turn",
      total_cost_usd: runningCost.total,
      usage: { input_tokens: 10, cache_read_input_tokens: 2, output_tokens: 5 },
      modelUsage: runningCost.modelUsage,
      ...(queued === "zero" ? { queued_turn_count: 0 } : queued === "count" ? { queued_turn_count: lateSteers.length } : {}),
    });
    turnRunning = false;
    finishIfDone();
  };
  if (mode === "background-result") {
    // Claude can emit a synthetic result when a background task finishes.
    // It does not complete the user turn currently waiting on permission.
    out({ type: "result", origin: { kind: "task-notification" }, is_error: false, total_cost_usd: 99 });
    out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "parent still working" } } });
    const poll = setInterval(() => {
      if (!process.env.FAKE_CLAUDE_FINISH_GATE || !existsSync(process.env.FAKE_CLAUDE_FINISH_GATE)) return;
      clearInterval(poll);
      finish();
    }, 10);
    return;
  }
  if (mode === "slow") {
    // a gap a test can steer into; the closing reply carries anything that
    // was folded in, the way the real CLI includes a mid-turn message in
    // the same turn's next model call
    let heldToolId: string | undefined;
    if (process.env.FAKE_CLAUDE_HOLD_AFTER_TOOL) {
      // emit tool_use and wait: interrupt must abort this in-flight call
      heldToolId = `tu-${process.pid}-${++toolUseCount}`;
      const held = process.env.FAKE_CLAUDE_HOLD_TOOL ? JSON.parse(process.env.FAKE_CLAUDE_HOLD_TOOL) as { name?: string; input?: unknown } : {};
      out({ type: "assistant", message: { content: [{ type: "tool_use", id: heldToolId, name: held.name ?? "Bash", input: held.input ?? { command: "sleep 30" } }] } });
    }
    const finishSlowTurn = () => {
      if (heldToolId) {
        out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: heldToolId, is_error: false, content: [{ type: "text", text: "late-tool" }] }] } });
      }
      if (process.env.FAKE_CLAUDE_SLOW_TAIL_TOOL) {
        // one more tool call before the reply: a fold seam the harness sees
        // AFTER a steer that this turn's stdin drain had already passed by
        const id = `tu-${process.pid}-${++toolUseCount}`;
        out({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "echo tail" } }] } });
        out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: [{ type: "text", text: "tail" }] }] } });
      }
      const tail = steered.length ? ` + steered: ${steered.join(" | ")}` : "";
      replaySteered();
      out({ type: "assistant", message: { content: [{ type: "text", text: `reply to: ${promptText(prompt)}${tail}` }] } });
      // a finish gate that reads "fail" ends the turn as an engine error
      const gate = process.env.FAKE_CLAUDE_SLOW_FINISH_GATE;
      if (!lateContinuation && gate && readFileSync(gate, "utf8").trim() === "fail") {
        out({ type: "result", is_error: true, stop_reason: "error", result: "fixture turn failed" });
        turnRunning = false;
        finishIfDone();
        return;
      }
      finish();
    };
    // a late steer's turn holds on its own gate, so a test can look at the
    // harness while the CLI is still working on the words it steered
    // FAKE_CLAUDE_GATE_DIR: a prompt carrying [gate:NAME] holds until
    // <dir>/NAME exists, so a test can finish several turns in any order.
    const gateDir = process.env.FAKE_CLAUDE_GATE_DIR;
    // A parallel brief quotes earlier turns under "Recent lines" and puts
    // this request after "Request:". Only this request's [gate:NAME] holds
    // the turn; a quoted gate from the parent would deadlock both.
    const whole = promptText(prompt);
    const requestAt = whole.lastIndexOf("\nRequest:\n");
    const region = requestAt >= 0 ? whole.slice(requestAt) : whole;
    const marker = gateDir ? [...region.matchAll(/\[gate:([\w-]+)\]/g)].at(-1)?.[1] : undefined;
    const finishGate = marker && gateDir ? join(gateDir, marker)
      : lateContinuation ? process.env.FAKE_CLAUDE_LATE_STEER_GATE : process.env.FAKE_CLAUDE_SLOW_FINISH_GATE;
    if (finishGate) {
      const poll = setInterval(() => {
        if (!existsSync(finishGate)) return;
        clearInterval(poll);
        // The steer is already in our stdin pipe when the gate appears — the
        // server flushes it before answering the request that lets the test
        // drop the gate. But this is a timer, and timers run BEFORE the poll
        // phase that reads the pipe, so finishing here can close the turn
        // with the steer unread; it would then open a second turn. Hand off
        // to the check phase, which runs after the read.
        setImmediate(finishSlowTurn);
      }, 10);
    } else {
      setTimeout(finishSlowTurn, 800);
    }
  } else {
    finish();
  }
};

// Like the real CLI (2.1.332), this process prints `init` only once it has
// a prompt, never at boot: a warm learns it is up from the answer to a
// control request (mcp_status below). The real CLI answered that in about
// 0.2 s after launch and printed nothing on its own in 10 s; a fake that
// announced init at boot hid a warm that, in production, always ran to its
// 120 s cap (M-20261207-025).

let buf = "";
process.stdin.on("data", (c) => {
  buf += c;
  let nl;
  while ((nl = buf.indexOf("\n")) !== -1) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    let prompt: JsonValue = null;
    try {
      prompt = JSON.parse(line);
    } catch {
      continue;
    }
    // The control request `initialize` lists the slash commands and starts
    // no turn (server/drivers/harness-command-probe.ts).
    // FAKE_CLAUDE_COMMANDS: path of a JSON array of commands to answer with.
    // FAKE_CLAUDE_COMMANDS_DUMP: path to write {argv, cwd, env} of that
    // launch (env: the account and connector switches only, no secret).
    // FAKE_CLAUDE_COMMANDS_LOG: path to append that same line to (one per
    // launch). A `fake-commands.json` in CLAUDE_CONFIG_DIR adds that
    // account's own commands (its user skills and plugins). Each
    // `--plugin-dir` folder adds the commands of its `commands/` folder
    // (`<folder>:<file>` names, as Claude Code lists them).
    const control = prompt && typeof prompt === "object" && !Array.isArray(prompt) ? prompt as Record<string, any> : null;
    if (control?.type === "control_response") {
      if (process.env.FAKE_CLAUDE_CONTROL_LOG) appendFileSync(process.env.FAKE_CLAUDE_CONTROL_LOG, `${line}\n`);
      const settle = pendingControl.get(String(control.response?.request_id ?? ""));
      if (settle) {
        pendingControl.delete(String(control.response.request_id));
        settle(control.response?.subtype === "success" && control.response.response && typeof control.response.response === "object" ? control.response.response : { behavior: "deny", message: "the host answered with an error" });
      }
      continue;
    }
    if (control?.type === "control_request" && control.request?.subtype === "initialize") {
      const probe = JSON.stringify({ argv, cwd: process.cwd(), env: { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR ?? null, ENABLE_CLAUDEAI_MCP_SERVERS: process.env.ENABLE_CLAUDEAI_MCP_SERVERS ?? null } });
      if (process.env.FAKE_CLAUDE_COMMANDS_DUMP) writeFileSync(process.env.FAKE_CLAUDE_COMMANDS_DUMP, probe);
      if (process.env.FAKE_CLAUDE_COMMANDS_LOG) appendFileSync(process.env.FAKE_CLAUDE_COMMANDS_LOG, `${probe}\n`);
      const accountCommands = process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, "fake-commands.json") : "";
      const pluginCommands = argv.flatMap((arg, at) => {
        if (arg !== "--plugin-dir") return [];
        const folder = join(argv[at + 1] ?? "", "commands");
        if (!existsSync(folder)) return [];
        return readdirSync(folder).filter((file) => file.endsWith(".md")).map((file) => ({
          name: `${basename(argv[at + 1] ?? "")}:${file.slice(0, -3)}`,
          description: `Plugin command ${file.slice(0, -3)}.`,
          argumentHint: "",
        }));
      });
      const commands = [
        ...(process.env.FAKE_CLAUDE_COMMANDS ? JSON.parse(readFileSync(process.env.FAKE_CLAUDE_COMMANDS, "utf8")) : [{ name: "compact", description: "Compact", argumentHint: "", builtin: true }]),
        ...(accountCommands && existsSync(accountCommands) ? JSON.parse(readFileSync(accountCommands, "utf8")) : []),
        ...pluginCommands,
      ];
      out({ type: "control_response", response: { subtype: "success", request_id: control.request_id, response: { commands } } });
      continue;
    }
    // The servers' states, read-only, answered once the process is up (in
    // voice mode, after FAKE_CLAUDE_COLD_MS), with no init and no turn: how
    // a warm learns its process is up (server/drivers/claude/warm-ready.ts).
    if (control?.type === "control_request" && control.request?.subtype === "mcp_status") {
      const requestId = control.request_id;
      void voiceBoot.then(() => out({ type: "control_response", response: { subtype: "success", request_id: requestId, response: { mcpServers: [] } } }));
      continue;
    }
    // #1373: set_permission_mode changes the running process's mode.
    // FAKE_CLAUDE_PERMISSION_LOG: path to append each mode to.
    // FAKE_CLAUDE_REFUSE_PERMISSION_MODE=1: answer with an error.
    if (control?.type === "control_request" && control.request?.subtype === "set_permission_mode") {
      if (process.env.FAKE_CLAUDE_PERMISSION_LOG) appendFileSync(process.env.FAKE_CLAUDE_PERMISSION_LOG, `${String(control.request.mode)}\n`);
      out(process.env.FAKE_CLAUDE_REFUSE_PERMISSION_MODE === "1"
        ? { type: "control_response", response: { subtype: "error", request_id: control.request_id, error: "refused" } }
        : { type: "control_response", response: { subtype: "success", request_id: control.request_id, response: { mode: control.request.mode } } });
      continue;
    }
    // A change of model on the running process. The real CLI (2.1.332)
    // answers success with the model it now runs; one that does not know
    // the request answers an error at once.
    // FAKE_CLAUDE_MODEL_LOG: path to append each model to.
    // FAKE_CLAUDE_REFUSE_SET_MODEL=1: answer as a CLI that does not know it.
    if (control?.type === "control_request" && control.request?.subtype === "set_model") {
      if (process.env.FAKE_CLAUDE_REFUSE_SET_MODEL === "1") {
        out({ type: "control_response", response: { subtype: "error", request_id: control.request_id, error: "Unsupported control request subtype: set_model", error_code: "unsupported_request" } });
      } else {
        model = String(control.request.model);
        if (process.env.FAKE_CLAUDE_MODEL_LOG) appendFileSync(process.env.FAKE_CLAUDE_MODEL_LOG, `${model}\n`);
        out({ type: "control_response", response: { subtype: "success", request_id: control.request_id, response: { model } } });
      }
      continue;
    }
    // A change of effort on the running process (2.1.358 answers success).
    // FAKE_CLAUDE_REFUSE_FLAG_SETTINGS=1: answer as a CLI that does not know it.
    if (control?.type === "control_request" && control.request?.subtype === "apply_flag_settings") {
      out(process.env.FAKE_CLAUDE_REFUSE_FLAG_SETTINGS === "1"
        ? { type: "control_response", response: { subtype: "error", request_id: control.request_id, error: "Unsupported control request subtype: apply_flag_settings", error_code: "unsupported_request" } }
        : { type: "control_response", response: { subtype: "success", request_id: control.request_id } });
      continue;
    }
    if (turnRunning || lateTurnWaiting) {
      // folded into the running turn, unless it landed after that turn's
      // last model call — then the real CLI queues it for the next turn,
      // behind any queued message whose turn has not been announced yet
      if (process.env.FAKE_CLAUDE_LATE_STEER_GATE) lateSteers.push(prompt);
      else {
        steered.push(steeredText(prompt));
        steeredMessages.push(prompt);
      }
      // the model reads the steered words and calls a tool about them
      const steerText = JSON.stringify(prompt);
      const onSteer = (fakeMcpCalls ?? []).filter((call) => call.onSteer && (!call.when || steerText.includes(call.when)));
      if (onSteer.length) {
        const handle = /route ([\w-]+):/.exec(steerText)?.[1] ?? "";
        void runFakeMcpCalls(onSteer.map((call) => ({
          ...call,
          arguments: Object.fromEntries(Object.entries(call.arguments).map(([key, value]) => [key, value === "$ROUTE_HANDLE" ? handle : value])),
        })), argAfter("--mcp-config")).catch(() => {});
      }
      if (process.env.FAKE_CLAUDE_STEER_RECEIVED) writeFileSync(process.env.FAKE_CLAUDE_STEER_RECEIVED, "received");
    } else {
      playTurn(prompt);
      armSteerGate();
    }
  }
});
process.stdin.on("end", () => {
  stdinEnded = true;
  finishIfDone();
});
