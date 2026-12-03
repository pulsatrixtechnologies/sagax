// How much one chat send may carry, in bytes, in one request (#5954).
//
// A send is one JSON POST: the words, the page or data context, and any text
// a paste or a pathless drop folded into the words. The server reads that body
// whole (server/harness/http.ts `readBody`) and refuses it past the ceiling
// below; the app used to fold a 35,000-line paste into the words anyway, so the
// request came back refused and the draft came back with it, unexplained.
//
// Both sides read these numbers from here, so the app never offers a message
// the send route has already decided it cannot take.

/** The largest request body a send route reads (bytes). */
export const SEND_BODY_MAX_BYTES = 1_000_000;

/** What one inline text may take of that body: a pasted wall of text, or a
 * dropped text file with no disk path. Half the send ceiling, in whole KiB
 * (488 KiB), because JSON escapes each newline and quote, so an escaped wall of
 * short lines weighs about twice the text, and because the same body still
 * carries the words typed with it. A text past this is stored as an attachment
 * instead, the way a picked file is, so the bot still opens all of it. */
export const INLINE_TEXT_MAX_BYTES = Math.floor(SEND_BODY_MAX_BYTES / 2 / 1024) * 1024;

/** UTF-8 bytes: `String#length` counts UTF-16 units and reads a third under on
 * accented text, half under on CJK. */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The bytes this text adds to a JSON request body once escaped. `JSON.stringify`
 * escapes exactly as the request does, so this is what to weigh against a
 * ceiling: a wall of 35,000 lines grows by one byte per line, and quotes and
 * backslashes grow too. */
export function jsonTextBytes(text: string): number {
  return utf8Bytes(JSON.stringify(text));
}

/** Whether this much text can ride inside one send's body. */
export function inlineTextFits(text: string): boolean {
  return jsonTextBytes(text) <= INLINE_TEXT_MAX_BYTES;
}
