import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchHeadlessBrowser } from "./headless-browser.ts";
import { createServer } from "vite";
import { expect, it } from "vitest";

it("keeps readable axis titles inside the chart in a narrow conversation", async () => {
  const browser = await launchHeadlessBrowser([], !process.env.AXIS_SHOTS);
  const cacheDir = await mkdtemp(join(tmpdir(), "chart-axes-"));
  const vite = await createServer({ configFile: "vite.gallery.config.ts", cacheDir, logLevel: "error",
    server: { host: "127.0.0.1", port: 54672, open: false } });
  try {
    await vite.listen();
    const shots = process.env.AXIS_SHOTS;
    for (const lang of shots ? ["fr", "en"] : ["fr"]) {
      for (const skin of shots ? ["daylight", "pulsatrix"] : ["daylight"]) {
        const page = await browser.newPage({ viewport: { width: 320, height: 1800 } });
        // Give a cold gallery build time to render the charts without waiting for unrelated assets.
        await page.goto(`${vite.resolvedUrls!.local[0]}src/gallery/interface-layouts.html?layout=sagax&screen=chat&lang=${lang}&skin=${skin}&set=axes`, {
          waitUntil: "commit",
        });
        const charts = page.locator('svg[role="img"][tabindex="0"]');
        await charts.nth(2).waitFor({ timeout: 120_000 });
        await page.evaluate(() => document.fonts.ready);
        for (const width of [320, 390, 768, 1440]) {
          await page.setViewportSize({ width, height: 1800 });
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const metrics = await charts.evaluateAll(nodes => nodes.map(svg => {
            const box = svg.getBoundingClientRect();
            const legend = svg.parentElement!.querySelector("ul")!;
            return {
              overflow: legend.scrollWidth - legend.clientWidth,
              titles: Array.from(svg.querySelectorAll<SVGTextElement>('text[fill-opacity="0.6"]'), title => {
                const r = title.getBoundingClientRect();
                return {
                  text: title.getAttribute("aria-label"),
                  drawn: Array.from(title.querySelectorAll("tspan"), line => line.textContent).join(" "),
                  size: parseFloat(getComputedStyle(title).fontSize) * Math.hypot(title.getScreenCTM()!.a, title.getScreenCTM()!.b),
                  outside: Math.max(box.left - r.left, box.top - r.top, r.right - box.right, r.bottom - box.bottom),
                };
              }),
            };
          }));
          if (shots) await page.screenshot({ path: `${shots}/${lang}-${skin}-${width}.png` });
          expect(metrics).toHaveLength(3);
          for (const [index, { overflow, titles }] of metrics.entries()) {
            expect.soft(overflow).toBe(0);
            expect(titles).toHaveLength(2);
            for (const title of titles) {
              expect(title.text).toBeTruthy();
              if (index < 2) expect.soft(title.drawn).toBe(title.text);
              expect.soft(title.size).toBeGreaterThanOrEqual(10.9);
              expect.soft(title.outside, `${width}px ${title.text}`).toBeLessThanOrEqual(0.5);
            }
          }
        }
        await page.close();
      }
    }
  } finally {
    await browser.close();
    await vite.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
}, 180_000);
