import { readWords } from "./read-aloud-timing";

type Text = { type: "text"; value: string };
type Element = { type: "element"; tagName: string; properties: Record<string, unknown>; children: Node[] };
type Node = Text | Element | { type: "comment" | "raw"; value: string };

const excluded = new Set(["button", "code", "pre", "input", "math", "svg", "img", "video", "audio", "sup"]);

function wrap(value: string): Node[] {
  const words = readWords(value);
  if (!words.length) return [{ type: "text", value }];
  const result: Node[] = [];
  if (words[0]!.offset) result.push({ type: "text", value: value.slice(0, words[0]!.offset) });
  for (const [i, word] of words.entries()) {
    const tail = value.slice(word.offset + word.text.length, words[i + 1]?.offset);
    result.push({
      type: "element", tagName: "span", properties: { dataReadAloudPart: "" },
      children: [
        { type: "element", tagName: "span", properties: { dataReadAloudWord: "" }, children: [{ type: "text", value: word.text }] },
        { type: "text", value: tail },
      ],
    });
  }
  return result;
}

function visit(parent: { children: Node[] }) {
  parent.children = parent.children.flatMap((node) => {
    if (node.type === "text") return wrap(node.value);
    if (node.type === "element" && !excluded.has(node.tagName) && !node.properties.dataSpoiler) visit(node);
    return [node];
  });
}

/** Keep the Markdown tree, including its blocks and interactive links. */
export function rehypeReadingWords() {
  return visit;
}
