import type { IncomingMessage, ServerResponse } from "node:http";

import { previewLook } from "./published-page-preview-look.ts";
import type { PublicPageOptions } from "./published-page-types.ts";
import type { PageViewer } from "../pages/published-page-access.ts";
import type { PageRecord, PageVersionRecord } from "../pages/published-pages.ts";

/** The caller resolves and authorizes the same target as the live preview. */
export function servePageThumbnail(
  { pages, captureThumbnail }: PublicPageOptions,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  target: { page: PageRecord; version: PageVersionRecord; content?: string },
  lang: "en" | "fr",
  viewer: PageViewer,
  stillAllowed: () => boolean,
  notFound: () => true,
): true {
  if (!pages || !captureThumbnail) return notFound();
  const source = () => target.content ?? pages.content(target.page.id, target.version.n);
  const look = previewLook(req);
  const skin = pages.skin(viewer?.principalId, look);
  void pages.thumbnails.get(target, { ...look, ...(skin ? { skin } : {}) }, lang, source, captureThumbnail).then((result) => {
    if (res.destroyed) return;
    if (!result || !stillAllowed()) { notFound(); return; }
    // Each revalidation goes through the preview gate, including cache hits.
    res.setHeader("cache-control", "private, no-cache");
    res.setHeader("cross-origin-resource-policy", "same-origin");
    res.setHeader("vary", "Accept-Language");
    res.setHeader("etag", result.etag);
    if (req.headers["if-none-match"] === result.etag) { res.writeHead(304).end(); return; }
    res.writeHead(200, { "content-type": "image/jpeg", "content-length": result.image.byteLength });
    res.end(method === "HEAD" ? undefined : result.image);
  }, () => { if (!res.destroyed) notFound(); });
  return true;
}
