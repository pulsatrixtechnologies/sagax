import type { RoutineRun } from "./routine-run-types.ts";
import type { RoutineManagerOptions } from "./routines.ts";
import type { WrittenBy } from "../messages/written-by.ts";

/** Whose words the line of a run is, beside what its verdict says (messages/written-by.ts). */
export const routineLine = (run: RoutineRun | undefined, text: string): Pick<WrittenBy, "provenance" | "own"> => ({
  ...(run?.provenance ? { provenance: run.provenance } : {}), ...(run?.own !== undefined && run.own !== text ? { own: run.own } : {}),
});

/** The options of a routine run's turn (readiness-deps.ts startTurn): its conversation, where it runs, what started
 * it, the person it speaks as (Slice 6, D5) and, for one more turn the queue gives a run (routines.ts
 * continueInThread), that its line goes on with the turn before it and is no new request (read by
 * server/index-leaves/botmailConfined.ts). `start`: "trigger" on the turn the run's own start opens, which names its run
 * (routine-origin.ts); never on one more turn. */
export function routineTurnOptions<Speaker>(
  threadId: string,
  runOn: unknown,
  triggerSource: unknown,
  onDispatchError: unknown,
  run: RoutineRun | undefined,
  speakerOf: (run: RoutineRun) => Speaker,
  start?: "trigger",
  text = "",
): Pick<WrittenBy, "provenance" | "own"> & { threadId: string; runOn: unknown; automationSource: unknown; onDispatchError: unknown; speaker?: Speaker; continuesRun?: true; routineTriggerRunId?: string } {
  const continues = run && (run.finalMessageContinued || run.nativeToolContinued);
  return {
    threadId, runOn, automationSource: triggerSource, onDispatchError, ...routineLine(run, text),
    ...(run ? { speaker: speakerOf(run), ...(continues ? { continuesRun: true as const } : start === "trigger" ? { routineTriggerRunId: run.id } : {}) } : {}),
  };
}

/** How the routine queue starts a turn of a run (RoutineManagerOptions.startTurn), the run always handed over. */
export function startRoutineTurn(host: () => {
  startTurn(botId: string, prompt: string, options: ReturnType<typeof routineTurnOptions>): Promise<unknown>;
  routineRunSpeaker(run: RoutineRun): unknown;
}): RoutineManagerOptions["startTurn"] {
  return async (botId, threadId, prompt, runOn, triggerSource, onDispatchError, run, start) => {
    await host().startTurn(botId, prompt, routineTurnOptions(threadId, runOn, triggerSource, onDispatchError, run, (one) => host().routineRunSpeaker(one), start, prompt));
  };
}
