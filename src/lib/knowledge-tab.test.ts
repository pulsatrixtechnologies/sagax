// Knowledge tab counts (My profile v2, lot 11 [M-20261207-056]).
import { describe, expect, it } from "vitest";

import { globalRulesFollowed } from "./knowledge-tab";

describe("rules every bot follows", () => {
  it("counts an organization rule and an all-bots rule once each, plus an all-bots approval rule", () => {
    expect(globalRulesFollowed({
      custom: [
        { botId: null },
        { botId: "ada" },
        { botId: null, org: true },
      ],
      approval: [
        { botId: null },
        { botId: "ada" },
      ],
    })).toBe(3);
  });

  it("counts an organization rule even when it names one bot", () => {
    expect(globalRulesFollowed({ custom: [{ botId: "ada", org: true }], approval: [] })).toBe(1);
  });

  it("is zero when both lists were read and nothing follows every bot", () => {
    expect(globalRulesFollowed({ custom: [{ botId: "ada" }], approval: [{ botId: "ada" }] })).toBe(0);
    expect(globalRulesFollowed({ custom: [], approval: [] })).toBe(0);
  });

  it("uses the list that was read when the other failed", () => {
    expect(globalRulesFollowed({ custom: null, approval: [{ botId: null }] })).toBe(1);
    expect(globalRulesFollowed({ custom: [{ botId: null }], approval: null })).toBe(1);
  });

  it("has no number when neither list was read", () => {
    expect(globalRulesFollowed({ custom: null, approval: null })).toBeNull();
    expect(globalRulesFollowed({})).toBeNull();
  });
});
