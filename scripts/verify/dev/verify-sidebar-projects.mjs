// With the Vite gallery running, use node scripts/verify/dev/verify-sidebar-projects.mjs <port> [capture-directory].
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(`http://127.0.0.1:${Number(process.argv[2])}/src/gallery/projects.html`);
const output = process.argv[3];
const failures = [];
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(240000);
  page.on("pageerror", error => console.error(error.message));
  for (const layout of ["grok", "sagax"]) {
    for (const skin of ["daylight", "pulsatrix"]) {
      const name = `${layout}-${skin}`;
      await page.goto(`${base}?lang=en&roster=1&layout=${layout}&skin=${skin}`, { waitUntil: "networkidle" });
      const section = page.locator("[data-sidebar-projects]");
      const header = section.locator("[data-sidebar-section-header]");
      const sidebar = page.locator("[data-sidebar]").first();
      // A cold gallery can leave an empty root. Retry startup only, never an interaction.
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await page.locator("[data-projects-gallery]").waitFor({ timeout: 5000 });
          break;
        } catch (error) {
          if (attempt === 2 || await page.locator("#root > *").count()) throw error;
          console.warn(name, "empty gallery, reloading");
          await page.reload({ waitUntil: "networkidle" });
        }
      }
      assert.equal(await header.getAttribute("aria-expanded"), "true");
      await header.click();
      for (const target of ["all", "new", "away"]) {
        if (target === "away") await page.mouse.move(800, 400);
        else await section.locator(`[data-sidebar-projects-${target}]`).hover();
        const opacity = await header.evaluate(async element => {
          await Promise.all(element.getAnimations({ subtree: true }).filter(a => a instanceof CSSTransition).map(a => a.finished));
          return ["count", "chevron"].map(key => getComputedStyle(element.querySelector(`[data-section-${key}]`)).opacity).join("/");
        });
        console.log(name, target, "count/chevron", opacity);
        if (opacity !== (target === "away" ? "1/0" : "0/1")) failures.push(`${name} ${target}: ${opacity}`);
        if (output && target === "all") await sidebar.screenshot({ path: `${output}/${name}-hover.png` });
      }
      await header.click();
      await page.mouse.move(800, 400);
      const row = section.locator("[data-sidebar-project-row]").first();
      for (const [index, action] of ["edit", "place", "delete"].entries()) {
        await row.focus();
        await page.keyboard.press("Shift+F10");
        await page.locator("[data-project-edit]:focus").waitFor();
        for (let step = 0; step < index; step++) await page.keyboard.press("ArrowDown");
        await page.locator(`[data-project-${action}]:focus`).waitFor();
        await page.keyboard.press("Enter");
        const dialog = page.locator(action === "delete" ? '[role="alertdialog"]' : `[data-project-dialog="${action}"]`);
        await dialog.waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        const focus = await row.evaluate(element => document.activeElement === element ? "row" : document.activeElement?.tagName);
        console.log(name, action, "after Escape", focus);
        if (focus !== "row") failures.push(`${name} ${action}: ${focus}`);
        if (output && action === "edit") await sidebar.screenshot({ path: `${output}/${name}-focus.png` });
      }
    }
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
