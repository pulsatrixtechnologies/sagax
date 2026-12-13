// What the side panels of an open page's modes share with the page itself
// (PageViewer.tsx, which shows these names to the rest of the app): the
// shapes and the pure helpers, kept apart so neither file imports the other.
import { PAGE_LIMITS, type PageAnchor, type PublishedPageSummary } from "../../../shared/published-pages";

/** The viewer keeps at most this many annotations (and sends no more). */
export const MAX_ANNOTATIONS = PAGE_LIMITS.annotations;

export interface Annotation {
  n: number;
  anchor: PageAnchor;
  note: string;
}

/** Publish a version the person just saved with the page's own access, and
 * its expiry while still ahead. Pure. */
export function republishBody(page: Pick<PublishedPageSummary, "access" | "expiresAt">, version: number, now = Date.now()) {
  return { version, access: page.access, expiresAt: page.expiresAt !== null && page.expiresAt > now ? page.expiresAt : null };
}

/** A design system as the server lists it (#2717): built in, or the person's own. */
export interface DesignSystemEntry { id: string; name: string; summary?: string; tokens: Record<string, string>; own: boolean }

/** The few colors a design system's row shows: its ground, text, accent. */
export function designSwatches(tokens: Record<string, string>): string[] {
  return ["--bg", "--surface", "--fg", "--accent"].map((name) => tokens[name]).filter((value): value is string => typeof value === "string");
}

/** A call to the open page's own routes: the page's busy and error states follow it. */
export type PageCall = <T>(path: string, init: RequestInit) => Promise<T | null>;

/** A panel's own read: on its way, done, or failed (Retry asks again). */
export type PanelRead = "loading" | "ready" | "failed";
