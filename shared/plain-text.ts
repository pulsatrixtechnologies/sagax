// Markdown read as plain words, for every surface that shows a message
// without drawing it: a push banner (APNs, FCM), a desktop notification, the
// sidebar's last-message line, a reach-me notice. The chat bubble draws the
// Markdown; everywhere else a person reads what it says.
//
// A bot's push read "Rien à trancher. | Champ | Valeur | | --- | --- | |
// Source | Nova..." (2026-11-08): the server flattened the newlines
// before anything looked at the table, so no line rule could match it. The
// Markdown leaves first here, and the flattening comes after.
//
// This is a reading aid, not a Markdown parser. It never needs to be exact,
// only to never show syntax a person did not type to be read.

import { replaceBareImageUrls } from "./bare-image-urls.ts";
import { stripChatSpecialTokens } from "./chat-special-tokens.ts";
import { withoutRecordLinks } from "./record-cards.ts";

export interface PlainTextOptions {
  /** A fenced block whose info string (```lang) this accepts is dropped
   * whole: a rich view's source (widget HTML, chart JSON) is code to draw
   * something, never something to read. */
  isRichFence?: (info: string) => boolean;
  /** Drop every fenced code block instead of reading it as its code (a lock
   * screen has no room for code). Inline `code` still reads as its text. */
  dropCode?: boolean;
  /** What an attachment tag reads as in a preview (default: English). */
  attachmentLabels?: AttachmentLabels;
}

/** The words a preview shows in place of a stored `<attached-image .../>` or
 * `<attached-file .../>` transport tag: never the raw tag or its path. */
export interface AttachmentLabels {
  image: string;
  gif: string;
  file: string;
}

export const ENGLISH_ATTACHMENT_LABELS: AttachmentLabels = { image: "Image", gif: "GIF", file: "File" };

// A whole tag, or one a clipped body cut off (no closing bracket): quoted
// values may hold a ">" and an unterminated quote runs to the end.
const ATTACHMENT_TAG = /<attached-(image|file)\b(?:"[^"]*"?|[^>"])*(?:\/?>|$)/gi;

/** Swap each stored attachment tag for its human label (Image, GIF, File). A
 * meme (meme-provider / meme-attribution) or a .gif is a GIF. */
export function replaceAttachmentTags(text: string, labels: AttachmentLabels = ENGLISH_ATTACHMENT_LABELS): string {
  if (!/<attached-/i.test(text)) return text;
  return text.replace(ATTACHMENT_TAG, (tag, kind: string) => {
    if (kind.toLowerCase() === "file") return ` ${labels.file} `;
    const gif = /\bmeme-(?:provider|attribution)=/i.test(tag) || /\.gif\b/i.test(tag);
    return ` ${gif ? labels.gif : labels.image} `;
  });
}

// Quoted code and image markup stay as typed; the address may sit in angle
// brackets (what a paste over words with parentheses writes) or hold one
// balanced pair of its own.
const WEB_ADDRESS = String.raw`<https?:\/\/[^<>\s]+>|https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+`;
const linkTail = (address: string) => new RegExp(String.raw`\]\((${address})(?:[ \t]+"[^"]*")?\)`, "iy");
const WEB_LINK_TAIL = linkTail(WEB_ADDRESS);
/** What a person's bubble draws as a link: a web, conversation or document address. */
const CHAT_LINK_TAIL = linkTail(String.raw`${WEB_ADDRESS}|sagax:\/\/thread\/[^\s()<>]+|\/api\/threads\/[^/\s()<>]+\/files\/[^/\s()<>]+`);
const CODE_OR_BRACKET = /`[^`]*`|\[/g;
const LINK_LABEL = /(?:\\.|[^\\[\]])+/y;

interface LinkSpan { start: number; end: number; label: string; address: string }

/** Each link of a typed text whose address `tail` accepts. One pass: a label
 * that opens no link is stepped over, not read again for each bracket in it. */
function linkSpans(text: string, tail: RegExp): LinkSpan[] {
  const spans: LinkSpan[] = [];
  let labelEnd = 0;
  CODE_OR_BRACKET.lastIndex = 0;
  for (let found = CODE_OR_BRACKET.exec(text); found; found = CODE_OR_BRACKET.exec(text)) {
    const start = found.index;
    if (found[0] !== "[" || start < labelEnd || text[start - 1] === "!") continue;
    LINK_LABEL.lastIndex = start + 1;
    if (!LINK_LABEL.test(text)) continue;
    labelEnd = LINK_LABEL.lastIndex;
    tail.lastIndex = labelEnd;
    const match = tail.exec(text);
    if (!match) continue;
    const end = tail.lastIndex;
    spans.push({ start, end, address: match[1]!, label: text.slice(start + 1, labelEnd).replace(/\\(.)/g, "$1") });
    CODE_OR_BRACKET.lastIndex = end;
  }
  return spans;
}

/** A search hit in a link destination can show just that address, without
 * revealing unrelated markup, attachment paths or hidden peer notes. */
export function matchingLinkAddress(text: string, needle: string): string | undefined {
  return linkSpans(text, CHAT_LINK_TAIL).find(span => span.address.toLowerCase().includes(needle))?.address;
}

function linksAsLabels(text: string, tail: RegExp): string {
  let out = "";
  let copied = 0;
  for (const span of linkSpans(text, tail)) {
    out += text.slice(copied, span.start) + span.label;
    copied = span.end;
  }
  return out + text.slice(copied);
}

/** Chat text whose web links read as their labels, everything else as typed:
 * for the places that show a person's words without drawing links. */
export function webLinksAsLabels(text: string): string {
  return linksAsLabels(text, WEB_LINK_TAIL);
}

/** A person's message as its bubble words it, on surfaces that draw no link
 * or attachment: labels in their place, every other character as typed. */
export function typedTextAsShown(text: string, labels: AttachmentLabels = ENGLISH_ATTACHMENT_LABELS): string {
  return linksAsLabels(replaceAttachmentTags(text, labels), CHAT_LINK_TAIL);
}

/** Where the link or attachment tag that holds `at` starts, or `at` itself:
 * the shown words that stand for a place inside an address begin there. */
export function shownPlace(text: string, at: number): number {
  for (const span of linkSpans(text, CHAT_LINK_TAIL)) if (span.start <= at && at < span.end) return span.start;
  for (const tag of text.matchAll(ATTACHMENT_TAG)) if (tag.index <= at && at < tag.index + tag[0].length) return tag.index;
  return at;
}

/** One line of plain text: Markdown gone, whitespace collapsed. */
export function markdownToPlainText(raw: string, options: PlainTextOptions = {}): string {
  // #4507: a record link reads as its label, its address never
  return plainTextBody(withoutRecordLinks(stripChatSpecialTokens(raw ?? "")), options);
}

/** One line for a banner or a preview, at most `max` characters, cut at a
 * word boundary with an ellipsis when it is longer. */
export function plainPreviewLine(raw: string, max: number, options: PlainTextOptions = { dropCode: true }): string {
  return clipAtWord(markdownToPlainText(raw, options), max);
}

/** `text` at most `max` characters, cut at the last word boundary that keeps
 * most of it, never in the middle of a word when a boundary is near. */
export function clipAtWord(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (max <= 0) return "";
  if (clean.length <= max) return clean;
  if (max === 1) return "…";
  let cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  // a boundary far back would throw most of the line away: cut the word then
  if (space >= Math.floor((max - 1) * 0.6)) cut = cut.slice(0, space);
  cut = cut.trimEnd().replace(/[\s,;:·|([{-]+$/u, "");
  return `${cut}…`;
}

/** A table's cells, the outer pipes gone (an escaped pipe was parked). */
function tableCells(row: string): string[] {
  let inner = row.trim();
  if (inner.startsWith("|")) inner = inner.slice(1);
  if (inner.endsWith("|")) inner = inner.slice(0, -1);
  return inner.split("|").map((cell) => cell.trim());
}

/** A row read as a pair: the first cell is the key, the rest its value. */
function tableRowText(cells: string[]): string {
  const filled = cells.filter(Boolean);
  if (!filled.length) return "";
  const [key, ...rest] = cells;
  const value = rest.filter(Boolean).join(", ");
  if (!key) return value;
  return value ? `${key} : ${value}` : key;
}

const SEPARATOR_LINE = /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)*\|?[ \t]*$/;

/** `| a | b |` (or a row the stream cut: `| a | b`). A whole table already
 * flattened on one line (`| a | b | | --- | --- | | x | y |`) is not a row:
 * flattenedTables reads it by its separator. */
function isPipeRow(line: string): boolean {
  const trimmed = line.trim();
  if (FLAT_SEPARATOR.test(trimmed) && !isSeparatorLine(trimmed)) return false;
  return trimmed.startsWith("|") && (trimmed.match(/\|/g)?.length ?? 0) >= 2;
}

const FLAT_SEPARATOR = /\|[ \t]*:?-{3,}:?[ \t]*\|/;

function isSeparatorLine(line: string): boolean {
  return line.includes("|") && line.includes("-") && SEPARATOR_LINE.test(line);
}

/** Tables laid out on lines: the header row (it names the columns, not a
 * value) leaves, each body row reads `key : value`, rows joined by `; `. */
function linedTables(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const next = lines[index + 1];
    const headed = line.includes("|") && next !== undefined && isSeparatorLine(next);
    if (!headed && !isPipeRow(line)) {
      // a separator line alone (a table whose header the stream cut) reads as nothing
      out.push(isSeparatorLine(line) ? "" : line);
      continue;
    }
    const rows: string[] = [];
    let cursor = index;
    if (headed) cursor += 2;
    else {
      rows.push(tableRowText(tableCells(line)));
      cursor += 1;
    }
    while (cursor < lines.length && lines[cursor]!.includes("|") && lines[cursor]!.trim() !== "") {
      if (!isSeparatorLine(lines[cursor]!)) rows.push(tableRowText(tableCells(lines[cursor]!)));
      cursor++;
    }
    out.push(rows.filter(Boolean).join("; "));
    index = cursor - 1;
  }
  return out.join("\n");
}

/** One cell of it: three dashes, or fewer beside an alignment colon (`:-:`). */
const INLINE_SEPARATOR = /\|(?:[ \t]*(?::?-{3,}:?|:-{1,2}:?|-{1,2}:)[ \t]*\|)+/g;

/** A table already flattened onto one line (`| a | b | | --- | --- | | x |
 * y |`), as an older server or a clipped body sends it: the separator says
 * how many cells a row holds, which is enough to find the rows again. */
function flattenedTables(text: string): string {
  let out = text;
  for (let guard = 0; guard < 32; guard++) {
    INLINE_SEPARATOR.lastIndex = 0;
    let replaced = false;
    for (let match = INLINE_SEPARATOR.exec(out); match; match = INLINE_SEPARATOR.exec(out)) {
      const columns = match[0].match(/\|/g)!.length - 1;
      const before = out.slice(0, match.index);
      const header = before.match(new RegExp(`\\|(?:[^|\\n]*\\|){${columns}}[ \\t]*$`));
      let end = match.index + match[0].length;
      const rows: string[] = [];
      const row = new RegExp(`^[ \\t]*\\|((?:[^|\\n]*\\|){${columns}})`);
      for (let found = out.slice(end).match(row); found; found = out.slice(end).match(row)) {
        rows.push(tableRowText(tableCells(`|${found[1]}`)));
        end += found[0].length;
      }
      // the last row of a clipped body has no closing pipe: it runs to the end of the line
      const partial = out.slice(end).match(/^[ \t]*\|([^\n]*)/);
      if (partial && partial[1]!.trim()) {
        rows.push(tableRowText(tableCells(partial[1]!)));
        end += partial[0].length;
      }
      const start = header ? match.index - header[0].length : match.index;
      const pairs = rows.filter(Boolean).join("; ");
      out = `${out.slice(0, start).trimEnd()}${start > 0 ? " " : ""}${pairs}${end < out.length ? " " : ""}${out.slice(end).trimStart()}`;
      replaced = true;
      break;
    }
    if (!replaced) break;
  }
  return out;
}

// Index by delimiter length once so unmatched runs never rescan the suffix.
function parkInlineCode(text: string, park: (body: string) => string): string {
  const runs = Array.from(text.matchAll(/`+/g), (match) => ({
    start: match.index, length: match[0].length, next: -1,
  }));
  const last = new Map<number, number>();
  runs.forEach((run, index) => {
    const previous = last.get(run.length);
    if (previous !== undefined) runs[previous]!.next = index;
    last.set(run.length, index);
  });
  const parts: string[] = [];
  let cursor = 0;
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i]!;
    if (open.next < 0) continue;
    const close = runs[open.next]!;
    parts.push(text.slice(cursor, open.start), park(text.slice(open.start + open.length, close.start)));
    cursor = close.start + close.length;
    i = open.next;
  }
  return parts.join("") + text.slice(cursor);
}

function plainTextBody(rawText: string, options: PlainTextOptions): string {
  const labels = options.attachmentLabels ?? ENGLISH_ATTACHMENT_LABELS;
  // a bot's own-line GIF / picture address reads as the label, never the URL
  const text = replaceBareImageUrls(replaceAttachmentTags(rawText, options.attachmentLabels), (kind) => (kind === "gif" ? labels.gif : labels.image));
  const isRichFence = options.isRichFence ?? (() => false);
  // backslash escapes read as the character: park them out of the way so
  // no rule below takes an escaped * or _ (or a cell's \|) for markup
  const escaped: string[] = [];
  const markers: string[] = [];
  let out = text.replace(/[\uE000-\uE005]/g, (char) => `\uE004${markers.push(char) - 1}\uE005`);
  out = out.replace(/\r\n?/g, "\n").replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, (_match, char: string) => {
    escaped.push(char);
    return `${escaped.length - 1}`;
  });
  // code reads as its code, untouched by the rules below: park each fenced
  // block's body (dropping the fence lines and language tag, closed or cut
  // off mid-stream) and each inline code span's text
  const code: string[] = [];
  const park = (body: string) => {
    // inside code a backslash is literal, so an escape reads as typed
    const expanded = body.replace(/\uE002(\d+)\uE003/g, (_, index: string) => code[Number(index)] ?? "");
    code.push(expanded.replace(/(\d+)/g, (_match, index: string) => `\\${escaped[Number(index)] ?? ""}`));
    return `${code.length - 1}`;
  };
  // A closing fence is the same character, at least as long as the opening.
  // The body starts on the opener's line, so an empty block (the closer on
  // the next line) ends there instead of swallowing the rest of the reply.
  out = out.replace(/^[ \t]*((`|~)\2{2,})([^\n]*)([\s\S]*?)(?:\n[ \t]*\1\2*[ \t]*(?=\n|$(?![\s\S]))|$(?![\s\S]))/gm, (_block, _fence: string, _char: string, info: string, body: string) => {
    if (options.dropCode || isRichFence(info)) return "\n";
    return `\n${park(body)}\n`;
  });
  out = parkInlineCode(out, park);
  // images read as their alt text, links as their label
  out = out.replace(/!\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, "$1");
  out = out.replace(/!\[([^\]]*)\]\[[^\]]*\]/g, "$1");
  out = out.replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g, "$1");
  out = out.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  // a link reference definition is not something to read
  out = out.replace(/^[ \t]{0,3}\[[^\]]+\]:[ \t]+\S+.*$/gm, "");
  // <https://example.com> autolinks read as the address
  out = out.replace(/<((?:https?|mailto):[^>\s]+)>/gi, "$1");
  // html line breaks and simple inline tags
  // (until stable, so a tag split by another, <sp<b>an>, leaves none behind;
  // capped so deeply nested hostile input cannot stall a preview)
  for (let previous = "", pass = 0; previous !== out && pass < 32; pass++) {
    previous = out;
    out = out.replace(/<br\s*\/?>/gi, " ");
    out = out.replace(/<\/?(?:b|strong|i|em|u|s|del|ins|mark|code|kbd|sub|sup|small|span|p|div)\b[^>]*>/gi, "");
  }
  // tables read as `key : value` pairs, laid out on lines or already flat
  out = linedTables(out);
  out = flattenedTables(out);
  // block markers at the start of a line: headings, quotes, list bullets,
  // task boxes and horizontal rules
  out = out.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "");
  out = out.replace(/^[ \t]{0,3}#{1,6}[ \t]*$/gm, "");
  out = out.replace(/^[ \t]*(?:>[ \t]?)+/gm, "");
  // A rule, before a list marker can eat its first dash: `- - -` is one rule, not a list of two dashes.
  out = out.replace(/^[ \t]{0,3}(?:[-*_][ \t]*){3,}$/gm, "");
  // A Setext heading's underline (`Report` over `======`, `--` under it) is no word of the line.
  out = out.replace(/^[ \t]{0,3}(?:=+|-+)[ \t]*$/gm, "");
  out = out.replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "");
  // emphasis: ***x***, **x**, __x__, *x*, _x_, ~~x~~. Underscores inside a
  // word (snake_case) are not emphasis, and a lone * (2 * 3) is not either.
  out = out.replace(/(\*{1,3})(?=\S)([\s\S]*?\S)\1/gu, "$2");
  out = out.replace(/(_{1,3})(?=\S)([\s\S]*?\S)\1(?![\p{L}\p{N}])/gu, (match, _marks: string, inner: string, offset: number, whole: string) => {
    if (/[\p{L}\p{N}]$/u.test(whole.slice(0, offset))) return match;
    return inner;
  });
  out = out.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1");
  // a reply cut off mid-stream leaves an unclosed ** or ``` behind
  out = out.replace(/\*\*+|`{3,}|~~/g, "");
  out = out.replace(/(\d+)/g, (_match, index: string) => code[Number(index)] ?? "");
  out = out.replace(/(\d+)/g, (_match, index: string) => escaped[Number(index)] ?? "");
  out = out.replace(/\uE004(\d+)\uE005/g, (_, index: string) => markers[Number(index)] ?? "");
  return out.replace(/\s+/g, " ").trim();
}

/** The label of a possible document link, up to its `/api/` address, or a
 * bracket run that opens no such link: stepping over the run keeps each
 * bracket in it from reading the same run again. */
const TITLE_LINK = /(\*\*)?\[((?:\\.|[^\\\]])+)\]\(\/api\/|\[(?:\\.|[^\\\]])*/g;
const FILE_ADDRESS = /threads\/[^/\s]+\/files\//y;
const CLIPPED_ADDRESS = /[\w%./-]*…$/y;
const ADDRESS_END = /[\s)]|$/g;

/** Each `[label](/api/threads/…/files/…)`, bold or not, whole or clipped with
 * an ellipsis, as its label. One pass: no part of the title is read again for
 * each bracket before it. */
function documentLinksAsLabels(title: string): string {
  let out = "";
  let copied = 0;
  let addressEnd = -1;
  /** Where the link whose address starts at `from` (after `/api/`) ends, or -1. */
  const linkEnd = (from: number): number => {
    CLIPPED_ADDRESS.lastIndex = from;
    if (CLIPPED_ADDRESS.test(title)) return title.length;
    FILE_ADDRESS.lastIndex = from;
    if (!FILE_ADDRESS.test(title)) return -1;
    const file = FILE_ADDRESS.lastIndex;
    // Addresses can follow one another with no end between them: one search serves them all.
    if (addressEnd < file) {
      ADDRESS_END.lastIndex = file;
      addressEnd = ADDRESS_END.exec(title)!.index;
    }
    return addressEnd > file && title[addressEnd] === ")" ? addressEnd + 1 : -1;
  };
  TITLE_LINK.lastIndex = 0;
  for (let match = TITLE_LINK.exec(title); match; match = TITLE_LINK.exec(title)) {
    const [, marks = "", label] = match;
    if (label === undefined) continue;
    let end = linkEnd(TITLE_LINK.lastIndex);
    if (end === -1) continue;
    let start = match.index;
    if (marks && title[end - 1] === ")") {
      if (title.startsWith(marks, end)) end += marks.length;
      else start += marks.length;
    }
    out += title.slice(copied, start) + label.replace(/\\(.)/g, "$1");
    copied = TITLE_LINK.lastIndex = end;
  }
  return out + title.slice(copied);
}

/** A title reads a web link as its label, and a document link too, even in
 * older titles clipped mid-address. Leave unrelated text alone: a numbered
 * title or an API path can be intentional. */
export function plainTopicTitle(title: string): string {
  return documentLinksAsLabels(webLinksAsLabels(title))
    .replace(/(?:^|\s)(?:https?:\/\/[^/\s]+)?\/api\/threads\/[^/\s]+\/files\/\S+/gi, "")
    .trim();
}
