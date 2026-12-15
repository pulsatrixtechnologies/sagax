// Keep mention recognition identical in the renderer and server routing.
// Deliberately allow only opening punctuation/Markdown markers here: `/@bot`
// remains a URL path, while `(@bot)`, `【@bot】`, and `**@bot**` are tags.
const OPENING_MENTION_BOUNDARY = /[(*_~[{<'"\u2018\u201c\u3008\u300a\u300c\u300e\u3010\uff08]/u;

/** Return whether an at-sign starts a standalone mention at this offset. */
export function isMentionBoundary(text: string, at: number): boolean {
  if (at === 0) return true;
  const before = text[at - 1];
  return /\s/u.test(before) || OPENING_MENTION_BOUNDARY.test(before);
}

/** A matched name must not be the prefix of a longer Unicode word. */
export function isMentionNameContinuation(value: string | undefined): boolean {
  return value !== undefined && /^[\p{L}\p{N}\p{M}_]/u.test(value);
}

/** The tags that address every member of a room, lowercased: @everyone, and
 * @all as its equivalent (Refs #5722). A tag matches only as a whole word
 * (the boundary and continuation rules above), so an address such as
 * a@all.com is not one. Read it only through everyoneTagAt below. */
const EVERYONE_TAGS = ["everyone", "all"] as const;

/** The end offset of the @everyone / @all tag starting at `at`, or undefined
 * when no tag starts there (an unknown word, a longer word it is a prefix of,
 * or an at-sign that does not open a mention, such as an email local part). */
export function everyoneTagAt(text: string, at: number): number | undefined {
  if (!isMentionBoundary(text, at)) return undefined;
  for (const tag of EVERYONE_TAGS) {
    if (text.slice(at + 1, at + 1 + tag.length).toLowerCase() !== tag) continue;
    if (isMentionNameContinuation(text.slice(at + 1 + tag.length))) continue;
    return at + 1 + tag.length;
  }
  return undefined;
}
