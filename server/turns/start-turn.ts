// #1388 wave 4 step 3: startTurn runtime (leaf phase modules re-exported).
// Never imports server/index.ts.
import { enterGlobalTurn } from "./global-turn-limit.ts";
import type { StartTurnHost } from "./start-turn-types.ts";
import { createTurnState } from "./start-turn-state.ts";
import { createFinishStartTurn } from "./start-turn-finish.ts";
import { createStreamStartTurn } from "./start-turn-stream.ts";
import { createPrepareValidateStartTurn } from "./start-turn-prepare-validate.ts";
import { createPrepareAdmitStartTurn } from "./start-turn-prepare-admit.ts";
import { createPrepareClaimStartTurn } from "./start-turn-prepare-claim.ts";
import { createDispatchStartTurn } from "./start-turn-dispatch.ts";
import { createPromptStartTurn } from "./start-turn-prompt.ts";
import { createSetupStartTurn } from "./start-turn-setup.ts";
import { createComputerWorkspaceStartTurn } from "./start-turn-computer-workspace.ts";
import { createComputerHelpersStartTurn } from "./start-turn-computer-helpers.ts";
import { createComputerMountStartTurn } from "./start-turn-computer-mount.ts";
import { reportBackgroundError } from "../background-error.ts";

export type { StartTurnHost };

export function createStartTurn(host: StartTurnHost) {

  const { finishCatch, finishFinally } = createFinishStartTurn(host);
  const streamStartTurn = createStreamStartTurn(host);
  const prepareClaimStartTurn = createPrepareClaimStartTurn(host);
  // f7cf2ac53 split the monolith's atomic admission (43de239e0). Invoke
  // the next leaf directly: only the original I/O waits may yield before
  // the claim, so a queue sees this reservation before checking its next task.
  const prepareAdmitStartTurn = createPrepareAdmitStartTurn(host, prepareClaimStartTurn);
  const prepareValidateStartTurn = createPrepareValidateStartTurn(host, prepareAdmitStartTurn);
  const dispatchStartTurn = createDispatchStartTurn(host);
  const promptStartTurn = createPromptStartTurn(host);
  const setupStartTurn = createSetupStartTurn(host);
  const computerWorkspaceStartTurn = createComputerWorkspaceStartTurn(host);
  const computerHelpersStartTurn = createComputerHelpersStartTurn(host);
  const computerMountStartTurn = createComputerMountStartTurn(host);

  const startTurn = async function startTurn(
    botId: string,
    text: string,
    opts?: any,
  ) {
    const state = createTurnState({ botId, text, opts, startTurn });
    state.enginesRead = host.enginesRead;
    {
      const prepared = await prepareValidateStartTurn(state);
      if (prepared.kind === "return") return prepared.value;
    }

    void (async () => {
    state.warmOk = false;
    try {
      if (!state.warmOnly && host.getLeafHost) {
        const current = () => host.directTurnClaimIsCurrent(state.bot.id, state.dispatchClaimId, state.threadId);
        const slot = enterGlobalTurn(host.getLeafHost(), state.threadId, state.dispatchClaimId, current);
        const release = typeof slot === "function" ? slot : await slot;
        if (!release || !current()) {
          release?.();
          throw new host.DirectTurnSetupCancelled("Stopped before turn setup");
        }
        host.watchdog.holdCapacity(state.threadId, release);
      }
      // Setup can finish maintenance or an aborted warm without dispatch.
      const setup = await setupStartTurn(state);
      if (setup?.kind === "return") return;

      await computerWorkspaceStartTurn(state);
      await computerHelpersStartTurn(state);
      await computerMountStartTurn(state);

      // #4901: a Heavy turn's team works first; the Leader's prompt carries what it found
      await host.runHeavyTeam?.(state);

      await promptStartTurn(state);

      const dispatchedConfig = state.sessionConfig(state.liveBot?.soul ?? state.bot.soul);
      if (state.strictResume && !(state.opts?.cardContinuation && state.continuingRoutine) && dispatchedConfig !== state.plannedConfig) state.dispatchContext = state.decideContext(dispatchedConfig);
      await dispatchStartTurn(state);
      state.heavyTracker?.leaderStarted();

      await streamStartTurn(state);
    } catch (cause: any) {
      await finishCatch(state, cause);
    } finally {
      await finishFinally(state);
    }
  })().catch(reportBackgroundError);
  return state.userMessage;
};

  return startTurn;
}
