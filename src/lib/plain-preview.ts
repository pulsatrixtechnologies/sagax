import { t } from "@/lib/i18n";
import { richFenceKind } from "@/lib/rich-blocks";
import { stripChatSpecialTokens } from "../../shared/chat-special-tokens";
import { markdownToPlainText, typedTextAsShown, webLinksAsLabels, type AttachmentLabels } from "../../shared/plain-text";
import { drawnWords, type DrawnLine } from "../../shared/peer-line";
import { citationPreviewText } from "@/lib/citations";

/**
 * One line of plain text for a list preview (the sidebar's bot and room
 * rows): what a person would read in the message, without the Markdown that
 * draws it. `**bold**` reads as bold, `[name](url)` as name, a code fence as
 * its code, a heading or list item as its words and a table row as
 * `key : value` (shared/plain-text.ts, the same reading every notification
 * surface uses).
 *
 * This is a reading aid, not a Markdown parser. It never needs to be exact,
 * only to never show syntax a person did not type to be read.
 */
export function plainPreviewText(raw: string): string {
  // a reply stored before the server dropped a leaked chat-template token
  // (`<|eos|>`) never reads as that token
  const text = stripChatSpecialTokens(raw);
  const out = markdownToPlainText(text, {
    isRichFence,
    attachmentLabels: attachmentLabels(),
  });
  // a reply that is nothing but a rich view (a ```widget, chart, table...)
  // has no sentence to preview: name the view rather than show its source
  return out || (hasRichFence(text) ? t("sidebar.preview.richBlock") : out);
}

function attachmentLabels(): AttachmentLabels {
  return { image: t("preview.attachment.image"), gif: t("preview.attachment.gif"), file: t("preview.attachment.file") };
}

/** The pinned banner's line, in a bot's chat and in a room: a person's words
 * as their bubble shows them (drawnWords), any other line as it is stored. */
export function pinnedLineText(line: DrawnLine): string {
  const { markdown, body } = drawnWords(line);
  const words = citationPreviewText(body);
  return (markdown ? words : typedTextAsShown(words, attachmentLabels())).replace(/\s+/g, " ").trim();
}

/** A whole message quoted into the composer: a person's links as their words,
 * which is also what the quote is found by in its bubble. */
export function quotedLineText(line: DrawnLine): string {
  const text = line.text ?? "";
  return (drawnWords(line).markdown ? text : webLinksAsLabels(text)).trim();
}

const RICH_PREVIEW_LANGS = new Set(["mermaid"]);

function isRichFence(info: string): boolean {
  const lang = info.trim().split(/\s+/)[0] ?? "";
  return richFenceKind(lang) !== null || RICH_PREVIEW_LANGS.has(lang.toLowerCase());
}

function hasRichFence(text: string): boolean {
  for (const match of text.matchAll(/^[ \t]*(?:`{3,}|~{3,})([^\n]*)/gm)) if (isRichFence(match[1] ?? "")) return true;
  return false;
}
