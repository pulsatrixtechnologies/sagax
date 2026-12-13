import { describe, expect, it } from "vitest";

import { lineDiff, lineEdits } from "./line-diff";

describe("lineDiff", () => {
  it("is empty for identical text", () => {
    expect(lineDiff("a\nb", "a\nb")).toEqual([]);
    expect(lineDiff("", "")).toEqual([]);
  });

  it("bounds work for valid instructions containing thousands of short lines", () => {
    const before = "a\n".repeat(11_999);
    const after = "b\n".repeat(11_999);
    const diff = lineDiff(before, after);
    expect(diff).toHaveLength(24_000);
    expect(diff[0]).toBe("-a");
    expect(diff[12_000]).toBe("+b");
  });

  it("marks added, removed, and kept lines in order", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc\nd")).toEqual([" a", "-b", "+B", " c", "+d"]);
  });

  it("handles a fresh soul (all added) and a cleared soul (all removed)", () => {
    expect(lineDiff("", "one\ntwo")).toEqual(["+one", "+two"]);
    expect(lineDiff("one", "")).toEqual(["-one"]);
  });
});

describe("lineEdits", () => {
  it("keeps a removal ahead of an addition when the scores are equal", () => {
    // The four call sites already walked the table this way. Flipping the
    // comparison would swap the order of a changed line.
    expect(lineEdits(["a", "x"], ["b", "x"])).toEqual([
      { tag: "-", line: "a" },
      { tag: "+", line: "b" },
      { tag: " ", line: "x" },
    ]);
    expect(lineEdits([], [])).toEqual([]);
  });

  it("matches the nested table on a 1999 by 1999 diff", () => {
    // The journal kept one flat Uint32Array. The first shared walk used a
    // nested number[][]. #6412 asks for the same edits, including at the
    // size of that journal table (1999*1999 cells, under the 4_000_000 cap).
    // The nested walk stays here as the oracle; removal still wins a tie.
    const nested = (before: readonly string[], after: readonly string[]) => {
      const n = before.length;
      const m = after.length;
      const table: number[][] = Array.from({ length: n + 1 }, () => Array.from({ length: m + 1 }, () => 0));
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          table[i]![j] = before[i] === after[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
        }
      }
      const out: Array<{ tag: " " | "-" | "+"; line: string }> = [];
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (before[i] === after[j]) {
          out.push({ tag: " ", line: before[i]! });
          i++;
          j++;
        } else if (table[i + 1]![j]! >= table[i]![j + 1]!) {
          out.push({ tag: "-", line: before[i]! });
          i++;
        } else {
          out.push({ tag: "+", line: after[j]! });
          j++;
        }
      }
      while (i < n) out.push({ tag: "-", line: before[i++]! });
      while (j < m) out.push({ tag: "+", line: after[j++]! });
      return out;
    };
    const before = Array.from({ length: 1999 }, (_, k) => `L${k}`);
    const after = Array.from({ length: 1999 }, (_, k) => (k % 3 === 0 ? `L${k}` : `R${k}`));
    expect(lineEdits(before, after)).toEqual(nested(before, after));
  });
});
