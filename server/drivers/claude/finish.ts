/** Claude process close finalization and relaunch paths (#1383). */
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import {
  classifyResumeFailure,
  mayReplay,
  recoveryPromptFor,
} from "../../resume-recovery.ts";
import {
  contextFullMessage,
  renewalPrompt,
} from "../../context/context-renewal.ts";
import { killCliTree } from "../../procs.ts";
import { redactSecretsInText } from "../../../shared/redact.ts";
import { claudeSignInExpired } from "../claude-errors.ts";
import { classifyError, computeBackoff, interruptibleDelay, mayResendTurn, needsReconnect } from "../retry.ts";
import { turnCostFromRunningTotal } from "./cost.ts";
import { sumTurnModels } from "./session-types.ts";
import { removePrivateTempDir } from "./helpers.ts";
import type { ClaudeTurnCtx } from "./turn-ctx.ts";
import { reportBackgroundError } from "../../background-error.ts";

/** What the person reads when the engine's processes could not be confirmed stopped (#4729). */
export const UNCONFIRMED_STOP_MESSAGE = "the engine did not stop cleanly; the turn was ended";
/** Backoff of the cleanup probes after an unconfirmed stop: about 26 minutes in all. */
const UNCONFIRMED_STOP_RETRY_MS = [1_000, 5_000, 15_000, 60_000, 300_000, 600_000, 600_000];

export function attachClaudeFinish(ctx: ClaudeTurnCtx): void {
  const {
    session, threadId, emit, base, settle, settleResult, child, instanceId,
    retryState, renewedTurns, freshNextTurn, carriedCosts, carriedModels,
    active, sessions, sendTurn, retryScale,
    markClosed, currentTurnId, sessionId, noteAutocompactRefused,
  } = ctx;

  let closeFinalized = false;
  let unconfirmedStop = false;
  let cleanupRetry = 0;
const finalizeClose = async (code: number | null, signal: NodeJS.Signals | null) => {
  if (closeFinalized) return;
  // The root can close while its MCP helpers are still running. Join
  // an in-flight stop (or reap its remaining group) before releasing
  // the turn so a replacement cannot overlap the old helpers.
  if (!(await killCliTree(child, 0))) {
    if (closeFinalized) return;
    session.broker?.close();
    session.broker = undefined;
    session.elicit.close();
    // #4729: a stop that cannot be confirmed never leaves the bot busy.
    // The turn ends as failed with a plain reason, once; the group stays
    // tracked and its cleanup is probed again on a backoff until it is
    // confirmed, which then finishes this close below.
    if (!unconfirmedStop) {
      unconfirmedStop = true;
      console.warn(`claude: thread ${threadId}: the engine (pid ${child.pid ?? "unknown"}) could not be confirmed stopped; the turn was ended, cleanup is retried`);
      if (session.turn && !session.turn.settled) {
        emit({ ...base(threadId, currentTurnId()), type: "runtime.error", message: UNCONFIRMED_STOP_MESSAGE });
        settle(false, session.turn.stopRequested ? "interrupted" : "exit_before_result");
      }
    }
    const delay = UNCONFIRMED_STOP_RETRY_MS[cleanupRetry++];
    if (delay !== undefined) {
      const timer = setTimeout(() => { void finalizeClose(code, signal).catch(reportBackgroundError); }, delay);
      timer.unref?.();
    }
    return;
  }
  if (closeFinalized) return;
  closeFinalized = true;
  // a turn still running when the process died is a failed turn; a
  // process that exited between turns (idle close, contract change)
  // is just a session ending
  if (session.turn?.stopRequested && !session.turn.settled) {
    settle(false, "interrupted");
  } else if (session.turn?.deferred && !session.turn.settled) {
    // The prompt was answered — a native result is held for a steered
    // continuation — and the process went away. Never relaunch: the
    // prompt already ran. Before the continuation announced itself the
    // held result is the turn's; once it had begun, its words are lost.
    const held = session.turn.deferred;
    if (session.turn.continuationGrace) {
      settleResult(held);
    } else {
      emit({
        ...base(threadId, currentTurnId()),
        type: "runtime.error",
        message: `claude exited ${code ?? signal} before result${session.stderr ? `: ${session.stderr.trim().slice(-300)}` : ""}`,
      });
      settleResult({ ...held, ok: false, stopReason: "exit_before_result" });
    }
  } else if (session.turn && !session.turn.settled && session.turn.contextFull) {
    // The CLI stopped this turn because its context filled up. The
    // person never reads its "/clear" advice: the same logical turn
    // goes on in a fresh session, given the conversation (the chat's
    // rebuild, else the turn's own text) and the steps it already took.
    // Once per turn: a fresh session that fills up too is reported in
    // plain words, and the next send starts fresh (freshNextTurn).
    const { turnId, input: turn, retryAbort } = session.turn;
    const retry = retryState.get(threadId) ?? { attempt: 0, cancelled: false };
    if (!retry.cancelled && !renewedTurns.has(turnId)) {
      renewedTurns.add(turnId);
      const conversation = turn.recoveryText?.trim() ? turn.recoveryText : turn.text;
      const text = renewalPrompt({ base: conversation, steps: session.turn.steps ?? [], lastText: session.turn.lastText });
      // what the full session already spent stays this turn's cost
      const spent = turnCostFromRunningTotal(session.turn.contextFullTotal ?? null, session.costTotal ?? null);
      if (spent !== null) carriedCosts.set(turnId, (carriedCosts.get(turnId) ?? 0) + spent);
      const spentModels = sumTurnModels(carriedModels.get(turnId), session.turn.contextFullModels);
      if (spentModels) carriedModels.set(turnId, spentModels);
      session.broker?.close();
      session.broker = undefined;
      session.elicit.close();
      if (session.mcpConfigPath) {
        try {
          rmSync(dirname(session.mcpConfigPath), { recursive: true, force: true });
        } catch {}
        session.mcpConfigPath = null;
      }
      if (session.systemPromptPath) {
        removePrivateTempDir(session.systemPromptPath);
        session.systemPromptPath = null;
      }
      if (session.idleTimer) clearTimeout(session.idleTimer);
      if (sessions.get(threadId) === session) sessions.delete(threadId);
      session.turn = null;
      // Same relaunch handle as a rejected resume: Stop stays reachable
      // while the fresh process starts.
      retry.rebuilt = Boolean(turn.recoveryText?.trim());
      retry.renewed = true;
      retryState.set(threadId, retry);
      active.set(threadId, { stop: () => { retry.cancelled = true; retryAbort.abort(); }, turnId });
      void (async () => {
        try {
          await sendTurn({ ...turn, resumeCursor: undefined, sessionReset: false, recoveryText: undefined, harnessCommand: undefined, text }, turnId);
        } catch (e) {
          renewedTurns.delete(turnId);
          carriedCosts.delete(turnId);
          carriedModels.delete(turnId);
          if (active.get(threadId)?.turnId === turnId) active.delete(threadId);
          retryState.delete(threadId);
          emit({ ...base(threadId, turnId), type: "runtime.error", message: e instanceof Error ? e.message : String(e) });
          emit({ ...base(threadId, turnId), type: "turn.completed", ok: false, stopReason: "exit_before_result", cost: null });
        }
      })().catch(reportBackgroundError);
      return;
    }
    renewedTurns.delete(turnId);
    retryState.delete(threadId);
    const total = session.turn.contextFullTotal ?? null;
    if (retry.cancelled) {
      settle(false, "interrupted", total, undefined, session.turn.contextFullModels);
    } else {
      freshNextTurn.add(threadId);
      emit({ ...base(threadId, currentTurnId()), type: "runtime.error", message: contextFullMessage("Claude") });
      settle(false, "context_full", total, undefined, session.turn.contextFullModels);
    }
  } else if (session.turn && !session.turn.settled) {
    // A retained process may be running a later user turn. Its close
    // handler must retry that request, not the process's first prompt.
    const { turnId, input: turn, retryAbort } = session.turn;
    // #3302: a CLI that changed under a running app can list
    // --autocompact in its --help and still refuse it. Commander prints
    // this at launch, before init, so nothing ran. Only a launch that
    // passed the flag counts: the version that refused it keeps it off,
    // and the relaunch without it can never loop.
    const refusedAutocompact = session.passedAutocompact === true && !session.sawInit &&
      /unknown option '--autocompact'/.test(session.stderr);
    if (refusedAutocompact) noteAutocompactRefused(session.autocompactVersion ?? null);
    const retry = retryState.get(threadId) ?? { attempt: 0, cancelled: false };
    const message = `claude exited ${code ?? signal} before result${session.stderr ? `: ${session.stderr.trim().slice(-300)}` : ""}`;
    // the CLI's own words decide, never the line we compose around them
    const verdict = classifyError({ exitCode: code, stderr: session.stderr });
    // A refused sign-in cannot heal by launching again. It is not a
    // warm-process death, and it does not get the one free resume.
    const signInRefusal = needsReconnect(verdict.reason);
    // A process kept warm from an earlier turn ended before it
    // announced this one: it never took the prompt. That is a session
    // ending between turns, not a failed turn, so the same turn
    // resumes once on a fresh process: no retry row. The resume spends
    // one `attempt`, so a second death before init is not free.
    const endedBeforeTurn = !signInRefusal && (session.turn.awaitingInit === true ||
      (refusedAutocompact && !session.turn.sawStreamDelta));
    // A turn that already got an assistant message (a tool call
    // included) is never sent again: that model call is paid for and
    // the CLI retried its own API calls (mayResendTurn).
    if (!retry.cancelled && mayResendTurn({ endedBeforeTurn, exitCode: code, transient: verdict.transient,
      streamed: session.turn.sawStreamDelta, answered: session.turn.answered === true, attempt: retry.attempt,
      auth: signInRefusal })) {
      // the CLI is gone but the TURN continues: keep the thread busy,
      // emit no terminal event, and relaunch after the backoff. The
      // `active` entry STAYS — it is what makes an interrupt during
      // the backoff reach this turn's stop() and cancel the retry.
      const failedBroker = session.broker;
      session.broker = undefined;
      failedBroker?.pause();
      failedBroker?.close();
      session.elicit.close();
      if (session.mcpConfigPath) {
        try {
          rmSync(dirname(session.mcpConfigPath), { recursive: true, force: true });
        } catch {}
        session.mcpConfigPath = null;
      }
      if (session.systemPromptPath) {
        removePrivateTempDir(session.systemPromptPath);
        session.systemPromptPath = null;
      }
      sessions.delete(threadId);
      session.turn = null;
      // The free pre-init resume spends one attempt too, with no row
      // and no wait. A transient failure still waits and shows the row.
      retry.attempt++;
      let delayMs = 0;
      if (!endedBeforeTurn) {
        delayMs = computeBackoff(retry.attempt - 1);
        emit({
          ...base(threadId, turnId),
          type: "turn.retrying",
          attempt: retry.attempt,
          delayMs,
          reason: verdict.reason,
        });
      }
      void (async () => {
        const wait = interruptibleDelay(delayMs * retryScale, retryAbort.signal);
        await wait.promise;
        // an interrupt during the backoff landed here via stop(); the
        // turn settles as interrupted and no zombie relaunch happens
        if (retry.cancelled) {
          active.delete(threadId);
          retryState.delete(threadId);
          emit({
            ...base(threadId, turnId),
            type: "turn.completed",
            ok: false,
            stopReason: "interrupted",
            cost: null,
          });
          return;
        }
        // Keep Stop reachable while the relaunch sets up: there is no
        // process yet, so this handle only records the cancellation and
        // the relaunched sendTurn honors it before spawning.
        retryState.set(threadId, retry);
        active.set(threadId, { stop: () => { retry.cancelled = true; retryAbort.abort(); }, turnId });
        try {
          // A refused flag stopped the launch before it read anything:
          // the same turn goes again on the cursor it was given.
          if (refusedAutocompact) {
            await sendTurn(turn, turnId);
          } else {
            const cursor = session.sessionId ?? sessionId ?? undefined;
            // The reset was consumed by the initial launch. Retry the
            // new session, never the context that launch replaced.
            await sendTurn({ ...turn, sessionReset: false, resumeCursor: cursor }, turnId);
          }
        } catch (e) {
          if (active.get(threadId)?.turnId === turnId) active.delete(threadId);
          retryState.delete(threadId);
          emit({
            ...base(threadId, turnId),
            type: "runtime.error",
            message: e instanceof Error ? e.message : String(e),
          });
          emit({
            ...base(threadId, turnId),
            type: "turn.completed",
            ok: false,
            stopReason: "exit_before_result",
            cost: null,
          });
        }
      })().catch(reportBackgroundError);
      return;
    }
    // A --resume that the CLI never acknowledged: it exited without
    // an `init` frame, so it never read the prompt and this turn has
    // caused nothing. Without this the thread is BRICKED — the dead
    // cursor is never cleared, so every later turn resumes the same
    // missing session and fails identically, and the user has no way
    // back except switching engines. One fresh session, carrying the
    // harness's rebuild of the conversation. Exactly one: the relaunch
    // offers no cursor, so `attempted` is false there and a second
    // failure is reported like any other.
    const resumeFailure = classifyResumeFailure({
      attempted: Boolean(sessionId),
      rejected: !session.sawInit,
      promptSubmitted: session.sawInit,
      producedOutput: session.turn.sawStreamDelta,
    });
    if (!signInRefusal && mayReplay(resumeFailure) && !retry.cancelled) {
      const recovery = recoveryPromptFor({
        recoveryText: turn.recoveryText,
        currentText: turn.text,
        failure: resumeFailure,
      });
      session.broker?.close();
      session.broker = undefined;
      session.elicit.close();
      if (session.mcpConfigPath) {
        try {
          rmSync(dirname(session.mcpConfigPath), { recursive: true, force: true });
        } catch {}
        session.mcpConfigPath = null;
      }
      if (session.systemPromptPath) {
        removePrivateTempDir(session.systemPromptPath);
        session.systemPromptPath = null;
      }
      sessions.delete(threadId);
      session.turn = null;
      // Same relaunch handle as the transient-retry path above. The new
      // session is announced as rebuilt only when it is actually given
      // the replay: with nothing to replay it gets the turn text alone.
      // That announcement, with its notice, is what the person is told;
      // this is no retry of a failure.
      // A refused resume used to look like an ordinary new session in the logs.
      console.error(`claude (${instanceId}): could not resume session ${sessionId} for thread ${threadId}, starting a new one: ${redactSecretsInText(session.resumeRefusal ?? message)}`);
      retry.rebuilt = recovery.replayed;
      retryState.set(threadId, retry);
      active.set(threadId, { stop: () => { retry.cancelled = true; retryAbort.abort(); }, turnId });
      void (async () => {
        try {
          // no cursor: a fresh session, carrying the rebuild
          await sendTurn({ ...turn, resumeCursor: undefined, recoveryText: undefined, text: recovery.text }, turnId);
        } catch (e) {
          if (active.get(threadId)?.turnId === turnId) active.delete(threadId);
          retryState.delete(threadId);
          emit({
            ...base(threadId, turnId),
            type: "runtime.error",
            message: e instanceof Error ? e.message : String(e),
          });
          emit({ ...base(threadId, turnId), type: "turn.completed", ok: false, stopReason: "exit_before_result", cost: null });
        }
      })().catch(reportBackgroundError);
      return;
    }
    const shown = signInRefusal ? claudeSignInExpired((session.stderr ?? "").trim().slice(-300) || message) : message;
    if (signInRefusal && session.turn) session.turn.authFailureText = shown;
    const loginDir = signInRefusal && session.turn?.input.access?.via === "subscription"
      ? session.turn.input.access.claudeConfigDir?.trim() ?? ""
      : "";
    // One renew lives in settle when this turn still has the person's
    // login directory. That path reports the refusal itself. Otherwise
    // the existing setup error is the card (or the composer line).
    const raceWillReport = signInRefusal && Boolean(loginDir) && !retry.authRaced && !retry.cancelled && session.turn?.stopRequested !== true;
    if (!raceWillReport) retryState.delete(threadId);
    if (!raceWillReport) {
      emit({
        ...base(threadId, currentTurnId()),
        type: "runtime.error",
        message: shown,
        ...(signInRefusal ? { setup: true } : {}),
      });
    }
    settle(false, signInRefusal ? "auth_required" : "exit_before_result");
  }
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.broker?.close();
  session.elicit.close();
  if (session.mcpConfigPath) {
    try {
      rmSync(dirname(session.mcpConfigPath), { recursive: true, force: true });
    } catch {}
  }
  removePrivateTempDir(session.systemPromptPath);
  if (sessions.get(threadId) === session) sessions.delete(threadId);
};

  ctx.finalizeClose = finalizeClose;
  child.on("close", (code, signal) => {
    session.finishClose = () => finalizeClose(code, signal);
    void session.finishClose().finally(markClosed).catch(reportBackgroundError);
  });
}
