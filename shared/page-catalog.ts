// The one catalogue of pages (D-20261209-036). A widget a bot saved before
// pages and artifacts became one thing (shared/artifacts.ts) is listed as
// the page it now is. Nothing is copied or moved: the entry is computed
// when the list is read, under the artifact's own id, so an older card, a
// window address and the artifact routes keep resolving the same thing.
// Its document, refresh and window stay the artifact's own.
//
// A caller that draws these entries asks for them (`?catalog=1`): one that
// does not keeps the two lists it always loaded, each thing once.
import { isArtifactId, type ArtifactSummary } from "./artifacts.ts";
import type { PageVersionSummary, PublishedPageSummary } from "./published-pages.ts";

export const PAGE_CATALOG_PARAM = "catalog";

/** The reader accepts registry ids and the original ids of retained artifacts. */
export function isPageReaderId(id: string): boolean {
  return /^[A-Za-z0-9_-]{8,40}$/.test(id) || isArtifactId(id);
}

/** One document of a former artifact as a page version: `n` is its `rev`. */
export function formerArtifactVersion(artifact: Pick<ArtifactSummary, "botId">, version: { rev: number; at: number; title: string; bytes?: number }): PageVersionSummary {
  return { n: version.rev, kind: "html", title: version.title, createdAt: version.at, state: "proposed", bytes: version.bytes ?? 0, botId: artifact.botId };
}

/** A former artifact as a page: private, never published, pinned when it
 * was a favorite. `earlier` are its kept documents, oldest first; the live
 * one comes last, numbered `live`: its `rev`, or the page registry's last
 * version for a page that refreshes itself (its `rev` counts runs). Pure. */
export function formerArtifactPage(artifact: ArtifactSummary, earlier: readonly PageVersionSummary[] = [], bytes = 0, live = artifact.rev): PublishedPageSummary {
  return {
    id: artifact.id,
    title: artifact.title,
    status: "draft",
    access: "private",
    expiresAt: null,
    currentVersion: null,
    botId: artifact.botId,
    threadId: artifact.threadId ?? "",
    createdAt: artifact.createdAt,
    updatedAt: artifact.updatedAt,
    expired: false,
    pinned: artifact.favorite,
    versions: [...earlier.filter((version) => version.n !== live), formerArtifactVersion(artifact, { rev: live, at: artifact.updatedAt, title: artifact.title, bytes })],
    artifact,
  };
}

/** The same entry once: a page list that already holds a former artifact
 * wins over the same artifact loaded on its own. Pure. */
export function withoutListedPages<T extends { id: string }>(artifacts: readonly T[], pages: readonly Pick<PublishedPageSummary, "id">[]): T[] {
  const listed = new Set(pages.map((page) => page.id));
  return artifacts.filter((artifact) => !listed.has(artifact.id));
}
