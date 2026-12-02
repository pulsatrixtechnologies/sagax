import { describe, expect, it } from "vitest";

import { normalizeScheduleInput } from "./shared.ts";

describe("normalizeScheduleInput once + timeZone", () => {
  it("says the zone is the offset inside at, not a weekly or daily hint", () => {
    const result = normalizeScheduleInput({
      schedule: { type: "once", at: "2026-09-01T09:00:00+05:30", timeZone: "Asia/Kolkata" },
    });
    expect(result.error).toMatch(/A once schedule takes no "timeZone"/);
    expect(result.error).toMatch(/2026-09-01T09:00:00\+05:30/);
    expect(result.error).not.toMatch(/Weekly and daily/);
  });

  it("keeps the weekly and daily timezone hint for other unsupported fields", () => {
    const result = normalizeScheduleInput({
      schedule: { type: "daily", time: "09:00", timeZone: "Asia/Kolkata" },
    });
    expect(result.error).toMatch(/Weekly and daily times use the computer's timezone from list_routines/);
  });
});
