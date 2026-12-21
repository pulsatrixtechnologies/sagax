// The admission of a turn records the routine run the turn belongs to with
// the conversation's request (DirectRequestOwner.routineRunId): the real
// claim step, on a host that holds the request records and stands in for
// everything else the step touches.
import { describe, expect, it } from "vitest";

import type { DirectRequestOwner } from "../index-leaves/directTurnRecords.ts";
import { createPrepareClaimStartTurn } from "./start-turn-prepare-claim.ts";

/** Answers any read or call with itself: the parts of the host this test does not look at. */
const anything: any = new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => "" : anything), apply: () => anything });

function claimStep() {
  const directRequestOwners = new Map<string, DirectRequestOwner>();
  const held: Record<string, unknown> = { directRequestOwners, routineLineage: () => false, IDENTITY: { kind: "perspicax" } };
  const host = new Proxy(held, { get: (target, key: string) => (key in target ? target[key] : anything) });
  const claim = createPrepareClaimStartTurn(host as never);
  let lines = 0;
  /** One admitted turn on the conversation; returns the request it left. */
  const admit = (opts: Record<string, unknown>) => {
    const state = {
      threadId: "thread-1", botId: "bot-1", bot: { id: "bot-1", computer: "off" }, task: {}, warmOnly: false, commsDepth: 0,
      speaker: { origin: "owner-routine" }, userMessage: { id: `line-${++lines}`, at: lines }, text: "work", opts,
    };
    expect(claim(state as never)).toEqual({ kind: "continue" });
    return directRequestOwners.get("thread-1")!;
  };
  return { admit, directRequestOwners };
}

describe("the run recorded with an admitted request", () => {
  it("is the run that starts the turn; the next run's turn replaces it", () => {
    const { admit } = claimStep();
    expect(admit({ automationSource: "webhook", routineRunId: "run-owner" }).routineRunId).toBe("run-owner");
    expect(admit({ automationSource: "webhook", routineRunId: "run-other" }).routineRunId).toBe("run-other");
  });

  it("is never inherited: a continuation that carries no run has none, whatever request it continues", () => {
    const { admit } = claimStep();
    const first = admit({ automationSource: "webhook", routineRunId: "run-owner" });
    // A wake that names no request (a background result, an agent reply, a delegation, a nudge, a restart).
    expect(admit({ cardContinuation: true }).routineRunId).toBeUndefined();
    // A continuation that names the very request the run's turn left.
    admit({ automationSource: "webhook", routineRunId: "run-owner" });
    expect(admit({ cardContinuation: true, requestMessageId: first.messageId }).routineRunId).toBeUndefined();
    const again = admit({ automationSource: "webhook", routineRunId: "run-owner" });
    expect(admit({ cardContinuation: true, requestMessageId: again.messageId }).routineRunId).toBeUndefined();
    // An ordinary line.
    admit({ automationSource: "webhook", routineRunId: "run-owner" });
    expect(admit({}).routineRunId).toBeUndefined();
  });

  it("is the run a continuation carries itself, and only a text id", () => {
    const { admit } = claimStep();
    admit({ automationSource: "webhook", routineRunId: "run-other" });
    expect(admit({ cardContinuation: true, routineRunId: "run-owner" }).routineRunId).toBe("run-owner");
    expect(admit({ cardContinuation: true, routineRunId: "  " }).routineRunId).toBeUndefined();
    expect(admit({ cardContinuation: true, routineRunId: { id: "run-owner" } }).routineRunId).toBeUndefined();
  });
});
