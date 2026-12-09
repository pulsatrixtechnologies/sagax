/** Generate one review hunk for a contiguous edit. Keep terminators when
 * comparing lines so that adding or removing the final newline is visible. */
export function codeChangeDiff(path: string, before: string, after: string) {
  const oldLines = before.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const newLines = after.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let first = 0;
  while (first < oldLines.length && oldLines[first] === newLines[first]) first++;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > first && newEnd > first && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const start = Math.max(0, first - 3);
  const contextEnd = Math.min(oldLines.length, oldEnd + 3);
  const oldCount = contextEnd - start;
  const newCount = newEnd - start + contextEnd - oldEnd;
  const range = (count: number) => `${count ? start + 1 : start},${count}`;
  const rows = (lines: string[], prefix: string) => lines.map((line) => (
    prefix + (line.endsWith("\n") ? line : line + "\n\\ No newline at end of file\n")
  )).join("");
  return {
    added: newEnd - first,
    removed: oldEnd - first,
    patch: `diff --git ${JSON.stringify("a/" + path)} ${JSON.stringify("b/" + path)}\n` +
      `--- ${JSON.stringify("a/" + path)}\n+++ ${JSON.stringify("b/" + path)}\n@@ -${range(oldCount)} +${range(newCount)} @@\n` +
      rows(oldLines.slice(start, first), " ") + rows(oldLines.slice(first, oldEnd), "-") +
      rows(newLines.slice(first, newEnd), "+") + rows(oldLines.slice(oldEnd, contextEnd), " "),
  };
}
