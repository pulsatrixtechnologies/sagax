import { outsideWriter } from "../../shared/outside-line";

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
  /** a linked group's line: `from` opens with where it comes from */
  outside?: true;
  at: number;
  snippet: string;
  matchStart: number;
  matchLength: number;
  onActivePath: boolean;
}

/** What a result is named by where no writer stands beside it: its
 * conversation, behind the writer of a linked group's line. */
export function hitPlace(hit: SearchHit): string {
  return hit.outside ? `${outsideWriter(hit.from)} \u00b7 ${hit.name}` : hit.name;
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

/** One answer of /api/search. `older` is the `before` to send to go on into
 * older messages; absent once the search reached the first message. */
export interface SearchPage {
  hits?: SearchHit[];
  older?: number;
}

const hitKey = (hit: SearchHit) => `${hit.threadId}:${hit.messageId}`;

/** The rows shown, followed by an older page's rows that are not among them
 * (the page starts at `before`, so it repeats the row it started from), and
 * where the next page starts. A whole page of rows already shown, all at
 * `before`, steps one instant back rather than asking for it again. */
export function appendOlderHits(
  shown: readonly SearchHit[],
  page: SearchPage,
  before: number,
): { hits: SearchHit[]; older: number | undefined } {
  const known = new Set(shown.map(hitKey));
  const fresh = (page.hits ?? []).filter((hit) => !known.has(hitKey(hit)));
  const stuck = fresh.length === 0 && page.older !== undefined && page.older >= before;
  return { hits: [...shown, ...fresh], older: stuck ? before - 1 : page.older };
}
