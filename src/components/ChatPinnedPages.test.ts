import { describe, expect, it } from "vitest";

import { fitPinnedChips, pagesFitInBar, PINNED_CHIP_MIN_PX } from "./ChatPinnedPages";

describe("pagesFitInBar", () => {
  it("needs positive bar and pages widths", () => {
    expect(pagesFitInBar(0, 100, 80, 12, 120)).toBe(false);
    expect(pagesFitInBar(800, 100, 80, 12, 0)).toBe(false);
  });

  it("fits when the free left side covers the names", () => {
    // bar 800, center 200, right 120, pages start at 12, need 160 -> free 468
    expect(pagesFitInBar(800, 200, 120, 12, 160)).toBe(true);
  });

  it("overflows when names need more than the free side", () => {
    expect(pagesFitInBar(500, 200, 120, 12, 200)).toBe(false);
  });
});

describe("fitPinnedChips", () => {
  const many = (count: number) => Array.from({ length: count }, () => 160);

  it("shows one chip at its natural width when the row has room", () => {
    expect(fitPinnedChips(400, [160], 48)).toEqual({ visible: 1, widths: [160] });
  });

  it("shrinks every chip down to the minimum before folding any", () => {
    const fit = fitPinnedChips(228, [160, 160, 160], 48);
    expect(fit.visible).toBe(3);
    expect(fit.widths.every((width) => width >= PINNED_CHIP_MIN_PX && width <= 160)).toBe(true);
    expect(fit.widths.reduce((sum, width) => sum + width, 0) + 8).toBeLessThanOrEqual(228);
  });

  it("folds the tail once the minimum no longer fits, keeping a prefix", () => {
    expect(fitPinnedChips(88, many(8), 48).visible).toBe(0);
    const wider = fitPinnedChips(438, many(8), 48);
    expect(wider.visible).toBeGreaterThan(0);
    expect(wider.visible).toBeLessThan(8);
    expect(wider.widths).toHaveLength(wider.visible);
    expect(wider.widths.every((width) => width >= PINNED_CHIP_MIN_PX)).toBe(true);
    const used = wider.widths.reduce((sum, width) => sum + width, 0) + 4 * (wider.visible - 1) + 4 + 48;
    expect(used).toBeLessThanOrEqual(438);
  });
  it("folds every page when the initial budget is narrower than the trigger", () => {
    // A centered title can initially leave 20px for a 32.84px overflow trigger.
    expect(fitPinnedChips(20, [100, 100, 100], 32.84)).toEqual({ visible: 0, widths: [] });
  });
});
