function displayBlock(_match: string, indent = "", math: string): string {
  const body = math.trim().split("\n").map((line) =>
    line.trim() && !line.startsWith(indent) ? indent + line : line,
  ).join("\n");
  return `${indent}$$\n${body}\n${indent}$$`;
}

/** Keep the list item's margin on both fences and the formula between them. */
export function convertMathFences(text: string): string {
  return text
    .replace(/(^[ \t]*)?\\\[([\s\S]*?)\\\]/gm, displayBlock)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_match, math: string) => `$${math.trim()}$`)
    .replace(/(^[ \t]*)?\$\$[ \t]*([^\n][\s\S]*?)[ \t]*\$\$/gm, displayBlock);
}
