import { describe, expect, it } from "vitest";

import { CLAUDE_ARTIFACT_COMMENTS_ROUTINE, claudeArtifactCommentsScheduleMove } from "./comments-routine.ts";

const MADE = Date.parse("2026-11-05T12:00:00.000Z");
const productMade = { createdAt: MADE, schedule: { type: "interval" as const, everyMinutes: 15, anchorAt: MADE - 3 } };

describe("the comments routine schedule [D-20261210-015]", () => {
  it("is made hourly", () => {
    expect(CLAUDE_ARTIFACT_COMMENTS_ROUTINE.everyMinutes).toBe(60);
  });

  it("moves a routine still on the product's 15 minutes to the hour, on the same anchor", () => {
    expect(claudeArtifactCommentsScheduleMove(productMade)).toEqual({ type: "interval", everyMinutes: 60, anchorAt: MADE - 3 });
  });

  it("keeps a schedule the person changed", () => {
    const changed = [
      { ...productMade.schedule, everyMinutes: 30 },
      { ...productMade.schedule, anchorAt: MADE + 6 * 60 * 60_000 },
      { ...productMade.schedule, weekdays: [1, 2, 3, 4, 5] },
      { ...productMade.schedule, window: { start: "08:00", end: "17:00" } },
      { ...productMade.schedule, endsAt: MADE + 30 * 24 * 60 * 60_000 },
      { ...productMade.schedule, timing: "flexible" },
      { type: "daily" as const, time: "09:00", weekdays: [1, 2, 3, 4, 5] },
    ];
    for (const schedule of changed) expect(claudeArtifactCommentsScheduleMove({ createdAt: MADE, schedule } as never)).toBeNull();
  });

  it("leaves an hourly routine alone", () => {
    expect(claudeArtifactCommentsScheduleMove({ createdAt: MADE, schedule: { type: "interval", everyMinutes: 60, anchorAt: MADE } })).toBeNull();
  });
});
