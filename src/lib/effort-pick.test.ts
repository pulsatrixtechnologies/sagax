import { describe, expect, it } from "vitest";
import { effortRow, effortSend, type EffortPickInput } from "./effort-pick";

describe("effortRow", () => {
  it("draws the shared reasoning row outside the mode menu", () => {
    const row = effortRow({ mode: null, levels: ["low", "high"], value: "high", modelDefault: "high" });
    expect(row).toEqual({ shown: true, disabled: false, value: "high", choices: ["low", "high"] });
  });

  it("keeps the no-level choice while no model default is set", () => {
    const row = effortRow({ mode: null, levels: ["low", "high"] });
    expect(row.choices).toEqual([null, "low", "high"]);
  });

  it("shows the imposed level greyed under Fast, Expert and Heavy", () => {
    for (const mode of ["fast", "expert", "heavy"] as const) {
      const row = effortRow({ mode, levels: ["low", "high"], imposed: "high" });
      expect(row).toEqual({ shown: true, disabled: true, value: "high", choices: [] });
    }
  });

  it("under Auto draws the levels alone, without the no-level choice (D-20261126-017)", () => {
    const row = effortRow({ mode: "auto", levels: ["low", "high"], value: "high" });
    expect(row.choices).toEqual(["low", "high"]);
    expect(row.value).toBe("high");
  });

  it("under Auto a saved level the model no longer takes stays listed", () => {
    const row = effortRow({ mode: "auto", levels: ["low"], value: "xhigh" });
    expect(row.choices).toEqual(["low", "xhigh"]);
    expect(row.unavailable).toBe("xhigh");
  });
});

describe("effortSend", () => {
  const input = { modelDefault: "high" as const };

  it("sends no level for the no-level choice off the mode menu", () => {
    expect(effortSend({ mode: null, ...input }, null, false)).toBeUndefined();
  });

  it("sends no level for the model's own default off the mode menu", () => {
    expect(effortSend({ mode: null, ...input }, "high", true)).toBeUndefined();
  });

  it("sends the level clicked off the mode menu otherwise", () => {
    expect(effortSend({ mode: null, ...input }, "low", false)).toBe("low");
  });

  it("under Auto the level clicked is the level sent, checked one included", () => {
    expect(effortSend({ mode: "auto", ...input }, "high", false)).toBe("high");
  });

  it("under Auto a click on the checked level sends no level again", () => {
    expect(effortSend({ mode: "auto", ...input }, "high", true)).toBeUndefined();
  });
});

describe("effortPickInput shape", () => {
  it("carries the imposed level", () => {
    const input: EffortPickInput = { mode: "expert", levels: ["low"], imposed: "high" };
    expect(input.imposed).toBe("high");
  });
});