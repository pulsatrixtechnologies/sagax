// Minimum line insertions, removals and replacements, each counted once.
// The review diff treats a large document as entirely replaced. For a live
// count use Myers' bit-vector edit distance instead: one bit per original
// line, no quadratic table, even when the text consists of blank lines.
export function changedLines(before: string, after: string) {
  if (before === after) return 0;
  const original = before ? before.split("\n") : [];
  const edited = after ? after.split("\n") : [];
  if (!original.length || !edited.length) return original.length + edited.length;

  const positions = new Map<string, bigint>();
  let bit = 1n;
  for (const line of original) {
    positions.set(line, (positions.get(line) ?? 0n) | bit);
    bit <<= 1n;
  }

  const last = bit >> 1n;
  let distance = original.length;
  let positive = ~0n;
  let negative = 0n;
  for (const line of edited) {
    const matches = positions.get(line) ?? 0n;
    const vertical = matches | negative;
    const horizontal = (((matches & positive) + positive) ^ positive) | matches;
    const up = negative | ~(horizontal | positive);
    const down = positive & horizontal;
    if (up & last) distance++;
    if (down & last) distance--;
    const shifted = (up << 1n) | 1n;
    positive = (down << 1n) | ~(vertical | shifted);
    negative = shifted & vertical;
  }
  return distance;
}
