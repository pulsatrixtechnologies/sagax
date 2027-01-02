import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../control-omb.ts";
import { completionPatch } from "../../src/lib/onboarding.ts";
import { fixtureApi } from "./preview-fixture.ts";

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
      for (const [reducedMotion, keyboard] of [["reduce", false], ["no-preference", false], ["reduce", true], ["no-preference", true]] as const) {
        await page.emulateMedia({ reducedMotion });
        if (keyboard) await toggle.first().press("Enter");
        else await toggle.first().click();
        await page.locator(`[data-focus-pin="${bot.threadId}"]`).waitFor();
        expect(await field.inputValue()).toBe("Add the gloves to the list.");
        const back = page.locator("[data-focus-rail] [data-pin-toggle]");
        if (keyboard) {
          expect.soft(await back.evaluate(el => el === document.activeElement)).toBe(true);
          await back.press("Enter");
        } else await back.click();
        await page.locator("[data-focus-rail]").waitFor({ state: "detached" });
        if (keyboard) expect.soft(await toggle.first().evaluate(el => el === document.activeElement)).toBe(true);
        expect(await original.evaluate(el => el.isConnected)).toBe(true);
        expect(await field.inputValue()).toBe("Add the gloves to the list.");
        expect(await page.locator("[data-sidebar]").first().evaluate(el => el.clientWidth)).toBe(width);
      }
    } finally { await browser.close(); }
  } finally { await server.close(); }
}, 180_000);

it.skipIf(!existsSync(resolve(dist, "index.html")))("restores search focus and leaves the Claude bot name usable beside My pins", async () => {
  const server = await launchVerificationServer({}, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
  try {
    const origin = server.info.url;
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    try {
      const page = await browser.newPage({ locale: "fr-CA", viewport: { width: 1440, height: 844 }, reducedMotion: "reduce" });
      const api = fixtureApi(origin, { headers: { origin } });
      const terms = await api("GET", "/api/me/terms");
      if (terms.current) await api("POST", "/api/me/terms", { version: terms.current });
      await api("PUT", "/api/config", { language: "fr", ...completionPatch() });
      const { bot } = await api("POST", "/api/bots", { name: "Nimbus" });
      await api("PATCH", `/api/bots/${bot.id}/tasks/${bot.threadId}`, { pinned: true });
      await page.goto(origin);
      for (const layout of ["grok", "sagax"]) {
        await page.evaluate(value => localStorage.setItem("sagax.interfaceLayout.v1", value), layout);
        await page.reload();
        // The sidebar mounts before the conversation and the palette listener.
        await page.locator(`html[data-interface-layout="${layout}"] [data-tour="composer"] textarea:focus`).waitFor();
        const search = page.locator("[data-sidebar-search]:visible").first();
        await search.click();
        await page.locator("[data-command-palette]").waitFor();
        await page.keyboard.press("Escape");
        await expect.poll(() => search.evaluate(el => el === document.activeElement)).toBe(true);
        expect.soft(await search.evaluate(el => getComputedStyle(el).outlineStyle), layout).toBe("none");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        expect.soft(await search.evaluate(el => getComputedStyle(el).outlineWidth), layout).toBe("2px");
      }
      await page.addInitScript(() => {
        localStorage.setItem("sagax.interfaceMode.v1", "advanced");
        localStorage.setItem("sagax.interfaceLayout.v1", "claude");
      });
      for (const size of ["large", "xlarge"]) {
        await page.goto(origin);
        await page.evaluate(value => localStorage.setItem("sagax.a11y.textSize.v1", value), size);
        await page.reload();
        const name = page.locator("button[data-crumb-name]");
        await name.waitFor({ state: "attached" });
        expect(await name.textContent()).toBe("Nimbus");
        expect(await page.locator("[data-pin-toggle]").first().innerText()).toContain("Mes épingles");
        await page.evaluate(() => document.fonts.ready);
        for (const width of [704, 768, 820, 390, 1024]) {
          await page.setViewportSize({ width, height: 844 });
          await page.waitForTimeout(150);
          const pins = page.locator("[data-pin-toggle]").first();
          expect.soft(await pins.getAttribute("title")).toBe("Mes épingles");
          expect.soft(await name.evaluate(el => el.clientWidth >= el.scrollWidth), size + " " + width).toBe(true);
        }
      }
    } finally { await browser.close(); }
  } finally { await server.close(); }
}, 120_000);
