import { describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { cronScheduleLabel } from "../../shared/cron-label";
import { cachedDateFormat, intervalLabel, scheduleLabel, scheduleLabelCompact, scheduleSentence, whenLabel } from "./schedule-label";

describe("schedule labels", () => {
  it.each([
    ["0 9 1 * *", "Monthly on day 1 at 09:00"],
    ["30 8 L * *", "Monthly on the last day at 08:30"],
    ["0 9 1 1 *", "Yearly on January 1 at 09:00"],
    ["0 9 * * 1#2", "Monthly on the second Monday at 09:00"],
    ["0 9 * * 1-5", "Every weekday at 09:00"],
    ["0 9 1 * 1", "Custom schedule"],
    ["*/15 9-17 * * 1-5", "Weekdays, 9 AM to 5 PM, every 15 minutes"],
    ["0 9 1,15 * 1", "Custom schedule"],
  ])("labels %s without inventing a meaning for arbitrary expressions", (expression, description) => {
    const schedule = { type: "cron" as const, expression, timeZone: "Asia/Kolkata" };
    expect(scheduleLabel(schedule)).toBe(`${description} India time`);
    expect(scheduleSentence(schedule)).toBe(`${description} India time`);
  });
  it("keeps interval restrictions in both compact labels and prose", () => {
    const schedule = { type: "interval" as const, everyMinutes: 5, anchorAt: 0,
      weekdays: [1, 2, 3, 4, 5], window: { start: "09:00", end: "17:00" },
      endsAt: new Date(2026, 8, 30, 23, 59).getTime() };
    for (const label of [scheduleLabel(schedule), scheduleSentence(schedule)]) {
      expect(label).toContain("weekdays");
      expect(label).toContain("until");
      expect(label).toContain("2026");
    }
  });
  it("names intervals", () => {
    expect(intervalLabel(5)).toBe("Every 5 min");
    expect(intervalLabel(60)).toBe("Every hour");
    expect(intervalLabel(120)).toBe("Every 2 hr");
    expect(intervalLabel(90)).toBe("Every 1 hr 30 min");
  });

  it("writes schedules as prose", () => {
    expect(scheduleSentence({ type: "interval", everyMinutes: 5, anchorAt: 0 })).toBe("every 5 minutes");
    expect(scheduleSentence({ type: "interval", everyMinutes: 60, anchorAt: 0 })).toBe("every hour");
    expect(scheduleSentence({ type: "interval", everyMinutes: 120, anchorAt: 0 })).toBe("every 2 hours");
    expect(scheduleSentence({ type: "interval", everyMinutes: 90, anchorAt: 0 })).toBe("every 1 hour 30 minutes");
    expect(scheduleSentence({ type: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] })).toMatch(/^every weekday at /);
    const flexible = {
      type: "daily" as const,
      time: "09:00",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      timing: "flexible" as const,
      windowEarlyMinutes: 15,
      windowLateMinutes: 0,
    };
    expect(scheduleLabel(flexible)).toMatch(/Every day around .+ \(-15\/\+0 min\)/);
    expect(scheduleSentence(flexible)).toMatch(/every day around .+ \(-15\/\+0 min\)/);
    expect(scheduleLabel({ type: "interval", everyMinutes: 30, anchorAt: 0, timing: "flexible", windowEarlyMinutes: 5, windowLateMinutes: 10 }))
      .toContain("around the time (-5/+10 min)");
    expect(scheduleSentence({ type: "daily", time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] })).toMatch(/^every day at /);
    expect(scheduleSentence({ type: "daily", time: "09:00", weekdays: [3] })).toMatch(/^weekly on Wed at /);
    expect(scheduleSentence({ type: "once", at: Date.UTC(2026, 8, 5, 12) })).toMatch(/^once on /);
  });

  it("labels a change by time today and by date otherwise", () => {
    const now = Date.now();
    expect(whenLabel(now)).toBe(new Date(now).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    const lastYear = new Date(now);
    lastYear.setFullYear(lastYear.getFullYear() - 1);
    expect(whenLabel(lastYear.getTime())).toBe(
      lastYear.toLocaleDateString([], { month: "short", day: "numeric" }),
    );
  });
});

const TABLE: Array<[string, string, string]> = [
  ["0,17,20,40 8-18 * * 1-5", "Weekdays, 8 AM to 6 PM, at :00, :17, :20 and :40", "Du lundi au vendredi, de 8 h à 18 h, à :00, :17, :20 et :40"],
  ["15,45 * * * *", "Every hour at :15 and :45", "Toutes les heures à :15 et :45"],
  ["*/15 * * * *", "Every 15 minutes", "Toutes les 15 minutes"],
  ["* * * * *", "Every minute", "Chaque minute"],
  ["*/10 8-17 * * MON-FRI", "Weekdays, 8 AM to 5 PM, every 10 minutes", "Du lundi au vendredi, de 8 h à 17 h, toutes les 10 minutes"],
  ["0 */2 * * *", "Every 2 hours", "Toutes les 2 heures"],
  ["30 8-18/2 * * 1-5", "Weekdays, every 2 hours, 8 AM to 6 PM, at :30", "Du lundi au vendredi, toutes les 2 heures, de 8 h à 18 h, à :30"],
  ["0 9,17 * * 1,3,5", "Monday, Wednesday and Friday, at 9:00 AM and 5:00 PM", "Les lundis, mercredis et vendredis, à 9 h 00 et 17 h 00"],
  ["0 8 * * 6,0", "Weekends, at 8:00 AM", "Les fins de semaine, à 8 h 00"],
  ["0 8 * * 5-7", "Friday to Sunday, at 8:00 AM", "Du vendredi au dimanche, à 8 h 00"],
  ["0 8 * * MON", "Mondays, at 8:00 AM", "Le lundi, à 8 h 00"],
  ["0 12 1,15 * *", "On the 1st and 15th, at 12:00 PM", "Le 1er et 15 du mois, à 12 h 00"],
  ["0 9 * 1,4,7,10 1-5", "Weekdays, in January, April, July and October, at 9:00 AM", "Du lundi au vendredi, en janvier, avril, juillet et octobre, à 9 h 00"],
  ["0 9 * jun-aug *", "In June, July and August, at 9:00 AM", "En juin, juillet et août, à 9 h 00"],
  ["0 0 * * *", "Every day at 00:00", "Tous les jours à 0 h 00"],
  ["0 9 * * 1-5", "Every weekday at 09:00", "Du lundi au vendredi à 9 h 00"],
  ["30 8 L * *", "Monthly on the last day at 08:30", "Le dernier jour du mois à 8 h 30"],
  ["0 9 * * 1#2", "Monthly on the second Monday at 09:00", "Le deuxième lundi du mois à 9 h 00"],
  ["0 9 1 1 *", "Yearly on January 1 at 09:00", "Chaque année, le 1er janvier, à 9 h 00"],
  ["0 9 1 * 1", "Custom schedule", "Horaire personnalisé"],
  ["15 8 * * 1-5; 30 12 * * 1-5", "Weekdays, at 8:15 AM and 12:30 PM", "Du lundi au vendredi, à 8 h 15 et 12 h 30"],
  ["5 9 L * *; 40 17 L * *", "On the last day of the month, at 9:05 AM and 5:40 PM", "Le dernier jour du mois, à 9 h 05 et 17 h 40"],
  ["15 8 * * 1-5; 30 12 * * 6", "Custom schedule", "Horaire personnalisé"],
  ["0 9 ? * 1", "Custom schedule", "Horaire personnalisé"],
  ["*/15 8,12 * * *", "Custom schedule", "Horaire personnalisé"],
  ["61 9 * * *", "Custom schedule", "Horaire personnalisé"],
  ["0 9 * *", "Custom schedule", "Horaire personnalisé"],
];

/** #6173: a day no month has. "30 9 32 * *" once read "Monthly on day 32",
 * "30 9 32 6 *" "Yearly on June 32" and "30 9 0 6 *" "Yearly on June 0".
 * All three now fall back to the custom label, whose next runs say the
 * rest. Kept out of TABLE because TABLE states one sentence per expression
 * and these state the fallback instead. */
const DAY_NO_MONTH_HAS: string[] = [
  "30 9 32 * *",
  "30 9 32 6 *",
  "30 9 0 6 *",
];

describe("cron wording in French and English", () => {
  it.each(DAY_NO_MONTH_HAS)("%s says no day its month has", (expression) => {
    const schedule = { type: "cron" as const, expression, timeZone: "America/Toronto" };
    expect(cronScheduleLabel(schedule, "en")).toBe("Custom schedule Eastern time");
    expect(cronScheduleLabel(schedule, "fr")).toBe("Horaire personnalisé heure de l’Est");
  });

  it.each(TABLE)("%s", (expression, en, fr) => {
    const schedule = { type: "cron" as const, expression, timeZone: "America/Toronto" };
    expect(cronScheduleLabel(schedule, "en")).toBe(`${en} Eastern time`);
    expect(cronScheduleLabel(schedule, "fr")).toBe(`${fr} heure de l’Est`);
  });

  it("follows the app language in the task and list labels", () => {
    const schedule = { type: "cron" as const, expression: "0,17,20,40 8-18 * * 1-5", timeZone: "America/Toronto" };
    try {
      setLocale("fr-CA");
      expect(scheduleLabel(schedule)).toBe("Du lundi au vendredi, de 8 h à 18 h, à :00, :17, :20 et :40 heure de l’Est");
      setLocale("en");
      expect(scheduleLabel(schedule)).toBe("Weekdays, 8 AM to 6 PM, at :00, :17, :20 and :40 Eastern time");
    } finally {
      setLocale("en");
    }
  });
});

describe("compact schedule label", () => {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const cron = (expression: string, timeZone = local) => ({ type: "cron" as const, expression, timeZone });
  it("says the schedule in a short line, 12 h in English", () => {
    setLocale("en");
    expect(scheduleLabelCompact(cron("30 8 * * 1-5"))).toBe("Weekdays around 8:30 AM");
    expect(scheduleLabelCompact(cron("6 8 * * 1"))).toBe("Every Monday around 8:06 AM");
    expect(scheduleLabelCompact(cron("0 17 * * 5"))).toBe("Every Friday around 5:00 PM");
    expect(scheduleLabelCompact(cron("0 9 * * *"))).toBe("Every day around 9:00 AM");
    expect(scheduleLabelCompact({ type: "interval", everyMinutes: 60, anchorAt: 0 })).toBe("Every hour");
    expect(scheduleLabelCompact({ type: "webhook" } as never)).toBe("When a webhook fires");
    expect(scheduleLabelCompact({ type: "event" } as never)).toBe("When email arrives");
    expect(scheduleLabelCompact({ type: "event", source: "github", events: ["issue.opened", "pr.opened"] })).toBe("On GitHub Issue opened, Pull request opened");
    expect(scheduleLabelCompact({ type: "event", source: "github", events: [] })).toBe("On GitHub any event");
    expect(scheduleLabel({ type: "event", source: "github", events: ["issue.labeled"] })).toBe("GitHub events: Issue labeled");
    expect(scheduleSentence({ type: "event", source: "github", events: ["issue.labeled"] })).toContain("on GitHub events (Issue labeled)");
    const at = new Date(new Date().getFullYear(), 9, 29, 17, 57).getTime();
    expect(scheduleLabelCompact({ type: "once", at })).toBe("Once October 29 at 5:57 PM");
  });
  it("shows the zone only when it differs from the person's own", () => {
    setLocale("en");
    const weekdays = "30 8 * * 1-5";
    const other = local === "Asia/Kolkata" ? "Pacific/Auckland" : "Asia/Kolkata";
    expect(scheduleLabelCompact(cron(weekdays, local))).toBe("Weekdays around 8:30 AM");
    expect(scheduleLabelCompact(cron(weekdays, other))).toBe(`Weekdays around 8:30 AM · ${other}`);
    expect(scheduleLabel(cron(weekdays, "Asia/Kolkata"))).toBe("Every weekday at 08:30 India time");
  });
  it("uses 24 h in French", () => {
    setLocale("fr");
    expect(scheduleLabelCompact(cron("0 17 * * 5"))).toMatch(/^Chaque vendredi vers 17\D+00$/);
    expect(scheduleLabelCompact(cron("30 8 * * 1-5"))).toMatch(/^En semaine vers 8\D+30$/);
    setLocale("en");
  });
  it("keeps the full label for what does not reduce", () => {
    setLocale("en");
    expect(scheduleLabelCompact(cron("0 9 1 * 1"))).toBe(scheduleLabel(cron("0 9 1 * 1")));
  });
});

describe("the computer's time zone", () => {
  it("follows a change without a reload", () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = "America/Toronto";
      const at = Date.UTC(2027, 0, 3, 3, 30);
      const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
      expect(cachedDateFormat(options, "en").format(at)).toBe("Jan 2");
      process.env.TZ = "Europe/Paris";
      expect(cachedDateFormat(options, "en").format(at)).toBe("Jan 3");
    } finally {
      if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
    }
  });
});
