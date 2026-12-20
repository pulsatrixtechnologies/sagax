import { describe, expect, it } from "vitest";
import { surfaceDropClearOfText, surfaceLiftClearOfText, textCutBySurface, type SurfaceBox } from "./approval-surface-clearance";

const box = (top: number, bottom: number, left = 16, right = 720): SurfaceBox => ({ top, bottom, left, right });

describe("the floating approval surface leaves message text whole", () => {
  it("lifts the surface into the gap above a line the card would cut", () => {
    const content = box(170, 520);
    const above = box(100, 140);
    const cut = box(156, 196);
    const lower = box(220, 268);
    const lift = surfaceLiftClearOfText(content, [above, cut, lower]);
    const surface = { ...content, top: content.top - lift };
    expect(lift).toBeGreaterThan(0);
    expect(textCutBySurface(above, surface)).toBe(false);
    expect(textCutBySurface(cut, surface)).toBe(false);
    expect(textCutBySurface(lower, surface)).toBe(false);
    expect(cut.top).toBeGreaterThanOrEqual(surface.top);
    expect(above.bottom).toBeLessThanOrEqual(surface.top);
  });

  it("keeps a chip that spans the surface from slicing the line beside it", () => {
    const content = box(180, 500, 16, 720);
    const chip = box(180, 212, 16, 720);
    const line = box(164, 198, 40, 680);
    const lift = surfaceLiftClearOfText(content, [line]);
    const surface = { ...content, top: content.top - lift };
    expect(chip.left).toBe(surface.left);
    expect(chip.right).toBe(surface.right);
    expect(textCutBySurface(line, surface)).toBe(false);
    expect(textCutBySurface(line, { ...chip, top: chip.top - lift })).toBe(false);
  });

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

  it("does not chase a line that sticks out beside the surface", () => {
    const content = box(180, 500, 200, 520);
    const beside = box(150, 210, 40, 700);
    expect(surfaceLiftClearOfText(content, [beside])).toBe(0);
    expect(textCutBySurface(beside, content)).toBe(true);
  });

  it("lifts through a band above the card until the line in that band is whole", () => {
    const content = box(300, 520);
    const line = box(250, 290);
    const lift = surfaceLiftClearOfText(content, [line], 8, 270);
    const surface = { ...content, top: content.top - lift };
    expect(lift).toBe(58);
    expect(textCutBySurface(line, surface)).toBe(false);
    expect(line.top).toBeGreaterThanOrEqual(surface.top);
  });

  it("stops the downward extension at the field", () => {
    const content = box(200, 540);
    const peek = box(500, 700);
    expect(surfaceDropClearOfText(content, [peek], 8, 24)).toBe(24);
  });

  it("does not move a surface that already clears every line", () => {
    expect(surfaceLiftClearOfText(box(300, 520), [box(40, 80), box(100, 140)])).toBe(0);
  });

  it("ignores empty boxes", () => {
    expect(surfaceLiftClearOfText(box(100, 100), [box(80, 140)])).toBe(0);
    expect(surfaceLiftClearOfText(box(160, 400), [box(150, 150)])).toBe(0);
  });
});
