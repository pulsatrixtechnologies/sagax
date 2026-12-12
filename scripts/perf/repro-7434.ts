// Repro for #7434: headless, gallery vite on an ephemeral port, chrome channel.
// 1. The record grow: when the transition finishes against its 200 ms token.
// 2. A record opened inside the app under reduced motion: where the focus is.
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createServer } from "vite";
import { chromium } from "playwright";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");

const trace = () => {
  const w = window as unknown as { __cuts?: string[] };
  w.__cuts = [];
  const startNative = document.startViewTransition.bind(document);
  document.startViewTransition = (update: () => void) => {
    const vt = startNative(update);
    const t0 = performance.now();
    let ready = 0;
    void vt.ready.then(() => {
      ready = performance.now() - t0;
      const animations = document.getAnimations().filter((animation) =>
        animation.effect instanceof KeyframeEffect && animation.effect.pseudoElement?.startsWith("::view-transition"));
      for (const animation of animations) {
        const effect = animation.effect as KeyframeEffect;
        const timing = effect.getComputedTiming();
        const label = `${effect.pseudoElement}@${Math.round(timing.duration as number)}ms`;
        animation.finished.then(
          () => w.__cuts!.push(`${label} end+${Math.round(performance.now() - t0)}`),
          () => w.__cuts!.push(`${label} cancel+${Math.round(performance.now() - t0)}`),
        );
      }
      void vt.finished.then(() => w.__cuts!.push(`finished ready+${Math.round(ready)} end+${Math.round(performance.now() - t0)}`), () => {});
    }, () => {});
    return vt;
  };
};

const server = await createServer({
  root: ROOT,
  configFile: join(ROOT, "vite.gallery.config.ts"),
  logLevel: "error",
  cacheDir: "/tmp/repro-7434-vite",
  optimizeDeps: { entries: ["src/gallery/record-card.html"] },
  server: { host: "127.0.0.1", port: 0 },
});
await server.listen();
const { port } = server.httpServer!.address() as AddressInfo;
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars"] });
const lines: string[] = [];
try {
  for (const offline of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, reducedMotion: "no-preference" });
    await page.addInitScript(trace);
    await page.route("**/mark.svg", (route) => offline ? route.abort() : route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#8a4b08"/></svg>' }));
    const url = new URL(`http://127.0.0.1:${port}/src/gallery/record-card.html`);
    url.search = new URLSearchParams({ scene: "chat", lang: "fr" }).toString();
    await page.goto(url.href);
    const chip = page.locator("[data-record-link]").first();
    await chip.waitFor({ state: "visible" });
    const box = (await chip.boundingBox())!;
    await page.evaluate((y: number) => window.scrollTo(0, y), box.y - 120);
    await page.waitForTimeout(100);
    await chip.click();
    await page.waitForTimeout(700);
    lines.push(`morph offline=${offline}: ${JSON.stringify(await page.evaluate(() => (window as unknown as { __cuts?: string[] }).__cuts ?? []))}`);
    await page.close();
  }

  // Point 4: reduced motion, a record opened inside the app takes keyboard focus?
  for (const reduced of ["on", "off"] as const) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, reducedMotion: "no-preference" });
    await page.route("**/mark.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#8a4b08"/></svg>' }));
    const url = new URL(`http://127.0.0.1:${port}/src/gallery/record-card.html`);
    url.search = new URLSearchParams({ scene: "chat", lang: "fr" }).toString();
    await page.goto(url.href);
    if (reduced === "on") await page.evaluate(() => { document.documentElement.dataset.reducedMotion = "true"; });
    const chip = page.locator("[data-record-link]").first();
    await chip.waitFor({ state: "visible" });
    await chip.focus();
    await chip.click();
    await page.waitForFunction(() => Boolean(document.querySelector("[data-record-card][data-pinned] [data-record-card-body]")));
    await page.waitForTimeout(500);
    const focus = await page.evaluate(() => {
      const active = document.activeElement;
      const card = document.querySelector("[data-record-card][data-pinned]");
      return {
        activeTag: active?.tagName,
        onChip: active === document.querySelector("[data-record-link]"),
        inCard: Boolean(card && active && card.contains(active)),
        first: card?.querySelector<HTMLElement>("[data-hover-card-first]")?.outerHTML.slice(0, 90),
      };
    });
    lines.push(`focus reduced=${reduced}: ${JSON.stringify(focus)}`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(lines.join("\n"));