// A bot on Auto during a live call (server/voice/voice-call-auto-model.ts).
import { describe, expect, it } from "vitest";

import { callLineIsHeavy } from "./voice-call-auto-model.ts";

const fast = { instanceId: "one", model: "fast-model", tier: "fast" as const };
const strong = { instanceId: "one", model: "strong-model", tier: "top" as const };
const pick = (instanceId: string, model: string, tier: "fast" | "top" | "coding" | "long" | "vision", autoHeavy?: "big" | "risky") =>
  ({ selection: { instanceId, model }, tier, ...(autoHeavy ? { autoHeavy } : {}) });

describe("callLineIsHeavy", () => {
  it("keeps on the call's model a line Auto would run on that model", () => {
    expect(callLineIsHeavy(fast, pick("one", "fast-model", "fast"))).toBe(false);
    expect(callLineIsHeavy(strong, pick("one", "strong-model", "top"))).toBe(false);
  });

  it("sends beside the call a line Auto would move from the fast model to a stronger one", () => {
    expect(callLineIsHeavy(fast, pick("one", "strong-model", "top"))).toBe(true);
    expect(callLineIsHeavy(fast, pick("two", "other-strong", "coding"))).toBe(true);
    expect(callLineIsHeavy(fast, pick("two", "other-fast", "fast"))).toBe(false);
  });

  it("keeps every line on a call already on a strong model, but for the work Auto gives its Heavy team", () => {
    expect(callLineIsHeavy(strong, pick("one", "fast-model", "fast"))).toBe(false);
    expect(callLineIsHeavy(strong, pick("two", "other-strong", "top"))).toBe(false);
    expect(callLineIsHeavy(strong, pick("two", "heavy-lead", "top", "risky"))).toBe(true);
  });
});
