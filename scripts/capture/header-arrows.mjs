#!/usr/bin/env node
/**
 * Captures of the conversation header's back/forward pair (#9513), on the
 * real desktop shell (src/gallery/desktop-top.html, grok layout, the one
 * whose header opens with the pair). The window is never shown.
 * Port 5173 is refused. The server this script starts is stopped by its pid.
 *
 *   node scripts/capture/header-arrows.mjs [--out DIR] [--port N]
 *     [--repo DIR] [--plain]
 *
 *   --plain  only the default header (works on a checkout without the pair's
 *            component), for the before shot.
 *   --repo   serve another checkout than this script's own.
 *
 * Writes the three states beside notes.json: the default header with the
 * pair, the header in Customize mode with the eye on the pair, and the
 * header with the pair hidden by the saved layout.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "dist-gallery", "header-arrows")));
const repo = resolve(arg("--repo", here));
const plain = process.argv.includes("--plain");
const port = Number(arg("--port", "5897"));
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 5173) throw new Error("port 5173 is never used");

// A saved layout hiding the pair, as the Customize mode's Save writes it.
const hiddenLayout = JSON.stringify({
  version: 1,
  zones: {
    conversationHeader: {
      order: ["historyArrows", "title", "botPanel", "exportMenu", "liveCall", "tasks"],
      hidden: ["historyArrows"],
    },
  },
});

const server = `
  import { createServer } from "vite";
  const vite = await createServer({
    configFile: "vite.gallery.config.ts",
    cacheDir: "dist-gallery/.vite-header-arrows-${port}",
    optimizeDeps: { entries: ["src/gallery/desktop-top.html"] },
    server: { hmr: false, watch: null, host: "127.0.0.1", port: ${port}, strictPort: true },
  });
  await vite.listen();
  process.send("ready");
`;
const vite = spawn(process.execPath, ["--input-type=module", "-e", server], {
  cwd: repo, stdio: ["ignore", "inherit", "inherit", "ipc"],
});
const ready = new Promise((resolveReady, reject) => {
  vite.once("message", resolveReady);
  vite.once("error", reject);
  vite.once("exit", () => reject(new Error("Gallery exited before startup")));
});
console.log(`vite pid ${vite.pid} port ${port} repo ${repo}`);

let browser;
const notes = [];
const errors = [];
async function open(base, params, { hidePair = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  if (hidePair) {
    await page.addInitScript((value) => {
      localStorage.setItem("sagax.uiLayout.v1", value);
    }, hiddenLayout);
  }
  const query = new URLSearchParams({ layout: "grok", os: "darwin", panel: "closed", skin: "reference-light", ...params });
  await page.goto(base + "?" + query, { timeout: 60000 });
  await page.locator("[data-chat-header-bar]").waitFor();
  await page.locator("[data-desktop-strip]").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(450);
  return page;
}

try {
  await ready;
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const base = "http://127.0.0.1:" + port + "/src/gallery/desktop-top.html";

  {
    const page = await open(base);
    const count = await page.locator("[data-history-back], [data-history-forward]").count();
    notes.push({ shot: "default", pairButtons: count });
    assert.equal(count, 2);
    await page.screenshot({ path: join(outDir, plain ? "before-default.png" : "after-default.png") });
    await page.close();
  }

  if (!plain) {
    {
      // The way a person opens the mode: right click on the pair, then the
      // menu's Customize row (M-20261129-029).
      const page = await open(base);
      await page.locator('[data-ui-movable="historyArrows"]').waitFor();
      const box = await page.locator('[data-ui-movable="historyArrows"]').boundingBox();
      assert.ok(box);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
      await page.locator("[data-ui-customize-menu] [data-ui-customize-menu-action]").waitFor();
      await page.locator("[data-ui-customize-menu] [data-ui-customize-menu-action]").click();
      await page.locator('[data-ui-customize-chrome]').waitFor();
      // The bar opens beside the element pointed at.
      await page.locator('[data-ui-customize-bar="historyArrows"] [data-ui-movable-hide]').waitFor();
      notes.push({ shot: "customize-mode", eye: true });
      await page.screenshot({ path: join(outDir, "after-customize-mode.png") });
      await page.close();
    }
    {
      const page = await open(base, {}, { hidePair: true });
      const count = await page.locator("[data-history-back], [data-history-forward]").count();
      notes.push({ shot: "hidden", pairButtons: count });
      assert.equal(count, 0);
      await page.screenshot({ path: join(outDir, "after-hidden.png") });
      await page.close();
    }
  }

  assert.deepEqual(errors, []);
  await writeFile(join(outDir, "notes.json"), JSON.stringify(notes, null, 2));
} finally {
  await browser?.close();
  vite.kill();
}