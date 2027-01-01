import { describe, expect, it } from "vitest";
import { growthFrames } from "./composer-growth";

it("keeps glyphs out of the first line's bottom padding while controls wrap", () => {
  const { field } = growthFrames({ from: 44, to: 100, slide: 32, cut: { bottom: 20, right: 154, padding: 6 }, growsDown: false });
  expect(field[0]?.clipPath).toContain(" 26px -8px)");
  expect(field[1]?.clipPath).toContain(" 26px -8px)");
});

describe("the message box's growth (#11695)", () => {
  it("keeps the dock's size: the margin holds what the height has not taken yet", () => {
    const { box } = growthFrames({ from: 44, to: 98, slide: 36, cut: { bottom: 24, right: 160 }, growsDown: false });
    expect(box).toEqual([{ height: "44px", marginTop: "54px" }, { height: "98px", marginTop: "0px" }]);
  });

  it("holds the controls at the foot and uncovers the new lines and the controls' width on the way", () => {
    const { controls, field } = growthFrames({ from: 44, to: 98, slide: 36, cut: { bottom: 24, right: 160 }, growsDown: false });
    expect(controls).toEqual([{ transform: "translateY(-54px)" }, { transform: "translateY(0px)" }]);
    expect(field[0]).toEqual({ transform: "translateX(36px)", clipPath: "inset(-8px 160px 24px -8px)" });
    expect(field.at(-1)).toEqual({ transform: "translateX(0px)", clipPath: "inset(-8px -8px 0px -8px)" });
  });

  it("plays back when the draft shrinks, with nothing to cut", () => {
    const { box, controls, field } = growthFrames({ from: 98, to: 44, slide: -36, cut: { bottom: 0, right: 0 }, growsDown: false });
    expect(box[0]).toEqual({ height: "98px", marginTop: "-54px" });
    expect(controls[0]).toEqual({ transform: "translateY(54px)" });
    expect(field[0]!.clipPath).toBe("inset(-8px -8px 0px -8px)");
  });

  it("grows from its top where the box is held by its top", () => {
    const { box } = growthFrames({ from: 44, to: 98, slide: 0, cut: { bottom: 54, right: 0 }, growsDown: true });
    expect(box[0]).toEqual({ height: "44px", marginBottom: "54px" });
  });
});

it("reveals the second line only as it clears the new controls row", () => {
  const { field } = growthFrames({ from: 44, to: 100, slide: 32, cut: { bottom: 20, right: 154 }, growsDown: false });
  expect(field).toHaveLength(3);
  expect(field[1]?.offset).toBeCloseTo(36 / 56);
  expect(field[1]?.clipPath).toContain(" 20px -8px)");
});

it("keeps the last message clear during a shrink without moving scrollback", async () => {
  const { transcriptShift } = await import("./composer-growth");
  expect(transcriptShift(116, { scrollTop: 500, scrollHeight: 1100, clientHeight: 600 })).toBe(-116);
  expect(transcriptShift(116, { scrollTop: 250, scrollHeight: 1100, clientHeight: 600 })).toBe(0);
  expect(transcriptShift(116, { scrollTop: 30, scrollHeight: 630, clientHeight: 600 })).toBe(-30);
  expect(transcriptShift(-116, { scrollTop: 500, scrollHeight: 1100, clientHeight: 600 })).toBe(0);
});
