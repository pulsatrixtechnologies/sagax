import { existsSync, realpathSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MediaPlayerChrome } from "../../src/components/video/MediaPlayerChrome";

const root = fileURLToPath(new URL("../../", import.meta.url));
const executablePath = process.env.SAGAX_CAPTURE_CHROME;
const available = existsSync(executablePath || chromium.executablePath());
const required = process.env.SAGAX_UI_E2E === "1";
const suite = available || required ? describe : describe.skip;

suite("video card width in a chat bubble", () => {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base: string;

  beforeAll(async () => {
    vite = await createServer({
      configFile: false,
      envFile: false,
      root,
      optimizeDeps: { noDiscovery: true },
      server: { host: "127.0.0.1", watch: null, hmr: false, fs: { allow: [root, realpathSync("node_modules")] } },
    });
    await vite.listen(0);
    base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`;
    browser = await chromium.launch({ headless: true, executablePath });
  }, 60_000);

  afterAll(async () => {
    try { await browser?.close(); } finally { await vite?.close(); }
  });

  /** A reply bubble that fits its text, as a bot's and a room's do. */
  async function widths(viewport: number, words: string, label = "Get full transcript") {
    const page = await browser!.newPage({ viewport: { width: viewport, height: 700 } });
    try {
      const card = renderToStaticMarkup(createElement(MediaPlayerChrome, {
        header: { title: "Nimbus demo", source: "YouTube" },
        embedControls: true,
        footerActions: createElement("button", { className: "vpc-chip" }, label),
        children: null,
      }));
      await page.route(`${base}/`, (route) => route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><link rel="stylesheet" href="/src/components/video/video-player.css">
<style>*{box-sizing:border-box}body{margin:0}main{display:flex;flex-direction:column;align-items:flex-start;padding:0 16px}
.row{display:flex;gap:6px;width:100%;max-width:470px}#bubble{width:fit-content;max-width:calc(100% - 82px);padding:7px 12px}
#actions{flex:none;width:102px}</style>
<main><div class="row"><div id="bubble" data-chat-bubble><p>${words}</p>${card}</div><div id="actions"></div></div></main>`,
      }));
      await page.goto(base);
      return await page.evaluate(() => {
        const width = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().width;
        return {
          card: width(".vpc-card"),
          bubble: width("#bubble"),
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          // the transcript button stays whole and the title keeps some room
          cut: document.querySelector(".vpc-chip")!.getBoundingClientRect().right
            - document.querySelector(".vpc-card")!.getBoundingClientRect().right,
          title: width(".vpc-footer .vpc-titles"),
          // the message's action bar, beside the bubble, stays in the column
          pushed: document.querySelector("#actions")!.getBoundingClientRect().right
            - document.querySelector(".row")!.getBoundingClientRect().right,
        };
      });
    } finally {
      await page.close();
    }
  }

  const long = "A walkthrough of the new workspace, from the first invite to the weekly summary. ".repeat(3);

  it.each([1440, 768, 390])("takes its full width after a short line at %ipx", async (viewport) => {
    const short = await widths(viewport, "Here it is:");
    const after = await widths(viewport, long);
    expect(short.card).toBeGreaterThan(200); // about 65px when it shrinks to the words
    expect(short.card).toBeCloseTo(after.card, 0);
    expect(short.bubble).toBeCloseTo(after.bubble, 0);
    expect(short.overflow).toBeLessThanOrEqual(0);
    expect(short.pushed).toBeLessThanOrEqual(0.5);
    expect(after.pushed).toBeLessThanOrEqual(0.5);
  }, 30_000);

  it("keeps a long transcript button whole on the narrowest card", async () => {
    const card = await widths(390, "Voici :", "Obtenir la transcription complète");
    expect(card.cut).toBeLessThanOrEqual(0);
    expect(card.title).toBeGreaterThan(90);
  }, 30_000);
});
