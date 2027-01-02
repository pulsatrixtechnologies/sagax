// What a web address pasted over selected words of a message does (#10566).
import { fromMarkdown } from "mdast-util-from-markdown";
import { linkFromPaste } from "../components/markdown/markdown-edits";
import { linkDestination } from "./markdown-links";
import { splitThreadLinkMarkdown } from "./thread-refs";

export interface PasteLinkEdit { from: number; to: number; insert: string }

const SITE = String.raw`(?:[\p{L}\d_-]{1,63}\.){1,8}\p{L}{2,63}(?![\p{L}\d-])`;
// A path disambiguates a short host. Without one, require a multi-character
// name and a common development port: a word and a number can be prose.
const NAMED = String.raw`[a-z_][a-z\d_-]{0,62}(?=:\d{2,5}[/?#])|[a-z_][a-z\d_-]{1,62}(?=:(?:3000|5173|8000|8080|8443)\b)`;
const HOST = String.raw`${SITE}|\[(?=[a-f\d:]*::|(?:[a-f\d]{1,4}:){6})[a-f\d.]*:[a-f\d.:]+\]|\b(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|${NAMED})\b`;
/** An address in typed text: with a scheme, with www., an email, or a site,
 * localhost or an IP address, with or without a port and a path. */
const TYPED_ADDRESS = new RegExp(
  String.raw`(?:\b[a-z][a-z\d+.-]{0,30}:\/\/|\bwww\.)[^\s<>]*|(?:[\p{L}\d._%+-]{1,64}@)?(?:${HOST})(?::\d+)?(?:[/?#][^\s<>]*)?`, "giu");

interface MarkdownNode {
  type: string;
  children?: MarkdownNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** The block of code (fenced or indented), the image or the inline link that
 * the selection touches, as Markdown reads it: a label may hold brackets,
 * which the bubble's parser does not link. */
function markupAt(text: string, node: MarkdownNode, start: number, end: number): { link: boolean; from: number; tail: number; to: number } | null {
  const from = node.position?.start.offset ?? 0;
  const to = node.position?.end.offset ?? 0;
  if (from >= end || to <= start) return null;
  if (node.type === "code" || node.type === "image") return { link: false, from, tail: from, to };
  // <https://...> is a link too, but a typed address: it has no label
  if (node.type === "link" && text[from] === "[" && text[to - 1] === ")") {
    return { link: true, from, tail: (node.children?.at(-1)?.position?.end.offset ?? from + 1) + 1, to };
  }
  for (const child of node.children ?? []) {
    const found = markupAt(text, child, start, end);
    if (found) return found;
  }
  return null;
}

/** The one edit that links the selected words to the pasted address, or null
 * to leave the browser's own paste. Code, a typed address and an image hold
 * no link: Markdown there would stay in the text as typed. Words that already
 * are a link get the new address, since a link cannot hold another. The text
 * is read by the parser its bubble draws it with, then as Markdown for what
 * that parser leaves as plain words. */
export function pasteLinkEdit(text: string, start: number, end: number, pasted: string): PasteLinkEdit | null {
  // Full-document Markdown parsing is synchronous. Keep native paste for
  // large drafts rather than guessing the context from a truncated block.
  if (text.length > 65_536) return null;
  const markdown = linkFromPaste(text.slice(start, end), pasted, "chat");
  if (!markdown || text[start - 1] === "!") return null;
  // an escaped bracket opens no link: odd run of backslashes before it
  if (/(?<!\\)(?:\\\\)*\\$/.test(text.slice(0, start))) return null;
  const markup = markupAt(text, fromMarkdown(text), start, end);
  if (markup && !markup.link) return null;
  const relink = (from: number, tail: number, to: number): PasteLinkEdit | null => {
    const whole = start === from && end === to;
    if (!whole && (start <= from || end >= tail)) return null;
    return { from: tail, to, insert: `(${linkDestination(pasted.trim())})` };
  };
  let at = 0;
  for (const span of splitThreadLinkMarkdown(text)) {
    const from = at;
    const to = at += span.raw.length;
    if (to <= start || from >= end) continue;
    if (span.link?.image) return null;
    if (span.link) return relink(from, from + span.link.label.length + 2, to);
    if (span.code) {
      // A lone tick inside the new label is literal. A tick before the
      // selection or a partial selection of paired code still guards it.
      const lone = span.raw.startsWith("`") && !span.raw.includes("`", 1);
      if (start > from || (end < to && !lone)) return null;
      if (!lone) continue;
    }
    for (const address of span.raw.matchAll(TYPED_ADDRESS)) {
      // A single period before a capitalized word can join sentences
      // without a space. Keep domains with paths, ports or more dots intact.
      if (/^\p{L}\p{Ll}*\.\p{Lu}\p{Ll}+$/u.test(address[0])) continue;
      const first = from + address.index;
      const last = first + address[0].length;
      if (first < end && last > start && (start > first || end < last)) return null;
    }
  }
  return markup ? relink(markup.from, markup.tail, markup.to) : { from: start, to: end, insert: markdown };
}
