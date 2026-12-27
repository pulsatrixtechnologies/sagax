/** RPC waiters, settle, and mid-turn steer for one pi child (#1383). */
import { rmSync } from "node:fs";
import { isLocalModelId } from "./local-inject.ts";
import { localModelFailureLine } from "./engine-errors.ts";
import { appendNative } from "./native.ts";
import { killCliTree } from "../procs.ts";
import type { PiPrepared, PiSendCtx } from "./pi-turn-ctx.ts";
import { reportBackgroundError } from "../background-error.ts";

/** #3063: how long a broken stdin waits for pi's close before the turn fails. */
export const PI_CLOSE_GRACE_MS = 5_000;

export function attachPiRpc(ctx: PiPrepared): PiSendCtx {
  const { hooks, emit, base } = ctx.deps;
  // resolve one-shot RPC responses (new_session / switch_session / set_model)
  // Steer frames correlate by a unique per-request id, not the shared
  // "steer" command name: two concurrent steers would otherwise overwrite
  // each other's waiter, and a refusal response could reject the wrong
  // caller — requeueing words pi already accepted. Every other command
  // keeps its command-name key.
  const rejectWaiters = (err: Error) => {
    for (const waiter of ctx.responseWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    ctx.responseWaiters.clear();
  };
  const awaitResponse = (command: string, timeoutMs = 20_000, key = command) =>
    new Promise<unknown>((resolve, reject) => {
      // #3063: a retired attempt's child is gone, and a broken stdin
      // carried nothing: nothing will answer
      if (ctx.retired) {
        reject(new Error("pi restarted without an extension"));
        return;
      }
      if (ctx.stdinClosed) {
        reject(new Error("pi stdin closed"));
        return;
      }
      const timer = setTimeout(() => {
        ctx.responseWaiters.delete(key);
        reject(new Error(`pi ${command} timed out`));
      }, timeoutMs);
      timer.unref?.();
      ctx.responseWaiters.set(key, { resolve, reject, timer });
    });
  ctx.child.stdin.on("error", () => {
    ctx.stdinClosed = true;
    rejectWaiters(new Error("pi stdin closed"));
  });
  const send = (obj: Record<string, unknown>) => {
    if (ctx.retired) return;
    appendNative(ctx.threadId, { dir: "out", source: "pi.rpc", msg: hooks.piNativeLogMessage(obj) });
    ctx.child.stdin.write(JSON.stringify(obj) + "\n");
  };
  // Declare protocol 2 on the same stdin before the first command, so an
  // omp-style runtime chunks any oversized frame it sends back. Vanilla
  // pi refuses the unknown command; no waiter is keyed for the reply,
  // so either answer is ignored.
  if (!ctx.standby && !ctx.ahead) send(ctx.deps.negotiateFrame);

  /** Emit buffered assistant text as its own item, then clear it. */
  const flushAssistantText = () => {
    const text = ctx.assistantText;
    ctx.assistantText = "";
    if (!text.trim()) return;
    emit({ ...base(ctx.threadId, ctx.turnId), type: "item.completed", itemType: "assistant_text", text });
  };

  const clearCloseTimer = () => {
    if (ctx.closeTimer) clearTimeout(ctx.closeTimer);
    ctx.closeTimer = null;
  };
  const settle = (ok: boolean, stopReason?: string | null, usage?: { input?: number; output?: number }) => {
    if (ctx.settled) return;
    ctx.settled = true;
    clearCloseTimer();
    // #1276: once this pi has exited (its session file then holds the
    // whole turn), start the thread's next pi, its session resumed.
    if (ok && ctx.turn.compactPrompt && ctx.standbySession && (stopReason ?? "end_turn") === "end_turn") {
      const resume = {
        person: hooks.warmPerson(ctx.turn),
        threadId: ctx.threadId,
        key: ctx.standbyKey,
        settingsProfile: ctx.settingsProfile,
        sessionFile: ctx.standbySession,
        cli: ctx.deps.config.cli,
        args: ctx.childArgs,
        cwd: ctx.turn.cwd,
        env: ctx.spawnEnv,
        config: ctx.mcpConfig,
        toolCache: hooks.readPiToolCache(ctx.mcpTempDir, ctx.deps.toolCacheName),
        // a conversation's first turn warms the bot's next one (the standby sends it)
        warm: typeof ctx.turn.resumeCursor === "string" ? undefined : hooks.readPiToolCache(ctx.mcpTempDir, ctx.deps.warmName),
      };
      if (ctx.child.exitCode !== null || ctx.child.signalCode !== null) void hooks.startPiStandby(resume).catch(reportBackgroundError);
      else ctx.child.once("exit", () => { void hooks.startPiStandby(resume).catch(reportBackgroundError); });
      // and a pi for the bot's next new conversation, if none waits yet
      if (ctx.mounts && ctx.turn.cwd) {
        void hooks.startPiFresh({
          person: hooks.warmPerson(ctx.turn),
          key: ctx.freshKey,
          settingsProfile: ctx.settingsProfile,
          cli: ctx.deps.config.cli,
          args: ctx.childArgs,
          cwd: ctx.turn.cwd,
          env: ctx.spawnEnv,
        }).catch(reportBackgroundError);
      }
    }
    if (ctx.agentEndTimer) {
      clearTimeout(ctx.agentEndTimer);
      ctx.agentEndTimer = null;
    }
    // The turn is over: drop unanswered asks so their 15-minute
    // fail-safe timers are cancelled outright instead of no-oping on a
    // dead child while holding the ask closure alive.
    for (const timer of ctx.askTimers) clearTimeout(timer);
    ctx.askTimers.clear();
    ctx.pending.clear();
    flushAssistantText();
    emit({
      ...base(ctx.threadId, ctx.turnId),
      type: "turn.completed",
      ...(ok && ctx.endStopReason === "length" ? { answerFailure: "cut" as const } : {}),
      ok,
      stopReason: stopReason ?? (ok ? "end_turn" : "failed"),
      ...(usage ? { usage: { input: usage.input ?? 0, output: usage.output ?? 0 } } : {}),
    });
    try {
      ctx.child.stdin.end();
    } catch {
      /* already closed */
    }
    try {
      killCliTree(ctx.child);
    } catch {
      /* already gone */
    }
    if (ctx.mcpTempDir) {
      try {
        rmSync(ctx.mcpTempDir, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
    ctx.deps.active.delete(ctx.threadId);
  };

  /** Settle from the last turn_end's recorded outcome. Errors surface
   * here, at run completion, so a failed run reports exactly once and
   * only after any scheduled maintenance events had their chance to
   * arrive. */
  const finishRun = () => {
    const sr = ctx.endStopReason;
    if (sr === "error" || sr === "failed") {
      const raw = String(ctx.endErrorMessage ?? "pi turn failed");
      // A local or computer-shared model has no usage limit: its failure
      // says what is wrong and what to do, with the server's own words.
      const local = isLocalModelId(ctx.turn.model) ? localModelFailureLine(raw) : null;
      emit({
        ...base(ctx.threadId, ctx.turnId),
        type: "runtime.error",
        message: (local ?? raw).slice(0, 2_000),
      });
      settle(false, "failed", ctx.endUsage);
      return;
    }
    settle(true, sr === "cancelled" || sr === "aborted" ? "cancelled" : "end_turn", ctx.endUsage);
  };

  const stop = () => {
    try {
      send({ type: "abort" });
    } catch {
      /* ignore */
    }
    try {
      killCliTree(ctx.child);
    } catch {
      /* ignore */
    }
    settle(true, "cancelled");
  };

  // Mid-turn input rides pi's native steer frame — the runtime queues
  // it into the running agent without aborting the in-flight step, and
  // answers success only after session.steer() accepted it. A success:
  // false response is an explicit refusal (nothing consumed the words:
  // safe to re-queue), while a death or timeout after the frame was
  // written leaves the outcome unknowable — those are "indeterminate"
  // so the caller can never run the words twice. Each frame carries a
  // unique id that pi echoes on its response, so concurrent steers on
  // the same turn never share or overwrite a waiter. Before pi accepted
  // this turn's own prompt, a steer would start a run of its own and pi
  // would reject the prompt as already processing: refused, the words
  // stay queued for the next turn.
  const steerActiveTurn = async (text: string, steerId?: string) => {
    if (!ctx.promptAccepted || ctx.settled || ctx.child.exitCode !== null || ctx.child.signalCode !== null) return "refused" as const;
    let ack: Promise<unknown>;
    try {
      const id = `steer:${++ctx.steerSeq}`;
      ack = awaitResponse("steer", 20_000, id);
      send({ type: "steer", id, message: text });
    } catch {
      // stdin closed before the frame was written: provably undelivered.
      return "refused" as const;
    }
    try {
      await ack;
      // pi's agent loop polls accepted steering after every step, the
      // last one included: the running turn reads it. Said so, the
      // harness never offers it again to the next turn (2026-11-01).
      if (steerId) emit({ ...base(ctx.threadId, ctx.turnId), type: "steer.received", steerId });
      return "steered" as const;
    } catch (error) {
      return hooks.isRefusal(error) ? "refused" as const : "indeterminate" as const;
    }
  };
  // #3063: this child could not load an extension and the turn moves to a
  // new one: release everything this attempt holds, with no turn.completed
  // (the retry, under the same turn id, reports the outcome).
  const retire = () => {
    if (ctx.settled) return;
    ctx.retired = true;
    ctx.settled = true;
    clearCloseTimer();
    if (ctx.agentEndTimer) {
      clearTimeout(ctx.agentEndTimer);
      ctx.agentEndTimer = null;
    }
    for (const timer of ctx.askTimers) clearTimeout(timer);
    ctx.askTimers.clear();
    ctx.pending.clear();
    rejectWaiters(new Error("pi restarted without an extension"));
    try {
      killCliTree(ctx.child);
    } catch {
      /* already gone */
    }
    if (ctx.mcpTempDir) {
      try {
        rmSync(ctx.mcpTempDir, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
    if (ctx.deps.active.get(ctx.threadId)?.turnId === ctx.turnId) ctx.deps.active.delete(ctx.threadId);
  };
  // #3063 (review 0.8.70, section 3): when pi dies at startup, its stdin can
  // break before it closes, and a failure settled here would beat the close
  // that retries the turn without the extension pi could not load. Once
  // stdin broke, the close decides; the fallback covers a pi that closed
  // its stdin and kept running.
  const failTurn = (message: string) => {
    if (ctx.settled) return;
    if (ctx.stdinClosed) {
      ctx.closeTimer ??= setTimeout(() => {
        ctx.closeTimer = null;
        if (ctx.settled) return;
        emit({ ...base(ctx.threadId, ctx.turnId), type: "runtime.error", message });
        settle(false);
      }, PI_CLOSE_GRACE_MS);
      ctx.closeTimer.unref?.();
      return;
    }
    emit({ ...base(ctx.threadId, ctx.turnId), type: "runtime.error", message });
    settle(false);
  };
  ctx.deps.active.set(ctx.threadId, { stop, turnId: ctx.turnId, pending: ctx.pending, child: ctx.child, steer: steerActiveTurn });

  return Object.assign(ctx, { rejectWaiters, awaitResponse, send, flushAssistantText, settle, finishRun, stop, retire, failTurn });
}
