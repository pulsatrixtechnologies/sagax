// Who a published page reaches and whose page a bot may revise. Pure, out of
// server/pages/published-pages.ts so that file stays under its size pin.
import type { PageRecord } from "./page-record-types.ts";

export function sameOwner(a: string | undefined, b: string | undefined): boolean {
  return (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
}

/** Whose page a bot's proposal may revise (propose, and the passage a bot
 * changes in place, #4099): a page of this conversation, one of this bot's
 * pages for the same person, or (#3128) one this bot shares in its Library.
 * Never another bot's page, never another person's. */
export function botMayRevisePage(
  page: { botId: string; threadId?: string; ownerId?: string; botShared?: boolean; conversationOnly?: true },
  by: { botId: string; threadId: string; ownerId?: string },
): boolean {
  if (page.threadId === by.threadId) return true;
  if (page.conversationOnly) return false;
  if (page.botShared === true && page.botId === by.botId) return true;
  return page.botId === by.botId && sameOwner(page.ownerId, by.ownerId);
}

/** A page private to its person: shared with nobody (no invite, no editor,
 * not in a bot's Library for others). Pure. */
export function pagePrivateToPerson(page: Pick<PageRecord, "access" | "invites" | "editors" | "botShared">): boolean {
  if (page.access !== "private" || page.botShared === true) return false;
  const invited = (page.invites?.people.length ?? 0) + (page.invites?.teams.length ?? 0);
  return invited === 0 && !(page.editors?.length);
}

/** Someone other than its person may read the page now. Pure. */
export function pageSharedWithOthers(page: Pick<PageRecord, "status" | "access" | "invites" | "editors" | "botShared">): boolean {
  return page.status === "published" && !pagePrivateToPerson(page);
}
