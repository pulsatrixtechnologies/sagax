/** Nearest-rank percentile. `p` is a percent from 0 to 100.
 *
 * The input is copied before it is sorted, so the caller's array stays as
 * it was. An empty list is null. A percent below 0 or above 100 is clamped
 * to the first or last rank: the voice timeline and the org overview
 * already did that, and the qualification copy read past the end instead.
 */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1]!;
}
