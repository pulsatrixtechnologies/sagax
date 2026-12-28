// What a web address pasted over selected words of a message does (#10566).
import { insideFence, linkFromPaste } from "../components/markdown/markdown-edits";
import { linkDestination } from "./markdown-links";
import { splitThreadLinkMarkdown } from "./thread-refs";

export interface PasteLinkEdit { from: number; to: number; insert: string }

/** An address in typed text: with a scheme, with www., or a site and a path. */
const TYPED_ADDRESS = /(?:\b[a-z][a-z\d+.-]{0,30}:\/\/|\bwww\.|\b(?:[a-z\d-]{1,63}\.){1,8}[a-z]{2,63}(?::\d+)?[/?#])[^\s<>]*/gi;

/** The one edit that links the selected words to the pasted address, or null
 * to leave the browser's own paste. Code, a typed address and an image hold
 * no link: Markdown there would stay in the text as typed. Words that already
 * are a link get the new address, since a link cannot hold another. The text
 * is read by the parser its bubble draws it with. */
export function pasteLinkEdit(text: string, start: number, end: number, pasted: string): PasteLinkEdit | null {
  const markdown = linkFromPaste(text.slice(start, end), pasted, "chat");
  if (!markdown || text[start - 1] === "!" || insideFence(text, start)) return null;
  let at = 0;
  for (const span of splitThreadLinkMarkdown(text)) {
    const from = at;
    const to = at += span.raw.length;
    if (to <= start || from >= end) continue;
    if (span.link?.image) return null;
    if (span.link) {
      const tail = from + span.link.label.length + 2;
      const whole = start === from && end === to;
      if (!whole && (start <= from || end >= tail)) return null;
      return { from: tail, to, insert: `(${linkDestination(pasted.trim())})` };
    }
    if (span.code) {
      if (start > from || end < to) return null;
      continue;
    }
    for (const address of span.raw.matchAll(TYPED_ADDRESS)) {
      const first = from + address.index;
      const last = first + address[0].length;
      if (first < end && last > start && (start > first || end < last)) return null;
    }
  }
  return { from: start, to: end, insert: markdown };
}
