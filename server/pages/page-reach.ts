// Who a published page reaches and whose page a bot may revise. Pure, out of
// server/pages/published-pages.ts so that file stays under its size pin.
import { pageHasEditor, pageInvites, type PageInvites } from "../../shared/published-pages.ts";
import { publishedReadingVersion } from "./page-slug.ts";
import type { PageRecord } from "./page-record-types.ts";

export function sameOwner(a: string | undefined, b: string | undefined): boolean {
  return (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
}

/** The version a published page's keepUpdated makes the current one: the
 * page is published, set to stay current, and the write is a bot's (not the
 * person's own edit). Pure. */
export function replacePublishedVersion(page: Pick<PageRecord, "keepUpdated" | "status" | "currentVersion"> | undefined, author: "person" | undefined): boolean {
  return Boolean(page && author !== "person" && page.keepUpdated === true && page.status === "published" && page.currentVersion !== null);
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

type NamedPageGrant = "invite" | "editors" | "bot-share";
type PageShareAccess = {
  teamsOf?: ((principalId: string) => readonly string[]) | undefined;
  mayUseBot?: ((principalId: string, botId: string) => boolean) | undefined;
};

export function namedPageGrant(
  page: Pick<PageRecord, "invites" | "editors"> & { botShared?: boolean; botId?: string },
  principalId: string,
  access: PageShareAccess,
): NamedPageGrant | undefined {
  if (pageHasEditor(page.editors, principalId)) return "editors";
  if (page.invites && pageInvites(page.invites, principalId, access.teamsOf?.(principalId) ?? [])) return "invite";
  if (page.botShared === true && page.botId && access.mayUseBot?.(principalId, page.botId)) return "bot-share";
}

/** Discovery requires an audience, even when anyone holding the link may read. */
export function discoverablePageGrant(page: PageRecord, principalId: string, access: PageShareAccess): NamedPageGrant | "access" | undefined {
  if (!page.ownerId || page.conversationOnly) return undefined;
  return page.access === "org" ? "access" : namedPageGrant(page, principalId, access);
}

export function pageShareEvent(page: PageRecord, grant: NamedPageGrant | "access", principalId: string, teams: readonly string[]) {
  const revoked = page.history.findLastIndex((entry) => entry.action === "revoke");
  const publication = page.history.find((entry, index) => index > revoked && entry.action === "publish");
  const invitedTeams = { people: [], teams: page.invites?.teams ?? [] };
  const activeTeams = teams.filter((id) => pageInvites(invitedTeams, principalId, [id]));
  const shared = page.history.findLast((entry) => {
    if (entry.action !== grant) return false;
    if (entry.addedInvites) {
      const stillInvited = pageInvites(page.invites, principalId) && pageInvites(entry.addedInvites, principalId);
      return stillInvited || pageInvites({ people: [], teams: entry.addedInvites.teams }, principalId, activeTeams);
    }
    return !entry.addedEditors || pageHasEditor(entry.addedEditors, principalId);
  });
  return shared && (!publication || shared.at >= publication.at) ? shared : publication;
}

/** The live published pages another person shared through the caller's audience. */
export function sharedPagesFor(pages: PageRecord[], principalId: string, now: number, mayRead: (page: PageRecord) => boolean): PageRecord[] {
  return pages
    .filter((page) => !sameOwner(page.ownerId, principalId) && publishedReadingVersion(page, now) && mayRead(page))
    .map((page) => structuredClone(page))
    .sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true) || b.updatedAt - a.updatedAt);
}

export function addedPageInvites(before: PageInvites, invites: PageInvites): PageInvites {
  return {
    people: invites.people.filter((id) => !pageInvites(before, id)),
    teams: invites.teams.filter((id) => !pageInvites({ people: [], teams: before.teams }, id, [id])),
  };
}
