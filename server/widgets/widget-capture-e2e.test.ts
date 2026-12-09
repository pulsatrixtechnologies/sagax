// The still thumbnail's capture path, #6856 review:
// - against a real headless Chrome: PageThumbnails -> captureDocument ->
//   draw -> a real JPEG, one browser for the whole gallery, the cache
//   served from disk.
// - against a fake CDP Chrome: the exact call order of the capture path
//   (the shared draw, the screenshot, the about:blank reset). A real
//   Chrome forgives a capture that forgets its reset, so only the fake
//   observes it.
// The real-Chrome tests are skipped where no headless Chrome is installed.
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { pageFrameSandbox } from "../../shared/published-pages.ts";
import type { PageRecord, PageVersionRecord } from "../pages/page-record-types.ts";
import { PageThumbnails } from "../pages/page-thumbnails.ts";
import { launchFakeCdpChrome } from "../testing/fake-cdp-chrome.ts";
import { resolveWidgetChrome, WidgetRenderer } from "./widget-check.ts";

const page: PageRecord = {
  id: "page_thumb_e2e", botId: "bot1", threadId: "t1", createdAt: 1, updatedAt: 1,
  status: "draft", access: "link", expiresAt: null, currentVersion: 1,
  versions: [], history: [],
};
const version: PageVersionRecord = { n: 1, kind: "html", title: "Rapport", bytes: 0, createdAt: 1, state: "proposed", botId: "bot1" };
const target = { page, version };
// The document PageThumbnails builds: the page's content in a sandboxed
// frame on a white or #161616 surface (the checker's SURFACE colors).
const source = () => {
  const inner = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;font-family:sans-serif;padding:32px}h1{color:#0f766e}p{color:#334155}</style><body><h1>Rapport hebdomadaire</h1><p>Cinq nouvelles cartes ce mois-ci.</p></body>`;
  return `<!doctype html><meta name="color-scheme" content="light dark"><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style><iframe sandbox="${pageFrameSandbox(version.kind)}" srcdoc="${inner.replace(/"/g, "&quot;")}"></iframe>`;
};
const capture = (renderer: WidgetRenderer) => (document: () => string | null, view: { width: number; height: number; scheme: "light" | "dark" }) =>
  renderer.captureDocument(document, view);

describe("the capture path's CDP calls, in order", () => {
  it("launches, draws the document, takes the JPEG, resets to about:blank", async () => {
    const fake = launchFakeCdpChrome();
    const renderer = new WidgetRenderer({ chromePath: fake.chromePath });
    try {
      const image = await renderer.captureDocument(() => source(), { width: 1280, height: 800, scheme: "dark" });
      expect(image?.toString()).toBe(Buffer.from("sagax-fake-cdp-marker").toString());
      const commands = fake.commands();
      const methods = commands.map((command) => command.method);
      const draw = methods.indexOf("Emulation.setDeviceMetricsOverride");
      const media = methods.indexOf("Emulation.setEmulatedMedia");
      const navigate = methods.indexOf("Page.navigate");
      const shot = methods.indexOf("Page.captureScreenshot");
      const reset = methods.lastIndexOf("Page.navigate");
      expect(draw, JSON.stringify(methods)).toBeGreaterThanOrEqual(0);
      expect(media).toBe(draw + 1);
      expect(navigate).toBeGreaterThanOrEqual(media);
      expect(shot).toBeGreaterThan(navigate);
      expect(reset).toBe(shot + 1);
      // The reset goes to about:blank.
      expect(commands[reset]!.params.url).toBe("about:blank");
      // The screenshot is the thumbnail's own: JPEG, quality 72, no clip.
      expect(commands[shot]!.params).toMatchObject({ format: "jpeg", quality: 72 });
    } finally {
      await renderer.close();
      fake.stop();
    }
  }, 30_000);
});

// The real Chrome: (server/testing/setup.ts moves HOME, so look in the real one)
const chrome = resolveWidgetChrome({
  ...process.env,
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH
    || join(userInfo().homedir, ...(process.platform === "darwin" ? ["Library", "Caches"] : [".cache"]), "ms-playwright"),
});

let dir: string;
let spawned: number;
let renderer: WidgetRenderer;
/** The first test's light capture: the second one reads it back from disk. */
let light: { image: Buffer; etag: string } | null = null;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "sagax-capture-e2e-"));
  spawned = 0;
  renderer = new WidgetRenderer({ chromePath: chrome, onSpawn: () => { spawned += 1; } });
});
afterAll(() => renderer.close());

const jpegMagic = (image: Buffer) => image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;

describe.skipIf(!chrome)("a thumbnail through the real capture path", () => {
  it("captures the document through draw(): a real JPEG, on one browser for both themes", async () => {
    const thumbnails = new PageThumbnails(dir);
    light = await thumbnails.get(target, { theme: "light" }, "en", source, capture(renderer));
    const dark = await thumbnails.get(target, { theme: "dark" }, "en", source, capture(renderer));
    expect(light, "the light capture").not.toBeNull();
    expect(dark, "the dark capture").not.toBeNull();
    // A JPEG the browser actually encoded: magic bytes and a plausible size,
    // far past an empty about:blank frame.
    for (const result of [light!, dark!]) {
      expect(jpegMagic(result!.image), `jpeg magic of ${result!.image.byteLength} bytes`).toBe(true);
      expect(result!.image.byteLength).toBeGreaterThan(500);
      expect(result!.image.byteLength).toBeLessThan(400_000);
    }
    // The themes hash to different variants and both were captured.
    expect(light!.etag).not.toBe(dark!.etag);
    // One Chrome launch for the whole gallery: the warm browser was reused.
    expect(spawned).toBe(1);
  }, 90_000);

  it("serves the stored file for the same variant, captures a new one for a new version", async () => {
    expect(light, "the first test captured").not.toBeNull();
    const folder = join(dir, page.id, `thumbnails-${version.n}`);
    // One file per look (the variant hash), named by its content hash.
    const storedName = readdirSync(folder).find((name) => readFileSync(join(folder, name)).equals(light!.image));
    expect(storedName, "the light capture is on disk").toBeTruthy();
    const stored = readFileSync(join(folder, storedName!));
    const thumbnails = new PageThumbnails(dir);
    let calls = 0;
    const counting = (document: () => string | null, view: { width: number; height: number; scheme: "light" | "dark" }) => {
      calls += 1;
      return renderer.captureDocument(document, view);
    };
    const again = await thumbnails.get(target, { theme: "light" }, "en", source, counting);
    expect(again).not.toBeNull();
    expect(again!.image).toEqual(stored);
    expect(calls, "the stored file is served without a capture").toBe(0);
    const v2 = await thumbnails.get({ ...target, version: { ...version, n: 2 } }, { theme: "light" }, "en", source, counting);
    expect(v2).not.toBeNull();
    expect(calls).toBe(1);
    expect(spawned, "still one browser for the gallery").toBe(1);
  }, 60_000);

  it("captures nothing when the page source is gone", async () => {
    const thumbnails = new PageThumbnails(join(dir, "gone"));
    expect(await thumbnails.get(target, { theme: "light" }, "en", () => null, capture(renderer))).toBeNull();
    expect(spawned).toBe(1);
  }, 30_000);
});
