import { describe, expect, it } from "vitest";

import { percentile } from "./percentile";

describe("percentile", () => {
  it("uses nearest rank and does not reorder the caller's array", () => {
    const values = [5, 1, 4, 2, 3];
    expect(percentile(values, 50)).toBe(3);
    expect(values).toEqual([5, 1, 4, 2, 3]);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 95)).toBe(100);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBeNull();
  });

  it("clamps a percent outside 0..100 to the ends", () => {
    // The voice timeline and the org overview already returned the first
    // or last value. The qualification copy indexed past the array.
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(values, 0)).toBe(1);
    expect(percentile(values, 100)).toBe(10);
    expect(percentile(values, -20)).toBe(1);
    expect(percentile(values, 150)).toBe(10);
  });
});
