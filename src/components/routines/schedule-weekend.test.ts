import { expect, it } from "vitest";
import { scheduleDraftFor, scheduleEditorValue, savedPatternSchedule } from "./schedule-editor";
import { nextCronRuns, normalizeCronSchedule } from "../../../shared/routine-schedule";

it("keeps separate weekend hours and the last local day across save and reload", () => {
  const start = Date.parse("2026-12-11T00:00Z");
  const draft = { ...scheduleDraftFor(undefined, start).draft, timeZone: "Asia/Tokyo", weekendTime: "11:15", endDate: "2026-12-13" };
  draft.model.times = ["09:00"];
  const value = scheduleEditorValue(draft, start);
  expect(value.runs).toEqual(["12T02:15", "13T02:15"].map(day => Date.parse("2026-12-"+day+"Z")));
  expect(value.sentence).toMatch(/11:15|11 h 15/);
  const saved = savedPatternSchedule(value.schedule!, draft);
  expect(scheduleDraftFor(saved, start).draft).toMatchObject({ weekendTime: "11:15", endDate: draft.endDate });
  expect(nextCronRuns(normalizeCronSchedule(saved, start), Date.parse("2026-12-13T02:15Z"), 1)).toEqual([]);
});
it("rejects impossible end dates and keeps advanced cron available", () => {
  const cron = { type: "cron", timeZone: "UTC", expression: "30 9 * * MON#2" };
  expect(() => normalizeCronSchedule({ ...cron, endDate: "2027-02-29" })).toThrow();
  expect(normalizeCronSchedule(cron)).toEqual(cron);
});
