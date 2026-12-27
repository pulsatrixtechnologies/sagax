/** Claude live idle session reuse path (#1383). */
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { sectionFingerprints } from "../prompt-split.ts";
import { contractChanges, liveChange, switchesCover, turnSwitches, type LiveChange } from "../spawn-contract.ts";
import { volatileTurnMessage } from "./messages.ts";
import type { ClaudeTurnCtx, ClaudeTurnEarly } from "./turn-ctx.ts";

/** `--model` and `--effort` of a launch, moved to what the process runs now. */
function relaunchArgs(args: readonly string[], change: LiveChange): string[] {
  const next = args.map((arg, index, all) => (change.model && all[index - 1] === "--model" ? change.model : arg));
  if (change.effort === undefined) return next;
  const at = next.indexOf("--effort");
  if (at >= 0) next.splice(at, 2);
  if (change.effort) next.push("--effort", change.effort);
  return next;
}

/** How long a live process has to confirm a change of model. The CLI answers
 * in 0.4 to 0.8 s (measured on 2.1.332); past this the turn relaunches, as it
 * did before, and that engine is not asked again for a while. */
export const MODEL_CHANGE_WAIT_MS = 2_000;
const MODEL_CHANGE_ASK_AGAIN_MS = 10 * 60_000;

/** Engines whose CLI left a change of model unanswered, and when to ask one
 * again (an older CLI never answers; a slow network answers late once). */
const modelChangeUnanswered = new Map<string, number>();

export async function tryReuseClaudeSession(ctx: ClaudeTurnCtx): Promise<ClaudeTurnEarly | null> {
  const {
    turn, threadId, turnId, argsKey, sessionId, contract, sessions, active,
    emit, base, closeSession, stopSession, holdWarm, writeUser, retry, retryAbort, instanceId,
    controlRequest, warmContracts,
  } = ctx;
  let { mcpConfigPath } = ctx;
  const mcpServers = ctx.mcpServers;
  const latency = ctx.latency;

const live = sessions.get(threadId);
const dropUnusedMcp = () => {
  if (!mcpConfigPath) return;
  try {
    rmSync(dirname(mcpConfigPath), { recursive: true, force: true });
  } catch {}
  mcpConfigPath = null;
};
const switches = turnSwitches(mcpServers);
// Auto takes a fast model for a short line and a stronger one for the next,
// with the effort that line calls for (#5658), and a call's warm may have
// started on another model than its first line takes. A change of those two
// alone goes to the live process (set_model, apply_flag_settings), as a
// change of approval level does (#1373): a relaunch for it cost the engine's
// whole cold start, on a call most of the pause before the answer. Refused,
// unanswered or closed meanwhile: the relaunch below, as before.
const idle = () => Boolean(live && sessions.get(threadId) === live && !live.turn && !live.closing && live.child.exitCode === null);
// Only a process that finished starting is asked: one still booting answers
// when it is up, later than the wait allows. A warm's process has no init
// before its first prompt (the real CLI prints none without one): its answer
// to the boot request says it is up (warm-ready.ts).
const change = live && !turn.sessionReset && idle() && (live.sawInit || live.booted === true) && live.argsKey !== argsKey && (modelChangeUnanswered.get(instanceId) ?? 0) <= Date.now()
  && switchesCover(live.switches, switches) && (!sessionId || sessionId === live.sessionId) && (live.budget?.active() ?? true)
  ? liveChange(live.contract, contract) : null;
if (live && change) {
  const asked = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const requests = [
    ...(change.model ? [{ subtype: "set_model", model: change.model }] : []),
    ...(change.effort !== undefined ? [{ subtype: "apply_flag_settings", settings: { effortLevel: change.effort } }] : []),
  ];
  const moved = await Promise.race([
    (async () => {
      for (const request of requests) if (!(await controlRequest(live, threadId, request))) return false;
      return true;
    })(),
    new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), MODEL_CHANGE_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  if (moved && idle()) {
    live.argsKey = argsKey;
    live.contract = contract;
    if (change.model) live.sessionModel = change.model;
    // a keep-warm ping replays the launch: it names what the process runs now
    const warm = warmContracts.get(threadId);
    if (warm) warmContracts.set(threadId, { ...warm, args: relaunchArgs(warm.args, change) });
    console.warn(`claude (${instanceId}): thread ${threadId} ${Object.keys(change).join(" and ")} changed in the live process (${Date.now() - asked} ms)`);
  } else if (!moved && Date.now() - asked >= MODEL_CHANGE_WAIT_MS) {
    modelChangeUnanswered.set(instanceId, Date.now() + MODEL_CHANGE_ASK_AGAIN_MS);
  }
}
if (!turn.sessionReset && live && !live.turn && !live.closing && live.child.exitCode === null && live.argsKey === argsKey && switchesCover(live.switches, switches) && (!sessionId || sessionId === live.sessionId) && (live.budget?.active() ?? true)) {
  if (live.idleTimer) clearTimeout(live.idleTimer);
  // A second warm of the same call keeps the process and writes nothing.
  // Its wait for init runs after the thread's launch is released, so a
  // turn sent meanwhile takes this process at once (turn-send.ts).
  if (turn.warmOnly === true) {
    dropUnusedMcp();
    holdWarm(threadId, live, turnId, turn.warmSignal);
    ctx.prewarmWait = live;
    return { turnId, reused: true };
  }
  // Attach before any await so a hangup abort cannot close a process
  // this turn now owns. Init that arrived during the warm is published
  // once here: a cancelled warm never emits, so it cannot overwrite a
  // resume cursor, and a CLI that already announced init does not have
  // to announce it again.
  const publishWarmInit = live.idleWarm === true && live.sawInit && Boolean(live.sessionId);
  live.idleWarm = false;
  live.warmToken = undefined;
  if (latency) {
    latency.path = "reused";
    latency.promptAt = Date.now();
  }
  live.turn = { turnId, input: turn, retryAbort, settled: false, sawStreamDelta: false, awaitingInit: true, pendingSteers: new Set(), deferred: null, continuationGrace: null, continuationSilence: null, ...(latency ? { latency } : {}) };
  active.set(threadId, { stop: () => {
    if (live.turn) live.turn.stopRequested = true;
    closeSession(threadId, "interrupted");
    retry.cancelled = true;
    retryAbort.abort();
    stopSession(live);
  }, turnId, broker: live.broker });
  emit({ ...base(threadId, turnId), type: "turn.started" });
  if (publishWarmInit && live.sessionId) {
    emit({ ...base(threadId, turnId), type: "session.started", sessionId: live.sessionId, model: live.sessionModel ?? null });
  }
  const volatile = turn.systemVolatile ?? "";
  const message = volatileTurnMessage(turn, live.volatile, live.volatileSections);
  if (!turn.harnessCommand) {
    live.volatile = volatile;
    live.volatileSections = turn.systemVolatileSections ? sectionFingerprints(turn.systemVolatileSections) : undefined;
  }
  if (latency) {
    // #5976: fill prompt= and full= (a reused process never re-sends the whole system block)
    const content = message.message.content;
    latency.promptChars = typeof content === "string"
      ? content.length
      : content.reduce((sum, block) => sum + (block.type === "text" ? block.text.length : 0), 0);
    latency.full = false;
  }
  const running = live.turn;
  // A warm process can end between turns just as the next one is
  // written: this driver learns of an exit only when the event loop
  // gets to it (later still on Windows), so the check above can find it
  // live and the write then fail. Nothing was submitted; its close
  // resumes this same turn on a fresh process (see `awaitingInit`).
  if (!(await writeUser(live, threadId, message)) && !running?.stopRequested) closeSession(threadId, "stdin write failed");
  // the MCP config was for the first spawn; nothing to clean here
  if (mcpConfigPath) {
    try {
      rmSync(dirname(mcpConfigPath), { recursive: true, force: true });
    } catch {}
  }
  return { turnId, reused: true };
}
if (live) {
  // A real turn owns the process. A warm must not close it.
  if (turn.warmOnly === true && live.turn) {
    dropUnusedMcp();
    return { turnId };
  }
  // A relaunch costs the engine's whole cold start (on a call, most of
  // the pause before the answer): say which fields of the spawn
  // contract changed (names only, never values).
  if (!turn.sessionReset) {
    const why = live.argsKey !== argsKey ? `spawn contract changed (${live.contract ? contractChanges(live.contract, contract).join(", ") : "unknown"})`
      : !switchesCover(live.switches, switches) ? "the turn needs agents tools the live process was launched without"
      : live.child.exitCode !== null ? "process exited" : live.closing ? "process closing" : live.turn ? "a turn is running" : "another session";
    console.warn(`claude (${instanceId}): thread ${threadId} relaunch: ${why}`);
    if (latency) {
      latency.path = "relaunch";
      latency.spawnWhy = why.replace(/\s+/g, "_").slice(0, 120);
    }
  }
  // A relaunch reconnects every MCP server: say which ones changed, so
  // tools that come and go between turns can be traced.
  if (!turn.sessionReset && live.mcpNames) {
    const now = Object.keys(mcpServers);
    const added = now.filter((name) => !live.mcpNames!.includes(name));
    const removed = live.mcpNames.filter((name) => !now.includes(name));
    if (added.length || removed.length) {
      console.warn(`claude (${instanceId}): thread ${threadId} relaunched; MCP servers${added.length ? ` added ${added.join(", ")}` : ""}${removed.length ? ` removed ${removed.join(", ")}` : ""}`);
    }
  }
  closeSession(threadId, turn.sessionReset ? "context reset" : "spawn contract changed");
}

  ctx.mcpConfigPath = mcpConfigPath;
  return null;
}
