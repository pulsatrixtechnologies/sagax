import { describe, expect, it } from "vitest";

import { anchorRelativeDates, checkCapturedFact } from "./memory-fact-checks.ts";
import type { Candidate, CaptureTurn } from "./memory-capture.ts";

const TODAY = "2026-09-25";
const turns = (person: string): CaptureTurn[] => [{ person, bot: "Noted." }];
const fact = (text: string, evidence: string, extras: Partial<Candidate> = {}): Candidate => ({
  text, kind: "fact", aboutUser: false, evidence, ...extras,
});

describe("capture fact checks (quoted preferences only)", () => {
  it("keeps a quoted fact and anchors tomorrow to today", () => {
    const kept = checkCapturedFact(fact("The person leaves tomorrow", "I leave tomorrow"), turns("I leave tomorrow."), TODAY);
    expect(kept?.text).toBe("The person leaves 2026-09-26");
    expect(checkCapturedFact(fact("The person is vegetarian", "I'm vegetarian"), turns("I'm vegetarian"), TODAY)?.text)
      .toBe("The person is vegetarian");
  });

  it("rejects an invented number or a preference without a quote", () => {
    expect(checkCapturedFact(fact("The person has 17 sisters", "I'm vegetarian"), turns("I'm vegetarian"), TODAY)).toBeNull();
    expect(checkCapturedFact({ text: "Likes jazz", kind: "preference", aboutUser: false }, turns("I like jazz"), TODAY)).toBeNull();
    expect(checkCapturedFact(fact("The person likes jazz", "I like jazz"), turns("Suppose I like jazz?"), TODAY)).toBeNull();
  });

  it("lets a decision through without evidence", () => {
    expect(checkCapturedFact({ text: "The launch moved to Friday", kind: "decision", aboutUser: false }, turns("ok"), TODAY))
      .toMatchObject({ text: "The launch moved to Friday" });
  });

  it.each(["today", "yesterday", "tomorrow", "dziś", "wczoraj", "jutro"] as const)("anchors %s at a month boundary", (word) => {
    const text = `Anna ${word}`;
    const day = ["wczoraj", "yesterday"].includes(word) ? "2026-02-28" : ["jutro", "tomorrow"].includes(word) ? "2026-03-02" : "2026-03-01";
    expect(anchorRelativeDates(text, Date.parse("2026-03-01T12:00:00"))).toBe(`Anna ${day}`);
  });

  it("leaves relative-date words inside paths and URLs alone", () => {
    const text = "Anna keeps notes in /notes/today.md and https://example.test/today";
    expect(anchorRelativeDates(text, Date.parse("2026-03-01T12:00:00"))).toBe(text);
    expect(anchorRelativeDates("Anna wrote /notes/today.md today", Date.parse("2026-03-01T12:00:00")))
      .toBe("Anna wrote /notes/today.md 2026-03-01");
  });

  it("refuses relative dates without an anchor", () => {
    expect(anchorRelativeDates("Anna today")).toBeNull();
  });
});
