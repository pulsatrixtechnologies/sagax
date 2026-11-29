import { isMentionBoundary } from "../../../shared/mention-boundary";

/** The active @mention query at the caret: the text between an `@` that
 * starts a word and the caret. null = no mention being typed. */
export function mentionQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const upto = text.slice(0, caret);
  const at = upto.lastIndexOf("@");
  if (at === -1) return null;
  // the boundary the tag is read on once sent (shared/mention-boundary.ts):
  // a space or an opening mark, never the middle of a word (user@host)
  if (!isMentionBoundary(upto, at)) return null;
  const query = upto.slice(at + 1);
  if (query.length > 24 || query.includes("@") || query.includes("\n")) return null;
  return { start: at, query };
}
