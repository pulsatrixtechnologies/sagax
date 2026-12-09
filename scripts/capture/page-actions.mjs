import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const out = process.argv[2];
if (!out) throw new Error("Usage: node scripts/capture/page-actions.mjs <output-directory> [port]");
const port = Number(process.argv[3] ?? 5938);
await mkdir(out, { recursive: true });
const origin = `http://127.0.0.1:${port}`;
const gallery = `${origin}/src/gallery/page-actions.html`;
const fixture = `${origin}/gallery/page-actions`;
const vite = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--config", "scripts/capture/fixtures/page-actions/vite.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { stdio: ["ignore", "pipe", "pipe"] });
let viteOutput = "";
vite.stdout.on("data", (chunk) => { viteOutput += String(chunk); });
vite.stderr.on("data", (chunk) => { viteOutput += String(chunk); });
const stopped = once(vite, "exit");
let chrome;
let browser;

async function untilServer() {
  const stop = Date.now() + 30_000;
  while (Date.now() < stop && vite.exitCode === null) {
    if (await fetch(gallery).then((response) => response.ok).catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Gallery did not start");
}

async function mode(page, query = "") {
  const response = await page.request.post(`${fixture}/setup?${query}`);
  if (!response.ok()) throw new Error(await response.text());
}

async function load(page, theme, query = "") {
  await page.goto(`${gallery}?theme=${theme}${query}`);
  const frame = page.frameLocator("iframe");
  await frame.locator("#summary").waitFor();
  await frame.locator("#summary").evaluate((input) => new Promise((resolve, reject) => {
    const deadline = Date.now() + 8_000;
    const check = () => {
      if (input.value) resolve();
      else if (Date.now() >= deadline) reject(new Error("The demo title did not load"));
      else setTimeout(check, 40);
    };
    check();
  }));
  return frame;
}

const shot = (page, name) => page.screenshot({ path: join(out, `${name}.png`) });
const editTitle = async (frame) => {
  await frame.getByLabel("Titre", { exact: true }).fill("Imprimante en réparation");
  await frame.getByRole("button", { name: "Enregistrer le titre" }).click();
};
const state = (frame, value) => frame.locator(`[data-action="renameTicket"] output[data-state="${value}"]`).waitFor();
async function verifyCounts(page, expected) {
  const result = await (await page.request.get(`${fixture}/counts`)).json();
  if (result.writes !== expected || result.turns !== 0) throw new Error(`Unexpected fixture counts: ${JSON.stringify(result)}`);
  return result;
}

try {
  await untilServer();
  chrome = await chromium.launchServer({ channel: "chrome", headless: true });
  browser = await chromium.connect(chrome.wsEndpoint());
  console.log(`Vite PID ${vite.pid}; Chrome PID ${chrome.process().pid}`);
  for (const theme of ["light", "dark"]) {
    const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: 1040, height: 760 } });
    const page = await ctx.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await mode(page);
    await load(page, theme, "&before=1");
    await shot(page, `before-read-only-${theme}`);
    let frame = await load(page, theme);
    await frame.getByLabel("Note", { exact: true }).fill("Connexion vérifiée et test de suivi terminé.");
    await frame.getByRole("button", { name: "Enregistrer la note" }).click();
    await frame.locator('[data-action="updateTimeNote"] output[data-state="accepted"]').waitFor();
    await editTitle(frame);
    await state(frame, "accepted");
    await shot(page, `after-both-accepted-${theme}`);
    console.log(`${theme}: both edits accepted ${JSON.stringify(await verifyCounts(page, 2))}`);

    await mode(page, "rule=ask");
    frame = await load(page, theme);
    await editTitle(frame);
    const card = page.locator("[data-cap-approval]");
    await card.waitFor();
    await shot(page, `forced-ask-${theme}`);
    await verifyCounts(page, 0);
    await page.waitForTimeout(660);
    await card.locator("[data-cap-allow]").click();
    await state(frame, "accepted");
    await verifyCounts(page, 1);

    await mode(page, "rule=deny");
    frame = await load(page, theme);
    await editTitle(frame);
    await state(frame, "refused");
    await shot(page, `forced-deny-${theme}`);
    await verifyCounts(page, 0);

    await mode(page);
    frame = await load(page, theme);
    await ctx.setOffline(true);
    await editTitle(frame);
    await frame.getByText("En attente", { exact: true }).waitFor();
    await shot(page, `forced-offline-${theme}`);
    await fetch(`${fixture}/product`, { method: "POST" });
    await ctx.setOffline(false);
    await state(frame, "conflict");
    const draft = await frame.getByLabel("Titre", { exact: true }).inputValue();
    if (draft !== "Imprimante en réparation") throw new Error("The draft was lost");
    await shot(page, `after-reconnect-conflict-${theme}`);
    console.log(`${theme}: Ask, Deny and offline conflict checked ${JSON.stringify(await verifyCounts(page, 0))}`);

    await mode(page, "drop=1");
    frame = await load(page, theme);
    await editTitle(frame);
    await state(frame, "unknown");
    await shot(page, `forced-response-lost-${theme}`);
    await verifyCounts(page, 1);
    await ctx.close();
  }
} catch (error) {
  console.error(error);
  console.error(viteOutput.slice(-4_000));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  await chrome?.close().catch(() => undefined);
  if (vite.exitCode === null && vite.pid) process.kill(vite.pid, "SIGTERM");
  await stopped;
}
