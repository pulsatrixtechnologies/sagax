/** Claude CLI process spawn and Session object (#1383). */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cliToLaunch } from "../../cli-version-probe.ts";
import { killCliTree, spawnCli } from "../../procs.ts";
import { MiB, warmResourcePerson, warmResources } from "../../resources/warm-resources.ts";
import { retireClosedWarmProcess } from "../../resources/warm-process.ts";
import { promptHalves, sectionFingerprints } from "../prompt-split.ts";
import { turnFiles } from "../spawn-contract.ts";
import { UNDELIVERED_VOLATILE } from "./messages.ts";
import { PERM_PROXY_PATH, removePrivateTempDir } from "./helpers.ts";
import { resolveClaudeConfigDir } from "./config.ts";
import { argumentsDigest } from "../../approvals/unproven-rule.ts";
import { tellCallArguments } from "../../harness/call-arguments.ts";
import { launchFolderRead, readToolPaths } from "../../own-file-reads.ts";
import { claudeElicitations } from "./elicitation.ts";
import { claudeCanUseTool } from "./can-use-tool.ts";
import { preallowedFromEnv } from "../../../shared/searched-tool-call.ts";
import type { ClaudeSession } from "./session-types.ts";
import { CLAUDE_OWN_MEMORY_OFF } from "./claude-own-memory.ts";
import type { ClaudeTurnCtx, ClaudeTurnEarly } from "./turn-ctx.ts";

export async function spawnClaudeSession(ctx: ClaudeTurnCtx): Promise<ClaudeTurnEarly | null> {
  const {
    turn, threadId, turnId, botId, sessionId, newSessionId, args, env, cwd,
    argsKey, contract, searchedMounts, replaysUserMessages, retryAbort, retry,
    sessions, active, emit, base, heldVolatile, warmContracts, sessionConfigDirs,
    support, config, controlsHost, commandCwd, permissionEnv, socketPath,
    mcpServers, settings, authSettingsPath, retryState, switches,
    relaunch, passedAutocompact, autocompactVersion, isolated, launchCli,
  } = ctx;
  let { broker, mcpConfigPath, systemPromptPath } = ctx;
  const { createPermissionBroker, askQuestions, askSummary, parseChoices, questionChoices,
    permissionCommand, permissionPaths, withAbsolutePaths, askInputDetail, brokerSocketCandidates } = support;

// A new process gets the stable half only and its first message the
// volatile half (memory, recent work, roster...): the prompt file stays
// byte-identical while those change, so a relaunch of this thread
// (idle close, restart, a contract change) reads the conversation from
// the provider's cache instead of writing it again (port of
// upstream). A legacy unsplit turn keeps its whole prompt.
const halves = promptHalves(turn);
const launchSystem = halves.stable ?? turn.system;
const launchVolatile = halves.stable !== null ? halves.volatile.trim() : "";
const heldBefore = heldVolatile.get(threadId);
heldVolatile.delete(threadId);
const held = halves.stable !== null && heldBefore && heldBefore.sessionId === sessionId ? heldBefore : undefined;

// Until sessions.set() below, this turn owns every launch resource.
// Any bind, private-config or synchronous spawn failure must release
// them here rather than leave a live listener or credential temp file.
const cleanupUnownedLaunch = () => {
  broker?.close();
  broker = undefined;
  if (mcpConfigPath) {
    try {
      rmSync(dirname(mcpConfigPath), { recursive: true, force: true });
    } catch {}
    mcpConfigPath = null;
  }
  if (systemPromptPath) {
    removePrivateTempDir(systemPromptPath);
    systemPromptPath = null;
  }
  retryState.delete(threadId);
};

try {
  // Create the prompt file only for a new process. A compatible live
  // session has already consumed the same system prompt at launch.
  if (launchSystem) {
    systemPromptPath = join(mkdtempSync(join(tmpdir(), "omb-system-")), "prompt.txt");
    writeFileSync(systemPromptPath, launchSystem, { mode: 0o600 });
    args.push("--append-system-prompt-file", systemPromptPath);
  }
  // Only create a broker for a new process. A compatible retained
  // process keeps its existing proxy connection and broker across turns.
  if (socketPath) {
    // remembers which tool each pending ask came from, so the resolved
    // event can scope approvals to real desktop-control tools only
    const askTools = new Map<string, string | undefined>();
    broker = await createPermissionBroker({
      socketPaths: brokerSocketCandidates(threadId, botId),
      isActive: () => Boolean(sessions.get(threadId)?.turn),
      onAsk: (ask: any) => {
        const eventTurnId = sessions.get(threadId)?.turn?.turnId ?? turnId;
        askTools.set(ask.id, typeof ask.tool === "string" ? ask.tool : undefined);
        // Approve for me no longer runs the CLI's reviewer (see
        // requestedMode), so an ask never reports one.
        const questions = askQuestions(ask);
        if (ask.kind === "permission") tellCallArguments(threadId, ask.id, ask.input);
        emit({
          ...base(threadId, eventTurnId),
          type: "request.opened",
          requestId: ask.id,
          requestType: ask.kind,
          // #10228: the wait the broker armed, so the card's countdown says
          // the deadline that really applies, not the inbox policy's days.
          // Questions keep their open card: the timeout never closes one.
          ...(ask.kind === "permission" && broker ? { approvalTimeoutMs: broker.timeoutMs } : {}),
          // the call row the ask holds, when the ask carries its id (can-use-tool.ts)
          ...(ask.kind === "permission" && ask.heldItemId ? { heldItemId: ask.heldItemId as string } : {}),
          tool: ask.tool,
          summary: askSummary(ask),
          input: ask.kind === "permission" ? askInputDetail(withAbsolutePaths(ask.tool, ask.input, cwd) as typeof ask.input, ask.tool === "mcp__agents__remote_session_exec" ? 50_000 : undefined) : undefined,
          ...(ask.kind === "permission" && ask.input && typeof ask.input === "object" ? { inputDigest: argumentsDigest(ask.tool, ask.input as Record<string, unknown>) } : {}),
          command: ask.kind === "permission" && ask.tool === "Bash"
            ? permissionCommand(ask.input.command, commandCwd) : undefined,
          paths: ask.kind === "permission" ? permissionPaths(ask.tool, ask.input, cwd) : undefined,
          ...(ask.kind === "permission" && readToolPaths(ask.tool, ask.input) ? { reads: readToolPaths(ask.tool, ask.input) } : {}),
          // a phone call's turn asks for every built-in (turn-prepare-mcp.ts): what it asks only for that is said so
          ...(ask.kind === "permission" && turn.callLine && launchFolderRead(ask.tool, ask.input, cwd) ? { launchFolderRead: true as const } : {}),
          requiresExplicitApproval: ask.kind === "permission" && ask.tool === "Bash" && ask.input.dangerouslyDisableSandbox === true || undefined,
          // the proxy hands Claude its own suggested rules on `always`,
          // on the person's own computer too: they live in this
          // thread's process only, which another thread, bot or
          // person never reuses (see the spawn contract)
          allowSession: ask.kind === "permission" ? true : undefined,
          approvalScope:
            typeof ask.tool === "string" && controlsHost && ask.tool.startsWith("mcp__computer")
              ? "local-computer"
              : undefined,
          questions: questions ?? undefined,
          // A structured ask still offers flat labels, for the phone
          // companions and any client that predates the question card.
          choices: questions ? questionChoices(questions) : parseChoices(ask.input?.choices),
        });
      },
      onResolve: (resolved: any) => {
        const eventTurnId = sessions.get(threadId)?.turn?.turnId ?? turnId;
        emit({
          ...base(threadId, eventTurnId),
          type: "request.resolved",
          requestId: resolved.id,
          behavior: resolved.behavior,
          source: resolved.source,
          approvalScope:
            controlsHost && typeof askTools.get(resolved.id) === "string" && askTools.get(resolved.id)!.startsWith("mcp__computer") ? "local-computer" : undefined,
        });
        askTools.delete(resolved.id);
      },
    });
    // A fallback bind means the deterministic pipe is still held by an
    // earlier process's child. The proxy learns its path from argv, so
    // point it at the pipe we actually bound. argsKey deliberately keeps
    // the base path: the nonce is not part of the spawn contract, and a
    // retained session keeps its own broker object anyway.
    if (broker && broker.socketPath !== socketPath && mcpConfigPath) {
      mcpServers.ogb = { command: process.execPath, args: [PERM_PROXY_PATH, broker.socketPath], env: permissionEnv, alwaysLoad: true };
    }
  }

  // Write once, only after the broker has selected its real endpoint.
  if (mcpConfigPath) {
    writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers }), { mode: 0o600 });
  }
  if (authSettingsPath) {
    writeFileSync(authSettingsPath, JSON.stringify(settings), { mode: 0o600 });
  }
  if (sessionId) args.push("--resume", sessionId);
  else {
    args.push("--session-id", newSessionId!);
    // Sagax titles conversations. Keep the launch-only name out of the process reuse key.
    if (ctx.nameSession) args.push("--name", "Sagax");
  }
  try {
    sessionConfigDirs.set(sessionId ?? newSessionId!, resolveClaudeConfigDir(undefined, env));
    if (sessionConfigDirs.size > 500) sessionConfigDirs.delete(sessionConfigDirs.keys().next().value!);
  } catch {}
} catch (error) {
  cleanupUnownedLaunch();
  throw error;
}

// Stop reached the relaunch handle while this attempt was still setting
// up (model probe, broker). Settle the logical turn as interrupted
// instead of spawning a process nobody wants.
if (relaunch && retry.cancelled) {
  cleanupUnownedLaunch();
  if (active.get(threadId)?.turnId === turnId) active.delete(threadId);
  emit({ ...base(threadId, turnId), type: "turn.completed", ok: false, stopReason: "interrupted", cost: null });
  return { turnId };
}
// The call ended while this warm was still building its config.
if (turn.warmOnly === true && turn.warmSignal?.aborted) {
  cleanupUnownedLaunch();
  return { turnId };
}

// A bot's memory is Sagax's own: Claude Code's per-folder auto-memory
// would split notes by thread and add about 4k tokens to every model call
// (#3302). A compact prompt that adopted that memory as the bot's own
// folder (#1276) and a bot that inherits this machine's setup keep it.
// Set before the warm contract below copies env, so a keep-warm replay
// launches the same way.
if (isolated && !turn.compactPrompt?.memoryDir) Object.assign(env, CLAUDE_OWN_MEMORY_OFF);

let child: ReturnType<typeof spawnCli>;
try {
  child = spawnCli(cliToLaunch(config.cli, launchCli), args, {
    cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  }, "bot", ctx.settingsProfile);
} catch (error) {
  cleanupUnownedLaunch();
  throw error;
}
let markClosed!: () => void;
const session: ClaudeSession = {
  closed: new Promise<void>((resolve) => { markClosed = resolve; }),
  child,
  broker,
  // A CLI that already exited needs no answer: the write is skipped, like writeUser's.
  elicit: claudeElicitations((frame) => new Promise<boolean>((resolve) => {
    const { stdin } = session.child;
    if (!stdin.writable || stdin.destroyed) return resolve(false);
    try { stdin.write(`${JSON.stringify(frame)}\n`, (err) => resolve(!err)); } catch { resolve(false); }
  }),
    (event) => emit({ ...base(threadId, session.turn?.turnId ?? turnId), ...event })),
  canUseTool: claudeCanUseTool(() => session, (frame) => new Promise<boolean>((resolve) => {
    const { stdin } = session.child;
    if (!stdin.writable || stdin.destroyed) return resolve(false);
    try { stdin.write(`${JSON.stringify(frame)}\n`, (err) => resolve(!err)); } catch { resolve(false); }
  })),
  mcpConfigPath,
  systemPromptPath,
  argsKey,
  passedAutocompact,
  autocompactVersion,
  switches,
  turnFiles: turnFiles(mcpServers),
  contract,
  mcpNames: Object.keys(mcpServers),
  searchedMounts,
  permissionFacts: {
    preallowed: preallowedFromEnv(permissionEnv.SAGAX_PERMISSION_PREALLOWED),
    artifactReads: permissionEnv.SAGAX_PERMISSION_ARTIFACT_READS === "1",
  },
  // Launched with the stable half only, a warm process holds no
  // volatile half until its first real turn delivers it.
  // An engine slash command's launch message is the bare command, so
  // the process holds no newer copy than the one it resumed with.
  ...((turn.warmOnly === true || turn.harnessCommand) && held
    ? { volatile: held.volatile, ...(held.sections ? { volatileSections: held.sections } : {}) }
    : launchVolatile && (turn.warmOnly === true || turn.harnessCommand) ? { volatile: UNDELIVERED_VOLATILE }
      : { volatile: turn.systemVolatile ?? "", ...(turn.systemVolatileSections ? { volatileSections: sectionFingerprints(turn.systemVolatileSections) } : {}) }),
  sessionId: sessionId ?? newSessionId,
  sawInit: false,
  nativePermissionMode: null,
  replaysUserMessages,
  toolNames: new Map(),
  configDir: (() => { try { return resolveClaudeConfigDir(undefined, env); } catch { return null; } })(),
  // A warm has no turn from the start, so a fast init cannot emit
  // under a phantom turn id.
  turn: turn.warmOnly === true ? null : (() => {
    const latency = ctx.latency;
    if (latency) {
      // relaunch path was set in turn-reuse when a live process was dropped
      if (latency.path !== "relaunch") {
        latency.path = "spawn";
        latency.spawnWhy ??= "first";
      }
    }
    return { turnId, input: turn, retryAbort, settled: false, sawStreamDelta: false, pendingSteers: new Set(), deferred: null, continuationGrace: null, continuationSilence: null, ...(latency ? { latency } : {}) };
  })(),
  idleWarm: turn.warmOnly === true,
  warmToken: turn.warmOnly === true ? turnId : undefined,
  idleTimer: null,
  closing: false,
  stderr: "",
  costTotal: undefined,
};
sessions.set(threadId, session);
session.budget = warmResources.register({
  person: warmResourcePerson(turn), kind: "claude", bytes: 400 * MiB,
  pids: () => child.pid ? [child.pid] : [], protected: () => Boolean(session.turn),
  evict: () => {
    if (sessions.get(threadId) === session) ctx.closeSession(threadId, "warm budget");
    return killCliTree(child);
  },
});
child.once("close", () => retireClosedWarmProcess(session.budget, child));
// The contract a keep-warm ping replays. Never for a guest's turn. Its
// system prompt is the file this process was launched with (the stable half
// of a split turn), byte for byte: the whole prompt never matched the
// session's prefix, so every ping re-wrote the conversation [D-20261210-015].
if (turn.guestConfined || ctx.settingsProfile) warmContracts.delete(threadId);
else {
  warmContracts.set(threadId, {
    args: [...args], env: { ...env }, cwd, system: launchSystem || null,
    mcpServers: mcpConfigPath ? JSON.parse(JSON.stringify(mcpServers)) : null,
    settings: authSettingsPath ? JSON.parse(JSON.stringify(settings)) : null,
  });
}

  Object.assign(ctx, { session, child, broker, mcpConfigPath, systemPromptPath, markClosed, held, launchVolatile });
  return null;
}
