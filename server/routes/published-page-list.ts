import type { PublishedPageSummary } from "../../shared/published-pages.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { PageRecord } from "../pages/page-record-types.ts";
import { discoverablePageGrant, pageShareEvent } from "../pages/page-reach.ts";
import type { PublishedPageRouteDeps } from "./published-page-types.ts";

type ListDeps = Pick<PublishedPageRouteDeps, "pages" | "owner" | "reader" | "ownerActive" | "mayUseBot" | "mayRemoveShared" | "teamsOf" | "personName">;

export function publishedPageList(deps: ListDeps, auth: RequestAuth, includeShared: boolean, summary: (page: PageRecord) => PublishedPageSummary): PublishedPageSummary[] {
  const owner = deps.owner(auth);
  // a page that refreshes itself is listed once, by the catalogue
  // (page-catalog.ts) and by the older clients' artifact list
  const owned = deps.pages.list(owner)
    .filter((page) => !page.selfRefresh && (!page.conversationOnly || deps.ownerActive?.(page) !== false))
    .map(summary);
  const viewer = deps.reader?.(auth)?.principalId;
  if (!viewer || !owner) return owned;

  const botAccess = new Map<string, boolean>();
  const mayUseBot = (principalId: string, botId: string) => {
    if (!botAccess.has(botId)) botAccess.set(botId, deps.mayUseBot?.(principalId, botId) === true);
    return botAccess.get(botId) === true;
  };
  const teams = includeShared ? deps.teamsOf?.(viewer) ?? [] : [];
  const grants = new Map<string, NonNullable<ReturnType<typeof discoverablePageGrant>>>();
  const shared = deps.pages.sharedFor(viewer, (page) => {
    if (deps.ownerActive?.(page) === false) return false;
    const grant = includeShared
      ? discoverablePageGrant(page, viewer, { teamsOf: () => teams, mayUseBot })
      : page.botShared === true && mayUseBot(viewer, page.botId) ? "bot-share" : undefined;
    if (!grant) return false;
    grants.set(page.id, grant);
    return true;
  });
  return [...owned, ...shared.map((page) => {
    const { dataRefresh: _refresh, invites: _invites, editors: _editors, pendingReaderComments: _pending,
      comments: _comments, versions, ...readerSummary } = summary(page);
    const event = pageShareEvent(page, grants.get(page.id)!, viewer, teams);
    const sharer = event?.by ?? page.ownerId;
    const name = (sharer && deps.personName?.(sharer)) || (page.ownerId && deps.personName?.(page.ownerId)) || "?";
    return {
      ...readerSummary,
      canRemove: page.botShared === true && mayUseBot(viewer, page.botId) && deps.mayRemoveShared?.(auth, page) === true,
      sharedBy: name,
      sharedAt: event?.at ?? page.createdAt,
      versions: versions.filter((version) => version.n === page.currentVersion),
    };
  })];
}
