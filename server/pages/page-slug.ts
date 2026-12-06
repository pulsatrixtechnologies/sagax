// The page's readable address (#6380): the slug a person chooses for a
// published page, and the addresses that open it. Kept out of the page's
// store (server/pages/published-pages.ts) so both stay under their size
// pins. A slug names no secret: it only ever opens a page whose link is
// live, and every check the token address runs still runs (published, not
// expired; the reader's access is server/routes/published-pages.ts).
//
// The token address is `<linkId>.<mac>`: a random 128-bit id and an
// HMAC-SHA256 under a key that never leaves the server. The slug address is
// `/pages/view/<slug>` while the page has one; the token link stays as the
// fallback (published-pages.ts `path`, and `tokenPath` in the summary).
import { PAGE_LIMITS, PAGE_VIEW_PREFIX } from "../../shared/published-pages.ts";
import { parsePageSlug, slugFromTitle } from "../../shared/page-slug.ts";
import type { PageError, PageRecord, PageVersionRecord } from "./published-pages.ts";
import type { PageVersionSummary } from "../../shared/published-pages.ts";

/** The store's view of itself, for openAddress and setPageSlug (#6380). */
export function addressViewOf(store: { addressStore(): PageAddressStore }): PageAddressStore {
  return store.addressStore();
}

export interface PageAddressStore {
  /** The stored pages, read again only when the index file changed. */
  records(): PageRecord[];
  /** The link id a token carries, or null: bad signature. */
  verifyToken(token: string): string | null;
  /** The clock the store reads (for the expiry check). */
  clock(): number;
  /** Save a changed copy of every page (the slug's write). */
  saveAll(pages: PageRecord[]): void;
  /** Refuse with a status, a code and a message, as the store does. */
  refuse(status: 400 | 404 | 409, code: string, error: string): PageError;
}

/** The live page and its current version, or null: revoked, never
 * published, or past its expiry. */
function opened(page: PageRecord, clock: number): { page: PageRecord; version: PageVersionRecord } | null {
  if (page.status !== "published" || page.currentVersion === null || !page.linkId) return null;
  if (page.expiresAt !== null && page.expiresAt <= clock) return null;
  const version = page.versions.find((entry) => entry.n === page.currentVersion);
  return version ? { page: structuredClone(page), version: { ...version } } : null;
}

/** The `slug` field of a PATCH body (#6380): checked, or absent. Pure. */
export function parseSlugField(body: Record<string, unknown> | null): { ok: true; value?: string | null } | { ok: false; error: string } {
  if (!body || !("slug" in body)) return { ok: true, value: undefined };
  const parsed = parsePageSlug(body.slug);
  return parsed.ok ? { ok: true, value: parsed.value } : { ok: false, error: parsed.error };
}

/** The PATCH route's slug handling (#6380), as one call: the check first (a
 * refusal changes nothing), then the write; the answer is the saved record
 * or the refusal. `page` is the stored page, `result` what the PATCH chain
 * has already saved. Pure over the store. */
export function patchSlug(body: Record<string, unknown> | null, pages: { addressStore(): PageAddressStore }, id: string, by: string | undefined, result: PageRecord | PageError): PageRecord | PageError {
  const checked = parseSlugField(body);
  if (!checked.ok) return { ok: false, status: 400, code: "bad_slug", error: checked.error };
  if ("ok" in result || checked.value === undefined) return result;
  return setPageSlug(pages.addressStore(), id, checked.value, by);
}

/** The page a reading address opens for a reader's request, or null
 * (#6380: token or slug). The routes' options shape. */
export function openReading(options: { pages: { open(token: string): { page: PageRecord; version: PageVersionRecord } | null; token(linkId: string): string } | null }, address: string): { opened: { page: PageRecord; version: PageVersionRecord } | null; token: string; back: string } {
  const opened = address && options.pages ? options.pages.open(address) : null;
  const token = opened && options.pages ? options.pages.token(opened.page.linkId!) : "";
  // a comment form posts back to the address the page reads on (#6380)
  const back = opened?.page.slug ? `${PAGE_VIEW_PREFIX}${opened.page.slug}` : `${PAGE_VIEW_PREFIX}${address}`;
  return { opened, token, back };
}

/** The page and version a reading address opens, or null (#6380): its token
 * link or the page's readable slug, decided by the address itself. Bad
 * signature, revoked, never published, or past its expiry: null, exactly as
 * before. */
export function openAddress(store: PageAddressStore, address: string): { page: PageRecord; version: PageVersionRecord } | null {
  if (!address) return null;
  const view = store;
  const pages = view.records();
  // a token carries a dot, a slug never does: the address decides
  const page = isPageSlugAddress(address)
    ? pages.find((entry) => entry.slug === address && entry.linkId !== undefined)
    : (() => {
      const linkId = view.verifyToken(address);
      return linkId ? pages.find((entry) => entry.linkId === linkId) : undefined;
    })();
  return page ? opened(page, view.clock()) : null;
}

/** The person's choice for the page's address (#6380): a slug of their own,
 * or one read from the page's title when they left it empty and `fromTitle`
 * says so; `null` or `""` clears it. Stable across versions and renames; two
 * pages of one person never take the same one, whatever the case. The access
 * check is untouched: a slug never makes a private or org page public. */
export function setPageSlug(store: PageAddressStore, id: string, value: unknown, by?: string, fromTitle?: string): PageRecord | PageError {
  const pages = store.records();
  const page = pages.find((entry) => entry.id === id);
  if (!page) return store.refuse(404, "not_found", "This page does not exist.");
  const chosen = value === undefined ? slugFromTitle(fromTitle ?? "") : value;
  const parsed = parsePageSlug(chosen === "" ? null : chosen);
  if (!parsed.ok) return store.refuse(400, "bad_slug", parsed.error);
  if (parsed.value === null) {
    if (page.slug === undefined) return store.refuse(400, "bad_slug", "This page has no slug to clear.");
    delete page.slug;
  } else {
    if (page.slug === parsed.value) return page;
    const owner = (page.ownerId ?? "").toLowerCase();
    const taken = pages.some((entry) => entry.id !== id && (entry.ownerId ?? "").toLowerCase() === owner && entry.slug === parsed.value);
    if (taken) return store.refuse(409, "slug_taken", "Another of your pages already has this address.");
    page.slug = parsed.value;
  }
  const now = store.clock();
  page.history.push({ at: now, action: "slug", ...(by ? { by } : {}) });
  page.updatedAt = now;
  store.saveAll(pages);
  return page;
}

/** The reading address of a page (#6380): its slug when it has one, the
 * token link otherwise. The token link stays as the fallback, and both
 * answer the same page while the link is live. Pure. */
export function pageViewPath(page: Pick<PageRecord, "slug" | "linkId">, tokenPath: (linkId: string) => string): string {
  if (page.slug) return `${PAGE_VIEW_PREFIX}${page.slug}`;
  return page.linkId ? tokenPath(page.linkId) : PAGE_VIEW_PREFIX;
}

/** The version summaries of a page's listing. Pure. */
export function pageVersions(page: Pick<PageRecord, "versions">): PageVersionSummary[] {
  return page.versions.map((entry) => ({
    n: entry.n,
    kind: entry.kind,
    title: entry.title,
    createdAt: entry.createdAt,
    state: entry.state,
    bytes: entry.bytes,
    botId: entry.botId,
    ...(entry.author ? { author: entry.author } : {}),
    ...(entry.sha256 ? { sha256: entry.sha256 } : {}),
  }));
}

/** The reading fields of a page's summary (#6380): the readable path and
 * url, and the token link beside them. Pure. */
export function pageSummaryLinks(page: Pick<PageRecord, "slug" | "linkId" | "status">, path: (linkId: string) => string, live: boolean, origin: string): { tokenPath?: string; slug?: string; path?: string; url?: string } {
  if (!live) return page.slug ? { slug: page.slug } : {};
  const tokenPath = path(page.linkId!);
  const view = pageViewPath(page, path);
  return { ...(page.slug ? { slug: page.slug } : {}), tokenPath, path: view, url: `${origin.replace(/\/+$/, "")}${view}` };
}


/** Whether a reading address is a slug (#6380) rather than a token link:
 * a token carries a dot, a slug never does. Pure. */
export function isPageSlugAddress(address: string): boolean {
  return Boolean(address) && !address.includes(".") && address.length <= PAGE_LIMITS.slug;
}
