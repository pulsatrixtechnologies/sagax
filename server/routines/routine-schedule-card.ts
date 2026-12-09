import { isFlexibleSchedule } from "../../shared/routine-timing.ts";
import type { Routine } from "../../shared/routines.ts";
import { parseWidgetInput, type WidgetPayload } from "../../shared/widget.ts";
import { redactSecretsInText } from "../redact.ts";
import { nextOccurrence, scheduleZone } from "./routine-scheduling.ts";

/** Keep the scheduler's first slot, then walk the same recurrence it uses. */
export function routineScheduleDates(routine: Pick<Routine, "enabled" | "suspended" | "schedule" | "nextRunAt">, now: number, zone?: string): number[] {
  if (!routine.enabled || routine.suspended || routine.nextRunAt == null) return [];
  // A flexible routine's next placement depends on when the current one runs.
  if (isFlexibleSchedule(routine.schedule)) return routine.nextRunAt > now ? [routine.nextRunAt] : [];
  const dates: number[] = [];
  let at = routine.nextRunAt > now ? routine.nextRunAt : nextOccurrence(routine.schedule, now, zone);
  while (at !== null && dates.length < 3) {
    dates.push(at);
    at = nextOccurrence(routine.schedule, at, zone);
  }
  return dates;
}

export type RoutineScheduleCard = { widget: WidgetPayload; text: string };

export function routineScheduleCard(routine: Pick<Routine, "id" | "name" | "enabled" | "suspended" | "schedule" | "nextRunAt">, summary: string, now: number, zone: string, language: "en" | "fr"): RoutineScheduleCard | undefined {
  const name = redactSecretsInText(routine.name);
  const schedule = redactSecretsInText(summary);
  const dates = routineScheduleDates(routine, now, zone);
  const formatter = new Intl.DateTimeFormat(language === "fr" ? "fr-CA" : "en", {
    dateStyle: "medium", timeStyle: "short", timeZone: zone,
  });
  const state = routine.suspended ? (language === "fr" ? "Suspendue" : "Suspended")
    : routine.enabled ? "Active" : (language === "fr" ? "En pause" : "Paused");
  const heading = language === "fr" ? "Prochaines dates" : "Next dates";
  const dateText = dates.map(at => formatter.format(at));
  const upcoming = dateText.length ? [heading, ...dateText] : [language === "fr" ? "Aucune prochaine exécution prévue" : "No next run scheduled"];
  const text = [name, schedule, state, ...upcoming].join("\n");
  const parsed = parseWidgetInput({
    type: "Card", title: name.slice(0, 120), caption: schedule.slice(0, 240),
    children: [{ type: "Text", value: state }, ...dateText.map(value => ({ type: "Text", value }))],
  });
  if (!parsed.ok) return undefined;
  return { text, widget: { v: 1, root: parsed.value, routineScheduleId: routine.id } };
}

export function routineScheduleCardZone(routine: Pick<Routine, "schedule">, zone?: string): string {
  return routine.schedule.type === "cron" ? routine.schedule.timeZone : scheduleZone(zone) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}
