import { describe, expect, it } from "vitest";
import {
  compareUsageTraces,
  isDefaultTraceSort,
  nextTraceSort,
  parseTraceSort,
  sortUsageTraces,
  type UsageTraceSortable,
} from "./usage-trace-sort.ts";

function job(over: Partial<UsageTraceSortable> = {}): UsageTraceSortable {
  return {
    botName: "Scout",
    triggerLabel: "ada@example.test",
    lastAt: "2026-10-22T12:00:00.000Z",
    firstAt: "2026-10-22T12:00:00.000Z",
    costUsd: 1,
    durationMs: 1000,
    timedTurns: 1,
    ...over,
  };
}

describe("parseTraceSort", () => {
  it("keeps the newest-first default when the query says nothing", () => {
    expect(parseTraceSort(null, null)).toBeUndefined();
    expect(parseTraceSort("", "")).toBeUndefined();
    expect(parseTraceSort("recent", "desc")).toBeUndefined();
    expect(parseTraceSort("nope", "desc")).toBeUndefined();
    expect(isDefaultTraceSort(undefined)).toBe(true);
  });

  it("reads a column and a direction, and fills the natural direction when dir is absent", () => {
    expect(parseTraceSort("cost", "asc")).toEqual({ key: "cost", dir: "asc" });
    expect(parseTraceSort("cost", null)).toEqual({ key: "cost", dir: "desc" });
    expect(parseTraceSort("bot", null)).toEqual({ key: "bot", dir: "asc" });
    expect(parseTraceSort("source", "desc")).toEqual({ key: "source", dir: "desc" });
  });
});

describe("nextTraceSort", () => {
  it("opens cost on the largest, then flips, then returns to newest first", () => {
    const desc = nextTraceSort({ key: "recent", dir: "desc" }, "cost");
    expect(desc).toEqual({ key: "cost", dir: "desc" });
    const asc = nextTraceSort(desc, "cost");
    expect(asc).toEqual({ key: "cost", dir: "asc" });
    expect(nextTraceSort(asc, "cost")).toEqual({ key: "recent", dir: "desc" });
  });

  it("opens bot and source on A to Z", () => {
    expect(nextTraceSort({ key: "recent", dir: "desc" }, "bot")).toEqual({ key: "bot", dir: "asc" });
    expect(nextTraceSort({ key: "cost", dir: "desc" }, "source")).toEqual({ key: "source", dir: "asc" });
  });
});

describe("compareUsageTraces", () => {
  const pricey = job({ botName: "Amber", triggerLabel: "Routine: Morning digest", lastAt: "2026-10-22T08:00:00.000Z", costUsd: 9, durationMs: 1000 });
  const mid = job({ botName: "Scout", triggerLabel: "This computer", lastAt: "2026-10-22T12:00:00.000Z", costUsd: 0.5, durationMs: 5000 });
  const cheap = job({ botName: "Nova", triggerLabel: "ada@example.test", lastAt: "2026-10-22T18:00:00.000Z", costUsd: 0.01, durationMs: 2000 });
  const unpriced = job({ botName: "Zed", triggerLabel: "Bot to bot", lastAt: "2026-10-22T19:00:00.000Z", costUsd: null, durationMs: 0, timedTurns: 0 });

  it("puts an unpriced cost and an untimed duration last in both directions", () => {
    const byCostDesc = sortUsageTraces([cheap, unpriced, pricey, mid], { key: "cost", dir: "desc" });
    expect(byCostDesc.map((item) => item.botName)).toEqual(["Amber", "Scout", "Nova", "Zed"]);
    const byCostAsc = sortUsageTraces([cheap, unpriced, pricey, mid], { key: "cost", dir: "asc" });
    expect(byCostAsc.map((item) => item.botName)).toEqual(["Nova", "Scout", "Amber", "Zed"]);
    const byTimeAsc = sortUsageTraces([mid, unpriced, pricey, cheap], { key: "duration", dir: "asc" });
    expect(byTimeAsc.map((item) => item.botName)).toEqual(["Amber", "Nova", "Scout", "Zed"]);
  });

  it("sorts bot and source by their labels, and breaks a tie by newest first", () => {
    const same = job({ botName: "Scout", lastAt: "2026-10-22T09:00:00.000Z", costUsd: 0.5 });
    const newer = job({ botName: "Scout", lastAt: "2026-10-22T15:00:00.000Z", costUsd: 0.5 });
    expect(sortUsageTraces([same, newer], { key: "cost", dir: "desc" }).map((item) => item.lastAt)).toEqual([newer.lastAt, same.lastAt]);
    expect(sortUsageTraces([mid, pricey, cheap], { key: "bot", dir: "asc" }).map((item) => item.botName)).toEqual(["Amber", "Nova", "Scout"]);
    expect(sortUsageTraces([mid, pricey, cheap], { key: "source", dir: "asc" }).map((item) => item.triggerLabel)).toEqual([
      "ada@example.test",
      "Routine: Morning digest",
      "This computer",
    ]);
  });

  it("keeps newest first when the sort is the default", () => {
    const ordered = [cheap, mid, pricey].sort((a, b) => compareUsageTraces(a, b, { key: "recent", dir: "desc" }));
    expect(ordered.map((item) => item.botName)).toEqual(["Nova", "Scout", "Amber"]);
  });
});
