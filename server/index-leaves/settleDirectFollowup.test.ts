import type { RuntimeEvent } from "../../shared/runtime-events.ts";
import { describe, expect, it, vi } from "vitest";
import { createStreamStartTurn } from "../turns/start-turn-stream.ts";
import type { TurnState } from "../turns/start-turn-state.ts";
import type { StartTurnHost } from "../turns/start-turn-types.ts";
import { ProviderTurnGenerationRegistry } from "../turns/turn-dispatch-guard.ts";
import { completeDirectFollowup, createSettleDirectFollowup, type Host } from "./settleDirectFollowup.ts";

const threadId = "conversation";
const turnId = "provider-turn";
const generation = "initial-generation";
const completion: Extract<RuntimeEvent, { type: "turn.completed" }> = {
  type: "turn.completed",
  eventId: "completion",
  provider: "nimbus",
  createdAt: "2026-01-01T00:00:00.000Z",
  threadId,
  turnId,
  ok: false,
  stopReason: "usage limit",
};

function retryFixture(coordinated: boolean) {
  const root = new Set(coordinated ? [] : [generation]);
  const dropTurn = vi.fn((id: string) => { root.delete(id); });
  const settle = vi.fn();
  const settleDirectCoordination = vi.fn();
  let pending: Promise<boolean> | undefined;
  const host = {
    coordinator: { dropTurn },
    directCoordinationSettlers: new Map(coordinated ? [[generation, { nodeId: "peer-node" }]] : []),
    directFollowupSettlers: new Map([[generation, { threadId, settle }]]),
    directFollowupTurns: new ProviderTurnGenerationRegistry(),
    limitFailover: { dispatchOf: () => ({ peerRetry: true }), peerResendOf: () => pending },
    store: { botByThread: () => ({ id: "ada" }) },
    stoppedTurnText: () => "usage limit",
    turnStops: { read: () => undefined },
    unansweredApprovals: { annotate: (_thread: string, _turn: string, text: string) => text },
    directRequestOwners: new Map(),
    bindInternalCapabilityToProviderTurn: vi.fn(),
    handoffs: { bindTurn: vi.fn() },
    clearDirectTurnDispatch: vi.fn(),
    isExternalContextMarker: () => false,
    threadBusy: () => true,
    voiceLatency: { mark: vi.fn() },
    settleDirectCoordination,
    settleDirectFollowup: createSettleDirectFollowup((): Host => host),
  };
  let resolveResend!: (sent: boolean) => void;
  const resend = new Promise<boolean>((resolve) => { resolveResend = resolve; });
  // The runtime completion subscriber registers its decision during the event
  // and removes it once the resend ends.
  const complete = () => {
    completeDirectFollowup(completion, host);
    pending = resend;
    void resend.then(() => { pending = undefined; });
  };
  const ack = () => createStreamStartTurn(host as unknown as StartTurnHost)({
    threadId, dispatchClaimId: generation, dispatch: { value: { turnId } }, contextStillPending: true,
    bot: { id: "ada" },
  } as TurnState);
  return { host, root, dropTurn, settle, settleDirectCoordination, resend, resolveResend, complete, ack };
}

// The turn's own end first, then the plain end of the generation: the second
// pass is what ends a root this turn only continued.
const BOTH_PASSES = [
  [generation, expect.objectContaining({ ok: false, text: "usage limit" })],
  [generation, { ok: false, text: "The coordinated turn was interrupted" }],
];

describe("peer retry follow-up settlement", () => {
  it.each([false, true])("retires only the replaced root after a bound retry (coordinated: %s)", async (coordinated) => {
    const fixture = retryFixture(coordinated);
    await fixture.ack();
    fixture.complete();
    fixture.resolveResend(true);

    await vi.waitFor(() => expect(fixture.settle).toHaveBeenCalledOnce());
    expect(fixture.settleDirectCoordination).not.toHaveBeenCalled();
    expect(fixture.host.directCoordinationSettlers.has(generation)).toBe(false);
    expect(fixture.root.has(generation)).toBe(false);
    if (coordinated) expect(fixture.dropTurn).not.toHaveBeenCalled();
    else expect(fixture.dropTurn).toHaveBeenCalledWith(generation, expect.any(String));
  });

  it.each([false, true])("holds an early completion through the ACK (backup accepted: %s)", async (accepted) => {
    const fixture = retryFixture(true);
    fixture.complete();
    await fixture.ack();

    expect(fixture.settle).not.toHaveBeenCalled();
    expect(fixture.settleDirectCoordination).not.toHaveBeenCalled();
    fixture.resolveResend(accepted);
    await vi.waitFor(() => expect(fixture.settle).toHaveBeenCalledOnce());
    if (accepted) expect(fixture.settleDirectCoordination).not.toHaveBeenCalled();
    else expect(fixture.settleDirectCoordination.mock.calls).toEqual(BOTH_PASSES);
  });

  it("settles a completed turn twice when no peer resend is eligible", async () => {
    const fixture = retryFixture(true);
    fixture.host.limitFailover.dispatchOf = () => ({ peerRetry: false });
    await fixture.ack();
    fixture.complete();

    expect(fixture.settle).toHaveBeenCalledOnce();
    expect(fixture.settleDirectCoordination.mock.calls).toEqual(BOTH_PASSES);
  });

  it("settles a completed turn twice when the backup refuses it after the ACK", async () => {
    const fixture = retryFixture(true);
    await fixture.ack();
    fixture.complete();
    fixture.resolveResend(false);

    await vi.waitFor(() => expect(fixture.settle).toHaveBeenCalledOnce());
    expect(fixture.settleDirectCoordination.mock.calls).toEqual(BOTH_PASSES);
  });

  it("retains the resend decision even if it resolves before the ACK", async () => {
    const fixture = retryFixture(false);
    fixture.complete();
    fixture.resolveResend(true);
    await fixture.resend;
    expect(fixture.host.limitFailover.peerResendOf()).toBeUndefined();

    await fixture.ack();
    await vi.waitFor(() => expect(fixture.settle).toHaveBeenCalledOnce());
    expect(fixture.settleDirectCoordination).not.toHaveBeenCalled();
    expect(fixture.root.has(generation)).toBe(false);
  });
});
