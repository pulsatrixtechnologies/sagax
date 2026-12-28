import { localChoice } from "./local-choice";

export const routineSwitches = localChoice("sagax.routineSwitches.v1", ["on", "off"] as const, "on");
export const routineStatistics = localChoice("sagax.routineStatistics.v1", ["on", "off"] as const, "on");
export const routineCalendarView = localChoice("sagax.routineCalendarView.v1", ["on", "off"] as const, "off");
export const calendarWaits = localChoice("sagax.calendarWaits.v1", ["on", "off"] as const, "on");
export const calendarCheckBacks = localChoice("sagax.calendarCheckBacks.v1", ["on", "off"] as const, "on");
