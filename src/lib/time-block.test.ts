import { afterEach, describe, expect, it } from "vitest";
import { loadLocale, setLocale } from "@/lib/i18n";
import { durationText, endsBeforeStart, scheduleOrderGuard, spanMinutes } from "./time-block";

afterEach(() => setLocale("en"));

describe("scheduleOrderGuard", () => {
  it("refuses an end that does not follow the start, including an equal end", () => {
    expect(endsBeforeStart("09:30", "08:00")).toBe(true);
    expect(endsBeforeStart("09:30", "09:30")).toBe(true);
    expect(endsBeforeStart("09:30", "10:00")).toBe(false);
    expect(endsBeforeStart("", "10:00")).toBe(false);
    expect(scheduleOrderGuard("09:30", "08:00")?.error).toBe("The end must follow the start.");
    expect(scheduleOrderGuard("2026-12-11T10:00", "2026-12-11T10:00")?.error).toBe("The end must follow the start.");
    expect(scheduleOrderGuard("09:30", "")).toBeUndefined();
    expect(scheduleOrderGuard("nope", "10:00")).toBeUndefined();
  });

  it("states the duration when the end follows the start", async () => {
    expect(spanMinutes("09:30", "10:00")).toBe(30);
    expect(spanMinutes("09:00", "11:00")).toBe(120);
    expect(spanMinutes("2026-12-11T10:00", "2026-12-11T11:30")).toBe(90);
    expect(scheduleOrderGuard("09:30", "10:00")).toEqual({ note: "30 min" });
    expect(durationText(60)).toBe("1 h");
    expect(durationText(90)).toBe("1 h 30");
    await loadLocale("fr");
    expect(scheduleOrderGuard("09:30", "08:00")?.error).toBe("La fin doit suivre le début.");
    expect(scheduleOrderGuard("09:30", "10:00")?.note).toBe("30 min");
  });

  it("reads the unit from the text, so a short date-time is not a count of minutes", () => {
    // 20s is 20000 ms. Treating a small number as minutes would report 20000.
    expect(spanMinutes("2026-12-11T10:00:00", "2026-12-11T10:00:20")).toBeUndefined();
    expect(spanMinutes("09:00", "09:30")).toBe(30);
    expect(spanMinutes("2026-12-11T10:00:00", "2026-12-11T10:02:00")).toBe(2);
  });
});
