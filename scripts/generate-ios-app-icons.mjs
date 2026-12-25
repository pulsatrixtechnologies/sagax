#!/usr/bin/env node
// The iPhone and iPad app icons: the desktop's choices (Settings >
// Appearance > App icon), drawn by the desktop's own renderer in a headless
// browser (src/gallery/ios-app-icons.tsx) and written where iOS takes them:
// one alternate icon set and one picker thumbnail per choice, the Swift list,
// the names in the app's languages and the build setting in ios/project.yml.
// Nothing is drawn here. Run after the desktop list or a mascot changes.
//
//   node scripts/generate-ios-app-icons.mjs [--port N]
//   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeRgbPng } from "./app-icon.mjs";
import {
  ASSET_DIR, CATALOG_SWIFT, DEFAULT_ID, ICON_SIZE, PREVIEW_SIZE, PROJECT_SPEC, STRINGS_TABLE,
  folderContents, iconContents, iconName, previewContents, previewName, projectSpec, stringTable, swiftCatalog,
} from "./ios-app-icons.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = process.argv.indexOf("--port");
const port = Number(at >= 0 ? process.argv[at + 1] : 5196);
const file = (relative, content) => {
  const target = path.join(root, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
};

const vite = spawn(
  process.execPath,
  [path.join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const url = `http://127.0.0.1:${port}/src/gallery/ios-app-icons.html`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    try { if ((await fetch(url)).status < 500) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error("the gallery did not start");
    await new Promise((done) => setTimeout(done, 500));
  }
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  const executablePath = process.env.SAGAX_VERIFY_BROWSER_CHROME;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: "chrome" }) });
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.error("page error:", error.stack));
  await page.route("**/api/**", (route) => route.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__iosIconChoices, null, { timeout: 120_000 });
  const choices = await page.evaluate(() => window.__iosIconChoices);

  rmSync(path.join(root, ASSET_DIR), { recursive: true, force: true });
  file(`${ASSET_DIR}/Contents.json`, folderContents());
  for (const { id } of choices) {
    const sizes = id === DEFAULT_ID ? [PREVIEW_SIZE] : [PREVIEW_SIZE, ICON_SIZE];
    const drawn = await page.evaluate(([choice, wanted]) => window.__iosIcon(choice, wanted), [id, sizes]);
    const png = (index) => encodeRgbPng(sizes[index], sizes[index], Buffer.from(drawn[index], "base64"));
    file(`${ASSET_DIR}/${previewName(id)}.imageset/Contents.json`, previewContents());
    file(`${ASSET_DIR}/${previewName(id)}.imageset/preview.png`, png(0));
    if (iconName(id)) {
      file(`${ASSET_DIR}/${iconName(id)}.appiconset/Contents.json`, iconContents());
      file(`${ASSET_DIR}/${iconName(id)}.appiconset/icon.png`, png(1));
    }
    console.log(id);
  }

  const words = (name) => JSON.parse(readFileSync(path.join(root, "src/locales", `${name}.json`), "utf8"));
  file(STRINGS_TABLE, stringTable(choices, { en: words("en"), fr: words("fr"), "pt-BR": words("pt-br") }));
  file(CATALOG_SWIFT, swiftCatalog(choices));
  file(PROJECT_SPEC, projectSpec(readFileSync(path.join(root, PROJECT_SPEC), "utf8"), choices));
  console.log(`${choices.length} choices written`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-4000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
