// The chat's Markdown renderer for the surfaces it opens itself. A Markdown
// file preview opens from a file link inside a reply, and from the file row
// of a message: importing ChatMarkdown there would loop back to it, and src
// stays at zero import cycles (#5714). ChatMarkdown hands itself over here
// when its module loads; the preview reads it.
import type { ComponentType } from "react";

/** `inert` keeps a file's own Markdown from acting: no widget, no player, no
 * write (src/components/MarkdownFilePreview.tsx, like plugins/DetailParts.tsx). */
export type MarkdownRenderer = ComponentType<{ text: string; inert?: boolean }>;

let renderer: MarkdownRenderer | null = null;

export function provideMarkdownRenderer(component: MarkdownRenderer): void {
  renderer = component;
}

/** The chat's renderer, or null before ChatMarkdown has loaded. */
export function markdownRenderer(): MarkdownRenderer | null {
  return renderer;
}
