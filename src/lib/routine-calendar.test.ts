import { describe, expect, it } from "vitest";

import type { Routine, RoutineRun } from "./routines";
import {
  addDays,
  atLocalTime,
  formatGmtOffset,
  intervalAnchorForSave,
  nextIntervalForSave,
  nextIntervalAnchor,
  fromLocalDateAndTime,
  packCalendarCollisions,
  projectedRoutineItems,
  scheduledRoutineItems,
  groupCalendarSlots,
  scheduleAt,
  slotAt,
  SLOT_GROUP_MS,
  snapMinutes,
  startOfDay,
  startOfWeek,
  toLocalDateInput,
  toLocalTimeInput,
} from "./routine-calendar";

describe("routine editor timestamp precision", () => {
  it("uses the next cadence point as an edited interval's end-date floor", () => {
    const now = new Date(2026, 8, 9, 23, 59).getTime();
    const anchorAt = new Date(2026, 8, 1, 0, 2).getTime();
    expect(nextIntervalForSave(now, 5, { everyMinutes: 5, anchorAt }))
      .toBe(new Date(2026, 8, 10, 0, 2).getTime());
  });
  it("keeps an agent-created interval anchor intact on a title-only edit", () => {
    const anchorAt = 1_788_912_993_163;
    const schedule = { type: "interval", everyMinutes: 5, anchorAt };
    const edited = { ...schedule, anchorAt: fromLocalDateAndTime(toLocalDateInput(anchorAt), toLocalTimeInput(anchorAt), anchorAt) };
    expect(edited).toEqual(schedule);
    expect(edited.anchorAt % 60_000).toBe(33_163);
  });

  it("preserves a one-time event's seconds and milliseconds through unchanged fields", () => {
    const at = new Date(2026, 8, 9, 9, 15, 42, 275).getTime();
    expect(fromLocalDateAndTime(toLocalDateInput(at), toLocalTimeInput(at), at)).toBe(at);
  });

  it("honors deliberate time and date edits instead of restoring the old timestamp", () => {
    const at = new Date(2026, 8, 9, 9, 15, 42, 275).getTime();
    expect(fromLocalDateAndTime(toLocalDateInput(at), "09:20", at)).toBe(new Date(2026, 8, 9, 9, 20).getTime());
    expect(fromLocalDateAndTime("2026-09-10", toLocalTimeInput(at), at)).toBe(new Date(2026, 8, 10, 9, 15).getTime());
  });

  it("uses the selected minute for a new event with no original timestamp", () => {
    expect(fromLocalDateAndTime("2026-09-09", "09:15")).toBe(new Date(2026, 8, 9, 9, 15).getTime());
  });
});

describe("routine calendar geometry", () => {
  it("anchors a new interval one cadence after save on a clean minute", () => {
    const saveClick = new Date(2026, 7, 31, 9, 12, 34, 567).getTime();
    const anchor = nextIntervalAnchor(saveClick, 5);

    expect(anchor).toBe(new Date(2026, 7, 31, 9, 18).getTime());
    expect(anchor - saveClick).toBeGreaterThanOrEqual(5 * 60_000);
    expect(new Date(anchor).getSeconds()).toBe(0);
    expect(new Date(anchor).getMilliseconds()).toBe(0);
  });

  it("preserves an interval anchor only while its cadence is unchanged", () => {
    const saveClick = new Date(2026, 7, 31, 9, 12, 34, 567).getTime();
    const current = { everyMinutes: 5, anchorAt: new Date(2026, 7, 1, 9).getTime() };

    expect(intervalAnchorForSave(saveClick, 5, current)).toBe(current.anchorAt);
    expect(intervalAnchorForSave(saveClick, 10, current)).toBe(new Date(2026, 7, 31, 9, 23).getTime());
  });

  it("snaps pointer positions to 5 minute slots", () => {
    expect(snapMinutes(2)).toBe(0);
    expect(snapMinutes(3)).toBe(5);
    expect(snapMinutes(24 * 60)).toBe(23 * 60 + 55);
    const day = new Date(2026, 7, 31).getTime();
    expect(new Date(slotAt(day, 100 + 9.1 * 64, 100, 64)).getHours()).toBe(9);
    expect(new Date(slotAt(day, 100 + 9.1 * 64, 100, 64)).getMinutes()).toBe(5);
  });

  it("starts weeks on Monday", () => {
    const sunday = new Date(2026, 7, 30, 13).getTime();
    expect(new Date(startOfWeek(sunday)).getDay()).toBe(1);
    expect(new Date(startOfWeek(sunday)).getDate()).toBe(24);
  });

  it("moves a whole recurring series by weekday and wall-clock time", () => {
    const schedule = { type: "daily" as const, time: "09:00", weekdays: [1, 3] };
    const monday = new Date(2026, 7, 31, 9).getTime();
    const tuesdayAfternoon = new Date(2026, 8, 1, 14, 30).getTime();
    expect(scheduleAt(schedule, monday, tuesdayAfternoon)).toEqual({
      type: "daily",
      time: "14:30",
      weekdays: [2, 4],
    });
  });

  it("shifts an interval series without changing its cadence", () => {
    const anchor = new Date(2026, 7, 31, 9).getTime();
    const occurrence = anchor + 15 * 60_000;
    const moved = new Date(2026, 7, 31, 10, 5).getTime();
    expect(scheduleAt({ type: "interval", everyMinutes: 15, anchorAt: anchor }, occurrence, moved)).toEqual({
      type: "interval",
      everyMinutes: 15,
      anchorAt: new Date(2026, 7, 31, 9, 50).getTime(),
    });
  });

  it("keeps interval day, time-window, and end restrictions when moving a series", () => {
    const anchor = new Date(2026, 7, 31, 9).getTime();
    const occurrence = anchor + 30 * 60_000;
    const moved = new Date(2026, 7, 31, 11).getTime();
    expect(scheduleAt({
      type: "interval",
      everyMinutes: 30,
      anchorAt: anchor,
      weekdays: [1, 3, 5],
      window: { start: "09:00", end: "17:00" },
      endsAt: new Date(2026, 8, 30, 23, 59, 59, 999).getTime(),
    }, occurrence, moved)).toEqual({
      type: "interval",
      everyMinutes: 30,
      anchorAt: new Date(2026, 7, 31, 10, 30).getTime(),
      weekdays: [1, 3, 5],
      window: { start: "09:00", end: "17:00" },
      endsAt: new Date(2026, 8, 30, 23, 59, 59, 999).getTime(),
    });
  });

  it("packs overlapping events into deterministic side-by-side columns", () => {
    const at = new Date(2026, 7, 31, 9).getTime();
    const layouts = packCalendarCollisions([
      { id: "later", at: at + 15 * 60_000, durationMinutes: 30 },
      { id: "first", at, durationMinutes: 60 },
      { id: "same-time", at, durationMinutes: 30 },
    ]);

    expect(layouts.get("same-time")).toEqual({ column: 0, columns: 3 });
    expect(layouts.get("first")).toEqual({ column: 1, columns: 3 });
    expect(layouts.get("later")).toEqual({ column: 2, columns: 3 });
  });

  it("reuses a column for adjacent 15 minute events", () => {
    const at = new Date(2026, 7, 31, 9).getTime();
    const layouts = packCalendarCollisions([
      { id: "one", at, durationMinutes: 15 },
      { id: "two", at: at + 15 * 60_000, durationMinutes: 15 },
    ]);

    expect(layouts.get("one")).toEqual({ column: 0, columns: 1 });
    expect(layouts.get("two")).toEqual({ column: 0, columns: 1 });
  });

  it("packs adjacent five minute events around their minimum visual height", () => {
    const at = new Date(2026, 7, 31, 9).getTime();
    const layouts = packCalendarCollisions([
      { id: "one", at, durationMinutes: 5 },
      { id: "two", at: at + 5 * 60_000, durationMinutes: 5 },
    ]);

    expect(layouts.get("one")).toEqual({ column: 0, columns: 2 });
    expect(layouts.get("two")).toEqual({ column: 1, columns: 2 });
  });

  it("formats whole-hour and fractional GMT offsets", () => {
    expect(formatGmtOffset(0)).toBe("GMT+0");
    expect(formatGmtOffset(330)).toBe("GMT+5:30");
    expect(formatGmtOffset(-480)).toBe("GMT-8");
  });
});

describe("routine calendar projection", () => {
  const monthly: Routine = {
    id: "monthly", name: "Monthly report", prompt: "Report", target: "bot", botId: "b1",
    runOn: "maus", enabled: true, durationMinutes: 30, createdAt: Date.UTC(2026, 8, 1), updatedAt: 1,
    schedule: { type: "cron", expression: "0 9 1 * *", timeZone: "Asia/Kolkata" },
    nextRunAt: Date.UTC(2026, 9, 1, 3, 30),
  };

  it("projects true monthly dates in the chosen timezone, not weekly approximations", () => {
    const items = projectedRoutineItems([monthly], [], Date.UTC(2026, 8, 1), Date.UTC(2027, 0, 1));
    expect(items.map(item => new Date(item.at).toISOString())).toEqual([
      "2026-10-01T03:30:00.000Z", "2026-11-01T03:30:00.000Z", "2026-12-01T03:30:00.000Z",
    ]);
  });

  it("keeps cron receipts without duplicating them and never projects paused work", () => {
    const at = monthly.nextRunAt!;
    const run: RoutineRun = { id: "cron-run", routineId: monthly.id, routineName: monthly.name,
      target: "bot", botId: "b1", runOn: "maus", scheduledFor: at, status: "completed", manual: false, createdAt: at };
    const items = projectedRoutineItems([monthly], [run], at, Date.UTC(2026, 10, 2));
    expect(items).toHaveLength(2);
    expect(items[0]?.run?.id).toBe(run.id);
    expect(projectedRoutineItems([{ ...monthly, enabled: false }], [], at, Date.UTC(2026, 10, 2))).toEqual([]);
  });

  it("bounds dense cron projections and refuses to silently drag-convert an expression", () => {
    const from = monthly.nextRunAt!;
    const dense: Routine = { ...monthly, schedule: { type: "cron", expression: "* * * * *", timeZone: "UTC" } };
    const day = startOfDay(from);
    const items = projectedRoutineItems([dense], [], day, day + 86_400_000);
    // One marker per half-hour group slot (#1677), spanning the whole day (#1483).
    expect(items).toHaveLength(Math.ceil((day + 86_400_000 - from) / SLOT_GROUP_MS));
    expect(items.at(-1)!.at).toBeGreaterThanOrEqual(day + 86_400_000 - SLOT_GROUP_MS);
    expect(() => scheduleAt(monthly.schedule, from, from + 86_400_000)).toThrow("Edit this routine");
  });

  it("keeps a week of per-minute cron markers bounded to half-hour slots (#1677)", () => {
    const day = startOfDay(new Date(2026, 9, 1, 12).getTime());
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const dense: Routine = {
      ...monthly,
      createdAt: day - 86_400_000,
      nextRunAt: day,
      schedule: { type: "cron", expression: "* * * * *", timeZone },
    };
    const items = projectedRoutineItems([dense], [], day, day + 7 * 86_400_000);
    // Far below one marker per 5-minute slot (7 * 288), one per half hour instead.
    expect(items).toHaveLength(7 * (86_400_000 / SLOT_GROUP_MS));
    expect(items.at(-1)!.at).toBeGreaterThanOrEqual(day + 6 * 86_400_000);

    const many = Array.from({ length: 20 }, (_, i) => ({ ...dense, id: `dense-${i}` }));
    const crowded = projectedRoutineItems(many, [], day, day + 7 * 86_400_000);
    expect(crowded).toHaveLength(20 * 7 * (86_400_000 / SLOT_GROUP_MS));
  });

  it("shows every hourly cron run on every day, not only the first 12 (#1483)", () => {
    const today = new Date(2026, 9, 28, 14).getTime();
    const hourly: Routine = { ...monthly, createdAt: today - 86_400_000, nextRunAt: today,
      schedule: { type: "cron", expression: "0 * * * *", timeZone: "America/Toronto" } };
    const tomorrow = addDays(startOfDay(today), 1);
    const items = projectedRoutineItems([hourly], [], tomorrow, addDays(tomorrow, 1));
    expect(items).toHaveLength(24);
    expect(items.at(-1)!.at - tomorrow).toBeGreaterThanOrEqual(22 * 3_600_000);
  });

  it("keeps every half-hour cron run (sparse relative to a calendar slot)", () => {
    const day = startOfDay(new Date(2026, 9, 1, 12).getTime());
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const halfHourly: Routine = {
      ...monthly,
      createdAt: day - 86_400_000,
      nextRunAt: day,
      schedule: { type: "cron", expression: "0,30 * * * *", timeZone },
    };
    const items = projectedRoutineItems([halfHourly], [], day, day + 86_400_000);
    expect(items).toHaveLength(48);
  });

  it("keeps daily cron projections visible throughout a full month", () => {
    const first = new Date(2026, 9, 1).getTime();
    const nextMonth = new Date(2026, 10, 1).getTime();
    const daily: Routine = { ...monthly, nextRunAt: first, schedule: { type: "cron", expression: "0 9 * * *", timeZone: "UTC" } };
    expect(projectedRoutineItems([daily], [], first, nextMonth)).toHaveLength(31);
  });

  it("projects future recurring entries but does not duplicate run receipts", () => {
    const monday = startOfDay(new Date(2026, 7, 31, 12).getTime());
    const routine: Routine = {
      id: "r1",
      name: "Brief",
      prompt: "Summarize",
      target: "bot",
      botId: "b1",
      runOn: "maus",
      enabled: true,
      schedule: { type: "daily", time: "09:00", weekdays: [1, 2] },
      durationMinutes: 30,
      nextRunAt: atLocalTime(monday, "09:00"),
      createdAt: monday - 100,
      updatedAt: monday - 100,
    };
    const receiptAt = atLocalTime(monday, "09:00");
    const items = projectedRoutineItems(
      [routine],
      [{
        id: "run1",
        routineId: routine.id,
        routineName: routine.name,
        target: "bot",
        botId: routine.botId,
        runOn: "maus",
        scheduledFor: receiptAt,
        status: "completed",
        manual: false,
        createdAt: receiptAt,
      }],
      monday,
      monday + 3 * 86_400_000,
    );
    expect(items).toHaveLength(2);
    expect(items.map((item) => new Date(item.at).getDay())).toEqual([1, 2]);
    expect(items[0]?.run?.id).toBe("run1");
  });

  it("shows one next interval occurrence instead of filling the calendar", () => {
    const from = new Date(2026, 7, 31, 9).getTime();
    const receiptAt = from;
    const routine: Routine = {
      id: "interval-routine",
      name: "Pulse",
      prompt: "Check status",
      target: "bot",
      botId: "b1",
      runOn: "maus",
      enabled: true,
      schedule: { type: "interval", everyMinutes: 5, anchorAt: from },
      durationMinutes: 30,
      nextRunAt: from + 5 * 60_000,
      createdAt: from,
      updatedAt: from,
    };
    const items = projectedRoutineItems(
      [routine],
      [{
        id: "interval-run",
        routineId: routine.id,
        routineName: routine.name,
        target: "bot",
        botId: routine.botId,
        runOn: "maus",
        scheduledFor: receiptAt,
        status: "completed",
        manual: false,
        createdAt: receiptAt,
      }],
      from,
      from + 60 * 60_000,
    );

    expect(items).toHaveLength(2);
    expect(items[0]?.run?.id).toBe("interval-run");
    expect(items[1]?.at).toBe(from + 5 * 60_000);
    expect(items[1]?.run).toBeNull();
  });

  it("does not resurrect an interval occurrence the scheduler skipped", () => {
    const from = new Date(2026, 7, 31, 9).getTime();
    const routine: Routine = {
      id: "interval-routine",
      name: "Pulse",
      prompt: "Check status",
      target: "bot",
      botId: "b1",
      runOn: "maus",
      enabled: true,
      schedule: { type: "interval", everyMinutes: 5, anchorAt: from },
      durationMinutes: 30,
      nextRunAt: from + 15 * 60_000,
      createdAt: from,
      updatedAt: from,
    };

    const items = projectedRoutineItems([routine], [], from, from + 60 * 60_000);

    expect(items.map((item) => item.at)).toEqual([from + 15 * 60_000]);
  });

  it("caps dense interval receipts so a week view stays responsive", () => {
    const from = new Date(2026, 7, 31, 9).getTime();
    const routine: Routine = {
      id: "interval-routine",
      name: "Pulse",
      prompt: "Check status",
      target: "bot",
      botId: "b1",
      runOn: "maus",
      enabled: false,
      schedule: { type: "interval", everyMinutes: 5, anchorAt: from },
      durationMinutes: 30,
      nextRunAt: null,
      createdAt: from,
      updatedAt: from,
    };
    const runs: RoutineRun[] = Array.from({ length: 100 }, (_, index) => ({
      id: `run-${index}`,
      routineId: routine.id,
      routineName: routine.name,
      target: "bot",
      botId: routine.botId,
      runOn: "maus",
      scheduledFor: from + index * 5 * 60_000,
      status: "completed",
      manual: false,
      createdAt: from + index * 5 * 60_000,
    }));

    const items = projectedRoutineItems([routine], runs, from, from + 24 * 60 * 60_000);

    expect(items).toHaveLength(12);
    expect(items.at(-1)?.at).toBe(from + 99 * 5 * 60_000);
  });

  it("keeps queued, running, and waiting receipts outside the terminal history cap", () => {
    const from = new Date(2026, 7, 31, 9).getTime();
    const terminalRuns: RoutineRun[] = Array.from({ length: 20 }, (_, index) => ({
      id: `completed-run-${index}`,
      routineId: "interval-routine",
      routineName: "Pulse",
      target: "bot",
      botId: "b1",
      runOn: "maus",
      scheduledFor: from + (index + 3) * 5 * 60_000,
      status: "completed",
      manual: false,
      createdAt: from + (index + 3) * 5 * 60_000,
    }));
    const activeRuns: RoutineRun[] = (["queued", "running", "waiting"] as const).map((status, index) => ({
      id: `${status}-run`,
      routineId: "interval-routine",
      routineName: "Pulse",
      target: "bot",
      botId: "b1",
      runOn: "maus",
      scheduledFor: from + index * 5 * 60_000,
      status,
      manual: false,
      createdAt: from + index * 5 * 60_000,
    }));

    const items = projectedRoutineItems(
      [],
      [...activeRuns, ...terminalRuns],
      from,
      from + 24 * 60 * 60_000,
    );

    expect(items.filter((item) => item.run?.status === "completed")).toHaveLength(12);
    expect(items.filter((item) => item.run?.status === "queued")).toHaveLength(1);
    expect(items.filter((item) => item.run?.status === "running")).toHaveLength(1);
    expect(items.filter((item) => item.run?.status === "waiting")).toHaveLength(1);
  });

  it("keeps dense history bounded after its routine is deleted", () => {
    const from = new Date(2026, 7, 31, 9).getTime();
    const runs: RoutineRun[] = Array.from({ length: 100 }, (_, index) => ({
      id: `orphaned-run-${index}`,
      routineId: "deleted-interval-routine",
      routineName: "Deleted pulse",
      target: "bot",
      botId: "b1",
      runOn: "maus",
      scheduledFor: from + index * 5 * 60_000,
      status: "completed",
      manual: false,
      createdAt: from + index * 5 * 60_000,
    }));

    const items = projectedRoutineItems([], runs, from, from + 24 * 60 * 60_000);

    expect(items).toHaveLength(12);
    expect(items.at(-1)?.at).toBe(from + 99 * 5 * 60_000);
  });
});

describe("calendar shows plans, not runs", () => {
  const routine = (id: string, hh: number): Routine => ({
    id, name: id, prompt: "p", target: "bot", botId: "b1", runOn: "maus", enabled: true,
    schedule: { type: "once", at: new Date(2026, 9, 19, hh, 0).getTime() }, durationMinutes: 30,
    nextRunAt: new Date(2026, 9, 19, hh, 0).getTime(), createdAt: 1,
  } as Routine);
  it("draws the planned occurrence even when run receipts exist for that slot", () => {
    const r = routine("a", 10);
    const at = r.schedule.type === "once" ? r.schedule.at : 0;
    const runs = [1, 2].map((n) => ({ id: `run${n}`, routineId: "a", routineName: "a", target: "bot", botId: "b1", runOn: "maus", scheduledFor: at, status: "failed", manual: false, createdAt: at }) as RoutineRun);
    const items = scheduledRoutineItems([r], runs, at - 1000, at + 1000);
    expect(items).toHaveLength(1);
    expect(items[0]?.run).toBeNull();
    expect(items[0]?.routine?.id).toBe("a");
  });
  it("does not paint completed run receipts that are not on the schedule", () => {
    const from = new Date(2026, 7, 31, 9).getTime();
    const pulse: Routine = {
      id: "pulse", name: "Pulse", prompt: "p", target: "bot", botId: "b1", runOn: "maus", enabled: true,
      schedule: { type: "interval", everyMinutes: 5, anchorAt: from }, durationMinutes: 30,
      nextRunAt: from + 15 * 60_000, createdAt: from, updatedAt: from,
    };
    const runs: RoutineRun[] = Array.from({ length: 20 }, (_, index) => ({
      id: `run-${index}`, routineId: pulse.id, routineName: pulse.name, target: "bot", botId: "b1",
      runOn: "maus", scheduledFor: from + index * 5 * 60_000, status: "completed", manual: false,
      createdAt: from + index * 5 * 60_000,
    }));
    const items = scheduledRoutineItems([pulse], runs, from, from + 24 * 60 * 60_000);
    expect(items.map((item) => item.at)).toEqual([from + 15 * 60_000]);
    expect(items.every((item) => item.run === null)).toBe(true);
  });
  it("does not keep past runs of a deleted routine on the calendar (history stays in Logs)", () => {
    const at = new Date(2026, 9, 19, 10, 0).getTime();
    const run = (id: string, manual: boolean) => ({ id, routineId: "gone", routineName: "Weekly digest", target: "bot", botId: "b1",
      runOn: "maus", scheduledFor: at, status: "completed", manual, createdAt: at }) as RoutineRun;
    const items = scheduledRoutineItems([], [run("past", false), run("by-hand", true)], at - 1000, at + 1000);
    expect(items).toEqual([]);
  });
  it("collapses a crowded half hour into one +N marker", () => {
    const at = new Date(2026, 9, 19, 10, 0).getTime();
    const mk = (id: string, off = 0) => ({ id, at: at + off, durationMinutes: 30 });
    const out = groupCalendarSlots([mk("a"), mk("b"), mk("c"), mk("d", 60_000), mk("e", 3_600_000)]);
    expect(out.shown.map((i) => i.id)).toEqual(["a", "e"]);
    expect(out.overflow[0]?.items).toHaveLength(3);
    expect(groupCalendarSlots([mk("a"), mk("b")]).overflow).toEqual([]);
  });
});

describe("cronDayRuns (calendar performance, 2026-11-02)", () => {
  it("asks croner for about the runs of the day, then serves the day from the cache", async () => {
    const { cronDayRuns } = await import("./routine-calendar");
    const { createCronRunPreview } = await import("../../shared/routine-schedule");
    const schedule = { type: "cron" as const, expression: "7 8-17 * * *", timeZone: "UTC" };
    const real = createCronRunPreview(schedule);
    let asked = 0;
    const preview = () => (after: number, count: number) => { asked += count; return real(after, count); };
    const day = Date.UTC(2026, 10, 4);
    const first = cronDayRuns(schedule, day, preview);
    expect(first?.runs.length).toBe(10);
    // 4 + 8 + 16: the day's ten runs and the next day's first, never 1000.
    expect(asked).toBeLessThanOrEqual(28);
    const again = cronDayRuns(schedule, day, preview);
    expect(again).toBe(first);
    const ended = { ...schedule, endDate: "2026-11-03" };
    expect(cronDayRuns(ended, day, () => createCronRunPreview(ended))?.runs).toEqual([]);
    expect(asked).toBeLessThanOrEqual(28);
  });

  it("leaves a dense day to the day by day walk", async () => {
    const { cronDayRuns } = await import("./routine-calendar");
    const { createCronRunPreview } = await import("../../shared/routine-schedule");
    const schedule = { type: "cron" as const, expression: "* 9 * * *", timeZone: "UTC" };
    const real = createCronRunPreview(schedule);
    expect(cronDayRuns(schedule, Date.UTC(2026, 10, 4), () => real)).toBeNull();
  });
});
