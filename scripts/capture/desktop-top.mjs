#!/usr/bin/env node
/**
 * Headless captures of the desktop conversation header
 * (src/gallery/desktop-top.html). The window is never shown.
 * Port 5173 is refused. The server this script starts is stopped by its pid.
 *
 *   node scripts/capture/desktop-top.mjs [--out DIR] [--port N] [--only SUBSTRING]
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "dist-gallery", "desktop-top")));
const port = Number(arg("--port", "5896"));
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 5173) throw new Error("port 5173 is never used");
const only = arg("--only", "");

const shots = [];
for (const [layout, family] of Object.entries({ sagax: "pulsatrix", grok: "reference", claude: "claude", dots: "dots" })) {
  for (const theme of ["light", "dark"]) {
    const skin = layout === "sagax" && theme === "dark" ? family : `${family}-${theme}`;
    for (const panel of ["open", "closed"]) {
      for (const platform of ["darwin", "win32"]) {
        shots.push({ screen: layout, panel, platform, theme, skin });
      }
    }
  }
}

for (const platform of ["darwin", "win32"]) {
  shots.push({ screen: "retro98", platform, panel: "closed", theme: "dark", skin: "retro98" });
}

// Keep dependency optimization private when node_modules is shared by worktrees.
const server = `
  import { createServer } from "vite";
  const vite = await createServer({
    configFile: "vite.gallery.config.ts",
    cacheDir: "dist-gallery/.vite-top-gallery-${port}",
    optimizeDeps: { entries: ["src/gallery/desktop-top.html"] },
    server: { hmr: false, watch: null, host: "127.0.0.1", port: ${port}, strictPort: true },
  });
  await vite.listen();
  process.send("ready");
`;
const vite = spawn(process.execPath, ["--input-type=module", "-e", server], {
  cwd: here, stdio: ["ignore", "inherit", "inherit", "ipc"],
});
const ready = new Promise((resolveReady, reject) => {
  vite.once("message", resolveReady);
  vite.once("error", reject);
  vite.once("exit", () => reject(new Error("Gallery exited before startup")));
});
console.log(`vite pid ${vite.pid} port ${port}`);
let browser;
async function verifyGeometry(page, platform) {
  const result = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
    const strip = rect("[data-desktop-strip]");
    const mac = Boolean(document.querySelector('[data-desktop-strip="mac-inset"]'));
    const drag = mac ? rect("[data-chat-header-bar]") : rect("[data-desktop-strip] > [data-window-drag]");
    const panel = rect("[data-panel-bot], [data-panel-card]");
    const chat = rect(".app-content-frame");
    const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const buttons = [...document.querySelectorAll("button")].map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
    const regions = [...document.querySelectorAll("body *")]
      .filter(el => {
        const style = getComputedStyle(el);
        return (style.getPropertyValue("-webkit-app-region") || style.getPropertyValue("app-region")) === "drag";
      })
      .map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
    const actions = [...document.querySelectorAll("[data-chat-header-bar] button")].map(el => el.getBoundingClientRect()).filter(r => r.width);
    return {
      height: chat.top,
      headerDrags: regions.some(region => region.top === drag.top && region.width === drag.width),
      grip: [drag.left, drag.width, innerWidth - drag.right],
      dragCount: regions.length,
      collision: (mac
        ? buttons.some(r => overlaps(strip, r)) || [...document.querySelectorAll("[data-chat-header-bar] button, [data-sidebar-head] button, [data-mac-sidebar]")]
          .some(el => getComputedStyle(el).webkitAppRegion !== "no-drag")
        : regions.some(region => buttons.some(r => overlaps(region, r)))) || actions.some((a, i) => actions.slice(i + 1).some(b => overlaps(a, b))),
      panelFits: !panel || (panel.width >= 280 && panel.right <= innerWidth && !overlaps(chat, panel)),
    };
  });
  assert.equal(result.height, platform === "darwin" ? 0 : 28);
  const [, width, right] = result.grip;
  assert.ok(width >= 48 && result.headerDrags, JSON.stringify(result));
  if (platform === "win32") {
    assert.ok(right >= 132);
    assert.equal(result.dragCount, 1);
  }
  assert.equal(result.collision, false);
  assert.ok(result.panelFits, JSON.stringify(result));
}

async function exercise(page, platform, screen) {
  const toggle = page.locator("[data-chat-bot-panel], [data-dots-thread-head]");
  const panel = page.locator("[data-panel-bot], [data-panel-card]");
  const collapse = page.getByRole("button", { name: "Collapse sidebar", exact: true });
  if (await collapse.count()) await collapse.first().click();
  for (const width of [780, 480]) {
    await page.setViewportSize({ width, height: 780 });
    await page.waitForTimeout(300);
    const label = await toggle.getAttribute("aria-label");
    assert.ok(label);
    for (const escape of [false, true]) {
      await toggle.click();
      await panel.waitFor();
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      assert.notEqual(await toggle.getAttribute("aria-label"), label);
      assert.equal(await page.locator("[data-bot-panel-close]").count(), 0);
      if (!escape) {
        await page.waitForTimeout(350);
        await verifyGeometry(page, platform);
        await page.screenshot({ path: join(outDir, "narrow", screen + "-" + platform + "-" + width + ".png") });
        await toggle.click();
      } else {
        await page.keyboard.press("Escape");
      }
      await panel.waitFor({ state: "detached" });
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.ok(await toggle.evaluate(el => document.activeElement === el));
    }
  }
}

async function exerciseCall(page, base, params, name) {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  params.set("active", "own");
  await page.goto(base + "?" + params, { timeout: 60000 });
  await page.locator("[data-voice-end]").waitFor();
  await page.evaluate(() => document.fonts.ready);
  const failures = [];
  assert.equal(await page.locator("[data-panel-bot], [data-panel-card]").count(), Number(params.get("panel") === "open"));
  assert.equal(await page.locator("[data-desktop-strip]").count(), Number(Boolean(params.get("os"))));
  for (const sidebar of ["expanded", "collapsed"]) {
    if (sidebar === "collapsed") {
      const collapse = page.getByRole("button", { name: "Collapse sidebar", exact: true });
      await collapse.first().waitFor({ timeout: 5000 });
      await collapse.first().click();
    }
    for (const width of [1440, 900, 780, 640, 480]) {
      await page.setViewportSize({ width, height: 850 });
      await page.waitForTimeout(400);
      const blocked = await page.evaluate(() => {
        const row = document.querySelector("[data-voice-pill-row]");
        const missing = ["avatar", "gear", "transcript-toggle", "mute", "end"].filter(id => !row?.querySelector("[data-voice-" + id + "]"));
        for (const button of row?.querySelectorAll("button") ?? []) {
          const r = button.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          const bounds = row.getBoundingClientRect();
          if (!button.contains(hit) || r.left < bounds.left || r.right > bounds.right) missing.push(button.getAttribute("aria-label"));
        }
        return missing;
      });
      const file = [name, sidebar, width].join("-");
      await page.screenshot({ path: join(outDir, "calls", file + ".png") });
      if (blocked.length) failures.push([file, blocked]);
    }
    await page.setViewportSize({ width: 1440, height: 850 });
  }
  assert.deepEqual(failures, []);
  assert.deepEqual(errors, []);
}

try {
  await ready;
  const { chromium } = await import("playwright");
  await mkdir(join(outDir, "narrow"), { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const base = "http://127.0.0.1:" + port + "/src/gallery/desktop-top.html";
  const matches = shots.filter(({ screen, platform, panel, theme }) => [screen, platform, panel, "1440", theme].join("-").includes(only));
  assert.ok(matches.length || only === "calls");
  for (const { screen, platform, theme, panel, skin } of matches) {
    const file = [screen, platform, panel, "1440", theme].join("-");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    try {
      const params = new URLSearchParams({ layout: screen, os: platform, panel, skin, active: "1" });
      await page.goto(base + "?" + params, { timeout: 60000 });
      await page.locator("[data-chat-header-bar]").waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(450);
      // Chrome has no native macOS caption. Mark its actual reserved positions.
      if (platform === "darwin") await page.evaluate(() => {
        for (const [i, color] of ["#ff605c", "#ffbd44", "#00ca4e"].entries()) {
          const light = document.createElement("div");
          light.style.cssText = "position:fixed;z-index:100;border-radius:50%;width:14px;height:14px;top:" + (document.querySelector(".r98w-top") ? 7 : 16) + "px";
          light.style.left = 16 + i * 20 + "px";
          light.style.background = color;
          document.body.append(light);
        }
      });
      assert.equal(await page.locator("[data-panel-bot], [data-panel-card]").count(), Number(panel === "open"));
      await page.locator('[data-chathead-controls] [data-live-chip="call"]').waitFor();
      await page.locator('[data-chathead-controls] [data-share-pill="shared"]').waitFor();
      assert.equal(await page.locator("[data-conversation-menu]").count(), 1);
      if (screen === "retro98") {
        await page.locator(".r98w-titlebar").waitFor();
        assert.equal(await page.locator("[data-desktop-strip]:visible, [data-window-caption]:visible").count(), 0);
        const title = await page.locator(".r98w-titlebar").boundingBox();
        assert.equal(title.y, 0);
        assert.equal(title.height, 28);
      } else await verifyGeometry(page, platform);
      await page.screenshot({ path: join(outDir, file + ".png") });
      if (panel === "closed" && screen !== "retro98") {
        await page.locator("[data-conversation-menu]").click();
        await page.locator("[data-follow-up]").waitFor();
        await page.waitForTimeout(250);
        await page.screenshot({ path: join(outDir, file + "-menu.png") });
        await page.keyboard.press("Escape");
      }
      if (theme === "light" && panel === "closed") await exercise(page, platform, screen);
      if (screen === "sagax" && theme === "light" && platform === "win32") {
        params.set("locale", "fr");
        await page.goto(base + "?" + params);
        await page.getByRole("button", { name: panel === "open" ? "Masquer les détails" : "Détails", exact: true }).waitFor();
      }
      assert.deepEqual(errors, []);
      console.log("PASS", file);
    } catch (error) {
      console.error("FAIL", file, error.stack);
      process.exitCode = 1;
    } finally {
      await page.close();
    }
  }
  if (!only || only === "calls") {
    await mkdir(join(outDir, "calls"), { recursive: true });
    for (const { screen, platform, theme, panel, skin } of shots) {
      if (platform !== "win32" || screen === "retro98") continue;
      for (const os of screen === "dots" ? [platform, ""] : [platform]) {
        const name = [screen, os || "web", theme, panel].join("-");
        const page = await browser.newPage({ viewport: { width: 1440, height: 850 }, colorScheme: theme });
        page.setDefaultTimeout(8000);
        try {
          await exerciseCall(page, base, new URLSearchParams({ layout: screen, os, panel, skin }), name);
          console.log("PASS", name);
        } catch (error) {
          console.error("FAIL", name, error.message);
          process.exitCode = 1;
        } finally {
          await page.close();
        }
      }
    }
  }
  if (!only) {
    for (const width of [390, 1440]) {
      const web = await browser.newPage({ viewport: { width, height: 860 } });
      await web.goto(base + "?panel=closed");
      await web.locator("[data-chat-header-bar]").waitFor();
      assert.equal(await web.locator("[data-desktop-strip]").count(), 0);
      await web.close();
      console.log("PASS web", width);
    }
  }
} finally {
  await browser?.close();
  if (vite.pid && vite.exitCode === null && !vite.signalCode) process.kill(vite.pid, "SIGTERM");
}
