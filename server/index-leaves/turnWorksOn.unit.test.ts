// Property tests for turnWorksOn (issue #6173, family: "what a person stated").
// Each case is derived from the source comment, not from any regression input.
import { describe, expect, it } from "vitest";
import { turnWorksOn } from "./turnWorksOn.ts";

describe("turnWorksOn", () => {
  it("forced:true always yields {auto:false, fixed:'cloud'} regardless of plan", () => {
    const plans = [
      { browser: false },
      { browser: true },
      { browser: false, pinned: "browser" },
      { browser: true, pinned: "browser" },
      { computer: "vm" as const, browser: false },
      { computer: "off" as const, browser: false },
      { computer: "cloud" as const, browser: true },
    ];
    for (const plan of plans) {
      expect(turnWorksOn(plan, true)).toEqual({ auto: false, fixed: "cloud" });
    }
  });

  it("computer:undefined (no computer key) yields {auto:true}", () => {
    const plans = [
      { browser: false },
      { browser: true },
      { browser: false, pinned: "browser" },
      { browser: true, pinned: "vm" },
    ];
    for (const plan of plans) {
      // `computer` is absent (undefined)
      expect(plan).not.toHaveProperty("computer");
      expect(turnWorksOn(plan, false)).toEqual({ auto: true });
    }
  });

  it('computer:"off" with browser:true yields {auto:false, fixed:"browser"}', () => {
    expect(turnWorksOn({ computer: "off", browser: true }, false)).toEqual({ auto: false, fixed: "browser" });
    // also when pinned is null
    expect(turnWorksOn({ computer: "off", browser: true, pinned: null }, false)).toEqual({ auto: false, fixed: "browser" });
  });

  it('computer:"off" with pinned:"browser" and browser:false yields {auto:false, fixed:"browser"}', () => {
    expect(turnWorksOn({ computer: "off", browser: false, pinned: "browser" }, false)).toEqual({ auto: false, fixed: "browser" });
  });

  it('computer:"off", browser:false, pinned:null yields {auto:false, fixed:"off"}', () => {
    expect(turnWorksOn({ computer: "off", browser: false, pinned: null }, false)).toEqual({ auto: false, fixed: "off" });
    expect(turnWorksOn({ computer: "off", browser: false }, false)).toEqual({ auto: false, fixed: "off" });
  });

  it("a non-off fixed value is rendered as-is in fixed", () => {
    expect(turnWorksOn({ computer: "cloud", browser: false }, false)).toEqual({ auto: false, fixed: "cloud" });
    expect(turnWorksOn({ computer: "vm", browser: true }, false)).toEqual({ auto: false, fixed: "vm" });
    expect(turnWorksOn({ computer: "local", browser: false, pinned: "browser" }, false)).toEqual({ auto: false, fixed: "local" });
    expect(turnWorksOn({ computer: "browser", browser: false }, false)).toEqual({ auto: false, fixed: "browser" });
  });
});
