// #10223, three scenes of the real app on the verification server (fake
// engine), a headless Chrome, synthetic text, in French:
//   topic    "Nouveau sujet" picked in the sidebar's bot menu;
//   mention  "@" for a PDF sent before the bot's newest topic, still on screen;
//   palette  "Projets" typed in the command palette, Projects on.
//
//   node --experimental-strip-types scripts/capture/new-topic-mentions.ts <outdir> [--tag before|after] [--only light-1440,...]
// <outdir> outside the repository: Vite reloads the page when a picture lands in it.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

import { launchVerificationServer, runControlOmb } from "../control-omb.ts";
import { fixtureApi, mountPreview } from "../testing/preview-fixture.ts";

const args = process.argv.slice(2);
const flag = (name: string) => { const index = args.indexOf(name); return index >= 0 ? args.splice(index, 2)[1] : undefined; };
const tag = flag("--tag") ?? "after";
const only = flag("--only")?.split(",");
const outDir = resolve(args[0] ?? "output/new-topic-mentions");
mkdirSync(outDir, { recursive: true });

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const CASES = [
  { id: "light-1440", width: 1440, height: 900, scheme: "light" },
  { id: "dark-1440", width: 1440, height: 900, scheme: "dark" },
  { id: "light-390", width: 390, height: 844, scheme: "light" },
  { id: "dark-390", width: 390, height: 844, scheme: "dark" },
] as const;

const fixture = await launchVerificationServer({ ...process.env });
process.once("exit", () => { try { fixture.child.kill("SIGTERM"); } catch { /* already gone */ } });
const url = fixture.info.url;
const api = fixtureApi(url, { headers: { origin: url } });
const cli = (...rest: string[]) => runControlOmb([...rest, "--url", url]) as Promise<any>;
const terms = await api("GET", "/api/me/terms");
if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
await api("PUT", "/api/me/achievements/settings", { settings: { toasts: false } });
const ui = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__new-topic.html", title: "New topic", logLevel: "error" });
const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  for (const shot of CASES) {
    if (only && !only.includes(shot.id)) continue;
    const { bot } = await cli("new-bot", "--name", "Orla");
    const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: 2, colorScheme: shot.scheme });
    page.setDefaultTimeout(300_000);
    await page.addInitScript(() => {
      localStorage.setItem("omb-show-threads", "0");
      localStorage.setItem("omb-language", "fr");
      localStorage.setItem("omb-skin-mode", "auto");
      localStorage.setItem("sagax.interfaceLayout.v1", "sagax");
      localStorage.setItem("sagax.projects.v1", "on");
    });
    page.on("pageerror", (error) => console.log(`page error: ${error.message}`));
    const save = async (scene: string, seen: unknown) => {
      console.log(`${tag} ${scene} ${shot.id}: ${JSON.stringify(seen)}`);
      await page.screenshot({ path: join(outDir, `${tag}-${scene}-${shot.id}.png`) });
    };
    const phone = shot.width < 600;
    const drawer = async () => { if (phone) { await page.getByRole("button", { name: "Ouvrir la liste des bots" }).click(); await page.waitForTimeout(600); } };
    const topics = async () => ((await api("GET", "/api/bots")).bots ?? []).find((row: { id: string }) => row.id === bot.id)?.tasks?.length;
    const composer = page.locator("textarea").first();
    const send = async (text: string) => {
      await composer.fill(text);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(500);
      await cli("wait", "--bot", bot.id, "--timeout", "30");
      await page.waitForTimeout(1_000);
    };

    await page.goto(ui.previewUrl, { waitUntil: "commit" });
    await composer.waitFor();
    await page.evaluate((id) => document.querySelector<HTMLElement>(`[data-sidebar-bot-row="${id}"]`)?.click(), bot.id);
    await page.waitForTimeout(1_500);
    await page.locator('input[type="file"]').first().setInputFiles({ name: "Budget de la fête.pdf", mimeType: "application/pdf", buffer: PDF });
    await page.waitForTimeout(1_000);
    await send("Voici le budget de la fête.");

    const before = await topics();
    await drawer();
    await page.locator(`[data-sidebar-bot-row="${bot.id}"]`).first().click({ button: "right" });
    await page.locator('[data-menu-item="new-topic"]').click();
    await page.waitForTimeout(1_500);
    if (phone) { await page.keyboard.press("Escape"); await page.waitForTimeout(600); }
    await save("topic", { topicsBefore: before, topicsAfter: await topics() });

    // the same place before and after the fix: the topic is made on the server
    if (await topics() === before) await api("POST", `/api/bots/${bot.id}/tasks`, {});
    await page.reload({ waitUntil: "commit" });
    await composer.waitFor();
    await page.waitForTimeout(1_500);
    await send("Merci, on continue.");
    // as on a device that did not start the topic itself: read back, the
    // earlier topic is drawn above (src/lib/fresh-topic.ts startedByNewChat)
    await page.evaluate(() => { localStorage.removeItem("sagax.newChatTopics.v1"); localStorage.removeItem("sagax.newChat.v1"); });
    await page.reload({ waitUntil: "commit" });
    await composer.waitFor();
    await page.waitForTimeout(1_500);
    // read back to the first topic, as a person looking at the document
    const pdf = page.locator("[data-transcript-viewport]").getByText("Budget de la fête").first();
    for (let tries = 0; tries < 60 && !(await pdf.isVisible().catch(() => false)); tries += 1) {
      await page.locator("[data-transcript-viewport]").evaluate((pane) => { pane.scrollTop = 0; pane.dispatchEvent(new Event("scroll")); });
      await page.waitForTimeout(500);
    }
    await pdf.scrollIntoViewIfNeeded({ timeout: 20_000 });
    await composer.fill("Compare avec @bud");
    await page.waitForTimeout(2_000);
    await save("mention", { offered: await page.locator("[data-mention-index]").allInnerTexts(), pdfOnScreen: await page.locator("[data-transcript-viewport]").getByText("Budget de la fête").count() });
    await composer.fill("");

    await page.keyboard.press("Meta+k");
    await page.waitForTimeout(600);
    await page.keyboard.type("Projets");
    await page.waitForTimeout(1_500);
    await save("palette", { rows: await page.locator("[role=dialog] [role=option], [data-palette-row]").allInnerTexts() });
    await page.close();
  }
} finally {
  await browser.close();
  await ui.close();
  await fixture.close();
}
process.exit(0);
