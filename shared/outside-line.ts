// A line somebody outside wrote into a conversation: a message of a linked
// Telegram group (server/reach-me/telegram-groups.ts). It is stored as a user
// line because someone said it, but it is never a person's own line: not the
// request of a turn, not an answer, not their words to remember, not a source
// of files. Every reader that looks for what a person wrote skips it.
export function isOutsideLine(line: object): boolean {
  return (line as { via?: unknown }).via === "telegram";
}

/** Outside words as they are stored: an attachment tag in them names no file. */
export function outsideText(text: string): string {
  return text.replace(/<(?=\s*\/?\s*attached-)/gi, "‹");
}
