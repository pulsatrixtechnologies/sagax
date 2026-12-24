// The starter apps' routes (#6381), out of server/routes/published-pages.ts
// so that file stays under its size pin:
//   GET  /api/pages/samples            { samples } the samples, with the
//          declarations the server reads in each sample's own content and
//          the address of each one's live preview (#6419)
//   POST /api/pages/samples/:id/copy   { page } a copy becomes the person's
//          own page: a draft, private, no reading link, published only by
//          their own Publish
// A sample is a page like any other; no sample is ever stored as one of the
// person's pages. The thread names the sample. The bot id names the sample
// and the person, so a copy is never one of their bot's pages, a second copy
// is another page, and one person's copies do not fill the per-bot cap for
// everyone else (that cap counts every page with the same botId).
import { pageAppSample, pageAppSampleFacts, PAGE_APP_SAMPLES, sampleCopyTitle, type PageAppSampleCard } from "../../src/lib/page-app-samples.ts";
import { requestLanguage } from "../people/request-language.ts";
import { samplePreviewPath } from "../pages/page-sample-preview.ts";
import { failed } from "../pages/published-pages-answers.ts";
import type { PageRecord, PublishedPages } from "../pages/published-pages.ts";
import type { PublishedPageSummary } from "../../shared/published-pages.ts";
import { PASS, type RouteContext } from "./table.ts";

/** The copy route's path. */
export const SAMPLE_COPY = /^\/api\/pages\/samples\/([a-z0-9-]+)\/copy$/;

/** The samples' routes (#6381). PASS when this is not one of their paths.
 * `wire` is the pages route's own summary of a page (its link, its sharing),
 * so a copy answers exactly like every other page. */
export async function pageAppSamples(ctx: RouteContext, deps: {
  pages: PublishedPages;
  owner(auth: RouteContext["auth"]): string | undefined;
}, wire: (page: PageRecord, req: RouteContext["req"]) => PublishedPageSummary): Promise<typeof PASS | void> {
  const { req, res, path, method, auth, json } = ctx;
  if (path === "/api/pages/samples" && method === "GET") {
    // the card's facts and the preview address; the document stays here
    return json(res, 200, { samples: PAGE_APP_SAMPLES.map((sample): PageAppSampleCard => {
      const { content, ...facts } = pageAppSampleFacts(sample);
      return { ...facts, bytes: Buffer.byteLength(content), previewPath: samplePreviewPath(sample.id) };
    }) });
  }
  const match = method === "POST" ? SAMPLE_COPY.exec(path) : null;
  if (!match) return PASS;
  const sample = pageAppSample(match[1]!);
  if (!sample) return json(res, 404, { error: "No sample has that id.", code: "not_found" });
  const owner = deps.owner(auth);
  // the sample's own declarations travel with it, as in the sample's HTML
  // #10224: the copy's suffix reads in the language the app asked in
  const copyWord = (requestLanguage(req.headers) ?? "").toLowerCase().startsWith("fr") ? "copie" : "copy";
  const title = sampleCopyTitle(sample.title, deps.pages.list(owner).map((page) => page.title ?? page.versions.at(-1)?.title ?? ""), copyWord);
  const result = deps.pages.propose({
    ...(owner ? { ownerId: owner } : {}),
    // pagesPerBot counts this id across the server. A shared sample id would
    // stop every person after 50 copies. The person stays in the id.
    botId: owner ? `${sample.id}:${owner}` : sample.id,
    threadId: `sample:${sample.id}`,
    title,
    kind: sample.kind,
    content: sample.content,
    author: "person",
  });
  if (failed(result)) return json(res, result.status, { error: result.error, code: result.code });
  return json(res, 200, { page: wire(result.page, req) });
}
