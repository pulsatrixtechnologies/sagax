import { localChoice } from "./local-choice";

export const routineSwitches = localChoice("sagax.routineSwitches.v1", ["on", "off"] as const, "on");
export const routineStatistics = localChoice("sagax.routineStatistics.v1", ["on", "off"] as const, "on");
