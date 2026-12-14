// The one cap of pages (D-20261210-034, "Un seul plafond"): every page
// counts, one that refreshes itself (page-source-store.ts) included, in the
// server's, the person's and the bot's count and in the bytes. One rule for
// every way a page is made: a bot's proposal, a person's edit, a page a bot
// makes with a source. A store moved in above the cap
// (page-source-migration.ts) keeps every page: only what is new is refused,
// a new page by the counts, a new version by the bytes. Pure.
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import { sameOwner } from "./page-reach.ts";
import type { PageRecord } from "./page-record-types.ts";

export interface PageRoomRefusal {
  ok: false;
  status: 409;
  code: string;
  error: string;
}

/** Null when there is room for `bytes` more: a new version of `page`, or a
 * new page of `ownerId` by `botId`. */
export function pageRoom(pages: readonly PageRecord[], input: { page?: PageRecord | undefined; ownerId?: string | undefined; botId: string; bytes: number }, keptBytes: (pageId: string) => number): PageRoomRefusal | null {
  const refuse = (code: string, error: string): PageRoomRefusal => ({ ok: false, status: 409, code, error });
  const sizeOf = (entry: PageRecord) => entry.versions.reduce((inner, version) => inner + version.bytes, 0) + keptBytes(entry.id);
  const total = pages.reduce((sum, entry) => sum + sizeOf(entry), 0);
  if (total + input.bytes > PAGE_LIMITS.totalBytes) return refuse("server_full", "Published pages are full on this server; the person must delete some first.");
  // The person's own share, for a new page and for a new version alike
  // (a new version counts against the page's person).
  const person = input.page ? input.page.ownerId : input.ownerId;
  const theirs = pages.filter((entry) => sameOwner(entry.ownerId, person)).reduce((sum, entry) => sum + sizeOf(entry), 0);
  if (theirs + input.bytes > PAGE_LIMITS.bytesPerOwner) return refuse("owner_full", "This person's pages are full; they must delete some first.");
  if (input.page) return null;
  if (pages.length >= PAGE_LIMITS.pages) return refuse("too_many", `This server keeps at most ${PAGE_LIMITS.pages} pages; the person must delete one first.`);
  if (pages.filter((entry) => sameOwner(entry.ownerId, input.ownerId)).length >= PAGE_LIMITS.pagesPerOwner) {
    return refuse("too_many_owner", `This person has ${PAGE_LIMITS.pagesPerOwner} pages; they must delete one first.`);
  }
  if (pages.filter((entry) => entry.botId === input.botId).length >= PAGE_LIMITS.pagesPerBot) {
    return refuse("too_many_bot", `This bot already proposed ${PAGE_LIMITS.pagesPerBot} pages; the person must delete one first.`);
  }
  return null;
}

/** Conversation cleanup (#3413: drafts of deleted threads go), one by one
 * through the registry's drop(): settled first, like any other deletion. */
export async function dropConversationDrafts(pages: { list(ownerId: undefined): PageRecord[]; drop(id: string, by?: string): Promise<boolean> }, threadIds: readonly string[]): Promise<number> {
  const deleted = new Set(threadIds);
  let removed = 0;
  for (const page of pages.list(undefined).filter((entry) => entry.conversationOnly && deleted.has(entry.threadId))) {
    if (await pages.drop(page.id)) removed += 1;
  }
  return removed;
}

/** Every Page of one bot goes through drop() in this order, each settled
 * before it is removed (the bot's removal takes its pages with it). */
export async function dropBot(pages: { list(ownerId: undefined): PageRecord[]; drop(id: string, by?: string): Promise<boolean> }, botId: string, by?: string): Promise<number> {
  let removed = 0;
  for (const page of pages.list(undefined).filter((entry) => entry.botId === botId)) {
    if (await pages.drop(page.id, by)) removed += 1;
  }
  return removed;
}

/** Every byte one person's pages keep: versions, store and files. */
export function ownerBytes(pages: { list(ownerId: undefined): PageRecord[] }, keptBytes: (pageId: string) => number, ownerId: string | undefined): number {
  return pages.list(undefined)
    .filter((page) => sameOwner(page.ownerId, ownerId))
    .reduce((sum, page) => sum + page.versions.reduce((inner, version) => inner + version.bytes, 0) + keptBytes(page.id), 0);
}

/** One ordered deletion of the registry: settle, then remove. The registry
 * (PublishedPages) answers drop() itself; anything else gets the two steps
 * in this order, so every caller of every store runs the same operation
 * (review of #7910, finding 6). */
export function orderedDelete(registry: {
  get(id: string): PageRecord | null;
  remove(id: string): boolean;
  /** One ordered deletion: settle, then remove (PublishedPages.drop). */
  drop?(id: string, by?: string): Promise<boolean>;
  /** Settle a Page's live document (PublishedPages.settle). */
  settle?(id: string, by?: string): Promise<void>;
}, id: string, owner?: string): Promise<boolean> {
  if (registry.drop) return registry.drop(id, owner ?? registry.get(id)?.ownerId);
  const page = registry.get(id);
  const by = owner ?? page?.ownerId;
  const settled = registry.settle ? registry.settle(id, by) : Promise.resolve();
  return settled.then(() => registry.remove(id));
}

