import { expect, it } from "vitest";
import { bindWatchTargets } from "./watch-tool-resolution.ts";

it("uses the actual read tool fields and refuses to substitute another account", () => {
  const source = { type: "tool", tool: "outlook__list_calendar_events", args: { userId: "Aster", calendarId: "Garden" } } as const;
  expect(bindWatchTargets(source, { properties: { user_id: {}, calendar_id: {} } })).toMatchObject({ args: { user_id: "Aster", calendar_id: "Garden" } });
  expect(() => bindWatchTargets(source, { properties: { userId: { enum: ["Mira"] }, calendarId: {} } })).toThrow();
  expect(() => bindWatchTargets(source, { properties: { userId: {} } })).toThrow();
  expect(() => bindWatchTargets(source)).toThrow();
});
