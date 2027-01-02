import { pageHasEditor, pageInvites, type PagesPolicy } from "../../shared/published-pages.ts";
import type { PageRecord, PublishedPages } from "./published-pages.ts";
import { publicLinkOpen } from "./pages-policy.ts";

/** Who is reading: null for nobody signed in. `principalId` is the person
 * on an organization server; `computerOwner` is the owner of a one-person
 * server (its other paired sessions are not). */
export type PageViewer = { principalId?: string; computerOwner: boolean } | null;

/** Whether this reader may read this page. While the organization's switch
 * for public links is off, a page shared by link reads as "org". A page
 * shared with "People you invite" (`private`) reads for its person, its
 * editors (#1704), and the people and teams they invited (`teamsOf`: the
 * reader's teams). Pure. */
export function pageReadable(page: Pick<PageRecord, "access" | "ownerId" | "invites" | "editors"> & { botShared?: boolean; botId?: string }, viewer: PageViewer, policy?: PagesPolicy, teamsOf?: (principalId: string) => readonly string[], mayUseBot?: (principalId: string, botId: string) => boolean): boolean {
  if (page.access === "link" && publicLinkOpen(policy)) return true;
  if (!viewer) return false;
  if (page.access === "org" || page.access === "link") return true;
  if (page.ownerId === undefined) return viewer.computerOwner;
  if ((viewer.principalId ?? "").toLowerCase() === page.ownerId.toLowerCase()) return true;
  const principalId = viewer.principalId;
  if (pageHasEditor(page.editors, principalId)) return true;
  // #3128: a page shared in its bot's Library reads for whoever uses the bot
  if (page.botShared === true && principalId && page.botId && mayUseBot?.(principalId, page.botId)) return true;
  return Boolean(principalId) && pageInvites(page.invites, principalId, principalId && teamsOf ? teamsOf(principalId) : []);
}

/** Whether this reader is the page's own person (the preview). The owner of a
 * one-person server has every page there, as the page routes already say: a
 * page a bot saved names an owner this viewer carries no id for (#11742).
 * Pure. */
export function pageOwnedBy(page: Pick<PageRecord, "ownerId">, viewer: PageViewer): boolean {
  if (viewer?.computerOwner) return true;
  return pageReadable({ access: "private", ownerId: page.ownerId }, viewer);
}

/** Whether this reader may change the page (#1704): its person, or someone
 * on its editors list. Pure. */
export function pageMayEdit(page: Pick<PageRecord, "ownerId" | "editors">, viewer: PageViewer): boolean {
  if (pageOwnedBy(page, viewer)) return true;
  return pageHasEditor(page.editors, viewer?.principalId);
}

/** A viewer as a frame ticket carries it, and back. Pure. */
export function viewerKey(viewer: PageViewer): string {
  if (!viewer) return "anon";
  if (viewer.principalId) return `p:${viewer.principalId.toLowerCase()}`;
  return viewer.computerOwner ? "owner" : "member";
}
export function viewerFromKey(key: string): PageViewer {
  if (key === "owner") return { computerOwner: true };
  if (key === "member") return { computerOwner: false };
  if (key.startsWith("p:") && key.length > 2) return { principalId: key.slice(2), computerOwner: false };
  return null;
}

/** The live reading-link version a bot can share with its library members. */
export function sharedLibraryVersion(pages: PublishedPages, page: PageRecord): number | undefined {
  if (!page.botShared || !page.linkId) return undefined;
  return pages.open(pages.token(page.linkId))?.version.n;
}
