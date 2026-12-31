import type { LineEdit } from "../../shared/line-diff";

/** The shortest edit between two token lists (Myers), or null past `most`
 * changed tokens. Its cost follows the size of the change, not the length of
 * the text, so two small edits far apart in a long text each stay small. */
export function tokenEdits(before: readonly string[], after: readonly string[], most: number): LineEdit[] | null {
  const n = before.length;
  const m = after.length;
  const limit = Math.min(most, n + m);
  const reach = new Int32Array(2 * limit + 3);
  const at = limit + 1;
  const trail: Int32Array[] = [];
  const down = (row: Int32Array, center: number, k: number, d: number) => k === -d || (k !== d && row[center + k - 1] < row[center + k + 1]);
  for (let d = 0; d <= limit; d++) {
    // The step before this one, only the diagonals it reached.
    trail.push(reach.slice(at - d - 1, at + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = down(reach, at, k, d) ? reach[at + k + 1] : reach[at + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && before[x] === after[y]) { x++; y++; }
      reach[at + k] = x;
      if (x >= n && y >= m) return walk(d);
    }
  }
  return null;

  function walk(steps: number) {
    const out: LineEdit[] = [];
    let x = n;
    let y = m;
    for (let d = steps; d > 0; d--) {
      const row = trail[d];
      const k = x - y;
      const added = down(row, d + 1, k, d);
      const from = added ? k + 1 : k - 1;
      const startX = row[d + 1 + from];
      const startY = startX - from;
      while (x > startX && y > startY && (added ? y > startY + 1 : x > startX + 1)) { out.push({ tag: " ", line: before[--x] }); y--; }
      if (added) out.push({ tag: "+", line: after[--y] });
      else out.push({ tag: "-", line: before[--x] });
    }
    while (x > 0) out.push({ tag: " ", line: before[--x] });
    return out.reverse();
  }
}
