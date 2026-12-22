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
import { isLoopbackHost } from "../auth/request-auth.ts";
import { PAGE_VIEW_PREFIX } from "../../shared/published-pages.ts";
import { parsePageSlug, slugFromTitle } from "../../shared/page-slug.ts";
import type { PageError, PageRecord, PageVersionRecord } from "./page-record-types.ts";
import type { PageVersionSummary, PublishedPageSummary } from "../../shared/published-pages.ts";
import { pageAudienceOf } from "../../shared/page-audience.ts";
import { pageDataSchedule } from "./page-data-refresh.ts";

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
export function publishedReadingVersion(page: PageRecord, clock: number): PageVersionRecord | null {
  if (page.status !== "published" || page.currentVersion === null || !page.linkId) return null;
  if (page.expiresAt !== null && page.expiresAt <= clock) return null;
  return page.versions.find((entry) => entry.n === page.currentVersion) ?? null;
}

/** The `slug` field of a PATCH body (#6380): checked, or absent. Pure. */
export function parseSlugField(body: Record<string, unknown> | null): { ok: true; value?: string | null } | { ok: false; error: string } {
  if (!body || !("slug" in body)) return { ok: true, value: undefined };
  const parsed = parsePageSlug(body.slug);
  return parsed.ok ? { ok: true, value: parsed.value } : { ok: false, error: parsed.error };
}

/** The PATCH route's slug write (#6380), the first write of the request: the
 * route has already checked the field (parseSlugField), so the only refusals
 * left (a taken address, nothing to clear) come before anything else is
 * saved. The answer is the saved record or the refusal; `page` when the body
 * names no slug. */
export function patchSlug(slug: string | null | undefined, pages: { addressStore(): PageAddressStore }, page: PageRecord, by: string | undefined): PageRecord | PageError {
  return slug === undefined ? page : setPageSlug(pages.addressStore(), page.id, slug, by);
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

export function publicLinkReachable(origin: string): boolean {
  try {
    return !isLoopbackHost(new URL(origin).host);
  } catch {
    return false;
  }
}

/** Extract a reading address for this server without fetching the link. */
export function pageAddressFromLink(link: string, origin: string, common?: string | null): string {
  try {
    const url = new URL(link, origin);
    if ((url.origin !== new URL(origin).origin && url.origin !== common) || !url.pathname.startsWith(PAGE_VIEW_PREFIX)) return "";
    return decodeURIComponent(url.pathname.slice(PAGE_VIEW_PREFIX.length));
  } catch {
    return "";
  }
}

/** The page and version a reading address opens, or null (#6380): its token
 * link first; when the signature does not hold, the page's readable slug,
 * read as it was written (parsePageSlug: a slug may carry a dot, and its
 * case does not count). Revoked, never published, or past its expiry: null,
 * exactly as before. One slug names one page on the server (setPageSlug). */
export function openAddress(store: PageAddressStore, address: string): { page: PageRecord; version: PageVersionRecord } | null {
  if (!address) return null;
  const pages = store.records();
  const linkId = store.verifyToken(address);
  const slug = linkId ? null : parsePageSlug(address);
  const page = linkId
    ? pages.find((entry) => entry.linkId === linkId)
    : slug?.ok && slug.value !== null ? pages.find((entry) => entry.slug === slug.value && entry.linkId !== undefined) : undefined;
  const version = page ? publishedReadingVersion(page, store.clock()) : null;
  return page && version ? { page: structuredClone(page), version: { ...version } } : null;
}

/** The person's choice for the page's address (#6380): a slug of their own,
 * or one read from the page's title when they left it empty and `fromTitle`
 * says so; `null` or `""` clears it. Stable across versions and renames. One
 * slug names one page on the whole server, whatever the case: the address
 * `/pages/view/<slug>` is the same for every reader, so a second page,
 * another person's included, never takes it and never hides the first. The
 * access check is untouched: a slug never makes a private or org page public. */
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
    const taken = pages.some((entry) => entry.id !== id && entry.slug === parsed.value);
    if (taken) return store.refuse(409, "slug_taken", "This address is already taken. Choose another one.");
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

/** A page as its lists and its routes answer it (the store's `summary`):
 * `path` builds the token address, `now` is the store's clock. Pure. */
export function pageSummary(page: PageRecord, path: (linkId: string) => string, now: number, origin: string, reachable: boolean): PublishedPageSummary {
  const versions: PageVersionSummary[] = pageVersions(page);
  const current = page.versions.find((entry) => entry.n === page.currentVersion) ?? page.versions.at(-1);
  const live = page.status === "published" && Boolean(page.linkId);
  const links = pageSummaryLinks(page, path, live, origin);
  return {
    id: page.id,
    title: page.title ?? current?.title ?? "",
    status: page.status,
    access: page.access,
    expiresAt: page.expiresAt,
    currentVersion: page.currentVersion,
    botId: page.botId,
    threadId: page.threadId,
    createdAt: page.createdAt,
    updatedAt: page.updatedAt,
    expired: page.expiresAt !== null && page.expiresAt <= now,
    audience: pageAudienceOf(page.audience),
    pinned: page.pinned === true,
    keepUpdated: page.keepUpdated === true,
    ...(page.dataRefresh ? { dataRefresh: pageDataSchedule(page.dataRefresh) } : {}),
    appearance: page.appearance === "own" ? "own" : "application",
    botShared: page.botShared === true,
    ...(page.conversationOnly ? { conversationOnly: true } : {}),
    invites: { people: [...(page.invites?.people ?? [])], teams: [...(page.invites?.teams ?? [])] },
    editors: [...(page.editors ?? [])],
    versions,
    ...(page.comments?.length ? { comments: page.comments.length } : {}),
    ...(page.readerComments ? { readerComments: true } : {}),
    ...((page.readerNotes ?? []).some((entry) => entry.status === "pending") ? { pendingReaderComments: page.readerNotes!.filter((entry) => entry.status === "pending").length } : {}),
    ...links,
    ...(links.path ? { reachable } : {}),
  };
}
