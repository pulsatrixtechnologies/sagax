// My profile's Analytics tab (My profile v2, lot 13 [M-20261207-034]): the pure aggregate, without a store.
import { describe, expect, it } from "vitest";

import { myAnalytics, myAnalyticsDayKeys, myAnalyticsRange, myBotShares, myDailyMessages, type MyUsageAnswer } from "./my-analytics";
import type { RoutineRun } from "./routines";

const NOW = Date.UTC(2026, 11, 7, 15, 0);
const DAY = 86_400_000;
const day = (offset: number) => new Date(NOW - offset * DAY).toISOString().slice(0, 10);

const usage = (overrides: Partial<MyUsageAnswer> = {}): MyUsageAnswer => ({
  groups: [],
  total: { turns: 0 },
  hoursSaved: null,
  turnsByBot: [],
  hoursByBot: [],
  ...overrides,
});

const run = (id: string, hoursAgo: number, status: RoutineRun["status"], extra: Partial<RoutineRun> = {}): RoutineRun =>
  ({ id, routineId: "r-brief", botId: "ada", status, scheduledFor: NOW - hoursAgo * 3_600_000, createdAt: NOW - hoursAgo * 3_600_000, ...extra } as unknown as RoutineRun);

describe("the range (lot 13)", () => {
  it("offers the same three ranges as a bot page and cuts them on UTC days, today included", () => {
    expect(myAnalyticsDayKeys(7, NOW)).toHaveLength(7);
    expect(myAnalyticsDayKeys(30, NOW)).toHaveLength(30);
    expect(myAnalyticsDayKeys(90, NOW)).toHaveLength(90);
    expect(myAnalyticsDayKeys(7, NOW)[6]).toBe(day(0));
    expect(myAnalyticsDayKeys(7, NOW)[0]).toBe(day(6));
    expect(myAnalyticsRange(30, NOW)).toEqual({ from: day(29), to: day(0) });
  });

  it("never shifts a day across a month or a year boundary", () => {
    const at = Date.UTC(2027, 0, 2, 9, 0);
    expect(myAnalyticsDayKeys(7, at)).toEqual(["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
});

describe("the aggregate", () => {
  it("counts the person's own turns as messages and reads the hours the bots worked from the route's figures", () => {
    const answer = usage({
      total: { turns: 1284 },
      hoursSaved: 212.5,
      groups: [{ key: `day:${day(0)}`, label: day(0), turns: 40 }, { key: `day:${day(1)}`, label: day(1), turns: 12 }],
    });
    const analytics = myAnalytics({ days: 30, usage: answer, runs: [], streak: 6, now: NOW });
    expect(analytics.messages).toBe(1284);
    expect(analytics.hours).toBe(212.5);
    expect(analytics.streak).toBe(6);
    expect(analytics.series).toHaveLength(30);
    expect(analytics.series.at(-1)).toEqual({ day: day(0), messages: 40 });
    expect(analytics.series.at(-2)).toEqual({ day: day(1), messages: 12 });
  });

  it("hides a figure whose source carries none, instead of showing zero", () => {
    // no answer at all from the server: no figure, never a zero
    const analytics = myAnalytics({ days: 30, usage: null, runs: [], streak: 0, now: NOW });
    expect(analytics.messages).toBeNull();
    expect(analytics.hours).toBeNull();
    expect(analytics.streak).toBeNull();
    expect(analytics.runs.rate).toBeNull();
  });

  it("reads a real zero as zero, not as a missing figure", () => {
    // the server answered: the person sent no turn in the range
    const analytics = myAnalytics({ days: 30, usage: usage(), runs: [], streak: 0, now: NOW });
    expect(analytics.messages).toBe(0);
  });

  it("counts the routine runs of the range by the Routines page's rule, and leaves out the ones outside it", () => {
    const runs = [
      run("a", 1, "completed"),
      // a run that completed with problems counts as a problem, as the Routines page's rule says
      run("b", 26, "completed", { problems: "one step failed" }),
      run("c", 50, "failed"),
      run("d", 31 * 24, "completed"),
      run("live", 0, "running"),
    ];
    const analytics = myAnalytics({ days: 30, usage: usage(), runs, streak: null, now: NOW });
    // a, b and c are settled inside the range; d is older, live has not settled
    expect(analytics.runs).toEqual({ total: 3, succeeded: 1, failed: 2, rate: 33 });
  });

  it("reads each bot's share of the person's turns, most first, and hides a bot with no hours", () => {
    const answer = usage({
      total: { turns: 100 },
      hoursSaved: 3,
      turnsByBot: [
        { botId: "orion", botName: "Orion", turns: 30 },
        { botId: "ada", botName: "Ada", turns: 60 },
        { botId: "pixel", botName: "", turns: 10 },
      ],
      hoursByBot: [1.5, null, 0.5],
    });
    expect(myBotShares(answer).map((bot) => [bot.botId, bot.turns, bot.percent, bot.hours, bot.name])).toEqual([
      ["ada", 60, 60, null, "Ada"],
      ["orion", 30, 30, 1.5, "Orion"],
      ["pixel", 10, 10, 0.5, "pixel"],
    ]);
  });

  it("never lets a real share round down to nothing, and keeps at most the top five", () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ botId: `b${index}`, botName: `Bot ${index}`, turns: 100 - index }));
    const total = many.reduce((sum, bot) => sum + bot.turns, 0);
    const shares = myBotShares(usage({ total: { turns: total }, turnsByBot: many, hoursByBot: many.map(() => null) }));
    expect(shares).toHaveLength(5);
    expect(shares.every((bot) => bot.percent >= 1)).toBe(true);
    expect(shares.map((bot) => bot.botId)).toEqual(["b0", "b1", "b2", "b3", "b4"]);
  });
});

describe("the empty state", () => {
  it("is empty when the person has no turn, no bot and no settled run", () => {
    const analytics = myAnalytics({ days: 7, usage: usage(), runs: [run("live", 0, "queued")], streak: null, now: NOW });
    // the server answered with nothing: an empty range, not a card of figures
    expect(analytics.messages).toBe(0);
    expect(analytics.bots).toEqual([]);
    expect(analytics.series).toEqual(myAnalyticsDayKeys(7, NOW).map((key) => ({ day: key, messages: 0 })));
    expect(analytics.runs.total).toBe(0);
  });

  it("fills a day the ledger did not answer with zero, never drops it from the chart", () => {
    const answer = usage({ total: { turns: 5 }, groups: [{ key: `day:${day(3)}`, label: day(3), turns: 5 }] });
    const series = myDailyMessages(answer, myAnalyticsDayKeys(7, NOW));
    expect(series).toHaveLength(7);
    expect(series.filter((point) => point.messages > 0)).toEqual([{ day: day(3), messages: 5 }]);
  });
});