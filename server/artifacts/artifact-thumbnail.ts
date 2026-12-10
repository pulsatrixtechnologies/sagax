// A former artifact's still, for its card in My apps (D-20261209-036).
// The widget's own document (src/lib/artifact-document.ts: the widget CSP
// with no network, the app's theme, its last data through window.sagax) is
// drawn once in the widget checker's offline, sandboxed Chrome, as a page's
// still is (server/pages/page-thumbnails.ts). No source runs and nothing is
// requested: the data is what the store already holds.
//
// A still shows the person's own data, so it stays in memory, a few at a
// time, and is gone with the process: nothing of it is written to disk.
import { createHash } from "node:crypto";

import { buildArtifactDocument } from "../../src/lib/artifact-document.ts";
import { encodeSkinTokens } from "../../src/lib/page-theme.ts";
import { WIDGET_SANDBOX } from "../../src/lib/rich-blocks.ts";
import { fallbackWidgetTokens, widgetThemeFromTokens } from "../../src/lib/widget-kit.ts";
import type { Artifact } from "../../shared/artifacts.ts";
import { geistFace } from "../geist-face.ts";
import type { ThumbnailCapture } from "../pages/page-thumbnails.ts";
import { escapeHtml } from "../pages/published-pages-render.ts";
import type { PreviewLook } from "../routes/published-page-preview-look.ts";

const VIEW = { width: 1280, height: 800 };
/** Stills kept: each is one JPEG of that view. */
const KEPT = 48;
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export type ArtifactStill = { image: Buffer; etag: string };
interface ArtifactThumbnails {
  /** null when the renderer is not there or drew nothing. */
  get(artifact: Pick<Artifact, "id" | "html" | "data">, look: PreviewLook): Promise<ArtifactStill | null>;
}

export function createArtifactThumbnails(capture: ThumbnailCapture, font: () => string = geistFace): ArtifactThumbnails {
  const kept = new Map<string, ArtifactStill>();
  const pending = new Map<string, Promise<ArtifactStill | null>>();
  return {
    get(artifact, look) {
      const scheme = look.theme ?? "light";
      const skin = look.skin;
      // one still per document, data and look: a refresh that changes
      // nothing answers the kept one
      const key = `${artifact.id}:${digest(JSON.stringify([scheme, encodeSkinTokens(skin), artifact.html, artifact.data ?? null]))}`;
      const known = kept.get(key);
      if (known) {
        kept.delete(key);
        kept.set(key, known);
        return Promise.resolve(known);
      }
      const running = pending.get(key);
      if (running) return running;
      const work = capture(() => {
        const theme = skin ? widgetThemeFromTokens({ ...fallbackWidgetTokens(scheme), ...skin, "--code-color-scheme": scheme }) : scheme;
        const html = buildArtifactDocument(artifact.html, theme, font(), artifact.data);
        // the renderer opens it as a data: address with no charset of its own
        return `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="${scheme}"><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style><iframe sandbox="${WIDGET_SANDBOX}" srcdoc="${escapeHtml(html)}"></iframe>`;
      }, { ...VIEW, scheme }).then((image) => {
        if (!image) return null;
        const still = { image, etag: `"${digest(image)}"` };
        kept.set(key, still);
        while (kept.size > KEPT) kept.delete(kept.keys().next().value!);
        return still;
      }).finally(() => pending.delete(key));
      pending.set(key, work);
      return work;
    },
  };
}
