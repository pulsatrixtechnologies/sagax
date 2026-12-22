import { withoutRecordLinks } from "../../shared/record-cards";

/** What a reply's own Markdown download needs from the row that offers it. */
export interface ReplyMarkdownDownload {
  /** The reply's stored text, exactly as the chat holds it. */
  text?: string;
  /** The stored text of a reply that links a record. */
  recordText?: string;
  /** The reply's words with leaked system lines removed, as the bubble reads them. */
  visibleText?: string;
  /** A delivery's words while its attachment is still hidden. */
  hiddenAttachmentText?: boolean;
}

/** A reply as one Markdown file (#9849): the same words the bubble shows,
 * code blocks and tables as they are written, nothing from another exchange.
 * The person's own line and a delivery's hidden words have nothing to save. */
export function replyMarkdownDownload(message: ReplyMarkdownDownload): string {
  if (message.hiddenAttachmentText) return "";
  const raw = message.recordText ? withoutRecordLinks(message.recordText) : message.text;
  const stored = typeof raw === "string" ? raw : "";
  const shown = typeof message.visibleText === "string" ? message.visibleText : stored;
  const text = stored === shown ? stored : shown;
  return text.trim() ? `${text.trim()}\n` : "";
}

/** The file's name: the day it was saved, so two replies of one day differ. */
export function replyMarkdownFileName(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `reply-${year}-${month}-${day}.md`;
}