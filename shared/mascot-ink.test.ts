// The one mascot size rule (M-20261129-041) as numbers: whatever the type, the
// silhouette it is laid out to show is the shape's, on the shape's point; the
// shape itself never moves. The browser half (the pixels really drawn) is
// scripts/testing/mascot-one-size.e2e.test.ts.
import { describe, expect, it } from "vitest";
import { MASCOT_CHARACTERS } from "./mascot-look";
import { DESKTOP_MASCOT_INK, desktopMascotFit, MASCOT_BUST_MAX_PX, MASCOT_INK, mascotFit, mascotInkAt, mascotInkSpan, SHAPE_INK } from "./mascot-ink";

describe("the one mascot size rule", () => {
  it("has the numbers of every character and of a picture", () => {
    for (const character of MASCOT_CHARACTERS) expect(MASCOT_INK[character], character).toBeDefined();
    expect(MASCOT_INK.picture).toBeDefined();
    for (const character of MASCOT_CHARACTERS) expect(DESKTOP_MASCOT_INK[character], `${character} on the desktop`).toBeDefined();
  });

  it("never moves a shape", () => {
    expect(mascotFit("shape", 160, 1)).toEqual({ drawn: 160, left: 0, top: 0, scale: 1 });
    // the sidebar's fill, as it has always been laid out (#5404)
    const filled = mascotFit("shape", 60, 1.6);
    expect(filled.drawn).toBeCloseTo(96, 9);
    expect(filled.left).toBeCloseTo(60 * 0.5 * (1 - 1.6), 9);
    expect(filled.top).toBeCloseTo(60 * 0.38 * (1 - 1.6), 9);
    expect(desktopMascotFit("shape", 120)).toEqual({ drawn: 120, left: 0, top: 0, scale: 1 });
  });

  it("follows the art's own bust crop at 48 px and under", () => {
    expect(mascotInkAt("shiba", MASCOT_BUST_MAX_PX)).toBe(MASCOT_INK.shiba.bust);
    expect(mascotInkAt("shiba", MASCOT_BUST_MAX_PX + 0.5)).toBe(MASCOT_INK.shiba.full);
    expect(mascotInkAt("owl", 10)).toBe(MASCOT_INK.owl.full);
  });

  it("gives every type in the floating window the shape's silhouette, on its point", () => {
    const box = 120;
    const reference = DESKTOP_MASCOT_INK.shape;
    for (const character of MASCOT_CHARACTERS) {
      const ink = DESKTOP_MASCOT_INK[character];
      const fit = desktopMascotFit(character, box);
      expect(Math.abs(fit.drawn * mascotInkSpan(ink) - box * mascotInkSpan(reference)), character).toBeLessThanOrEqual(0.5);
      expect(Math.abs(fit.left + fit.drawn * ink.cx - box * reference.cx), `${character} across`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(fit.top + fit.drawn * ink.cy - box * reference.cy), `${character} down`).toBeLessThanOrEqual(0.5);
    }
  });

  it("makes a character smaller than its box where the owner saw it too big", () => {
    // the bot page's hero, 160 px: the owl was 1.54 times the shape's body
    const owl = mascotFit("owl", 160, 1);
    expect(owl.scale).toBeLessThan(0.7);
    expect(owl.drawn * mascotInkSpan(MASCOT_INK.owl.full)).toBeCloseTo(160 * mascotInkSpan(SHAPE_INK), 6);
  });
});
