import type { EffortLevel, ModelSelection } from "../../shared/wire.ts";

/** What a turn ran on, stored on each bot text message it wrote. Optional on
 * the wire, so messages from before this field simply do not carry it. */
export interface TurnRun {
  instanceId: string;
  model: string;
  /** Absent when the turn ran on the engine's own default effort. */
  effort?: EffortLevel;
  /** #1154: the picked model this turn did not run on, because the person
   * paying for it cannot run it (their session does not offer it, or they
   * cannot pay for its engine). Absent when the turn ran on the pick. */
  requested?: { instanceId: string; model: string };
}

/** The record for the selection a turn is dispatched with. For an Auto
 * turn that is the pick, not the bot's stored fallback. */
export function turnRunFor(selection: Pick<ModelSelection, "instanceId" | "model" | "effort">, requested?: Pick<ModelSelection, "instanceId" | "model">): TurnRun {
  return {
    instanceId: selection.instanceId,
    model: selection.model,
    ...(selection.effort ? { effort: selection.effort } : {}),
    ...(requested && (requested.instanceId !== selection.instanceId || requested.model !== selection.model)
      ? { requested: { instanceId: requested.instanceId, model: requested.model } } : {}),
  };
}

/** The last model an engine moved a thread's turn to (session.model-fallback),
 * with the turn and the engine it happened on. */
export interface TurnFallback {
  requested: string;
  actual: string;
  turnId?: string;
  instanceId?: string;
}

/** #10557: the selection a settled turn is measured and booked under. A model
 * the engine moved this very turn to answered it, so a turn that succeeded names
 * it; one that failed or was stopped confirmed no replacement, and names none
 * (the caller keeps the conversation's own). A fallback of an earlier turn or of
 * another engine says nothing here: the turn ran on what it `started` with. */
export function settledTurnSelection<T extends Pick<ModelSelection, "instanceId" | "model">>(
  fallback: TurnFallback | undefined,
  settled: { turnId?: string; providerInstanceId?: string; succeeded: boolean },
  started: T | undefined,
): T | Pick<ModelSelection, "instanceId" | "model"> | undefined {
  if (!fallback?.instanceId || !fallback.turnId || fallback.turnId !== settled.turnId || fallback.instanceId !== settled.providerInstanceId) return started;
  return settled.succeeded ? { instanceId: fallback.instanceId, model: fallback.actual } : undefined;
}
