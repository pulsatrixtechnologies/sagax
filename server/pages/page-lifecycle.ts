import { join } from "node:path";
import type { Store } from "../store.ts";
import { redactSecretsInText } from "../redact.ts";
import { PageDataApprovals } from "./page-data-approvals.ts";
import { PageFiles } from "./page-files.ts";
import { PageLinkApprovals } from "./page-link-approvals.ts";
import { type PageSessionDeps, PageSessions } from "./page-session.ts";
import { PageStore } from "./page-store.ts";
import { dropConversationDrafts } from "./page-room.ts";
import type { PublishedPages } from "./published-pages.ts";

export function attachPageLifecycle(dataDir: string, store: Pick<Store, "onChange">, publishedPages: PublishedPages, alwaysAllow: () => boolean, live?: Omit<PageSessionDeps, "pages">) {
  // Ask first answers of page data reads: "Always allow" kept on disk per person
  // (the organization's Always allow policy, as for a bot's card: off, no
  // page card offers or keeps "Always allow")
  const pageDataApprovals = new PageDataApprovals(join(dataDir, "page-data-approvals.json"), Date.now, alwaysAllow);
  // "Always allow this site" answers of a page's link card, per person, page and origin; a revoke forgets them
  const pageLinkApprovals = new PageLinkApprovals(join(dataDir, "page-link-approvals.jsonl"));
  // #3413 lot 3: the collections a page's script keeps (sagax.store), counted
  // in the page person's share; a revoke or a delete takes them, like the state
  const pageStore = new PageStore(join(dataDir, "page-store"));
  // #3413 lot 5: the files a page's readers add, counted the same way
  const pageFiles = new PageFiles(join(dataDir, "page-files"));
  // the cleaner comes from the caller when one serves both the routes and
  // the live document, so a checkpoint stores exactly what a save stores
  const pageSessions = new PageSessions(join(dataDir, "published-pages"), { pages: publishedPages, ...(live ?? { redact: redactSecretsInText }) });
  publishedPages.bindLive(pageSessions);
  publishedPages.countKeptBytes((pageId) => pageStore.bytes(pageId) + pageFiles.bytes(pageId) + pageSessions.bytes(pageId));
  publishedPages.onRevoked((pageId) => {
    pageLinkApprovals.forgetPage(pageId);
    pageStore.forget(pageId);
    pageFiles.forget(pageId);
  });
  // a deleted page takes its link and data approvals with it
  publishedPages.onRemoved((pageId) => {
    pageLinkApprovals.forgetPage(pageId);
    pageDataApprovals.forgetPage(pageId);
    pageStore.forget(pageId);
    pageFiles.forget(pageId);
    pageSessions.forget(pageId);
  });

  store.onChange((change) => {
    // every draft is dropped in order, settled first like any other delete
    if (change.type === "threads.deleted") void dropConversationDrafts(publishedPages, change.threadIds).catch(() => { /* the drafts keep their files */ });
  });
  return { pageDataApprovals, pageLinkApprovals, pageStore, pageFiles, pageSessions };
}
