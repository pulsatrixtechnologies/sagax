// The scenes of the README, each one a scenario played on the real app (demo fixture only).
// Usage: node scenes.mjs <scene> <dark|light>
import { spawn } from "node:child_process";
import { launch, sleep, writeScene, streamedScene, WT } from "./lib.mjs";
import { runScene } from "./build.mjs";
const [which, theme = "dark"] = process.argv.slice(2);
const themes = [theme];
const browser = await launch();
const field = (page) => page.locator("[data-composer] textarea:not([aria-hidden]), textarea:not([aria-hidden])").last();
const count = (page, text) => page.evaluate((t) => document.body.innerText.split(t).length - 1, text);
const waitMore = async (page, text, before) => { await page.waitForFunction(({ t, n }) => document.body.innerText.split(t).length - 1 > n, { t: text, n: before }, { timeout: 120_000 }); };
const typeSteps = async (S, parts, dur = 330) => { for (let i = 0; i < parts.length; i++) { await field(S.page).focus(); await S.page.keyboard.press("End"); await S.page.keyboard.type(parts[i], { delay: 8 }); await sleep(250); await S.snap(`type${i + 1}`, { dur: i === parts.length - 1 ? 650 : dur, fade: 0, keep: true }); } };
const send = async (S) => { await field(S.page).focus(); await S.page.keyboard.press("End"); await S.page.keyboard.press("Enter"); await S.page.evaluate(() => document.activeElement?.blur()); };
const SCENES = {
  chat: async () => runScene(browser, "chat", async (S) => {
    const { page, ui } = S;
    await ui.openBot("quill"); await ui.toLatest();
    const end = "Want me to post it in the Launch room?"; const had = await count(page, end);
    await S.snap("idle", { dur: 1500, ptr: await S.at(field, { x: 0.25 }) });
    await field(page).click();
    writeScene(streamedScene(`Here is this week in five lines: the new onboarding shipped, signups are up 12 %, two bugs are fixed and one waits for review, and the pricing page goes live Friday. ${end}`, 12000, 10));
    await typeSteps(S, ["Sum up this ", "week for the team ", "in five lines."]);
    await send(S); await sleep(1800);
    await S.snap("working", { dur: 1900, fade: 120 });
    await waitMore(page, end, had); await sleep(1500);
    await S.snap("reply", { dur: 4200, fade: 260 });
  }, { still: "reply", themes }),
  group: async () => runScene(browser, "group", async (S) => {
    const { page, ui } = S;
    await ui.openGroup(); await page.getByText("Nothing blocks Friday").first().waitFor({ timeout: 30_000 }); await sleep(600);
    const end = "ready for a last read."; const had = await count(page, end);
    await S.snap("idle", { dur: 1500, ptr: await S.at(field, { x: 0.25 }) });
    await field(page).click();
    writeScene(streamedScene(`Here is the draft: a faster signup, the new pricing page and the blog redirects. It is in the Library, ${end}`, 12000, 10));
    await page.keyboard.type("@Sco", { delay: 60 }); await sleep(700);
    await S.snap("mention", { dur: 1400, fade: 100, keep: true });
    await field(page).focus(); await page.keyboard.press("End"); await page.keyboard.press("Enter"); await sleep(300);
    await typeSteps(S, ["post the release ", "notes draft here."]);
    await send(S); await sleep(1800);
    await S.snap("working", { dur: 1900, fade: 120 });
    await waitMore(page, end, had); await sleep(1500);
    await S.snap("reply", { dur: 4200, fade: 260 });
  }, { still: "reply", themes }),
  routine: async () => runScene(browser, "routine", async (S) => {
    const { page, ui } = S;
    await ui.openBot("ledger"); await ui.toLatest(); await ui.openPanel();
    const row = (p) => p.getByText("Invoice reminders", { exact: true }).last();
    await S.snap("panel", { dur: 1700, ptr: await S.at(row) });
    await row(page).first().click(); await sleep(1500);
    const run = (p) => p.getByRole("button", { name: /^Run now/ });
    const end = "they wait for you in the Library."; const had = await count(page, end);
    await S.snap("routine", { dur: 1900, ptr: await S.at(run) });
    writeScene(streamedScene(`Three invoices are unpaid, for $4,820 in all. I drafted a short, friendly reminder for each one; ${end}`, 12000, 10));
    await run(page).first().click(); await sleep(2000);
    await S.snap("running", { dur: 2200, fade: 140 });
    await waitMore(page, end, had); await sleep(2000);
    await S.snap("done", { dur: 4200, fade: 260 });
  }, { still: "done", themes, view: { width: 1200, height: 700 } }),
  approve: async () => runScene(browser, "approve", async (S) => {
    const { page, ui } = S;
    await ui.openBot("pixel"); await ui.toLatest();
    // App defect, reported and not reproduced: the pending card is drawn twice (in the conversation and docked above the message bar). The copy inside the conversation is left out of the scene.
    await page.evaluate(() => {
      const docked = document.querySelector("[data-approval-reminder]")?.parentElement;
      for (const btn of document.querySelectorAll("button")) {
        if (btn.innerText.trim() !== "View the full request" || docked?.contains(btn)) continue;
        let card = btn; while (card.parentElement && !card.parentElement.contains(docked) && card.parentElement.innerText.trim().length < card.innerText.trim().length + 400) card = card.parentElement;
        card.style.display = "none"; card.setAttribute("data-rd-hidden", "");
      }
    });
    await sleep(400); await ui.toLatest(); await sleep(500);
    const allow = (p) => p.getByRole("button", { name: "Allow once" });
    const at = await S.at(allow);
    await S.snap("pending", { dur: 2400, ptr: at, click: false });
    await S.snap("hover", { dur: 700, fade: 80, hover: at, ptr: at });
    await allow(page).first().click();
    await sleep(600);
    // once answered, the card of the conversation is the receipt line: it is shown again
    await page.evaluate(() => { for (const el of document.querySelectorAll("[data-rd-hidden]")) el.style.display = ""; });
    await sleep(1500); await ui.toLatest(); await sleep(800);
    await S.snap("allowed", { dur: 3800, fade: 220 });
  }, { still: "pending", themes }),
  looks: async () => runScene(browser, "looks", async (S) => {
    const { page, ui } = S;
    await ui.openBot("quill"); await ui.toLatest();
    const card = (fam) => (p) => p.locator(`[data-skin-family="${fam}"]`);
    const close = (p) => p.getByRole("dialog").last().getByRole("button", { name: "Close", exact: true });
    const profile = (p) => p.getByRole("button", { name: "Alex Morgan" });
    const openLooks = async () => {
      if (await profile(page).count()) { await ui.profileMenu("Settings"); } else { await page.keyboard.press("Meta+Comma"); await sleep(1500); }
      const general = page.locator('[data-settings-nav-row="general"]'); if (await general.count()) await general.click();
      await sleep(600); await page.getByText("More appearance").first().click(); await sleep(1300);
    };
    const shut = async () => { for (let i = 0; i < 3 && await page.getByRole("dialog").count(); i++) { await page.keyboard.press("Escape"); await sleep(500); } await sleep(700); };
    const where = async (fn) => (await fn(page).count()) ? S.at(fn) : null;
    await openLooks(); await card("pulsatrix")(page).first().click(); await sleep(1200); await shut();
    const order = [["pulsatrix", "claude"], ["claude", "reference"], ["reference", "dots"], ["dots", "pulsatrix"]];
    for (const [now, next] of order) {
      await ui.toLatest().catch(() => {});
      await S.snap(`app-${now}`, { dur: 2100, fade: 200, ptr: await where(profile) });
      await openLooks();
      await S.snap(`pick-${now}`, { dur: 1000, fade: 160, ptr: await S.at(card(next)) });
      await card(next)(page).first().click(); await sleep(1500);
      await S.snap(`picked-${next}`, { dur: 900, fade: 120, ptr: await where(close) });
      await shut();
    }
  }, { still: "app-claude", themes }),
  point: async () => {
    const port = 5236;
    const vite = spawn(process.execPath, [`${WT}/node_modules/vite/bin/vite.js`, "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: WT, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } });
    try {
      const base = `http://127.0.0.1:${port}/src/gallery/point-overlay.html`;
      for (let i = 0; i < 120; i++) { try { if ((await fetch(base)).status < 500) break; } catch {} await sleep(500); }
      const skin = theme === "dark" ? "midnight" : "daylight";
      await runScene(browser, "point", async (S) => {
        const go = async (state) => { await S.page.goto(`${base}?state=${state}&skin=${skin}&lang=en`, { waitUntil: "load" }); await S.page.waitForSelector("[data-gallery-state]"); await sleep(1200); };
        for (const [state, dur] of [["rest", 1300], ["hover", 1500], ["picked", 1500], ["several", 1800], ["listening", 2000], ["sending", 2200]]) { await go(state); await S.snap(state, { dur, fade: 180, still: true }); }
      }, { still: "several", themes, view: { width: 560, height: 350 }, open: async (context) => { const page = await context.newPage(); return { page, ui: {} }; } });
    } finally { vite.kill("SIGTERM"); }
  },
};
try { await SCENES[which](); } finally { await browser.close(); }
