import { githubAuthorizedFetch } from "../github/github-connect.ts";
import { PageSyncJob } from "./page-sync-job.ts";
import { join } from "node:path";
import type { Store } from "../store.ts";
import { redactSecretsInText } from "../redact.ts";
import { createResearchStore } from "../research/store.ts";
import { PageBoards } from "./page-board.ts";
import { PageDataApprovals } from "./page-data-approvals.ts";
import { PageFiles } from "./page-files.ts";
import type { PageLive } from "./page-live.ts";
import { PageLinkApprovals } from "./page-link-approvals.ts";
import { PageSessions } from "./page-session.ts";
import { PageStore } from "./page-store.ts";
import type { PageRecord, PublishedPages } from "./published-pages.ts";

export function attachPageLifecycle(dataDir: string, store: Pick<Store, "onChange">, publishedPages: PublishedPages, alwaysAllow: () => boolean, live?: PageLive, github?: {
  freshPersonGithub(person: string): Promise<{ token: string } | undefined>;
  localPrincipalId(): string;
  /** GitHub still accepts this person's saved account. */
  githubAccepted(person: string): Promise<boolean>;
  /** GitHub answered 401 to this token: the account must be connected again. */
  githubRefused(person: string, token: string): void;
  pageOwnerActive(page: PageRecord): boolean;
}) {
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
  const pageSessions = new PageSessions(join(dataDir, "published-pages"), { pages: publishedPages, redact: redactSecretsInText });
  const pageBoards = new PageBoards(join(dataDir, "published-pages"), publishedPages, live);
  if (live) publishedPages.onEditorsChanged((page) => live.refreshEditors(page));
  // a revoke and a delete settle the live document first, a removed editor
  // leaves it, and "keep updated" waits while people write (published-pages.ts)
  publishedPages.bindLive(pageSessions);
  publishedPages.countKeptBytes((pageId) => pageStore.bytes(pageId) + pageFiles.bytes(pageId) + pageSessions.bytes(pageId) + pageBoards.bytes(pageId));
  publishedPages.onRevoked((pageId) => {
    live?.close(pageId);
    pageLinkApprovals.forgetPage(pageId);
    pageStore.forget(pageId);
    pageFiles.forget(pageId);
  });
  // a deleted page takes its link and data approvals with it
  publishedPages.onRemoved((pageId) => {
    live?.close(pageId);
    pageLinkApprovals.forgetPage(pageId);
    pageDataApprovals.forgetPage(pageId);
    pageStore.forget(pageId);
    pageFiles.forget(pageId);
    pageSessions.forget(pageId);
  });

  store.onChange((change) => {
    if (change.type !== "threads.deleted") return;
    publishedPages.removeConversationDrafts(change.threadIds);
    // a research that stayed in a deleted (confidential) conversation goes
    // with it, as its report page just did: its question and its sources
    try {
      createResearchStore(dataDir).removeConversationRuns(change.threadIds);
    } catch (error) {
      console.warn(`[research] the runs of a deleted conversation could not be removed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  const pageSync = new PageSyncJob({
    dir: dataDir, pages: publishedPages, store: pageStore, active: github?.pageOwnerActive,
    busy: (id) => pageSessions.holds(id),
    ...(github ? { connected: () => github.githubAccepted(github.localPrincipalId()) } : {}),
    connect: async (person) => {
      if (!github) return undefined;
      const principal = publishedPages.organizationServer() ? person : github.localPrincipalId();
      const connection = await github.freshPersonGithub(principal);
      if (!connection?.token) return undefined;
      const request = githubAuthorizedFetch(connection.token);
      if (publishedPages.organizationServer()) return request;
      // Said at once, so the screen and connect_github both offer a new sign-in.
      return async (url, init) => {
        const response = await request(url, init);
        if (response.status === 401) github.githubRefused(principal, connection.token);
        return response;
      };
    },
  });
  return { pageDataApprovals, pageLinkApprovals, pageStore, pageFiles, pageSessions, pageBoards, pageSync };
}
