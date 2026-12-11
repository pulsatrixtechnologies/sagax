// Who hears a page.changed frame (shared/page-changed.ts, D-20261210-026):
// judged per stream, live and on replay, against the page as it is now, with
// the page's own reading rules. Never an admin short-circuit: an admin who
// may not read a page hears nothing of it.
//   - its person and its editors: every version (a proposal included) and
//     their own data;
//   - anyone the page is shared with (the organization, invited people and
//     teams, the bot's Library): a published version only, while it is
//     published, unexpired and its person still active. A page shared by
//     link alone names nobody: only the person and their editors hear it.
//   - a stream with no reader (a service, a signed-out client): nothing.
import type { PagesPolicy } from "../../shared/published-pages.ts";
import { PAGE_CHANGED_FRAME } from "../../shared/page-changed.ts";
import { pageMayEdit, pageOwnedBy, pageReadable, type PageViewer } from "./published-page-access.ts";
import { discoverablePageGrant } from "./page-reach.ts";
import { publishedReadingVersion } from "./page-slug.ts";
import type { PageRecord } from "./page-record-types.ts";

export interface PageChangedAudienceDeps {
  pages: { get(id: string): PageRecord | null; policy(): PagesPolicy };
  teamsOf?: (principalId: string) => readonly string[];
  mayUseBot?: (principalId: string, botId: string) => boolean;
  ownerActive?: (page: PageRecord) => boolean;
  now?: () => number;
}

/** Whether one stream's reader hears this frame. Any other kind passes. */
export function pageChangedFrameAllowed(payload: { kind?: unknown; pageId?: unknown; change?: unknown; published?: unknown; audience?: unknown }, reader: PageViewer | undefined, deps: PageChangedAudienceDeps): boolean {
  if (payload.kind !== PAGE_CHANGED_FRAME) return true;
  if (!reader || typeof payload.pageId !== "string") return false;
  const page = deps.pages.get(payload.pageId);
  if (!page) return false;
  if (payload.change === "data") {
    // the person whose data was read again, and only on their own page
    if (!pageOwnedBy(page, reader)) return false;
    const audience = typeof payload.audience === "string" ? payload.audience.toLowerCase() : "";
    return !audience || !page.ownerId || audience === (reader.principalId ?? "").toLowerCase();
  }
  if (payload.change !== "version") return false;
  if (pageMayEdit(page, reader)) return true;
  if (payload.published !== true || page.conversationOnly || deps.ownerActive?.(page) === false) return false;
  if (!publishedReadingVersion(page, deps.now?.() ?? Date.now())) return false;
  const principalId = reader.principalId;
  if (!principalId || !discoverablePageGrant(page, principalId, { teamsOf: deps.teamsOf, mayUseBot: deps.mayUseBot })) return false;
  return pageReadable(page, reader, deps.pages.policy(), deps.teamsOf, deps.mayUseBot);
}
