import { describe, expect, it } from "vitest";

import { acceptedChoices, savedChoiceState, speedControl, speedMenu } from "./accepted-choices";

describe("accepted speed and thinking choices", () => {
  const offered = [
    { id: "fast", kind: "speed" as const },
    { id: "standard", kind: "speed" as const },
    { id: "low", kind: "thinking" as const },
    { id: "medium", kind: "thinking" as const },
    { id: "max", kind: "thinking" as const },
  ];

  it("keeps only what the provider accepts, and a saved favourite that is no longer accepted stays visible and is not applied", () => {
    const speed = acceptedChoices(offered, ["standard", "low", "medium"], "fast");
    expect(speed.choices.map((row) => row.id)).toEqual(["standard", "low", "medium", "fast"]);
    expect(speed.choices.find((row) => row.id === "fast")?.unavailable).toBe(true);
    expect(speed.applied).toBeNull();
    expect(speed.refused).toBe(true);
    expect(speed.choices.some((row) => row.id === "max")).toBe(false);

    const thinking = acceptedChoices(offered, ["low", "medium"], "max");
    expect(thinking.choices.find((row) => row.id === "max")).toEqual({ id: "max", kind: "thinking", unavailable: true });
    expect(thinking.applied).toBeNull();
    expect(savedChoiceState(["low", "medium"], "max")).toEqual({ unavailableId: "max" });
    expect(savedChoiceState(["low", "medium"], "low")).toEqual({ applied: "low" });
    expect(savedChoiceState(["low", "medium"], undefined)).toEqual({});
  });

  it("shows a saved fast model the provider dropped, off, and does not treat the model in use as that favourite", () => {
    expect(speedControl({ accepted: false, savedFast: "nimbus-fast" })).toEqual({ show: true, unavailable: true });
    expect(speedControl({ accepted: true, savedFast: "nimbus-fast" })).toEqual({ show: true, unavailable: false });
    expect(speedControl({ accepted: false, savedFast: null })).toEqual({ show: false, unavailable: false });
  });

  it("does not treat Auto's separate quick-task model as a rejected speed", () => {
    expect(speedMenu({ autoOn: true, modelAcceptsSpeed: true, savedFast: "nimbus-fast" })).toEqual({ show: false, unavailable: false });
    expect(speedMenu({ autoOn: false, modelAcceptsSpeed: false, savedFast: "nimbus-fast" })).toEqual({ show: true, unavailable: true });
    expect(speedMenu({ autoOn: false, modelAcceptsSpeed: true, savedFast: null })).toEqual({ show: true, unavailable: false });
  });
});
