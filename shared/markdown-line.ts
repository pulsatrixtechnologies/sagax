// A conversation's lines in a Markdown export: the app's
// (src/lib/export-transcript.ts) and the server's (GET /api/threads/:id/export).
import { isOutsideLine } from "./outside-line.ts";

/** A name or a title is plain text, not Markdown or HTML of its own. */
export function markdownLabel(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/[\\`*_[\]<>]/g, "\\$&");
}

/** A line's words. Outside words are quoted line by line: whatever they
 * hold, they open no heading and no other writer's line in the file. */
export function markdownWords(line: object, text: string): string {
  return isOutsideLine(line) ? text.split(/\r\n|[\r\n\u0085\u2028\u2029]/).map((row) => `> ${row}`).join("\n") : text;
}
