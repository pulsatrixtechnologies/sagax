// list_pages and delete_page (M-20261210-003): a bot lists and deletes the
// pages it made for the person of this conversation, whichever way they
// were made (propose_page through the page card, or a page that refreshes
// itself), never another person's and never another bot's. On a one-person
// server every page of the bot is that person's. With nobody to name, the
// list is empty and nothing is deleted.
import type { ArtifactStore } from "../artifacts/artifacts.ts";
import type { PageRecord } from "../pages/page-record-types.ts";
import { sameOwner } from "../pages/page-reach.ts";

/** What these tools read of the page registry (server/pages/published-pages.ts). */
export interface BotPageRegistry {
  list(ownerId: undefined): PageRecord[];
  remove(id: string): boolean;
  /** Settle a Page's live document before it is deleted: the text someone
   * may still be typing becomes one more version, then the sockets close.
   * The registry (PublishedPages) always answers this; the optional form is
   * only for a test double with no live document. */
  settle(id: string, by?: string): Promise<void>;
  /** One ordered deletion: settle, then remove. The registry (PublishedPages)
   * answers it; a test double without it falls back to settle + remove. */
  drop?(id: string, by?: string): Promise<boolean>;
}

/** The bot, and the person this conversation reaches: null on a one-person
 * server, undefined when nobody is known. */
export interface PageReach {
  botId: string;
  person: string | null | undefined;
}

/** This bot's page for this person. Pure. */
export function botReachesPage(page: Pick<PageRecord, "botId" | "ownerId">, reach: PageReach): boolean {
  if (page.botId !== reach.botId || reach.person === undefined) return false;
  return reach.person === null || sameOwner(page.ownerId, reach.person);
}

/** What a bot is told of one of its pages: its settings, never its document. */
function forBot(page: PageRecord, store: Pick<ArtifactStore, "get">) {
  const head = page.versions.at(-1);
  const self = page.selfRefresh ? store.get(page.id) : null;
  return {
    id: page.id,
    title: page.title ?? head?.title ?? "",
    kind: head?.kind ?? "html",
    status: page.status,
    ...(page.status === "published" ? { access: page.access } : {}),
    version: head?.n ?? null,
    pinned: page.pinned === true,
    ...(self?.source ? { source: self.source } : {}),
    ...(self?.intervalSeconds ? { interval_seconds: self.intervalSeconds } : {}),
    ...(self ? { refresh: self.refresh } : {}),
    updated_at: new Date(page.updatedAt).toISOString(),
  };
}

/** The bot's pages for this person, newest first. Pure of side effects. */
export function botPages(pages: BotPageRegistry | undefined, store: Pick<ArtifactStore, "get" | "all">, reach: PageReach) {
  const registry = (pages?.list(undefined) ?? []).filter((page) => !page.conversationOnly && botReachesPage(page, reach));
  // an artifact that could not move into the registry is still listed
  const listed = new Set(registry.map((page) => page.id));
  const left = store.all().filter((artifact) => !listed.has(artifact.id) && botReachesPage({ botId: artifact.botId, ...(artifact.ownerPrincipalId ? { ownerId: artifact.ownerPrincipalId } : {}) }, reach));
  return [
    ...registry.sort((a, b) => b.updatedAt - a.updatedAt).map((page) => forBot(page, store)),
    ...left.map((artifact) => ({ id: artifact.id, title: artifact.title, kind: "html", status: "draft", version: artifact.rev, pinned: artifact.favorite, ...(artifact.source ? { source: artifact.source } : {}), ...(artifact.intervalSeconds ? { interval_seconds: artifact.intervalSeconds } : {}), refresh: artifact.refresh, updated_at: new Date(artifact.updatedAt).toISOString() })),
  ];
}

/** Delete one of the bot's pages for this person. A page that refreshes
 * itself goes through its store (its kept data and live frame); any other
 * page through the registry. One ordered operation for every Page-backed
 * record: drop() settles the live text (its sockets close) and only then
 * removes the record, and the store's removal tells the same listeners. A
 * failed settlement does not stop the delete: the text stays on disk. */
export async function deleteBotPage(pages: BotPageRegistry | undefined, store: Pick<ArtifactStore, "get" | "remove">, reach: PageReach, id: string): Promise<boolean> {
  if (!id) return false;
  const page = pages?.list(undefined).find((entry) => entry.id === id);
  if (page) {
    if (page.conversationOnly || !botReachesPage(page, reach)) return false;
    // The page's person, as every history entry of this page records.
    // A Page of the registry goes through its own ordered delete: settle,
    // then remove, whoever the record belongs to (self-refresh too). A test
    // double without drop() falls back to settle, then remove.
    const registry = pages!;
    return (registry.drop ? registry.drop(page.id, page.ownerId) : registry.settle(page.id, page.ownerId).then(() => registry.remove(page.id)))
      .catch(() => registry.remove(page.id));
  }
  const artifact = store.get(id);
  if (!artifact || !botReachesPage({ botId: artifact.botId, ...(artifact.ownerPrincipalId ? { ownerId: artifact.ownerPrincipalId } : {}) }, reach)) return false;
  return store.remove(id, reach.botId);
}
