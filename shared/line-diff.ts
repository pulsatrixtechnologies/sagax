export interface LineEdit {
  tag: " " | "-" | "+";
  line: string;
}

/** Longest common subsequence over whole lines. When two edits score the
 * same, the removal comes first: that is the order the approval card, the
 * history panel, the coding chat and the memory journal already render.
 * Callers split lines and apply their own cell cap before this. */
export function lineEdits(before: readonly string[], after: readonly string[]): LineEdit[] {
  const n = before.length;
  const m = after.length;
  // One flat table, the same shape the memory journal used. A nested
  // number[][] of this size stalls the caller; the walk and the tie stay.
  const cols = m + 1;
  const lcs = new Uint32Array((n + 1) * cols);
  for (let i = n - 1; i >= 0; i--) {
    const row = i * cols;
    const next = row + cols;
    for (let j = m - 1; j >= 0; j--) {
      lcs[row + j] = before[i] === after[j] ? lcs[next + j + 1] + 1 : Math.max(lcs[next + j], lcs[row + j + 1]);
    }
  }
  const out: LineEdit[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      out.push({ tag: " ", line: before[i]! });
      i++;
      j++;
    } else if (lcs[(i + 1) * cols + j] >= lcs[i * cols + j + 1]) {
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
}

/** Detailed line diff for small approval cards; a complete replacement for
 * larger documents. A byte limit alone does not bound a quadratic matrix:
 * 24KB of newlines would otherwise allocate hundreds of millions of cells. */
export function lineDiff(before: string, after: string): string[] {
  if (before === after) return [];
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  if (a.length * b.length > 160_000) return [...a.map((line) => `-${line}`), ...b.map((line) => `+${line}`)];
  return lineEdits(a, b).map((edit) => `${edit.tag}${edit.line}`);
}

/** Cap on diff lines rendered inside an approval card. Past this the card
 * shows the complete proposed document instead of a truncated diff, because
 * truncation can hide the very instructions being approved. */
export const MAX_DIFF_LINES = 400;

/** The SOUL.md review block shared by the profile and team-setup cards:
 * byte counts, a line diff for reviewable changes, and the complete
 * replacement when the diff would outrun the card. The full replacement is
 * already byte-bounded by profile validation and is readable in the same
 * generic card on desktop and phones. */
export function soulDiffLines(before: string, after: string): string[] {
  const encoder = new TextEncoder();
  const bytesBefore = encoder.encode(before).length;
  const bytesAfter = encoder.encode(after).length;
  const diff = lineDiff(before, after);
  if (diff.length > MAX_DIFF_LINES) {
    return [
      `SOUL.md (${bytesBefore} → ${bytesAfter} bytes):`,
      "Large change — complete proposed instructions (replaces the current SOUL.md):",
      after || "(empty)",
    ];
  }
  return [`SOUL.md (${bytesBefore} → ${bytesAfter} bytes):`, ...diff];
}
