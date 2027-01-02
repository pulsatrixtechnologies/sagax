// Exercise the real card with the built stylesheet. A static render cannot
// detect overlapping text or tell where the browser sends the next Escape.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../control-omb.ts";
import { fixtureApi } from "./preview-fixture.ts";
import { launchHeadlessBrowser } from "./headless-browser.ts";

const dist = fileURLToPath(new URL("../../dist/", import.meta.url));
const built = existsSync(`${dist}index.html`);

it.skipIf(!built && process.env.SAGAX_UI_E2E !== "1")("keeps the first-run title clear and Escape working across steps", async () => {
  const fixture = await launchVerificationServer({}, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
  try {
    const browser = await launchHeadlessBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 840 }, locale: "fr" });
      await page.addInitScript(() => localStorage.setItem("omb-language", "fr"));
      await page.goto(fixture.info.url);
      const accept = page.locator("[data-terms-accept]");
      await accept.waitFor();
      await expect.poll(() => accept.evaluate(el => el === document.activeElement)).toBe(true);
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press("Tab");
        expect.soft(await page.locator("[data-terms-gate]").evaluate(el => el.contains(document.activeElement)), `terms tab ${i}`).toBe(true);
      }
      await accept.focus();
      await page.keyboard.press("Enter");
      await accept.waitFor({ state: "detached" });
      const card = page.locator(".welcome-card");
      const back = card.getByRole("button", { name: "Retour", exact: true });
      await card.waitFor();
      const inside = () => card.evaluate(el => el.contains(document.activeElement));
      expect.soft(await inside(), "after terms").toBe(true);
      // A ready provider and the seeded bot can take us straight to the last step.
      for (let i = 0; i < 2 && await back.isVisible(); i++) await back.click();
      await page.evaluate(async () => {
        document.documentElement.dataset.textSize = "xlarge";
        await document.fonts.ready;
      });
      const skip = await card.getByRole("button", { name: "Passer la visite" }).boundingBox();
      const title = await card.getByRole("heading", { level: 1 }).boundingBox();
      if (!skip || !title) throw new Error("Missing first-run heading or skip control");
      expect.soft(skip.y + skip.height <= title.y || title.x + title.width <= skip.x, "Skip overlaps the heading").toBe(true);

      // Both the ready row and the expandable choices need their full name.
      const names = card.getByText(/^(Verification fixture|ChatGPT plan|GitHub Copilot)$/);
      await expect.poll(() => names.count()).toBe(3);
      const clipped = await names.evaluateAll((labels) =>
        labels.filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent),
      );
      expect.soft(clipped).toEqual([]);

      await card.getByRole("button", { name: "Continuer", exact: true }).focus();
      // doubled, as a quick hand does: one step, not two
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await back.waitFor();
      await page.waitForTimeout(300);
      expect.soft(await card.getByRole("button", { name: "Continuer", exact: true }).count()).toBe(1);
      expect.soft(await card.evaluate(el => el === document.activeElement)).toBe(true);
      const opener = card.locator("[data-first-run-import]");
      await opener.click();
      const dialog = page.locator("[data-agent-import-dialog]");
      const inImport = () => dialog.evaluate(el => el.contains(document.activeElement));
      expect.soft(await inImport(), "import opens").toBe(true);
      for (const key of ["Shift+Tab", "Tab"]) {
        await page.keyboard.press(key);
        expect.soft(await inImport(), key).toBe(true);
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      expect.soft(await opener.evaluate(el => el === document.activeElement)).toBe(true);
      const ring = () => card.evaluate(el => getComputedStyle(el).outlineStyle);
      expect.soft(await ring()).toBe("none");
      // a start without touching anything draws no ring around the guide either
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.reload();
      await card.waitFor();
      await page.waitForTimeout(500);
      expect.soft(await ring()).toBe("none");
      expect.soft(await inside(), "on reload").toBe(true);
      await page.locator('[data-tour="composer"] textarea').first().focus();
      expect.soft(await inside(), "background focus").toBe(true);
      await page.keyboard.press("Escape");
      await expect.poll(() => card.count()).toBe(0);
    } finally {
      await browser.close();
    }
  } finally {
    await fixture.close();
  }
}, 120_000);

it.skipIf(!built && process.env.SAGAX_UI_E2E !== "1")("keeps Tab in New bot and returns to the guide on Escape", async () => {
  const fixture = await launchVerificationServer({}, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
  try {
    const { url } = fixture.info;
    const api = fixtureApi(url, { headers: { origin: url } });
    const { bots } = await api("GET", "/api/bots");
    const starter = bots.find((bot: { systemBot?: string }) => !bot.systemBot);
    await api("DELETE", `/api/bots/${starter.id}`);
    const browser = await launchHeadlessBrowser();
    try {
      const page = await browser.newPage({ locale: "fr" });
      await page.addInitScript(() => localStorage.setItem("omb-language", "fr"));
      await page.goto(url);
      // refused once: the keyboard stays in the terms, for a second try
      const terms = page.locator("[data-terms-gate]");
      const accept = page.locator("[data-terms-accept]");
      await accept.waitFor();
      await expect.poll(() => accept.evaluate(el => el === document.activeElement)).toBe(true);
      await page.route("**/api/me/terms", (route) => route.request().method() === "GET" ? route.continue() : route.abort());
      await page.keyboard.press("Enter");
      await terms.getByRole("alert").waitFor();
      await expect.poll(() => accept.evaluate(el => el === document.activeElement), { message: "after a refusal" }).toBe(true);
      await page.keyboard.press("Tab");
      expect.soft(await terms.evaluate(el => el.contains(document.activeElement))).toBe(true);
      await page.unroute("**/api/me/terms");
      await accept.click();
      const card = page.locator("[data-first-run-guide]");
      const advanced = card.getByRole("button", { name: "Plus d'options", exact: true });
      await card.waitFor();
      if (!await advanced.isVisible()) await card.getByRole("button", { name: "Continuer", exact: true }).click();
      await advanced.click();
      const wizard = page.locator("[data-bot-wizard]");
      await wizard.waitFor();
      await expect.poll(() => wizard.evaluate(el => el.contains(document.activeElement))).toBe(true);
      // what a person sees in the middle of the screen, not only what is there
      const inFront = (selector: string) => page.evaluate((window_) =>
        Boolean(document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest(window_)), selector);
      await expect.poll(() => inFront("[data-bot-wizard]"), { message: "New bot in front" }).toBe(true);
      await wizard.focus();
      for (const key of ["Shift+Tab", "Tab"]) {
        await page.keyboard.press(key);
        expect.soft(await wizard.evaluate(el => el.contains(document.activeElement)), key).toBe(true);
      }
      await wizard.focus();
      await page.keyboard.press("Escape");
      await wizard.waitFor({ state: "detached" });
      expect(await advanced.evaluate(el => el === document.activeElement)).toBe(true);

      // the same from New bot to the catalogue, and back to the guide
      await advanced.click();
      await wizard.locator("[data-wizard-other=browse]").click();
      await wizard.waitFor({ state: "detached" });
      await expect.poll(() => inFront("[role=dialog]:not([data-first-run-guide])"), { message: "catalogue in front" }).toBe(true);
      // its templates are a page inside it: Escape goes back, then closes
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect.poll(() => inFront("[data-first-run-guide]")).toBe(true);
      await expect.poll(() => card.evaluate(el => el.contains(document.activeElement))).toBe(true);

      // and closed by a press beside it
      await advanced.click();
      await wizard.locator("[data-wizard-other=browse]").click();
      const catalogue = page.locator("[data-bot-catalog-modal]");
      await catalogue.waitFor();
      await page.mouse.click(5, 5);
      await catalogue.waitFor({ state: "detached" });
      await page.waitForTimeout(200);
      expect(await card.evaluate(el => el.contains(document.activeElement)), "after a press outside").toBe(true);
    } finally { await browser.close(); }
  } finally { await fixture.close(); }
}, 120_000);
