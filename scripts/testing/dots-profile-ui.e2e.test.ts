import { join } from "node:path";
import { chromium } from "playwright";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../control-omb.ts";
import { mountPreview, type MountedPreview } from "./preview-fixture.ts";

it("keeps the Dots conversation at least 320px wide with the profile open before and during a call", async () => {
  const fixture = await launchVerificationServer();
  let ui: MountedPreview | undefined;
  let browser;
  try {
    const { url } = fixture.info;
    await runControlOmb(["new-bot", "--name", "Nimbus", "--url", url]);
    const terms = await fetch(url + "/api/me/terms").then(r => r.json());
    if (terms.current) await fetch(url + "/api/me/terms", { method: "POST", headers: { origin: url, "content-type": "application/json" }, body: JSON.stringify({ version: terms.current }) });
    ui = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__dots.html", title: "Profile", logLevel: "error" });
    browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
    for (const theme of ["light", "dark"] as const) {
      const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, colorScheme: theme, reducedMotion: "reduce" });
      await page.addInitScript(skin => {
        Object.assign(window, { ogb: { platform: "win32", getCapabilities: async () => ({
          host: { platform: "win32", label: "Desktop", packaged: false, session: "unknown" },
          windowChrome: "win-caption", dictation: { available: false }, screenPreview: { available: false }, localComputer: { available: false },
        }) } });
        localStorage.setItem("omb-skin", skin);
        localStorage.setItem("sagax.interfaceLayout.v1", "dots");
      }, "dots-" + theme);
      await page.route("**/voice/status*", route => route.fulfill({ json: { provider: "xai", available: true, realtime: true, providers: { tts: ["xai"], stt: ["xai"] } } }));
      await page.routeWebSocket("**/voice/realtime*", socket => {
        socket.send(JSON.stringify({ type: "ready", sampleRate: 24_000 }));
      });
      await page.goto(ui.previewUrl + "?lang=en", { timeout: 90000 });
      await page.waitForSelector("[data-desktop-strip]");
      const profile = page.locator("[data-dots-profile-card]");
      if (!await profile.isVisible()) await page.locator("[data-dots-open-profile]").first().click();
      await profile.waitFor();
      await page.evaluate(() => document.fonts.ready);
      for (const call of [false, true]) {
        if (call) {
          await profile.locator("[data-call-target]").first().click();
          await page.waitForSelector("[data-shell-call] [data-voice-controls]");
        }
        for (const width of [640, 700, 760, 768, 820, 880, 940, 1000, 1060, 1100]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          const label = [theme, call ? "call" : "idle", width].join("-");
          const out = process.env.SAGAX_DOTS_OUT;
          if (out && width === 768) await page.screenshot({ path: join(out, label + ".png"), animations: "disabled" });
          expect(await profile.isVisible(), label).toBe(true);
          expect(await page.locator("[data-shell-call]").count(), label).toBe(Number(call));
          expect.soft(await profile.evaluate(el => el.getBoundingClientRect().top), label).toBeGreaterThanOrEqual(0);
          const size = await page.locator("[data-approval-column]").first().evaluate(el => el.clientWidth);
          if (out) console.log(label, size);
          expect.soft(size, label).toBeGreaterThanOrEqual(320);
        }
      }
      await page.close();
    }
  } finally {
    await browser?.close();
    await ui?.close();
    await fixture.close();
  }
}, 180000);
