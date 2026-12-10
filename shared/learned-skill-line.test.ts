// The quiet line a bot's chat keeps about a learning it took from use, or
// about learnings waiting for a decision (shared/learned-skill-line.ts).
import { describe, expect, it } from "vitest";

import { learnedSkillLineText } from "./learned-skill-line.ts";

describe("learnedSkillLineText", () => {
  it("says one waiting learning in the singular", () => {
    expect(learnedSkillLineText({ event: "waiting", count: 1 })).toBe(
      "1 learned skill waits for your decision in the Knowledge tab of the bot's profile.",
    );
  });

  it("says several waiting learnings in the plural", () => {
    expect(learnedSkillLineText({ event: "waiting", count: 3 })).toBe(
      "3 learned skills wait for your decision in the Knowledge tab of the bot's profile.",
    );
  });

  // A count of 0 is not guarded by the source: only 1 takes the singular,
  // every other number takes the plural branch. Recorded as it is, not fixed.
  it("count: 0 takes the plural branch, not the singular", () => {
    expect(learnedSkillLineText({ event: "waiting", count: 0 })).toBe(
      "0 learned skills wait for your decision in the Knowledge tab of the bot's profile.",
    );
  });

  it("a declined learning says declined", () => {
    expect(learnedSkillLineText({ event: "decided", outcome: "declined", name: "note-preference", action: "create" })).toBe(
      'Learned skill "note-preference" declined from the Knowledge tab.',
    );
  });

  it("an enabled learning created says enabled", () => {
    expect(learnedSkillLineText({ event: "decided", outcome: "enabled", name: "note-preference", action: "create" })).toBe(
      'Learned skill "note-preference" enabled from the Knowledge tab.',
    );
  });

  it("an enabled learning updated says updated", () => {
    expect(learnedSkillLineText({ event: "decided", outcome: "enabled", name: "note-preference", action: "update" })).toBe(
      'Learned skill "note-preference" updated from the Knowledge tab.',
    );
  });

  it("a decided line carries the learning name in double quotes", () => {
    const text = learnedSkillLineText({ event: "decided", outcome: "enabled", name: "reply-in-short-sentences", action: "create" });
    expect(text).toContain('"reply-in-short-sentences"');
    expect(text).toMatch(/^Learned skill "/);
  });
});