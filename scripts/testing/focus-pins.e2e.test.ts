import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../control-omb.ts";

const dist = resolve(process.env.SAGAX_FOCUS_DIST || "dist");
it.skipIf(!existsSync(resolve(dist, "index.html")))("keeps the mounted conversation and draft across pin focus on an isolated server", async () => {
  const server = await launchVerificationServer({}, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
  try {
    const origin = server.info.url;
    const request = async (method: string, path: string, body: object) => {
      const response = await fetch(origin + path, { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
      expect(response.ok, path).toBe(true);
      return response.json();
    };
    const { bot } = await request("POST", "/api/bots", { name: "Atlas" }) as { bot: { id: string; threadId: string } };
    await request("PATCH", `/api/bots/${bot.id}/tasks/${bot.threadId}`, { pinned: true });
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    try {
      const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
      await page.goto(origin);
      const toggle = page.locator("[data-pin-toggle]:visible");
      await page.locator("[data-sidebar]").first().waitFor();
      page.setDefaultTimeout(15_000);
      await toggle.first().waitFor();
      const skip = page.getByText("Skip tour", { exact: true }).first();
      await skip.click({ timeout: 3000 }).catch(() => undefined);
      const terms = page.getByText("I agree", { exact: true }).first();
      await terms.click({ timeout: 3000 }).catch(() => undefined);
      await page.keyboard.press("Escape");
      const field = page.locator("[data-composer-dock] textarea:visible").first();
      await field.fill("Add the gloves to the list.");
      const original = await field.elementHandle();
      const width = await page.locator("[data-sidebar]").first().evaluate(el => el.clientWidth);
      for (const reducedMotion of ["reduce", "no-preference"] as const) {
        await page.emulateMedia({ reducedMotion });
        await toggle.first().click();
        await page.locator(`[data-focus-pin="${bot.threadId}"]`).waitFor();
        expect(await field.inputValue()).toBe("Add the gloves to the list.");
        await page.locator("[data-focus-rail] [data-pin-toggle]").click();
        await page.locator("[data-focus-rail]").waitFor({ state: "detached" });
        expect(await original.evaluate(el => el.isConnected)).toBe(true);
        expect(await field.inputValue()).toBe("Add the gloves to the list.");
        expect(await page.locator("[data-sidebar]").first().evaluate(el => el.clientWidth)).toBe(width);
      }
    } finally { await browser.close(); }
  } finally { await server.close(); }
}, 180_000);
