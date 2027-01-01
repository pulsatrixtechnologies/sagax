// With Auto, a signed-out end stays a failing wait even when the busy claim
// is already stale. A fixed engine keeps the quiet setup cancel.
import { describe, expect, it, vi } from "vitest";

import { TurnAuthenticationRefusedError, TurnNotStartedError } from "../contracts.ts";
import { createFinishStartTurn } from "./start-turn-finish.ts";
import { createTurnState } from "./start-turn-state.ts";

class DirectTurnSetupCancelled extends Error {}
class UnusedError extends Error {}

function hostFor(turnFailed = vi.fn(async () => true)) {
  return {
    host: {
      TurnAuthenticationRefusedError,
      TurnNotStartedError,
      DirectTurnSetupCancelled,
      ComputerWaitParked: UnusedError,
      PlaceUnavailableError: UnusedError,
      EngineAccessLost: UnusedError,
      directTurnClaimIsCurrent: () => false,
      retireProviderTurn: vi.fn(),
      noteSignedOutTurn: vi.fn(),
      handoffs: { abandon: vi.fn() },
      computerSelectionTurns: new Map(),
      clearCancelledProviderHandshake: vi.fn(),
      clearDirectTurnDispatch: vi.fn(),
      revokeInternalCapabilityGeneration: vi.fn(),
      directTurnGenerationByThread: new Map([["t1", "g1"]]),
      releaseTurnResources: vi.fn(),
      runningTurnEngines: new Map(),
      endMemoryTurn: vi.fn(),
      releasePlain: vi.fn(),
      turnHolder: vi.fn(),
      clearThreadStopping: vi.fn(),
      clearTurnDigestState: vi.fn(),
      releaseLocalVmThread: vi.fn(),
      vpsThreadEnded: vi.fn(),
      watchdog: { settle: vi.fn() },
      turnUsage: new Map(),
      turnContext: new Map(),
      settleDirectFollowup: vi.fn(),
      threadBusy: () => true,
      store: { setTaskActivity: vi.fn(), taskByThread: () => ({ activity: "idle" }) },
      directTurnBots: new Map(),
      retryDelegationsWaitingOn: vi.fn(),
      drainQueuedSends: vi.fn(),
      drainComputerResumes: vi.fn(),
      drainSecretResumes: vi.fn(),
      drainTeamSetupResumes: vi.fn(),
      drainDelegationWakes: vi.fn(),
      limitFailover: { turnFailed },
      limitTakeovers: { note: vi.fn() },
      coordinator: { dropTurn: vi.fn() },
    },
    turnFailed,
  };
}

function refused(auto: boolean) {
  const state = createTurnState({ botId: "b1", text: "hi", startTurn: async () => undefined });
  Object.assign(state, {
    threadId: "t1",
    dispatchClaimId: "g1",
    instanceId: "claude",
    bot: { id: "b1" },
    autoBaseSelection: auto ? { auto: true, instanceId: "claude", model: "opus" } : { instanceId: "claude", model: "opus" },
    resourceOwner: { generation: "g1" },
    opts: {},
  });
  return state;
}

describe("Auto signed-out finish", () => {
  it("keeps a failing sign-in when Auto's busy claim is already stale", async () => {
    const { host, turnFailed } = hostFor();
    const { finishCatch } = createFinishStartTurn(host as never);
    await finishCatch(refused(true), new TurnAuthenticationRefusedError("turn-1", "Not logged in"));
    expect(turnFailed).toHaveBeenCalledWith(expect.objectContaining({
      threadId: "t1",
      turnId: "turn-1",
      stopReason: "auth_required",
      engine: "claude",
    }));
  });

  it("still ends quietly when a fixed engine's sign-in claim is stale", async () => {
    const { host, turnFailed } = hostFor();
    const { finishCatch } = createFinishStartTurn(host as never);
    await finishCatch(refused(false), new TurnAuthenticationRefusedError("turn-1", "Not logged in"));
    expect(turnFailed).not.toHaveBeenCalled();
  });
});

describe("a stop during setup (#11558)", () => {
  it("drops the stop's mark before the waiting lines start, since no turn.completed will", async () => {
    const { host } = hostFor();
    const { finishCatch } = createFinishStartTurn(host as never);
    await finishCatch(refused(false), new DirectTurnSetupCancelled("turn stopped during command lookup"));
    expect(host.clearThreadStopping).toHaveBeenCalledExactlyOnceWith("t1");
    expect(host.clearThreadStopping.mock.invocationCallOrder[0]!).toBeLessThan(host.drainQueuedSends.mock.invocationCallOrder[0]!);
  });

  it("leaves the mark of a newer turn on the thread", async () => {
    const { host } = hostFor();
    host.directTurnGenerationByThread.set("t1", "g2");
    const { finishCatch } = createFinishStartTurn(host as never);
    await finishCatch(refused(false), new DirectTurnSetupCancelled("turn stopped during command lookup"));
    expect(host.clearThreadStopping).not.toHaveBeenCalled();
  });
});
