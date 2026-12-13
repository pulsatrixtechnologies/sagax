import type { RoutineRun, RoutineTarget } from "./routine-run-types.ts";

type Target = Pick<RoutineRun, "target" | "groupId" | "botId">;
export interface RoutineTargetLookup {
  botPresent?: (botId: string) => boolean;
  botState: (botId: string) => "ready" | "busy" | "missing";
  goalState?: (groupId: string, coordinatorBotId: string) => "ready" | "busy" | "missing";
}

export function targetState(options: RoutineTargetLookup, target: Target): "ready" | "busy" | "missing" {
  if (target.target === "room-goal") {
    if (!target.groupId || !options.goalState) return "missing";
    return options.goalState(target.groupId, target.botId);
  }
  return options.botState(target.botId);
}

/** Validation only needs existence. Dispatch still checks capacity. */
export function targetMissing(options: RoutineTargetLookup, target: Target): boolean {
  if (target.target === "bot" && options.botPresent) return !options.botPresent(target.botId);
  return targetState(options, target) === "missing";
}

export function missingTargetMessage(target: RoutineTarget): string {
  return target === "room-goal"
    ? "The assigned room or coordinator no longer exists"
    : "The assigned bot no longer exists";
}
