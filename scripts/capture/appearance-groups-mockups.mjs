// Headless comparison for docs/mockups/appearance-groups.
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";


const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(root, "docs/mockups/appearance-groups")));
const port = Number(arg("--port", "59382"));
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

const failures = [];
let baseline;
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/appearance-groups-mockups.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const chrome = process.env.SAGAX_VERIFY_BROWSER_CHROME;
  browser = await chromium.launch(chrome ? { headless: true, executablePath: chrome } : { channel: "chrome", headless: true });
  for (const view of ["before","a","b","c"]) {
    for (const scheme of ["light", "dark"]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: scheme });
      page.on("pageerror", error => { console.error(error); failures.push(error); });
      await page.goto(base + "?view=" + view + "&scheme=" + scheme, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-skin-grid]", { timeout: 15000 });
      await page.screenshot({ path: join(outDir, view + "-" + scheme + ".png") });
      if (view !== "before") {
        if (view === "b") await page.locator("nav button[aria-expanded]").click();
        const seen = new Set();
        for (const tab of await page.locator("[data-tab]").all()) {
          await tab.evaluate(button => button.click());
          const index = await tab.getAttribute("data-tab");
          const visible = await page.locator("[data-settings-row]:not([data-settings-row=themeCustomize]):visible").evaluateAll(nodes => nodes.filter(n => n.dataset.settingsRow !== "interfacePresets" || n.querySelector("[data-skin-grid]").getClientRects().length).map(n => n.dataset.settingsRow));
          console.log(view, index, visible.join(" "));
          if (!visible.length || await page.locator("article").evaluate(el => el.scrollWidth > el.clientWidth)) throw Error("Empty or overflowing group");
          for (const id of visible) {
            if (seen.has(id)) throw Error("Repeated setting " + id);
            seen.add(id);
          }
          if ((view === "a" && index === "1") || (view === "b" && index === "2") || (view === "c" && index === "3")) {
            await page.screenshot({ path: join(outDir, view + "-detail-" + scheme + ".png") });
          }
          for (const [parent, child] of [["botReplyBubbles","botBubbleAccent"], ["followUpSuggestions","personalize.composerSuggestions"], ["usagePillInBar","usagePillShape.messageBar"], ["personalize.hideSidebarAvatars","keepAvatarOnFailure"]]) {
            if (!visible.includes(parent)) continue;
            const toggle = page.locator('[data-settings-row="' + parent + '"] [role=switch]');
            const dependent = page.locator('[data-settings-row="' + child + '"]');
            await dependent.waitFor({ state: "visible", timeout: 2000 });
            await toggle.evaluate(button => button.click());
            await dependent.waitFor({ state: "hidden", timeout: 2000 });
            await toggle.evaluate(button => button.click());
          }
        }
        const keys = [...seen].sort().join(" ");
        baseline ??= keys;
        if (keys !== baseline) throw Error("Different settings between studies: " + keys);
        console.log(view, scheme, seen.size, "distinct visible choices, dependency checks passed");
      }
      await page.close();
    }
  }
  if (failures.length) throw failures[0];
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
