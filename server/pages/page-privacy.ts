// Who else may read a page (server/pages/published-pages.ts). Kept apart so
// the page store stays under its size pin.
import type { PageRecord } from "./published-pages.ts";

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
