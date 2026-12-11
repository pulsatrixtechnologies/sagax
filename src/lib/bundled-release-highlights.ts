// Highlight images travel with the notes: docs/releases/images/... is bundled
// into the renderer the same way docs/releases/*.md is, so What's new works
// offline. A notes file with no highlight block contributes no pages.
import type { ReleaseHighlight } from "./release-highlights";
import { readReleaseHighlights } from "./release-highlights";
import { bundledReleaseCatalog } from "./bundled-release-notes";
import { releaseNotesSection } from "./release-notes";

const rawImages = import.meta.glob("../../docs/releases/images/**/*.{svg,png,webp,jpg,jpeg}", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

export interface BundledHighlight extends ReleaseHighlight {
  imageUrl: string;
}

/** Resolve a notes image path against the bundled files. Null when it is not shipped. */
export function highlightImageUrl(relativePath: string, modules: Record<string, string> = rawImages): string | null {
  const wanted = relativePath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!wanted || wanted.split("/").includes("..")) return null;
  const suffix = `/docs/releases/${wanted}`;
  for (const [key, url] of Object.entries(modules)) {
    if (key.replaceAll("\\", "/").endsWith(suffix)) return url;
  }
  return null;
}

/** Highlight pages for one version in the app language. Empty when the file has none, or a block is malformed.
 * A dark theme uses `imageDark` when the block names one, and the light image otherwise. */
export function bundledHighlightPages(
  version: string,
  language: string,
  catalog: Record<string, string> = bundledReleaseCatalog(),
  modules: Record<string, string> = rawImages,
  scheme: "light" | "dark" = "light",
): BundledHighlight[] {
  const body = catalog[version];
  if (!body) return [];
  const read = readReleaseHighlights(releaseNotesSection(body, language), language);
  if (read.problems.length) return [];
  const pages: BundledHighlight[] = [];
  for (const item of read.highlights) {
    const darkUrl = scheme === "dark" && item.imageDark ? highlightImageUrl(item.imageDark, modules) : null;
    const imageUrl = darkUrl ?? highlightImageUrl(item.image, modules);
    // A missing picture is not a page. The card opens the long notes instead.
    if (!imageUrl) return [];
    pages.push({ ...item, imageUrl });
  }
  return pages;
}
