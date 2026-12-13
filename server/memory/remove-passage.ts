/** The line that holds `index`, as [start, end) offsets into `text`. */
export function lineSpan(text: string, index: number, length: number): { start: number; end: number } {
  const start = text.lastIndexOf("\n", index - 1) + 1;
  const newline = text.indexOf("\n", index + length);
  return { start, end: newline === -1 ? text.length : newline };
}

/** Remove the edited line too when only its list marker would remain. */
export function removePassage(text: string, index: number, length: number): string {
  const next = text.slice(0, index) + text.slice(index + length);
  const { start, end } = lineSpan(next, index, 0);
  if (/^\s*(?:[-*+•]|\d+[.)])\s*$/.test(next.slice(start, end)) ||
      (start === index && next[index] === "\n")) {
    return next.slice(0, start) + next.slice(end + 1);
  }
  return next;
}
