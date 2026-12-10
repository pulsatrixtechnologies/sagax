import { describe, expect, it } from "vitest";
import { advanceWriting, isWritingWidget, parseWritingInput, type WritingPhaseInput } from "./writing-phases.ts";

const phases = (...states: Array<WritingPhaseInput["state"]>): WritingPhaseInput[] =>
  states.map((state, index) => ({ label: `Part ${index + 1}`, state }));

describe("writing phases (D-20261209-004)", () => {
  it("recognises only the writing presentation of a Card", () => {
    expect(isWritingWidget({ type: "Card", presentation: "writing" })).toBe(true);
    expect(isWritingWidget({ type: "Card", presentation: "suggestions" })).toBe(false);
    expect(isWritingWidget({ type: "Row", presentation: "writing" })).toBe(false);
    expect(isWritingWidget(null)).toBe(false);
  });

  it("accepts 2 to 6 labelled phases with at most one active", () => {
    expect(parseWritingInput({ phases: phases("done", "active", "waiting") })).toEqual({ ok: true, phases: phases("done", "active", "waiting") });
    expect(parseWritingInput({ phases: phases("done") }).ok).toBe(false);
    expect(parseWritingInput({ phases: phases("waiting", "waiting", "waiting", "waiting", "waiting", "waiting", "waiting") }).ok).toBe(false);
    expect(parseWritingInput({ phases: phases("active", "active") }).ok).toBe(false);
    expect(parseWritingInput({ phases: [{ label: "", state: "done" }, { label: "B", state: "done" }] }).ok).toBe(false);
    expect(parseWritingInput({ phases: [{ label: "A", state: "half" }, { label: "B", state: "done" }] }).ok).toBe(false);
    expect(parseWritingInput({ phases: [{ label: "x".repeat(49), state: "done" }, { label: "B", state: "done" }] }).ok).toBe(false);
    expect(parseWritingInput({}).ok).toBe(false);
  });

  it("measures a duration only for a phase seen active and then done", () => {
    const first = advanceWriting(undefined, phases("active", "waiting", "waiting"), 1_000);
    expect(first.phases.every((phase) => phase.durationMs === undefined)).toBe(true);
    const second = advanceWriting(first.track, phases("done", "active", "waiting"), 4_500);
    expect(second.phases[0]).toEqual({ label: "Part 1", state: "done", durationMs: 3_500 });
    expect(second.phases[1]!.durationMs).toBeUndefined();
    const third = advanceWriting(second.track, phases("done", "done", "done"), 9_000);
    // part 1 keeps its figure, part 2 was seen active then done, part 3 jumped: not measured
    expect(third.phases.map((phase) => phase.durationMs)).toEqual([3_500, 4_500, undefined]);
  });

  it("starts fresh when the phases themselves change", () => {
    const first = advanceWriting(undefined, phases("active", "waiting"), 1_000);
    const renamed = advanceWriting(first.track, [{ label: "Outline", state: "done" }, { label: "Draft", state: "active" }], 5_000);
    expect(renamed.phases[0]!.durationMs).toBeUndefined();
  });
});
