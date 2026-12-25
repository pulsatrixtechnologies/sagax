// What an Undo writes back on the routines: the definition as its card kept
// it, and the person it ran as. A routine put back never becomes its bot
// owner's by default (routine-asker.ts).
import { withRequiredComputer, type RoutineRequirements } from "../../shared/routine-readiness.ts";
import type { RoutineRequestSnapshot } from "../../shared/routine-request.ts";
import type { RoutineInput, RoutineScheduleInput, RoutineWriteMeta } from "./routines.ts";

/** Puts an updated routine's definition back exactly: an interval's
 * restrictions are cleared explicitly, since an omitted one is kept. */
export function restorePatch(before: RoutineRequestSnapshot, schedule: RoutineScheduleInput, currentRequires?: RoutineRequirements): Partial<RoutineInput> {
  return {
    name: before.name,
    prompt: before.instructions,
    runOn: before.runOn,
    schedule: schedule.type === "interval"
      ? { ...schedule, weekdays: schedule.weekdays ?? null, window: schedule.window ?? null, endsAt: schedule.endsAt ?? null }
      : schedule,
    durationMinutes: before.durationMinutes,
    timeoutMinutes: before.timeoutMinutes ?? null,
    continuity: before.continuity === true,
    overlap: before.overlap ?? "skip",
    precheck: before.precheck === undefined ? null : structuredClone(before.precheck) as RoutineInput["precheck"],
    folder: before.folder ?? null,
    model: before.model ?? null,
    subagentModel: before.subagentModel ?? null,
    actAs: before.actAs ?? null,
    requires: withRequiredComputer(currentRequires, before.requiresComputer === true),
    effort: before.effort ?? null,
    goal: before.goal ? { ...before.goal } : null,
    runOnStartup: before.runOnStartup === true,
  };
}

/** A deleted routine as it stood. */
export function restoredRoutine(before: RoutineRequestSnapshot, botId: string, schedule: RoutineScheduleInput): RoutineInput {
  return {
    name: before.name,
    prompt: before.instructions,
    botId,
    ...(before.target ? { target: before.target, groupId: before.groupId } : {}),
    runOn: before.runOn,
    enabled: before.enabled,
    schedule,
    durationMinutes: before.durationMinutes,
    ...(before.timeoutMinutes === undefined ? {} : { timeoutMinutes: before.timeoutMinutes }),
    ...(before.continuity ? { continuity: true } : {}),
    ...(before.overlap === "queue" ? { overlap: "queue" as const } : {}),
    ...(before.precheck !== undefined ? { precheck: structuredClone(before.precheck) as RoutineInput["precheck"] } : {}),
    ...(before.runOnStartup ? { runOnStartup: true } : {}),
    ...(before.resultsThreadId ? { resultsThreadId: before.resultsThreadId } : {}),
    ...(before.folder ? { folder: before.folder } : {}),
    ...(before.requiresComputer ? { requires: { computer: true } } : {}),
    ...(before.model ? { model: before.model } : {}),
    ...(before.effort ? { effort: before.effort } : {}),
    ...(before.goal ? { goal: { ...before.goal } } : {}),
  };
}

/** The person the routine goes back to: whoever it ran as before the change;
 * on a card that did not keep them, the person who takes the change back. */
export function putBackAs(before: RoutineRequestSnapshot, undoneBy: string | undefined): Pick<RoutineWriteMeta, "runAs"> {
  const runAs = before.runAs ?? undoneBy;
  return runAs ? { runAs } : {};
}
