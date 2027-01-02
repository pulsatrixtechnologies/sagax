// Check the built CSS and Chrome's accessible name together. A DOM-only
// renderer cannot tell whether the focused button still announces its date.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Browser } from "playwright";
import { expect, it } from "vitest";
import { INTERFACE_LAYOUT_KEY } from "../../src/lib/interface-layout.ts";
import { completionPatch } from "../../src/lib/onboarding.ts";
import { SHOW_THREADS_KEY } from "../../src/lib/thread-preferences.ts";
import { launchVerificationServer, runControlOmb } from "../control-omb.ts";
import { fixtureApi } from "./preview-fixture.ts";

const dist = resolve("dist");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || chromium.executablePath();
const ready = existsSync(resolve(dist, "index.html")) && existsSync(executablePath);

it.skipIf(!ready && process.env.SAGAX_UI_E2E !== "1")("keeps the selected room date on keyboard focus, including under the thread action", async () => {
  const fixture = await launchVerificationServer({}, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
  let browser: Browser | undefined;
  try {
    const { url } = fixture.info;
    const api = fixtureApi(url, { headers: { origin: url } });
    const { bot } = await runControlOmb(["new-bot", "--name", "Nimbus", "--url", url]) as { bot: { id: string } };
    const terms = await api("GET", "/api/me/terms");
    if (terms.current) await api("POST", "/api/me/terms", { version: terms.current });
    await api("PUT", "/api/config", completionPatch());
    const { group } = await api("POST", "/api/groups", {
      name: "Studio", memberIds: [bot.id],
      setup: { bulletin: "", defaultResponder: { kind: "member", botId: bot.id } },
    });
    await api("POST", `/api/groups/${group.id}/messages`, { threadId: group.threadId, text: "Check the draft" });
    browser = await chromium.launch({ executablePath, headless: true });
    for (const threads of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
      await page.addInitScript((entries) => {
        for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
      }, { [INTERFACE_LAYOUT_KEY]: "grok", [SHOW_THREADS_KEY]: threads ? "1" : "0" });
      await page.goto(url);
      const row = page.locator("[data-sidebar-group-row]");
      await row.click();
      await page.mouse.move(900, 600);
      const date = row.locator("[data-sidebar-row-date]");
      const time = await date.innerText();
      expect(time).toBeTruthy();
      // Opening a room moves the caret on the next frame. Start keyboard
      // navigation after that move so it cannot interrupt the Tab round trip.
      await page.locator('[data-tour="composer"] textarea[aria-label*="Studio"]:focus').waitFor({ timeout: 5000 });
      await row.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      expect(await row.evaluate(el => el === document.activeElement)).toBe(true);
      expect(await row.ariaSnapshot()).toContain(time);
      await expect.poll(() => date.evaluate(el => getComputedStyle(el).opacity)).toBe(threads ? "0" : "1");
      expect(await row.locator("..").locator(":scope > button").nth(1).count()).toBe(threads ? 1 : 0);
      await page.close();
    }
  } finally {
    await browser?.close();
    await fixture.close();
  }
}, 180_000);
