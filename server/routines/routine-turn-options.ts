import type { RoutineRun } from "./routine-run-types.ts";

/** The options of a routine run's turn (readiness-deps.ts startTurn): its conversation, where it runs, what started
 * it, the person it speaks as (Slice 6, D5) and, for one more turn the queue gives a run (routines.ts
 * continueInThread), that its line goes on with the turn before it and is no new request (Message.continuesRun,
 * read by server/index-leaves/botmailConfined.ts). */
export function routineTurnOptions<Speaker>(
  threadId: string,
  runOn: unknown,
  triggerSource: unknown,
  onDispatchError: unknown,
  run: RoutineRun | undefined,
  speakerOf: (run: RoutineRun) => Speaker,
): { threadId: string; runOn: unknown; automationSource: unknown; onDispatchError: unknown; speaker?: Speaker; continuesRun?: true } {
  return {
    threadId, runOn, automationSource: triggerSource, onDispatchError,
    ...(run ? { speaker: speakerOf(run), ...(run.finalMessageContinued || run.nativeToolContinued ? { continuesRun: true as const } : {}) } : {}),
  };
}
