// A sample of the gallery (#6381, #6419) is previewed through the same
// wrapper and the same sandboxed frame as a version of a person's own page:
// /pages/preview/<sample id>/1 framing /pages/preview-frame/<sample id>/1,
// under the same CSP, the same frame ticket and the same desktop guard. No
// second way to draw a page exists for it.
//
// A sample is nobody's page: nothing is stored, and what is framed is the
// sample's own document, the one a copy would carry. It ships with the app
// and is the same for everyone, so anybody signed in to this server may
// preview it; nobody signed in gets the same 404 as for any page.
import { pageAppSample } from "../../src/lib/page-app-samples.ts";
import { PAGE_PREVIEW_PREFIX } from "../../shared/published-pages.ts";
import type { PageRecord, PageVersionRecord } from "./published-pages.ts";

/** The address the app frames to show a sample. Pure. */
export function samplePreviewPath(sampleId: string): string {
  return `${PAGE_PREVIEW_PREFIX}${sampleId}/1`;
}

/** The sample a preview address names (`<sample id>/1`), as the record the
 * wrapper and the frame expect, with its content; null for any other
 * address. Pure. */
export function samplePreview(rest: string): { page: PageRecord; version: PageVersionRecord; content: string } | null {
  const match = /^(sample-[a-z0-9-]{1,33})\/1$/.exec(rest);
  const sample = match ? pageAppSample(match[1]!) : undefined;
  if (!sample) return null;
  const version: PageVersionRecord = { n: 1, kind: sample.kind, title: sample.title, bytes: Buffer.byteLength(sample.content), createdAt: 0, state: "proposed", botId: sample.id, author: "person" };
  const page: PageRecord = { id: sample.id, botId: sample.id, threadId: `sample:${sample.id}`, createdAt: 0, updatedAt: 0, status: "draft", access: "private", expiresAt: null, currentVersion: null, versions: [version], history: [], title: sample.title };
  return { page, version, content: sample.content };
}
