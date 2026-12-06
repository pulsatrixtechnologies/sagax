// The page's readable address (#6380): the slug a person chooses for a
// published page and the address it gives. Kept out of the page's store and
// of the page rules (shared/published-pages.ts) so both stay under their
// size pins. The slug names no secret: it only ever opens a page whose link
// is live, and every access check still runs (server/routes/published-pages.ts).
import { PAGE_LIMITS } from "./published-pages.ts";

/** A slug the person chose for a page's address (#6380): 2 to 80 characters
 * of letters (any script), numbers, dashes, underscores and dots, letters or
 * numbers at the edges, single separators only. `null` clears the slug.
 * Pure. */
export function parsePageSlug(value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string" || !value.trim()) return { ok: false, error: `slug: 2 to ${PAGE_LIMITS.slug} characters, or null to clear it.` };
  const slug = value.normalize("NFKC").trim().toLowerCase();
  // letters (any script) and numbers, joined by a single dash, dot or
  // underscore, always starting and ending with a letter or a number
  if (slug.length < 2 || slug.length > PAGE_LIMITS.slug || !/^[a-z0-9\u0080-\uffff]+(?:[-._][a-z0-9\u0080-\uffff]+)*$/.test(slug)) {
    return { ok: false, error: `slug: letters, numbers, dashes, underscores and dots, starting and ending with a letter or a number, 2 to ${PAGE_LIMITS.slug} characters.` };
  }
  return { ok: true, value: slug };
}

/** A page's title turned into a slug (#6380): lower case, accents kept,
 * spaces and punctuation become dashes. Empty when nothing survives. Pure. */
export function slugFromTitle(title: string): string {
  const slug = title.normalize("NFKC").trim().toLowerCase()
    .replace(/[^a-z0-9\u0080-\uffff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, PAGE_LIMITS.slug)
    .replace(/[._-]+$/, "");
  return slug.length >= 2 ? slug : "";
}

/** Whether a reading address is a slug (#6380) rather than a token link:
 * a token carries a dot, a slug never does. Pure. */
export function isPageSlugAddress(address: string): boolean {
  return Boolean(address) && !address.includes(".") && address.length <= PAGE_LIMITS.slug;
}