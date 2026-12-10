// Unit tests for wakeAlwaysReports (server/proactive/wake-rules.ts).
// The rule (WAKE_KINDS_FOR_PERSON, lines 17-24): a wake of a suggestion,
// watch, screen, bot, sms, or run event posts its report in the chat; all
// other source kinds stay silent.
import { describe, expect, it } from "vitest";

import type { ProactiveEvent, ProactiveSource } from "./proactive-event.ts";
import { wakeAlwaysReports } from "./wake-rules.ts";

function event(source: ProactiveSource): ProactiveEvent {
  return { botId: "bot-1", source, key: `k-${source}`, label: `Test ${source}`, detail: "test" };
}

describe("wakeAlwaysReports", () => {
  it("returns false for an empty list", () => {
    expect(wakeAlwaysReports([])).toBe(false);
  });

  it("returns true for a single suggestion event", () => {
    expect(wakeAlwaysReports([event("suggestion")])).toBe(true);
  });

  it.each(["suggestion", "watch", "screen", "bot", "sms", "run"] as const)(
    "returns true for source=%s alone",
    (source) => {
      expect(wakeAlwaysReports([event(source)])).toBe(true);
    },
  );

  it("returns false for a silent source alone (mail)", () => {
    expect(wakeAlwaysReports([event("mail")])).toBe(false);
  });

  it("returns false for a silent source alone (calendar)", () => {
    expect(wakeAlwaysReports([event("calendar")])).toBe(false);
  });

  it("returns true when a silent source is mixed with a reporting source", () => {
    expect(wakeAlwaysReports([event("mail"), event("suggestion")])).toBe(true);
  });

  it("is not affected by event order", () => {
    expect(wakeAlwaysReports([event("suggestion"), event("mail")])).toBe(true);
    expect(wakeAlwaysReports([event("mail"), event("calendar")])).toBe(false);
  });
});
