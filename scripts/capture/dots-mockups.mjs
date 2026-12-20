import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "docs", "mockups", "dots")));
const port = Number(arg("--port", "5683"));
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 5173) throw new Error("Invalid gallery port");
async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (vite.exitCode !== null) throw new Error("Gallery server exited");
    try {
      const res = await fetch(url);
      if (res.ok && vite.exitCode === null) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`gallery did not start at ${url}`);
}
const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
const logVite = (chunk) => {
  const text = String(chunk);
  if (/error|Error|failed|Failed/i.test(text)) process.stderr.write(text);
};
vite.stdout?.on("data", logVite);
vite.stderr?.on("data", logVite);
console.log(`vite pid ${vite.pid} port ${port}`);
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/dots-mockups.html`;
  await waitForServer(base);
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const filters = arg("--only", "").split(",");
  for (const theme of ["light", "dark"]) {
    for (const screen of ["review", "profile", "welcome", "sidebar", "browser", "file"]) {
      for (const proposal of ["current", "a", "b", "c"]) {
        const file = `${screen}-${proposal}-${theme}.png`;
        if (!filters.some(filter => file.includes(filter))) continue;
        const page = await browser.newPage({
          viewport: { width: 1440, height: 900 }, colorScheme: theme, locale: "en-CA",
        });
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        await page.goto(`${base}?screen=${screen}&proposal=${proposal}&skin=dots-${theme}`);
        await page.waitForSelector("[data-dots-list-head]");
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(450);
        if (errors.length) throw new Error(errors.join("\n"));
        await page.screenshot({ path: join(outDir, file), animations: "disabled" });
        console.log(file);
        await page.close();
      }
    }
  }
} finally {
  try {
    await browser?.close();
  } finally {
    vite.kill("SIGTERM");
  }
}
