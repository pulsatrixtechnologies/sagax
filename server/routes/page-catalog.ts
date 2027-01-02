// The one catalogue of pages over HTTP (D-20261209-036,
// shared/page-catalog.ts). It runs just ahead of the page routes
// (server/routes/published-pages.ts) and answers only a caller that asked
// for the catalogue, or an address that names a former artifact:
//   GET /api/pages?catalog=1[&include=shared]   { catalog: true, pages }
//       the person's pages exactly as GET /api/pages lists them, then the
//       former artifacts this caller sees, each once, as a page
//   GET /api/pages/art_...                      { page }
// Everything else passes on: a caller that never asks keeps the two lists it
// always loaded, and an artifact this caller may not see reads exactly like
// a page that does not exist.
//
// A page that refreshes itself is a page of the registry (page-source-store.ts):
// to its own person it is listed and opened as the page list gives any of
// their pages, with its artifact beside it, so its versions carry the
// registry's numbers and its sharing state, never the run counter `rev`
// (M-20261210-003). Anyone else the artifact routes let see it gets the
// former artifact's entry, its last version still the registry's last.
//
// It reads; it never writes. A former artifact stays in the artifact store
// under its own id, and who sees it is the artifact routes' own verdict
// (artifactVisible in server/routes/artifacts.ts), with their own
// dependencies: the catalogue lists and opens what GET /api/artifacts and
// GET /api/bots/:id/artifacts/:aid list and open, for the same caller.
import type { ArtifactStore } from "../artifacts/artifacts.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { isArtifactId, sortArtifacts, summarizeArtifact, type Artifact } from "../../shared/artifacts.ts";
import { formerArtifactPage, formerArtifactVersion, PAGE_CATALOG_PARAM } from "../../shared/page-catalog.ts";
import type { PublishedPageSummary } from "../../shared/published-pages.ts";
import type { PageRecord } from "../pages/page-record-types.ts";
import { sameOwner } from "../pages/page-reach.ts";
import { artifactVisible, type ArtifactRouteDeps } from "./artifacts.ts";
import { publishedPageList } from "./published-page-list.ts";
import type { PublishedPageRouteDeps } from "./published-pages.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface PageCatalogDeps {
  /** The page routes' own dependencies: the person's pages are listed by
   * the page list itself. */
  pages: PublishedPageRouteDeps;
  /** The artifact routes' own dependencies: the same store, the same verdict. */
  artifacts(): Pick<ArtifactRouteDeps, "artifacts" | "mayUseBot" | "mayView">;
}

/** A former artifact as its page, its kept documents as versions; the last
 * is the registry's last version when the registry holds it. */
function formerArtifactEntry(registry: Pick<PageCatalogDeps["pages"]["pages"], "get">, store: Pick<ArtifactStore, "versionMarks">, artifact: Artifact): PublishedPageSummary {
  const earlier = store.versionMarks(artifact.id).map((mark) => formerArtifactVersion(artifact, mark));
  return { ...formerArtifactPage(summarizeArtifact(artifact), earlier, Buffer.byteLength(artifact.html), registry.get(artifact.id)?.versions.at(-1)?.n), artifactPreview: true };
}

/** The former artifacts this caller sees and was not given as a page,
 * favorites first as their own list has them. */
function formerArtifactPages(deps: PageCatalogDeps, auth: RequestAuth, listed: ReadonlySet<string>): PublishedPageSummary[] {
  const artifacts = deps.artifacts();
  const store = artifacts.artifacts();
  return sortArtifacts(store.all().filter((artifact) => !listed.has(artifact.id) && artifactVisible(artifacts, auth, artifact)))
    .map((artifact) => formerArtifactEntry(deps.pages.pages, store, artifact));
}

/** A page of this person's that refreshes itself, as the page list gives it,
 * its artifact beside it; null when the artifact routes would not show it. */
function ownSourcePage(deps: PageCatalogDeps, auth: RequestAuth, page: PageRecord, summary: (page: PageRecord) => PublishedPageSummary): PublishedPageSummary | null {
  // The page preview requires matching owners. A solo viewer has no
  // principal id, even when a saved artifact does. Keep such documents
  // on the existing artifact reader with its own visibility check.
  if (!sameOwner(page.ownerId, deps.pages.owner(auth))) return null;
  const artifacts = deps.artifacts();
  const artifact = artifacts.artifacts().get(page.id);
  if (!artifact || !artifactVisible(artifacts, auth, artifact)) return null;
  return { ...summary(page), artifact: summarizeArtifact(artifact) };
}

const ONE = /^\/api\/pages\/(art_[\w-]+)$/;

export function createPageCatalogRoutes(deps: PageCatalogDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json }) => {
    if (method !== "GET") return PASS;
    if (path === "/api/pages") {
      if (url.searchParams.get(PAGE_CATALOG_PARAM) !== "1") return PASS;
      res.setHeader("cache-control", "no-store");
      const origin = deps.pages.origin(req);
      const summary = (page: PageRecord) => deps.pages.pages.summary(page, origin, deps.pages.reachable(origin));
      // a caller the page list refuses (no person) still has the former
      // artifacts it could always list
      const pages = deps.pages.isPerson(auth)
        ? publishedPageList(deps.pages, auth, url.searchParams.get("include") === "shared", summary,
          (page) => ownSourcePage(deps, auth, page, summary))
        : [];
      return json(res, 200, { catalog: true, pages: [...pages, ...formerArtifactPages(deps, auth, new Set(pages.map((page) => page.id)))] });
    }
    const id = ONE.exec(path)?.[1];
    if (!id || !isArtifactId(id)) return PASS;
    const artifacts = deps.artifacts();
    const store = artifacts.artifacts();
    const artifact = store.get(id);
    if (!artifact || !artifactVisible(artifacts, auth, artifact)) return PASS;
    res.setHeader("cache-control", "no-store");
    const page = deps.pages.pages.get(id);
    if (page?.selfRefresh && deps.pages.isPerson(auth)) {
      const origin = deps.pages.origin(req);
      const own = ownSourcePage(deps, auth, page, (entry) => deps.pages.pages.summary(entry, origin, deps.pages.reachable(origin)));
      if (own) return json(res, 200, { page: own });
    }
    return json(res, 200, { page: formerArtifactEntry(deps.pages.pages, store, artifact) });
  };
}
