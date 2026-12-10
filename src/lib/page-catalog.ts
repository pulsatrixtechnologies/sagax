// The one catalogue of pages on the client (D-20261209-036,
// shared/page-catalog.ts): the person's pages and the former artifacts they
// see, each once, in one list. The Library and My apps read it.
import { api } from "@/state/store";
import { fetchAllArtifacts } from "@/lib/artifacts";
import type { ArtifactSummary } from "../../shared/artifacts";
import { formerArtifactPage, PAGE_CATALOG_PARAM, withoutListedPages } from "../../shared/page-catalog";
import type { PublishedPageSummary } from "../../shared/published-pages";

/** `shared`: also what others shared with this person (My apps). */
export async function fetchPageCatalog(shared = false): Promise<PublishedPageSummary[]> {
  const answer = await api<{ pages: PublishedPageSummary[]; catalog?: boolean }>(`/api/pages?${shared ? "include=shared&" : ""}${PAGE_CATALOG_PARAM}=1`);
  if (answer.catalog === true) return answer.pages;
  // A server from before the catalogue answers its page list alone: its
  // artifact list is joined here, the same way.
  const artifacts = await fetchAllArtifacts().catch(() => []);
  return [...answer.pages, ...withoutListedPages(artifacts, answer.pages).map((artifact) => formerArtifactPage(artifact))];
}

/** A change the person just made to a former artifact (its pin, its window,
 * a refresh), applied to its page in a list; null removes it. Pure. */
export function patchFormerArtifact(pages: readonly PublishedPageSummary[], id: string, change: Partial<ArtifactSummary> | null): PublishedPageSummary[] {
  if (change === null) return pages.filter((page) => !(page.artifact && page.id === id));
  return pages.map((page) => {
    if (!page.artifact || page.id !== id) return page;
    const artifact = { ...page.artifact, ...change };
    return { ...page, title: artifact.title, pinned: artifact.favorite, updatedAt: artifact.updatedAt, artifact };
  });
}

/** The still of a former artifact, for its card (server/routes/artifacts.ts).
 * `rev` only tells the browser a newer one may exist. */
export function formerArtifactThumbnail(artifact: Pick<ArtifactSummary, "id" | "botId" | "rev">, look: { theme?: "light" | "dark"; skin?: string }): string {
  const query = [`v=${artifact.rev}`];
  if (look.theme === "light" || look.theme === "dark") {
    query.push(`theme=${look.theme}`);
    if (look.skin && /^[A-Za-z0-9_-]{1,4096}$/.test(look.skin)) query.push(`skin=${look.skin}`);
  }
  return `/api/bots/${encodeURIComponent(artifact.botId)}/artifacts/${encodeURIComponent(artifact.id)}/thumbnail?${query.join("&")}`;
}
