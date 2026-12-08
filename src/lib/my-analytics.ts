// My profile's Analytics tab (My profile v2, lot 13 [M-20261207-034]): what the tab draws, from what the app already
// reads. One rule, here, pure, so the figures are tested without a store and the iPhone can follow the same ones.
//
// Three sources, each of them the person's own only:
// - GET /api/me/usage?groupBy=day and ?groupBy=bot (the caller's own turns and nothing else): the messages, the
//   per-day activity and each bot's share. The route's ownTurnFigures adds the hours the person's bots worked
//   (the turns' durationMs), which the groups do not carry.
// - the routine runs the app holds (state.routineRuns): routine success, the Routines page's own rule
//   (runFigures), over the same days as the shown range.
// - the achievements snapshot: the streak in course (snapshot.streak), the head's own figure.
//
// "Tasks finished" from the mock-up has no source: nothing here invents it. A tile whose figure has no real value
// is not drawn (the inherited rule: an impossible option is hidden, never shown as zero).
import type { RoutineRun } from "@/lib/routines";
import { runFigures, type RunFigures } from "@/lib/routine-figures";

export const MY_ANALYTICS_DAYS = [7, 30, 90] as const;
export type MyAnalyticsDays = (typeof MY_ANALYTICS_DAYS)[number];

/** The ranges the switch offers, the same three as a bot page's. */
export const MY_ANALYTICS_RANGE_LABEL: Record<MyAnalyticsDays, string> = { 7: "range7", 30: "range30", 90: "range90" };

/** One group of GET /api/me/usage, as the app reads it. */
export interface MyUsageGroup {
  key: string;
  label: string;
  turns: number;
}

/** GET /api/me/usage as the tab reads it: the ledger's groups plus the figures the route adds for it. */
export interface MyUsageAnswer {
  groups: MyUsageGroup[];
  total: { turns: number };
  hoursSaved?: number | null;
  turnsByBot?: Array<{ botId: string; botName: string; turns: number }>;
  hoursByBot?: Array<number | null>;
}

/** One bot's row of "Par bot": the bot's own turns, its hours and its share of the person's, in whole percent. */
export interface MyBotShare {
  botId: string;
  name: string;
  turns: number;
  hours: number | null;
  percent: number;
}

/** What the tab draws for one range. Every figure is null when its source carries none, and a tile with a null
 * figure is not drawn. */
export interface MyAnalytics {
  days: MyAnalyticsDays;
  /** Messages over the range: the person's own turns (the ledger counts one turn as one message). */
  messages: number | null;
  /** Hours the person's bots worked over the range; null when no turn carries a duration. */
  hours: number | null;
  /** Routine runs of the range and their success, the Routines page's rule. Null figures when nothing ran. */
  runs: RunFigures;
  /** The streak in course, from the achievements snapshot; null when the snapshot has none or none is running. */
  streak: number | null;
  /** Messages per day, one element per day of the range, empty days at 0, oldest first. */
  series: Array<{ day: string; messages: number }>;
  /** The bots with turns, most first, at most `top`. */
  bots: MyBotShare[];
  /** The day keys the range covers, oldest first. */
  dayKeys: string[];
}

const DAY_MS = 86_400_000;

/** "Par bot": the top N bots, by turns, then name; a tie never decides on the id alone. `top` defaults to 5. */
export const MY_ANALYTICS_TOP_BOTS = 5;

/** The day keys of the last `days` days, today included, oldest first. The ledger's own days are UTC calendar days,
 * so the range is cut on the same calendar. */
export function myAnalyticsDayKeys(days: MyAnalyticsDays, now = Date.now()): string[] {
  const today = new Date(now);
  const todayKey = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const keys: string[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) keys.push(new Date(todayKey - offset * DAY_MS).toISOString().slice(0, 10));
  return keys;
}

/** The range the tab asks the server for: the last `days` days, today included. */
export function myAnalyticsRange(days: MyAnalyticsDays, now = Date.now()): { from: string; to: string } {
  const keys = myAnalyticsDayKeys(days, now);
  return { from: keys[0]!, to: keys[keys.length - 1]! };
}

/** One bot's share of the person's turns, whole percent of the total; the share of the largest bot is never under
 * 1% when its turns are at least 1% of the total (a round-down would hide it). */
function shareOf(turns: number, total: number): number {
  if (total <= 0 || turns <= 0) return 0;
  return Math.max(1, Math.round((turns / total) * 100));
}

/** "Par bot": the bots with turns, most first, at most `top`. */
export function myBotShares(answer: MyUsageAnswer | null, top = MY_ANALYTICS_TOP_BOTS): MyBotShare[] {
  const byBot = answer?.turnsByBot ?? [];
  const total = answer?.total?.turns ?? 0;
  const hours = answer?.hoursByBot ?? [];
  return byBot
    .map((bot, index) => ({ botId: bot.botId, name: bot.botName || bot.botId, turns: bot.turns, hours: hours[index] ?? null, percent: shareOf(bot.turns, total) }))
    .sort((a, b) => b.turns - a.turns || a.name.localeCompare(b.name))
    .slice(0, top);
}

/** Messages per day over the range: one element per day, the days the ledger did not answer at 0, oldest first.
 * The ledger keys a day "day:YYYY-MM-DD" and labels it "YYYY-MM-DD". */
export function myDailyMessages(answer: MyUsageAnswer | null, dayKeys: readonly string[]): Array<{ day: string; messages: number }> {
  const byDay = new Map<string, number>();
  for (const group of answer?.groups ?? []) {
    const day = group.key.replace(/^day:/, "").slice(0, 10);
    if (day) byDay.set(day, (byDay.get(day) ?? 0) + group.turns);
  }
  return dayKeys.map((day) => ({ day, messages: byDay.get(day) ?? 0 }));
}

/** The routine runs of the range, by the same rule the Routines page's figures use: settled runs only, a run with
 * nothing to do counting as a success. */
export function myRunsFigures(runs: readonly RoutineRun[], range: { from: string; to: string }, now = Date.now()): RunFigures {
  const from = Date.parse(`${range.from}T00:00:00Z`);
  const to = Date.parse(`${range.to}T23:59:59.999Z`);
  return runFigures(runs.filter((run) => {
    const at = run.createdAt || run.startedAt || run.scheduledFor;
    return at >= from && at <= Math.max(to, now);
  }));
}

/** What the tab draws. `streak` is the achievements snapshot's own streak (0 when none runs: the tile is then hidden).
 * Nothing is invented: a figure whose source carries none stays null. */
export function myAnalytics(input: {
  days: MyAnalyticsDays;
  usage: MyUsageAnswer | null;
  runs: readonly RoutineRun[];
  streak?: number | null;
  now?: number;
  topBots?: number;
}): MyAnalytics {
  const now = input.now ?? Date.now();
  const dayKeys = myAnalyticsDayKeys(input.days, now);
  const range = { from: dayKeys[0]!, to: dayKeys[dayKeys.length - 1]! };
  const total = input.usage?.total?.turns;
  return {
    days: input.days,
    messages: typeof total === "number" && Number.isFinite(total) ? total : null,
    hours: typeof input.usage?.hoursSaved === "number" && Number.isFinite(input.usage.hoursSaved) ? input.usage.hoursSaved : null,
    runs: myRunsFigures(input.runs, range, now),
    streak: typeof input.streak === "number" && input.streak > 0 ? input.streak : null,
    series: myDailyMessages(input.usage, dayKeys),
    bots: myBotShares(input.usage, input.topBots),
    dayKeys,
  };
}