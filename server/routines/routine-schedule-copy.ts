import { cronScheduleLabel } from "../../shared/cron-label.ts";
import { plainClock, plainTimeZone, plainWeekdays } from "../../shared/plain-time-zone.ts";
import { githubEventScheduleLabel } from "../../shared/routine-github.ts";
import type { RoutineRequestSchedule } from "../../shared/routine-request.ts";
import { isTriggerSchedule, type RoutineSchedule } from "../../shared/routines.ts";
import { intervalHasRestrictions } from "./routine-scheduling.ts";

/** The card's language: French for any "fr" tag, else English. */
export type CardLocale = "en" | "fr";
export function cardLocale(language: string | null | undefined): CardLocale {
  return language?.trim().toLowerCase().startsWith("fr") ? "fr" : "en";
}

const FR_WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/** plainWeekdays in the card's language. */
function weekdaysText(weekdays: readonly number[], locale: CardLocale): string {
  if (locale === "en") return plainWeekdays(weekdays);
  const days = [...weekdays].sort((a, b) => a - b).join(",");
  return days === "0,1,2,3,4,5,6" ? "tous les jours" : days === "1,2,3,4,5" ? "en semaine" : weekdays.map((day) => FR_WEEKDAYS[day]).join(", ");
}

/** "09:00" as the card's reader writes it: "9:00", or "9 h 00" in French. */
function clockText(time: string, locale: CardLocale): string {
  if (locale === "en") return plainClock(time);
  const [hour, minute] = time.split(":");
  return `${Number(hour)} h ${minute ?? "00"}`;
}

export function formatInstant(at: number, timeZone: string, locale: CardLocale = "en"): string {
  try {
    return new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-US", {
      timeZone,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(at));
  } catch {
    return new Date(at).toISOString();
  }
}

function timingPhrase(schedule: RoutineRequestSchedule): string {
  if (schedule.type === "once" || schedule.type === "limit_reset" || isTriggerSchedule(schedule) || schedule.timing !== "flexible") return "";
  return ` (-${schedule.windowEarlyMinutes ?? 0}/+${schedule.windowLateMinutes ?? 0} min)`;
}

export function scheduleText(schedule: RoutineRequestSchedule, timeZone: string, locale: CardLocale = "en"): string {
  const fr = locale === "fr";
  const phrase = timingPhrase(schedule);
  const around = fr ? "vers l’heure" : "around the time";
  if (schedule.type === "cron") {
    // The card says it in words; the expression stays under the hood (2026-10-29).
    const label = cronScheduleLabel(schedule, locale);
    return phrase ? `${label} · ${around}${phrase}` : label;
  }
  if (schedule.type === "limit_reset") {
    if (fr) {
      return schedule.repeat === "every_reset"
        ? `Chaque fois que la limite d’utilisation de ${schedule.engine} se réinitialise`
        : `Quand la limite d’utilisation de ${schedule.engine} se réinitialise`;
    }
    return schedule.repeat === "every_reset"
      ? `Each time the ${schedule.engine} usage limit resets`
      : `When the ${schedule.engine} usage limit resets`;
  }
  const zone = plainTimeZone(timeZone, locale);
  if (schedule.type === "once") return `${formatInstant(schedule.at, timeZone, locale)} ${zone}`;
  if (schedule.type === "interval") {
    const restricted = intervalHasRestrictions(schedule);
    const every = fr ? `Toutes les ${schedule.everyMinutes} minutes` : `Every ${schedule.everyMinutes} minutes`;
    const cadence = schedule.anchorAt === undefined
      ? restricted
        ? fr
          ? `${every}, cadence lancée à la confirmation; première exécution au prochain moment permis`
          : `${every}, cadence starting at confirmation; first run is the next allowed time`
        : fr
          ? `${every}, à partir d’un intervalle après la confirmation`
          : `${every}, starting one interval after confirmation`
      : fr
        ? `${every}, à partir du ${formatInstant(schedule.anchorAt, timeZone, locale)} ${zone}`
        : `${every}, anchored at ${formatInstant(schedule.anchorAt, timeZone, locale)} ${zone}`;
    const restrictions = [
      schedule.weekdays?.length
        ? `${fr ? "le" : "on"} ${weekdaysText(schedule.weekdays, locale)} (${zone})`
        : null,
      schedule.window ? `${fr ? "entre" : "during"} ${clockText(schedule.window.start, locale)}-${clockText(schedule.window.end, locale)} ${zone}` : null,
      schedule.endsAt !== undefined ? `${fr ? "jusqu’au" : "until"} ${formatInstant(schedule.endsAt, timeZone, locale)} ${zone}` : null,
    ].filter((part): part is string => part !== null);
    const text = restrictions.length ? `${cadence} · ${restrictions.join(" · ")}` : cadence;
    return phrase ? `${text} · ${around}${phrase}` : text;
  }
  if (schedule.type === "webhook") {
    return fr
      ? "Déclencheur : webhook entrant (l’URL et la clé te sont montrées après l’approbation)"
      : "Trigger: incoming webhook (URL and key are shown to you after approval)";
  }
  if (schedule.type === "event" && schedule.source === "perspicax") {
    const watched = schedule.resources.join(", ");
    return fr
      ? `Déclencheur : un changement dans un produit (${watched}), dit par Perspicax`
      : `Trigger: a change in a product (${watched}), told by Perspicax`;
  }
  if (schedule.type === "event" && schedule.source === "github") {
    const events = githubEventScheduleLabel(schedule).slice("GitHub: ".length);
    return fr
      ? `Déclencheur : événements GitHub (${events}); l’URL et le secret du webhook GitHub te sont montrés après l’approbation`
      : `Trigger: GitHub events (${events}); the GitHub webhook URL and secret are shown to you after approval`;
  }
  if (schedule.type === "event") {
    return fr
      ? "Déclencheur : courriel entrant (la configuration de la boîte t’est montrée après l’approbation)"
      : "Trigger: incoming email (the mailbox setup is shown to you after approval)";
  }
  const days = weekdaysText(schedule.weekdays, locale);
  if (fr) {
    return phrase
      ? `${days} vers ${clockText(schedule.time, locale)}${phrase} ${zone}`
      : `${days} à ${clockText(schedule.time, locale)} ${zone}`;
  }
  return phrase
    ? `${days} around ${plainClock(schedule.time)}${phrase} ${zone}`
    : `${days} at ${plainClock(schedule.time)} ${zone}`;
}

/** A stored routine's schedule as a request names it: a limit-reset time is the engine's, never part of the request. */
export function asRequestSchedule(schedule: RoutineSchedule): RoutineRequestSchedule | undefined {
  if (schedule.type === "limit_reset") return { type: "limit_reset", engine: schedule.engine, repeat: schedule.repeat };
  if (schedule.type === "interval") {
    return {
      ...schedule,
      ...(schedule.weekdays ? { weekdays: [...schedule.weekdays] } : {}),
      ...(schedule.window ? { window: { ...schedule.window } } : {}),
    };
  }
  if (schedule.type === "daily") return { ...schedule, weekdays: [...schedule.weekdays] };
  return { ...schedule };
}

export function routineScheduleSummary(routine: { schedule: RoutineSchedule }, timeZone: string, locale: CardLocale): string {
  const schedule = asRequestSchedule(routine.schedule);
  if (!schedule) return locale === "fr" ? "Horaire personnalisé" : "Custom schedule";
  if (schedule.type === "webhook") return locale === "fr" ? "Webhook entrant" : "Incoming webhook";
  if (schedule.type === "event" && schedule.source === "github") return githubEventScheduleLabel(schedule);
  if (schedule.type === "event" && schedule.source === "email") return locale === "fr" ? "Courriel entrant" : "Incoming email";
  return scheduleText(schedule, timeZone, locale);
}
