import type { RoutineContextAttachment, RoutineMemoryHint, RoutineRun, RoutineRunOn, RoutineRunTrigger } from "./routine-run-types.ts";

/** The previous report handed to the next run of a continuity routine. */
export interface RoutineContinuityCarry {
  finishedAt: number;
  output: string;
  truncated: boolean;
}

export interface RoutineStartHooks {
  startTurn: (
    botId: string,
    threadId: string,
    prompt: string,
    runOn: RoutineRunOn,
    triggerSource: RoutineRunTrigger,
    onDispatchError: (message: string) => void,
    /** Slice 6: the run being dispatched (its runAs snapshot). */
    run?: RoutineRun,
    /** "trigger": the turn the run's own start opens, never its extra turn
     * in the same thread (server/routines/routine-origin.ts). */
    start?: "trigger",
  ) => Promise<void>;
  startGoal?: (
    groupId: string,
    threadId: string,
    prompt: string,
    coordinatorBotId: string,
    runId: string,
    onDispatchError: (message: string) => void,
    /** Slice 6: the run being dispatched (its runAs snapshot). */
    run?: RoutineRun,
  ) => Promise<void>;
  /** Account selected for refusal memory, resolved with the same worker pick as dispatch. */
  engineForRun?: (run: RoutineRun) => { engine: string; account?: string } | undefined;
  /** Apply pre-flight failover before capturing the account that will actually run. */
  prepareTurn?: (run: RoutineRun) => Promise<void>;
  /** 2026-10-11: asked right before a run's turn starts (organization mode):
   * similar work the organization memory knows of, and the note the bot
   * reads with the run's prompt. Fails open: a throw, a null or a slow
   * answer (ROUTINE_MEMORY_HINT_MAX_MS) starts the run as if not asked. */
  memoryHint?: (run: RoutineRun, prompt: string) => Promise<{ hint: RoutineMemoryHint; note: string } | null>;
}

/** 2026-11-08 (QA 0.8.66 F4): a person asked for this run (Run now, a
 * request from their conversation), so the duplicate detector of the
 * organization memory, which only guards automatic runs, is not asked.
 * #2939: only startedBy says so. A rerun the host starts on its own (usage
 * limit failover, resume after the limit resets) goes through runNow too,
 * so it is "manual" without anyone behind it, and still asks memory. */
export function routineRunStartedByPerson(run: Pick<RoutineRun, "startedBy">): boolean {
  return run.startedBy === "person";
}

export function cloneAttachments(attachments: readonly RoutineContextAttachment[] | undefined): RoutineContextAttachment[] {
  return attachments?.map((attachment) => ({ ...attachment })) ?? [];
}

export function cloneRun(run: RoutineRun): RoutineRun {
  return {
    ...run,
    ...(run.readiness ? { readiness: structuredClone(run.readiness) } : {}),
    ...(run.requires ? { requires: structuredClone(run.requires) } : {}),
    attachments: cloneAttachments(run.attachments),
    denials: run.denials ? [...run.denials] : undefined,
    ...(run.roomCards ? { roomCards: run.roomCards.map((card) => ({ ...card })) } : {}),
    ...(run.memoryHint ? { memoryHint: structuredClone(run.memoryHint) } : {}),
    ...(run.proactive ? {
      proactive: {
        ...run.proactive,
        sources: [...run.proactive.sources],
        ...(run.proactive.dryRuns ? { dryRuns: run.proactive.dryRuns.map((entry) => ({ ...entry })) } : {}),
        ...(run.proactive.watches ? { watches: run.proactive.watches.map((entry) => ({ ...entry })) } : {}),
      },
    } : {}),
  };
}
