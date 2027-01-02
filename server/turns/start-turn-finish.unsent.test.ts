// #11653: a turn that failed to start keeps its words for the next one only
// when its prompt is known never to have gone to the engine.
import { expect, it, vi } from "vitest";

import { TurnNotStartedError } from "../contracts.ts";
import { createFinishStartTurn } from "./start-turn-finish.ts";
import { createTurnState } from "./start-turn-state.ts";

class DirectTurnSetupCancelled extends Error {}
class UnusedError extends Error {}

async function abandonedAs(cause: Error, attempt: Record<string, unknown>) {
  const abandon = vi.fn();
  const host = {
    DirectTurnSetupCancelled, TurnNotStartedError, TurnAuthenticationRefusedError: UnusedError,
    // another turn has the thread: nothing past the handoff is settled here
    directTurnGenerationByThread: new Map([["t1", "newer"]]), directTurnClaimIsCurrent: () => false,
    handoffs: { abandon }, computerSelectionTurns: new Map(), retireProviderTurn: vi.fn(),
    clearCancelledProviderHandshake: vi.fn(), clearDirectTurnDispatch: vi.fn(),
    revokeInternalCapabilityGeneration: vi.fn(), releaseTurnResources: vi.fn(), settleDirectFollowup: vi.fn(),
  };
  const state = createTurnState({ botId: "b1", text: "hello", startTurn: async () => undefined });
  Object.assign(state, { threadId: "t1", dispatchClaimId: "g1", bot: { id: "b1" }, ...attempt });
  await createFinishStartTurn(host as never).finishCatch(state, cause);
  expect(abandon).toHaveBeenCalledOnce();
  return abandon.mock.calls[0]![2];
}

const cancelled = (promptUnsent?: () => boolean) =>
  ({ engineCalled: true, dispatch: { cancelled: true, value: { turnId: "turn1", ...(promptUnsent ? { promptUnsent } : {}) } } });

it.each([
  ["setup failed before the engine was called", new Error("no access"), {}, true],
  ["the engine refused the turn without saying more", new Error("spawn failed"), { engineCalled: true }, false],
  ["the engine failed while it opened its session", new TurnNotStartedError("turn1", "503", true), { engineCalled: true }, true],
  ["the engine took the prompt but never reached its model", new TurnNotStartedError("turn1", "refused"), { engineCalled: true }, false],
  ["cancelled while the engine opened its session", new DirectTurnSetupCancelled("stopped"), cancelled(() => true), true],
  ["cancelled after the prompt went out", new DirectTurnSetupCancelled("stopped"), cancelled(() => false), false],
  ["cancelled on an engine that does not say", new DirectTurnSetupCancelled("stopped"), cancelled(), false],
])("%s", async (_name, cause, attempt, unsent) => {
  expect(await abandonedAs(cause, attempt)).toBe(unsent);
});
