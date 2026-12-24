import { describe, expect, it } from "vitest";
import { surfaceDropClearOfText, textCutBySurface, type SurfaceBox } from "./approval-surface-clearance";

const box = (top: number, bottom: number, left = 16, right = 720): SurfaceBox => ({ top, bottom, left, right });

describe("the floating approval surface leaves message text whole", () => {
  it("extends the bottom over a line that continues past the card", () => {
    const content = box(200, 540);
    const peek = box(500, 580);
    const below = box(600, 640);
    const drop = surfaceDropClearOfText(content, [peek, below]);
    const surface = { ...content, bottom: content.bottom + drop };
    expect(drop).toBe(48);
    expect(textCutBySurface(peek, surface)).toBe(false);
    expect(textCutBySurface(below, surface)).toBe(false);
  });

  it("stops the downward extension at the field", () => {
    const content = box(200, 540);
    const peek = box(500, 700);
    expect(surfaceDropClearOfText(content, [peek], 8, 24)).toBe(24);
  });

  it("does not chase a line that sticks out beside the surface", () => {
    const content = box(180, 500, 200, 520);
    const beside = box(400, 460, 40, 700);
    expect(surfaceDropClearOfText(content, [beside])).toBe(0);
    expect(textCutBySurface(beside, content)).toBe(true);
  });

  it("does not move a surface that already clears every line", () => {
    expect(surfaceDropClearOfText(box(300, 520), [box(540, 580), box(600, 640)])).toBe(0);
  });

  it("ignores empty boxes", () => {
    expect(surfaceDropClearOfText(box(100, 100), [box(80, 140)])).toBe(0);
    expect(surfaceDropClearOfText(box(160, 400), [box(150, 150)])).toBe(0);
  });
});