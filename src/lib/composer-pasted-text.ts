import { INLINE_TEXT_MAX_BYTES, inlineTextFits } from "../../shared/send-body-limit.ts";

/** A paste this big no longer fits inside one send's body: keep it as a file
 * the bot opens, the way a picked file is kept (shared/send-body-limit.ts,
 * #5954: a 35,000-line paste folded into the words came back refused). */
export function pastedTextNeedsFile(text: string): boolean {
  return !inlineTextFits(text);
}

/** The name a pasted wall of text keeps when it becomes a file attachment. */
export const PASTED_TEXT_NAME = "pasted text.txt";

/** A pasted wall of text as the file the upload path expects, so the same
 * chunked upload, progress, retry and cancellation it already has cover a
 * paste too. The bot reads the stored file whole. */
export function pastedTextFile(text: string): File {
  return new File([text], PASTED_TEXT_NAME, { type: "text/plain" });
}

/** Move a pasted attachment into the editable composer draft without
 * running the text back through the paste threshold. */
export function appendPastedText(text: string, pasted: string): string {
  if (!text) return pasted;
  return `${text}${text.endsWith("\n") ? "" : "\n\n"}${pasted}`;
}

/** What one dropped text file may carry inside the words: the same share of
 * the send body a paste gets (shared/send-body-limit.ts). Past it the file
 * uploads, and the message names its path. */
export const INLINE_DROP_LIMIT = INLINE_TEXT_MAX_BYTES;
