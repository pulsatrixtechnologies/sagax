// Headless comparison for docs/mockups/one-look.
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";


const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(root, "docs/mockups/one-look")));
const port = Number(arg("--port", "59174"));
if (port === 5173) throw new Error("port 5173 is never used");

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
console.log("gallery pid", vite.pid);
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/one-look.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const chrome = process.env.SAGAX_VERIFY_BROWSER_CHROME;
  browser = await chromium.launch(chrome ? { headless: true, executablePath: chrome } : { channel: "chrome", headless: true });
  for (const view of ["a", "b"]) {
    for (const scheme of ["light", "dark"]) {
      const page = await browser.newPage({ viewport: { width: 760, height: 940 }, colorScheme: scheme });
      page.on("pageerror", console.error);
      await page.goto(base + "?view=" + view + "&skin=" + (scheme === "dark" ? "pulsatrix" : "pulsatrix-light"), { waitUntil: "networkidle" });
      await page.waitForSelector("[data-skin-grid]", { timeout: 15000 });
      await page.locator("#comparison").screenshot({ path: join(outDir, view + "-" + scheme + ".png") });
      await page.close();
    }
  }
} catch (error) {
  console.error(error);
  console.error(log);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (vite.pid) {
    try { process.kill(vite.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}
