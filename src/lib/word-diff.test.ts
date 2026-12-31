import { expect, it } from "vitest";
import { lineEdits } from "../../shared/line-diff";
import { tokenEdits } from "./word-diff";

it("finds the same shortest edits as the full comparison", () => {
  let seed = 7;
  const next = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
  const text = () => Array.from({ length: next(12) }, () => "abc"[next(3)]);
  for (let round = 0; round < 2000; round++) {
    const [left, right] = [text(), text()];
    const edits = tokenEdits(left, right, 100)!;
    expect(edits.filter(edit => edit.tag !== "+").map(edit => edit.line)).toEqual(left);
    expect(edits.filter(edit => edit.tag !== "-").map(edit => edit.line)).toEqual(right);
    const size = (list: typeof edits) => list.filter(edit => edit.tag !== " ").length;
    expect(size(edits)).toBe(size(lineEdits(left, right)));
  }
});

it("gives up past its limit and keeps distant edits small", () => {
  expect(tokenEdits(["a", "b"], ["c", "d"], 3)).toBeNull();
  const middle = Array.from({ length: 50_000 }, (_, at) => String(at % 9));
  const edits = tokenEdits(["x", ...middle, "x"], ["y", ...middle, "y"], 800)!;
  expect(edits.filter(edit => edit.tag !== " ")).toHaveLength(4);
});
