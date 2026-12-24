// The order in which the compact bar's row gives way (#10143). Its drawing is
// swept in a real browser: scripts/testing/composer-one-row-ui.e2e.test.ts.
import { describe, expect, it } from "vitest";

import { fitOneRow } from "./composer-one-row";

// + 32, the ring 28, the mic and the waves 80, four 6 px gaps
const others = 32 + 28 + 80 + 24;
const chip = { full: 160, name: 108 };
const at = (row: number, meter = 0) => fitOneRow({ row, others: others + meter, chip, meter });

describe("the compact bar's one row", () => {
  it("leaves a row with room as it is", () => {
    expect(at(others + 192 + 160)).toEqual({ chip: "full", meter: "full" });
    expect(at(others + 192 + 160 + 150, 150)).toEqual({ chip: "full", meter: "full" });
  });

  it("the words beside the ring leave first, and give their room to the chip", () => {
    expect(at(others + 192 + 160 + 149, 150)).toEqual({ chip: "full", meter: "ring" });
    expect(at(others + 192 + 159, 150)).toEqual({ chip: 159, meter: "ring" });
    // without a chip in the bar (folded into +)
    expect(fitOneRow({ row: others + 150 + 191, others: others + 150, chip: null, meter: 150 }).meter).toBe("ring");
    expect(fitOneRow({ row: others + 150 + 192, others: others + 150, chip: null, meter: 150 }).meter).toBe("full");
  });

  it("then cuts the name, down to 4.5rem of it, then draws the icon", () => {
    expect(at(others + 192 + 159).chip).toBe(159);
    // 160 - (108 - 72)
    expect(at(others + 192 + 124).chip).toBe(124);
    expect(at(others + 192 + 123).chip).toBe("icon");
  });

  it("never cuts a name already shorter than the legible width", () => {
    const short = { full: 90, name: 38 };
    expect(fitOneRow({ row: others + 192 + 89, others, chip: short, meter: 0 }).chip).toBe("icon");
    expect(fitOneRow({ row: others + 192 + 90, others, chip: short, meter: 0 }).chip).toBe("full");
  });

  it("a wider row never shows less, with words or without", () => {
    const rank = (fit: ReturnType<typeof at>) => (fit.chip === "icon" ? 0 : fit.chip === "full" ? 1000 : fit.chip) + (fit.meter === "full" ? 1 : 0);
    const reads = Array.from({ length: 600 }, (_, i) => rank(at(others + i, 150)));
    expect(reads).toEqual([...reads].sort((a, b) => a - b));
  });
});
