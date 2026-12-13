/** One /api/search hit, resolved to the bot or room that owns it. */
export interface SearchHit {
  botId?: string;
  groupId?: string;
  name: string;
  threadId: string;
  task?: string;
  messageId: string;
  role: string;
  kind: string;
  from?: string;
  at: number;
  snippet: string;
  matchStart: number;
  matchLength: number;
  onActivePath: boolean;
}

/** The server scopes threads to the viewer. Discard stale results if their
 * owner has disappeared from the viewer's roster since the request. */
export function visibleSearchHits(
  hits: readonly SearchHit[],
  { bots, groups }: { bots: readonly { id: string; hidden?: boolean }[]; groups: readonly { id: string }[] },
): SearchHit[] {
  return hits.filter(hit => hit.botId
    ? !hit.groupId && bots.some(bot => bot.id === hit.botId && !bot.hidden)
    : groups.some(group => group.id === hit.groupId));
}
