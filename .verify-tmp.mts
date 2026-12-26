import { createRequire } from "node:module";
import { launchVerificationServer, runControlOmb } from "/home/user/Sagax/scripts/control-omb.ts";
import { fixtureApi } from "/home/user/Sagax/scripts/testing/preview-fixture.ts";
const { chromium } = createRequire("/home/user/Sagax/package.json")("playwright");
const OUT = "/tmp/claude-0/s/576805534969/scratchpad/shots";
const fixture = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, undefined, undefined, undefined, "/home/user/Sagax/dist");
process.once("exit", () => { try { fixture.child.kill("SIGTERM"); } catch {} });
const url = fixture.info.url;
const api = fixtureApi(url, { headers: { origin: url } });
const terms = await api("GET", "/api/me/terms");
if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
await api("PUT", "/api/me/achievements/settings", { settings: { toasts: false } });
await api("PUT", "/api/config", { onboarding: { completedAt: new Date().toISOString() } }).catch((e) => console.log("onboarding", e.message));
await runControlOmb(["new-bot", "--name", "Orla", "--url", url]);
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const FAMILY: Record<string, [string, string]> = { sagax: ["sagax-light", "sagax-dark"], claude: ["claude-light", "claude-dark"], grok: ["reference-light", "reference-dark"], dots: ["dots-light", "dots-dark"] };
const open = async (layout: string, lang: string, scheme: "light" | "dark", width: number) => {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, colorScheme: scheme });
  await context.addInitScript(([layout, lang, skin]) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("omb-language", lang);
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    localStorage.setItem("omb-skin", skin);
  }, [layout, lang, FAMILY[layout]![scheme === "light" ? 0 : 1]] as const);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("page error", e.message));
  await page.goto(url);
  await page.waitForSelector("textarea", { timeout: 60_000 });
  await page.waitForTimeout(1500);
  const skip = page.getByRole("button", { name: /^(Skip tour|Passer la visite|Ignorer la visite)/i });
  if (await skip.count()) { await skip.first().click(); await page.waitForTimeout(600); }
  if (await page.locator(".fixed.inset-0.z-50").count()) console.log("overlay still up", (await page.locator(".fixed.inset-0.z-50").first().innerText()).slice(0, 80));
  return { context, page };
};

const layoutNow = (page: any) => page.evaluate(() => localStorage.getItem("sagax.interfaceLayout.v1"));
const stored = (page: any) => page.evaluate(() => localStorage.getItem("sagax.pastChatsChord.v1"));
const blur = (page: any) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
const openSheet = async (page: any) => { await blur(page); await page.keyboard.press("Control+/"); await page.waitForSelector("[data-shortcut-columns]", { timeout: 10_000 }); await page.waitForTimeout(400); };
for (const lang of ["en", "fr"]) for (const scheme of ["light", "dark"] as const) for (const width of [1440, 768, 390]) {
  const { context, page } = await open("dots", lang, scheme, width);
  const tag = `${lang}-${scheme}-${width}`;
  const row = page.locator('[data-shortcut="search-past-chats"]');
  await openSheet(page);
  const heights: number[] = [];
  const measure = async (name: string) => { heights.push(Math.round((await row.boundingBox())!.height)); await row.screenshot({ path: `${OUT}/${name}-${tag}.png` }); };
  await measure("a");
  // keyboard only: Assign, then Enter and Space on Cancel
  await row.getByRole("button").focus(); await page.keyboard.press("Enter"); await measure("b");
  const cancel: string[] = [await row.getByRole("button").innerText()];
  await page.keyboard.press("Enter"); cancel.push(await row.getByRole("button").innerText());
  await page.keyboard.press("Enter"); await page.keyboard.press("Space"); await page.waitForTimeout(100); cancel.push(await row.getByRole("button").innerText());
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+k"); await measure("c");
  const used = await row.getByRole("status").innerText();
  await page.keyboard.press("Control+v"); await measure("d");
  const reserved = await row.getByRole("status").innerText();
  const cut = await row.getByRole("status").evaluate((e: any) => e.scrollWidth > e.clientWidth + 1);
  await page.keyboard.press("Control+Shift+F"); await measure("e");
  // close button while recording, from the keyboard
  await row.getByRole("button").click(); await row.getByRole("button").focus(); await page.keyboard.press("Enter");
  await page.locator('dialog button[aria-label]').first().focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  const closed = (await page.locator("[data-shortcut-columns]").count()) === 0;
  await openSheet(page); await row.getByRole("button").focus(); await page.keyboard.press("Enter"); await page.keyboard.press("Control+Shift+F");
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  // past-chat search, empty
  await blur(page); await page.keyboard.press("Control+Shift+F"); await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/z-empty-${tag}.png` });
  const empty = await page.locator("[data-command-palette]").innerText();
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  // with the bot panel open: both chords
  await page.locator("[data-chat-bot-panel], [data-dots-thread-head]").first().click(); await page.waitForTimeout(800);
  const panel = await page.evaluate(() => Array.from(document.querySelectorAll("[role=dialog]"), (e) => (e.matches("[data-dots-profile-card]") ? "card" : e.className.includes("app-docked-panel") ? "docked" : "other")).join(","));
  await blur(page); await page.keyboard.press("Control+Shift+F"); await page.waitForTimeout(500);
  const searched = await page.locator("[data-command-palette]").count();
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  if (!(await page.locator("[data-dots-profile-card], .app-docked-panel").count())) { await page.locator("[data-chat-bot-panel], [data-dots-thread-head]").first().click(); await page.waitForTimeout(800); }
  const still = await page.locator("[data-dots-profile-card], .app-docked-panel").count();
  await blur(page); await page.keyboard.press("Control+Shift+B"); await page.waitForTimeout(600);
  console.log(tag, JSON.stringify({ heights: heights.join("/"), cancel: cancel.join(">"), used, reserved, cut, closed, stored: await stored(page), empty: empty.replace(/\s+/g, " "), panel, searched, still, layout: await layoutNow(page) }));
  await context.close();
}
await browser.close(); await fixture.close(); process.exit(0);
