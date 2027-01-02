import { join } from "node:path";
import type { Page } from "playwright";
import { launchHeadlessBrowser } from "./headless-browser.ts";
import { expect, it } from "vitest";
import { contrastRatio, toHex } from "../../src/lib/color-contrast.ts";
import { launchVerificationServer, runControlOmb } from "../control-omb.ts";
import { mountPreview, type MountedPreview } from "./preview-fixture.ts";

const out = process.env.SAGAX_PINNED_HEADER_OUT;
const fold = "[data-pinned-fold]";
const sidebar = "[data-sidebar-compact-toggle]";
const compose = "[data-sidebar-new]";

async function capture(page: Page, name: string) {
  if (out) await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
}

async function toggle(page: Page, selector: string, key: string) {
  const button = page.locator(selector).first();
  const expanded = await button.getAttribute("aria-expanded");
  await button.press(key);
  await page.waitForSelector(`${selector}[aria-expanded="${expanded === "false"}"]`);
  await capture(page, selector.slice(1, -1) + key);
  expect.soft(await button.evaluate(el => el === document.activeElement), selector + key).toBe(true);
}

it("keeps the pinned question readable, the call note legible and keyboard focus on the controls", async () => {
  const fixture = await launchVerificationServer();
  let ui: MountedPreview | undefined;
  let browser;
  try {
    const { url } = fixture.info;
    const { bot } = await runControlOmb(["new-bot", "--name", "Nimbus", "--url", url]) as { bot: { id: string; activeTaskId: string } };
    const terms = await fetch(url + "/api/me/terms").then(r => r.json());
    if (terms.current) await fetch(url + "/api/me/terms", { method: "POST", headers: { origin: url, "content-type": "application/json" }, body: JSON.stringify({ version: terms.current }) });
    ui = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__pinned.html", title: "Pinned question", logLevel: "error" });
    browser = await launchHeadlessBrowser(["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    page.setDefaultTimeout(15000);
    await page.addInitScript(() => {
      Object.assign(window, { ogb: { platform: "win32", getCapabilities: async () => ({
        host: { platform: "win32", label: "Desktop", packaged: false, session: "unknown" },
        windowChrome: "win-caption", dictation: { available: false }, screenPreview: { available: false }, localComputer: { available: false },
      }) } });
      localStorage.setItem("omb-skin", "pulsatrix-light");
      // Questions wait in the conversation by default (#11162); this test
      // reads the pinned card, so it opts into docking.
      localStorage.setItem("sagax.dockQuestions.v1", "on");
    });
    const question = "Which day works best?";
    const options = ["Monday", "Friday"];
    const first = {
      id: "ask", kind: "question", botId: bot.id, botName: "Nimbus", threadId: bot.activeTaskId,
      messageId: "question", at: Date.now(), ageMs: 0, title: question, text: question, options, answerWith: "option", freeText: true, skippable: true,
      message: { id: "question", role: "bot", kind: "options", at: Date.now(), card: { title: "", subtitle: "", options: [], requestId: "ask", requestType: "question",
        questionRequest: { version: 1, questions: [{ question, options: options.map(label => ({ label })) }] } } },
    };
    const waiting = [first];
    // A second question adds the stepper. Leave enough room to read the bot name.
    waiting.push({ ...first, id: "next", title: "Which month?", text: "Which month?", messageId: "second", at: first.at + 1,
      message: { ...first.message, id: "second", card: { ...first.message.card, requestId: "next", questionRequest: { version: 1, questions: [{ question: "Which month?", options: options.map(label => ({ label })) }] } } } });
    await page.route("**/api/approvals?waiting=1*", route => route.fulfill({ json: { waiting } }));
    await page.route("**/voice/status*", route => route.fulfill({ json: { provider: "xai", available: true, realtime: true, providers: { tts: ["xai"], stt: ["xai"] } } }));
    await page.routeWebSocket("**/voice/realtime*", socket => {
      socket.send(JSON.stringify({ type: "refused", code: "realtime_key_refused", error: "No call was placed: try again later." }));
    });
    await page.goto(ui.previewUrl + "?lang=en", { timeout: 90000 });
    await page.waitForSelector(fold, { timeout: 60000 });
    await page.waitForSelector("[data-desktop-strip]");
    await page.evaluate(() => document.fonts.ready);
    await capture(page, "ready");
    for (const selector of [fold, sidebar]) {
      for (const key of ["Enter", "Space"]) await toggle(page, selector, key);
    }
    const trigger = page.locator(compose).first();
    await trigger.press("Enter");
    await page.waitForSelector("[data-compose-to] input:focus");
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-compose-to]", { state: "detached" });
    await capture(page, "escape");
    expect.soft(await trigger.evaluate(el => el === document.activeElement), "Escape").toBe(true);

    if (!await page.locator("[data-panel-bot]").count()) await page.locator("[data-chat-bot-panel]").first().click();
    await page.waitForSelector("[data-panel-bot]");
    await page.setViewportSize({ width: 768, height: 900 });
    await capture(page, "panel");
    expect.soft(await page.locator("[data-pinned-waiting]").evaluate(el => el.clientWidth), "card width").toBeGreaterThan(280);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator("[data-call-target][data-voice-mode=xai]").first().click();
    const note = page.locator("[data-voice-card] [role=alert]");
    await note.waitFor().catch(async error => { await capture(page, "failure"); throw error; });
    await capture(page, "call");
    expect(await note.innerText()).toContain("No call was placed");
    // Composite the translucent warning over the actual card surface before
    // measuring it. On a wide light page the card inherits a dark header.
    const { ink, bg } = await note.evaluate(el => {
      const ctx = document.createElement("canvas").getContext("2d")!;
      const paint = (color: string) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const pixel = ctx.getImageData(0, 0, 1, 1).data;
        return { r: pixel[0]!, g: pixel[1]!, b: pixel[2]! };
      };
      paint(getComputedStyle(el.closest("[data-voice-card]")!).backgroundColor);
      const bg = paint(getComputedStyle(el).backgroundColor);
      return { bg, ink: paint(getComputedStyle(el).color) };
    });
    const ratio = contrastRatio(toHex(ink), toHex(bg));
    if (out) console.log("Call contrast", ratio);
    expect.soft(ratio).toBeGreaterThanOrEqual(4.5);
    await page.setViewportSize({ width: 768, height: 900 });
    await page.locator("[data-bot-panel-close]").click();
    await page.waitForSelector("[data-panel-bot]", { state: "detached" });
    await page.locator(fold).click({ trial: true });

    await page.waitForSelector("[data-approval-stepper]");
    const title = page.locator("[data-pinned-title]");
    for (const width of [490, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => document.fonts.ready);
      await capture(page, `two-questions-${width}`);
      expect(await title.evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(112);
    }
    await page.locator("[data-approval-stepper] button").last().click();
    await expect.poll(() => page.locator("[data-approval-stepper]").innerText()).toContain("2 of 2");
  } finally {
    await browser?.close();
    await ui?.close();
    await fixture.close();
  }
}, 180000);
