import { expect, it } from "vitest";
import { cleanSchedule, loadSchedule, nextOccurrence, scheduleRunsOnDay } from "./routine-scheduling.ts";

it("stops after the final day in the routine zone, including after restart", () => {
  const start = Date.parse("2026-12-11T00:00Z");
  const schedule = cleanSchedule({ type: "cron", expression: "0 9 * * 1-5; 15 23 * * 0,6", timeZone: "America/Toronto", endDate: "2026-12-12" }, start);
  const final = Date.parse("2026-12-13T04:15Z");
  expect(nextOccurrence(schedule, start)).toBe(Date.parse("2026-12-11T14:00Z"));
  expect(nextOccurrence(schedule, final - 1)).toBe(final);
  const loaded = loadSchedule(schedule, final)!;
  expect(nextOccurrence(loaded, final)).toBeNull();
  expect(scheduleRunsOnDay(loaded, final + 86400000)).toBe(false);
});
