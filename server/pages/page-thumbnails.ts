// Versioned previews use the widget checker's offline, sandboxed Chrome.
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { encodeSkinTokens } from "../../src/lib/page-theme.ts";
import { pageFrameSandbox, type PageAppearance, type PageTheme } from "../../shared/published-pages.ts";
import { writeFileAtomic } from "../atomic.ts";
import { readAtRest } from "../encryption/content-at-rest.ts";
import { geistFace } from "../geist-face.ts";
import type { PreviewLook } from "../routes/published-page-preview-look.ts";
import { escapeHtml, pageDocument } from "./published-pages-render.ts";
import type { PageRecord, PageVersionRecord } from "./page-record-types.ts";

type PreviewTarget = { page: PageRecord; version: PageVersionRecord; content?: string };
export type ThumbnailCapture = (document: () => string | null, view: { width: number; height: number; scheme: PageTheme }) => Promise<Buffer | null>;

const VIEW = { width: 1280, height: 800 };
/** Part of every still's cache key. Raise it when the outer document changes
 * what is drawn: stills made before are then never read again, and the next
 * request draws a new one. 2: the outer document declares utf-8 (accents were
 * drawn as "FermÃ©s" before). */
const STILL_FORMAT = 2;
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export class PageThumbnails {
  private readonly pending = new Map<string, Promise<{ image: Buffer; etag: string } | null>>();

  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
  }

  get(target: PreviewTarget, look: PreviewLook, lang: "en" | "fr", source: () => string | null, capture: ThumbnailCapture) {
    const { page, version } = target;
    const scheme = look.theme ?? "light";
    const appearance: PageAppearance = look.appearance ?? (page.appearance === "own" ? "own" : "application");
    // Samples ship at /1. Their bundled content identifies revisions across upgrades.
    const sampleRevision = target.content === undefined ? "" : digest(target.content);
    const skin = look.skin;
    const variant = digest(JSON.stringify([scheme, appearance, encodeSkinTokens(skin), lang, sampleRevision, STILL_FORMAT]));
    const folder = this.folder(page.id, version.n);
    const file = join(folder, `${variant}.jpg`);
    const known = this.pending.get(file);
    if (known) return known;
    const work = this.readOrCapture(file, folder, () => capture(() => {
      const content = source();
      if (content === null) return null;
      const html = pageDocument({ kind: version.kind, title: version.title, content, lang }, {
        meta: true, theme: scheme, ...(skin ? { skin } : {}), appearance, font: geistFace(),
      });
      return `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="${scheme}"><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style><iframe sandbox="${pageFrameSandbox(version.kind)}" srcdoc="${escapeHtml(html)}"></iframe>`;
    }, { ...VIEW, scheme }), () => target.content !== undefined || source() !== null).finally(() => this.pending.delete(file));
    this.pending.set(file, work);
    return work;
  }

  drop(pageId: string, version: number): void {
    try { rmSync(this.folder(pageId, version), { recursive: true, force: true }); } catch { /* Derived data. */ }
  }

  private folder(pageId: string, version: number): string {
    return join(this.directory, pageId, `thumbnails-${version}`);
  }

  private async readOrCapture(file: string, folder: string, capture: () => Promise<Buffer | null>, stillExists: () => boolean) {
    let image: Buffer | null;
    try {
      image = await readAtRest(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return null;
      image = await capture();
      if (!image || !stillExists()) return null;
      try {
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        writeFileAtomic(file, image, { mode: 0o600, durable: false });
      } catch {
        // A read-only cache directory can still serve the captured response.
      }
    }
    return { image, etag: `"${digest(image)}"` };
  }
}
