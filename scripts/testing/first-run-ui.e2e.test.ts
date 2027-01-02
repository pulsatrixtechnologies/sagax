// Exercise the real card with the built stylesheet. A static render cannot
// detect overlapping text or tell where the browser sends the next Escape.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../control-omb.ts";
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
      const ring = () => card.evaluate(el => getComputedStyle(el).outlineStyle);
      expect.soft(await ring()).toBe("none");
      // a start without touching anything draws no ring around the guide either
      await page.reload();
      await card.waitFor();
      await page.waitForTimeout(500);
      expect.soft(await ring()).toBe("none");
      await card.evaluate(el => (el as HTMLElement).focus());
      await page.keyboard.press("Escape");
      await expect.poll(() => card.count()).toBe(0);
    } finally {
      await browser.close();
    }
  } finally {
    await fixture.close();
  }
}, 120_000);
