#!/usr/bin/env node
/**
 * Headless screenshots of the person's own Tailscale tailnet, on the screen it
 * belongs to (Plugins > Me > Installed, the same surface as their own servers),
 * for an organization member (Playwright, no window), light and dark, English
 * and French (#5795, D-20261130-005): the row while their node runs, the row
 * while it joins and a Tailscale admin must still approve the device, the row
 * with nothing joined, and the key form, where an auth key is typed as a secret
 * and only its last characters come back. Nothing else on the machine says a
 * word about it: no banner, no other screen.
 * Usage: node scripts/capture/plugins-me-tailnet.mjs --out DIR [--prefix after]
 *   [--root CHECKOUT] [--port N]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const root = resolve(arg("--root") ?? here);
// the home these captures are cited by (scripts/testing/docs-media.guard.test.ts)
const SHOT_DIR = "docs/screenshots/plugins-me-tailnet";
const outDir = resolve(arg("--out") ?? join(here, SHOT_DIR));
const port = Number(arg("--port") ?? 5181);
const prefix = arg("--prefix") ?? "after";
const skins = [{ skin: "pulsatrix-light", scheme: "light" }, { skin: "pulsatrix", scheme: "dark" }];
// English for the shipped wording, French for the language the operator reads.
const pages = [{ lang: "en", tag: "en" }, { lang: "fr", tag: "fr" }];
// every state in the theme the person reads the app in, the row in both:
// one image per thing to check, none that repeats another
const states = [{ state: "on", scheme: "light" }, { state: "on", scheme: "dark" }, { state: "waiting", scheme: "dark" }, { state: "off", scheme: "dark" }];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/connect-apps.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const executablePath = process.env.SAGAX_VERIFY_BROWSER_CHROME || process.env.SAGAX_CHROMIUM;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

  /** the manage page, opened on Installed, in one skin and one language */
  const openInstalled = async (page, skin, lang, tailnet) => {
    await page.goto(`${base}?view=manage&skin=${skin}&lang=${lang}&role=member&tailnet=${tailnet}`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-plugins-manage]", { timeout: 30_000 });
    // the link can be clicked before React hydrates it: retry a few times
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await page.click('[data-plugins-view="installed"]');
      try { await page.waitForSelector("[data-plugins-add]", { timeout: 5_000 }); return; } catch { /* retry */ }
    }
    await page.waitForSelector("[data-plugins-add]");
  };
  /** the row itself, close up: what the person sees, and only that */
  const shotRow = async (page, name) => {
    const row = page.locator("[data-tailnet-phase]").first();
    await row.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await row.screenshot({ path: join(outDir, `${prefix}-${name}.png`) });
    const phase = await row.getAttribute("data-tailnet-phase");
    const proxied = await row.getAttribute("data-tailnet-proxied");
    const text = (await row.innerText()).replace(/\s+/g, " ").trim();
    // their auth key must never be drawn, typed key included
    const leaked = /tskey-[a-z0-9-]{6,}/.test(text);
    console.log(`${name}: phase=${phase} proxied=${proxied} keyShown=${leaked} :: ${text.slice(0, 140)}`);
    return text;
  };

  for (const { lang, tag } of pages) {
    for (const { skin, scheme } of skins) {
      const page = await browser.newPage({ viewport: { width: 1200, height: 1200 }, deviceScaleFactor: 2, colorScheme: scheme });
      page.setDefaultTimeout(20_000);
      page.on("pageerror", (error) => console.error("page error:", error.stack));
      for (const { state, scheme: wanted } of states) {
        if (wanted !== scheme) continue;
        await openInstalled(page, skin, lang, state);
        await shotRow(page, `${tag}-${scheme}-${state}`);
      }
      if (scheme === "dark") {
        // the key form: an auth key typed as a secret, before it is sent
        await openInstalled(page, skin, lang, "off");
        await page.click("[data-tailnet-connect]");
        await page.fill("[data-tailnet-form] input", "tskey-auth-9f2aC7BdE1");
        await page.waitForTimeout(300);
        await shotRow(page, `${tag}-${scheme}-key-form`);
        // a secret field, and its value never read back out of the page
        const field = page.locator("[data-tailnet-form] input");
        const drawn = await page.locator("[data-tailnet-phase]").first().innerText();
        console.log(`${tag}-${scheme}-key-form: secretField=${await field.getAttribute("type") === "password"} drawnAsText=${drawn.includes("9f2aC7BdE1")}`);
        // the whole screen, to show the row sits with their own servers and is
        // not a banner of its own
        await openInstalled(page, skin, lang, "on");
        await page.locator('[role="dialog"]').first().screenshot({ path: join(outDir, `${prefix}-${tag}-${scheme}-screen.png`) });
      }
      await page.close();
    }
  }
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error);
  if (process.argv.includes("--log")) console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
