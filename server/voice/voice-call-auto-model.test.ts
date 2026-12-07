// A bot on Auto during a live call (server/voice/voice-call-auto-model.ts).
import { describe, expect, it } from "vitest";

import { callLineIsHeavy } from "./voice-call-auto-model.ts";

const fast = { instanceId: "one", model: "fast-model", tier: "fast" as const };
const strong = { instanceId: "one", model: "strong-model", tier: "top" as const };
type TaskClass = "coding" | "reasoning" | "general" | "quick" | "long-reading" | "automation";
const pick = (instanceId: string, model: string, taskClass: TaskClass, autoHeavy?: "big" | "risky") =>
  ({ selection: { instanceId, model }, taskClass, ...(autoHeavy ? { autoHeavy } : {}) });

describe("callLineIsHeavy", () => {
  it("keeps on the call's model a line Auto would run on that model", () => {
    expect(callLineIsHeavy(fast, pick("one", "fast-model", "quick"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("one", "fast-model", "coding"))).toBe(false);
    expect(callLineIsHeavy(strong, pick("one", "strong-model", "coding"))).toBe(false);
  });

  it("sends code beside a call on its fast model", () => {
    expect(callLineIsHeavy(fast, pick("one", "strong-model", "coding"))).toBe(true);
    expect(callLineIsHeavy(fast, pick("two", "other-strong", "coding"))).toBe(true);
  });

  it("keeps in the conversation a long sentence, a request for writing and a question that needs thought", () => {
    // what Auto reads in them (classifyTask): general, general, reasoning
    expect(callLineIsHeavy(fast, pick("one", "strong-model", "general"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("one", "strong-model", "reasoning"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("two", "other-strong", "long-reading"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("two", "other-strong", "automation"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("two", "other-fast", "quick"))).toBe(false);
  });

  it("sends beside the call the big or risky work Auto gives its Heavy team, whatever the call's model", () => {
    expect(callLineIsHeavy(fast, pick("two", "heavy-lead", "general", "big"))).toBe(true);
    expect(callLineIsHeavy(strong, pick("two", "heavy-lead", "general", "risky"))).toBe(true);
  });

  it("keeps every other line on a call already on a strong model", () => {
    expect(callLineIsHeavy(strong, pick("one", "fast-model", "quick"))).toBe(false);
    expect(callLineIsHeavy(strong, pick("two", "other-strong", "coding"))).toBe(false);
  });
});
