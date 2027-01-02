// @ts-nocheck
/** The stall watchdog zone of server/index.ts (issue #5799, lot L2): the
 * stall constants, the TurnWatchdog wiring with its closures, and the
 * idle-threads frees (#3300). Pure move from server/index.ts (one block, one
 * factory, host through getHost like the leaves). */
import { RoomTurnStallRegistry } from "../rooms/room-turn-timeout.ts";
import { TurnStops } from "../turns/turn-outcome.ts";
import { createIdleThreads } from "./idle-threads.ts";
import { engineCommandCpuMs, engineProcessExited, engineProcessGone, ENGINE_EXIT_STALL_MS, stallLimitMs, stallNotice, TurnWatchdog } from "../turns/turn-watchdog.ts";

export type Host = Record<string, any>;

export function createTurnWatchdogWiring(getHost: () => Host): any {
  const host = getHost;
  // ── stall watchdog ─────────────────────────────────────────────────────
  // Room turns have a configurable absolute ceiling. The main 1:1 path had
  // none, so a wedged CLI left its bot busy forever. The watchdog stops a turn whose thread has emitted NOTHING for stallMs —
  // activity-based, so an hour-long turn that keeps streaming is never
  // touched, and turns parked on a human approval are exempt. Engines report a
  // tool only when it starts and ends, so while one of the turn's tools runs (a
  // long build or test suite) the turn may stay silent for TOOL_STALL_MS, a hard
  // bound of its own so a tool that truly hangs still ends the turn.
  const TURN_STALL_MS = Math.max(60_000, stallLimitMs(process.env.SAGAX_TURN_STALL_MS, 20 * 60_000));
  const TOOL_STALL_MS = Math.max(TURN_STALL_MS, stallLimitMs(process.env.SAGAX_TOOL_STALL_MS, 2 * 60 * 60_000));
  /** The watchdog's words for a turn it stopped after `silentMs` of silence, as its thread and requester read them. */
  const stallCause = (silentMs: number) => `no activity for ${Math.round(silentMs / 60_000)} minutes, so the turn was stopped`;
  /** How long ask_bot waits synchronously before the ask is converted into a
   * delegation claim ticket (the peer's turn keeps running either way). */
  /** How long a limit's resend waits for the root's own resume, still
   * finishing in the runtime, before it reads "answered" as final. */
  const LIMIT_RESUME_SETTLE_MS = 10_000;
  const ASK_BOT_TIMEOUT_MS = Math.max(5_000, Number(process.env.SAGAX_ASK_BOT_TIMEOUT_MS) || 15_000);
  // A room waits for a busy teammate instead of dropping them, but never
  // forever: a bot parked on a permission card in another chat is "busy" until
  // a human returns. Past this cap a goal's lead is told the teammate could not
  // free up and reassigns, and a chat round moves on with a chip that says so —
  // the wait ends as data, not as a dead room. Tests shrink it.
  const GROUP_GOAL_WAIT_MAX_MS = Math.max(1_000, Number(process.env.SAGAX_GOAL_WAIT_MAX_MS) || 30 * 60_000);
  // ADR-2 (#1651): the computer wait has its own ceiling, decoupled from the
  // room cap above, and the deadline parks the turn instead of failing it.
  const COMPUTER_WAIT_MAX_MS = Math.max(1_000, Number(process.env.SAGAX_COMPUTER_WAIT_MAX_MS) || 30 * 60_000);
  // Reassigning around a busy teammate is bounded too: after this many
  // exhausted waits in one run the team is blocked on availability, not stuck.
  const GROUP_GOAL_MAX_WAIT_EXHAUSTIONS = 3;
  const roomStallCompletions = new RoomTurnStallRegistry();
  /** How each thread's failing turn was described by its runtime, or by the
   * harness that stopped it, and the step cap's handoff the same turn
   * continues from in place (decision 11). */
  const turnStops = new TurnStops();
  /** A turn that ended without completing, as its requester is told
   * (turn-outcome.ts): `cause` when the harness stopped it (passed, or noted
   * before it interrupted), else the runtime's own error, else its bare stop
   * reason; with whatever the turn last said. */
  const watchdog = new TurnWatchdog({
    stallMs: TURN_STALL_MS, toolStallMs: TOOL_STALL_MS,
    // #3300: a parked turn whose engine has no process left waits on nothing.
    parkedStallMs: COMPUTER_WAIT_MAX_MS + TURN_STALL_MS,
    checkMs: 60_000,
    // Only the engine a turn actually runs on can say its process is gone. A
    // turn parked before its engine ever ran (admitted, waiting its turn on
    // another thread's computer, #1651) has no process that could be gone, and
    // its own bounded wait is what ends it; the bot's configured instance must
    // not stand in for it there, or the wait dies at the parked ceiling.
    engineGone: (turn) => {
      const engine = host().runningTurnEngines.get(turn.threadId);
      return engine ? engineProcessGone(engine.adapter, turn.threadId) : false;
    },
    // A turn whose engine process exited has its own two-minute stall threshold.
    engineExitStallMs: ENGINE_EXIT_STALL_MS,
    engineExited: (turn) => engineProcessExited(host().runningTurnInstance(host().botForThread(turn.botId, turn.threadId), turn.threadId)?.adapter, turn.threadId),
    // A long command whose processes still use CPU is working.
    commandCpuMs: (turn, since) => engineCommandCpuMs(host().runningTurnInstance(host().botForThread(turn.botId, turn.threadId), turn.threadId)?.adapter, turn.threadId, since),
    // #3300: a conversation shown working that nothing holds is freed.
    unheld: { threads: () => idleThreads.unheld(), free: (threadId, botId) => idleThreads.free(botId, threadId) },
    onStall: (turn, silentMs, reason) => {
      const stalledResourceOwner = host().turnResourceOwners.get(turn.threadId);
      const stalledGeneration = host().directTurnGenerationByThread.get(turn.threadId);
      const stalledProviderTurn = host().directRequestOwners.get(turn.threadId);
      host().cancelDirectTurnDispatch(turn.botId, turn.threadId);
      const stalledVmTarget = host().localVmThreadTargets.get(turn.threadId);
      host().revokeInternalCapabilitiesForThread(turn.threadId);
      host().shellLoopGuard.settle(turn.threadId);
      host().directTurnBudget.settle(turn.threadId);
      const bot = host().botForThread(turn.botId, turn.threadId);
      const routineRun = host().activeRoutineRunForThread(turn.threadId);
      // The stopped process can never answer the approvals it raised: close
      // them as Stop does (durable question cards and proposals stay, and keep
      // their own expiry), once the interrupt settled and only while no
      // replacement turn took the thread.
      const stillStalledTurn = () => {
        const generation = host().directTurnGenerationByThread.get(turn.threadId);
        const owner = host().turnResourceOwners.get(turn.threadId);
        return (!generation || generation === stalledGeneration) &&
          (!owner || !stalledResourceOwner || owner.generation === stalledResourceOwner.generation);
      };
      void Promise.resolve(host().runningTurnInstance(bot, turn.threadId)?.adapter.interruptTurn(turn.threadId))
        .catch(host().reportBackgroundError)
        .then(() => { if (stillStalledTurn()) host().closeOpenApprovals(turn.threadId); }).catch(host().reportBackgroundError);
      const minutes = Math.round(silentMs / 60_000), cause = stallNotice(turn, silentMs, Date.now(), reason);
      // its calls and sub-agents end with it, even if the engine never settles
      host().closeCutToolRows(turn.threadId, host().endedToolOutput({ stopped: false }));
      const stalled = host().stoppedTurnText(turn.threadId, host().liveTurnByThread.get(turn.threadId), cause);
      if (routineRun?.target === "bot") {
        host().routines?.failThread(turn.threadId, reason === "engine-exited" ? cause : `No activity for ${minutes} minutes — the routine was stopped`, { cause: "stalled" });
        host().pendingDelegationWakes.delete(turn.threadId);
      }
      host().store.appendMessage(turn.threadId, {
        role: "bot",
        kind: "activity",
        tool: host().failedTurnTool(cause)
      });
      // a routine's stall reports through its own failure path
      if (bot && routineRun?.target !== "bot") {
        host().reportIncident({ kind: "stalled", bot, threadId: turn.threadId, detail: cause });
      }
      host().settleDirectFollowup(stalledGeneration, { ok: false, text: stalled, stalled: true });
      host().finalizeDelegationWatch(turn.threadId, false, "", `Delegated turn did not finish — ${stalled}`);
      host().turnUsage.delete(turn.threadId);
      host().turnContext.delete(turn.threadId);
      roomStallCompletions.stall(turn.threadId, cause);
      // ACP interruption settles within five seconds; other adapters settle
      // sooner. Keep ownership during that grace period so another turn cannot
      // overlap the process we are stopping. The normal turn.completed fold
      // clears it first when the adapter responds.
      const releaseOwnership = () => {
        if (stalledGeneration && host().directTurnGenerationByThread.get(turn.threadId) !== stalledGeneration) return;
        if (stalledResourceOwner && host().turnResourceOwners.get(turn.threadId)?.generation !== stalledResourceOwner.generation) return;
        if (stalledGeneration && stalledProviderTurn?.generation === stalledGeneration && stalledProviderTurn.turnId) {
          host().retireProviderTurn(stalledProviderTurn.turnId);
        }
        // A goal coordinator can stall before sendTurn reveals its provider
        // turn id. Reusing the room during that ambiguous pre-id window would
        // make old and replacement events indistinguishable. Keep ownership
        // until the guard binds or reaches its bounded expiry.
        if (host().hasUnboundDiscardedGroupGoalTurn(turn.threadId)) {
          const retry = setTimeout(releaseOwnership, 1_000);
          retry.unref?.();
          return;
        }
        if (stalledVmTarget && host().localVmThreadTargets.get(turn.threadId) === stalledVmTarget) {
          host().releaseLocalVmThread(turn.threadId);
        }
        const group = host().store.groupByThread(turn.threadId);
        const speaker = host().groupSpeakers.get(turn.threadId);
        const stalledRoomSpeaker = group && speaker?.botId === turn.botId;
        if (stalledRoomSpeaker) {
          host().groupSpeakers.delete(turn.threadId);
          const remaining = group ? host().activeGroupSpeaker(group.id) : undefined;
          host().store.patchGroup(group.id, { busyBotId: remaining?.botId ?? null, unread: true });
        }
        // A cleared UI busy flag must not strand this finished generation's
        // computer claim. The generation checks above protect replacements.
        host().releaseTurnResources(stalledResourceOwner);
        const currentBot = host().store.bot(turn.botId);
        if (currentBot?.busy && (host().threadBusy(currentBot.id, turn.threadId) || stalledRoomSpeaker)) {
          host().stopScreenPoller(currentBot.id, turn.threadId);
          host().vpsThreadEnded(currentBot.id, turn.threadId);
          if (host().store.taskByThread(currentBot.id, turn.threadId)) host().store.setTaskActivity(currentBot.id, turn.threadId, "idle");
          else host().store.setActivity(currentBot.id, "idle");
          host().directTurnBots.delete(turn.threadId);
          // The grace fallback replaces a missing turn.completed event. Release
          // every kind of work that may have queued behind this bot, including
          // connector and credential continuations.
          host().drainQueuedSends();
        }
      };
      const release = setTimeout(releaseOwnership, 6_000);
      release.unref?.();
    }
  });
  watchdog.start();
  /** #3300: frees a conversation shown working that no turn holds, on a
   * person's Stop and from the watchdog (server/host/idle-threads.ts). */
  const idleThreads = createIdleThreads({
    store: host().store, claims: host().directTurnDispatchClaims, generations: host().directTurnGenerationByThread, drain: () => host().drainQueuedSends(),
    engineTurn: (threadId) => host().runningTurnEngines.has(threadId) || host().liveTurnByThread.has(threadId) || host().settlingResourceOwners.has(threadId) ||
      [...host().machineTurnDone.values()].some((turn) => turn.threadId === threadId),
    settle: (botId, threadId) => {
      watchdog.settle(threadId);
      // A freed setup may unwind only after another generation starts.
      // Retire its Stop before draining sends while we still own the thread.
      // A call keeps it: a second line said after the cut waits for its turn.
      if (!host().voiceCalls.active(threadId)) host().clearThreadStopping(threadId);
      host().settleDirectFollowup(host().directTurnGenerationByThread.get(threadId));
      host().stopScreenPoller(botId, threadId);
      host().directTurnBots.delete(threadId);
    },
    releaseComputer: (botId, threadId) => {
      host().releaseTurnResources(host().turnResourceOwners.get(threadId));
      host().releaseLocalVmThread(threadId);
      host().vpsThreadEnded(botId, threadId);
    },
    notice: (threadId) => host().confirmStop(threadId, undefined),
  });
  return {
    TURN_STALL_MS,
    TOOL_STALL_MS,
    stallCause,
    LIMIT_RESUME_SETTLE_MS,
    ASK_BOT_TIMEOUT_MS,
    GROUP_GOAL_WAIT_MAX_MS,
    COMPUTER_WAIT_MAX_MS,
    GROUP_GOAL_MAX_WAIT_EXHAUSTIONS,
    roomStallCompletions,
    turnStops,
    watchdog,
    idleThreads,
  };
}