// The order in which the compact bar's row gives way (#10143). Its drawing is
// swept in a real browser: scripts/testing/composer-one-row-ui.e2e.test.ts.
import { describe, expect, it } from "vitest";

import { fitOneRow } from "./composer-one-row";

// + 32, the pill 130, the mic and the waves 80, four 6 px gaps
const others = 32 + 130 + 80 + 24;
const chip = { full: 160, name: 108 };
const at = (row: number) => fitOneRow({ row, others, chip, meter: 130 });

describe("the compact bar's one row", () => {
  it("leaves a row with room as it is", () => {
    expect(at(others + 192 + 160)).toEqual({ chip: "full", meter: null });
  });

  it("cuts the name first, down to 4.5rem of it, then draws the icon", () => {
    expect(at(others + 192 + 159).chip).toBe(159);
    // 160 - (108 - 72)
    expect(at(others + 192 + 124).chip).toBe(124);
    expect(at(others + 192 + 123).chip).toBe("icon");
  });

  it("never cuts a name already shorter than the legible width", () => {
    const short = { full: 90, name: 38 };
    expect(fitOneRow({ row: others + 192 + 89, others, chip: short, meter: 130 }).chip).toBe("icon");
    expect(fitOneRow({ row: others + 192 + 90, others, chip: short, meter: 130 }).chip).toBe("full");
  });

  it("clips the usage pill only once the field is at its floor", () => {
    expect(at(others + 28 + 48).meter).toBeNull();
    expect(at(others + 28 + 48 - 10).meter).toBe(120);
    // without a chip in the bar (folded into +)
    expect(fitOneRow({ row: others + 38, others, chip: null, meter: 130 }).meter).toBe(120);
    expect(fitOneRow({ row: 100, others, chip: null, meter: 130 }).meter).toBe(64);
  });
});
