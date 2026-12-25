// #9984: a short conversation, the person sends, the bot asks for an approval,
// with the motion setting reduced or not. The real app on the verification
// server (fake engine), a headless Chrome, synthetic text. Prints where the
// last message and the card stand, and keeps one capture of each case.
//
//   node --experimental-strip-types scripts/capture/approval-arrival.ts <outdir> [--tag before|after] [--only case,case]
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

import { launchVerificationServer, runControlOmb } from "../control-omb.ts";
import { fixtureApi, mountPreview } from "../testing/preview-fixture.ts";

const args = process.argv.slice(2);
const flag = (name: string) => { const index = args.indexOf(name); return index >= 0 ? args.splice(index, 2)[1] : undefined; };
const tag = flag("--tag") ?? "after";
const only = flag("--only")?.split(",");
const outDir = resolve(args[0] ?? "output/approval-arrival");
mkdirSync(outDir, { recursive: true });

const CASES = [
  { id: "light-1200", width: 1200, height: 750, scheme: "light", motion: "reduce", layout: "sagax" },
  { id: "dark-1200", width: 1200, height: 750, scheme: "dark", motion: "reduce", layout: "sagax" },
  { id: "light-1440", width: 1440, height: 900, scheme: "light", motion: "reduce", layout: "sagax" },
  { id: "dark-1440", width: 1440, height: 900, scheme: "dark", motion: "reduce", layout: "sagax" },
  { id: "light-390", width: 390, height: 844, scheme: "light", motion: "reduce", layout: "sagax" },
  { id: "dark-390", width: 390, height: 844, scheme: "dark", motion: "reduce", layout: "sagax" },
  { id: "grok-1200", width: 1200, height: 750, scheme: "light", motion: "reduce", layout: "grok" },
  { id: "claude-1200", width: 1200, height: 750, scheme: "light", motion: "reduce", layout: "claude" },
  { id: "dots-1200", width: 1200, height: 750, scheme: "light", motion: "reduce", layout: "dots" },
  { id: "motion-grok-1200", width: 1200, height: 750, scheme: "light", motion: "no-preference", layout: "grok" },
  { id: "motion-1200", width: 1200, height: 750, scheme: "light", motion: "no-preference", layout: "sagax" },
] as const;

const fixture = await launchVerificationServer({
  ...process.env,
  FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: "Bash", input: { command: "ls /workspace/notes; echo READY" }, when: "[card]" }]),
});
process.once("exit", () => { try { fixture.child.kill("SIGTERM"); } catch { /* already gone */ } });
const url = fixture.info.url;
const api = fixtureApi(url, { headers: { origin: url } });
const cli = (...rest: string[]) => runControlOmb([...rest, "--url", url]) as Promise<any>;
const terms = await api("GET", "/api/me/terms");
if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
await api("PUT", "/api/me/achievements/settings", { settings: { toasts: false } });
const ui = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__approval-arrival.html", title: "Approval arrival", logLevel: "error" });
const browser = await chromium.launch({ headless: true, channel: "chrome" });
let failed = false;
try {
  for (const shot of CASES) {
    if (only && !only.includes(shot.id)) continue;
    const { bot } = await cli("new-bot", "--name", "Orla");
    await api("PATCH", `/api/bots/${bot.id}`, { approvalMode: "ask" });
    const threadId = bot.activeTaskId as string;
    const say = (text: string) => api("POST", `/api/bots/${bot.id}/messages`, { threadId, text, singleStream: true });
    await say("Bonjour, où en sont les notes de la semaine ?");
    await cli("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30");
    const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: 2, colorScheme: shot.scheme, reducedMotion: shot.motion });
    page.setDefaultTimeout(240_000);
    await page.addInitScript((layout) => {
      localStorage.setItem("omb-show-threads", "0");
      localStorage.setItem("omb-language", "fr");
      localStorage.setItem("omb-skin-mode", "auto");
      localStorage.setItem("sagax.interfaceLayout.v1", layout);
    }, shot.layout);
    page.on("pageerror", (error) => console.log(`page error: ${error.message}`));
    await page.goto(ui.previewUrl, { waitUntil: "commit" });
    await page.waitForSelector("textarea");
    await page.evaluate((id) => document.querySelector<HTMLElement>(`[data-sidebar-bot-row="${id}"]`)?.click(), bot.id);
    await page.waitForTimeout(1_500);
    await page.locator("textarea").first().fill("[card] Regarde le dossier des notes, puis dis-moi ce qui manque.");
    await page.keyboard.press("Enter");
    // the request itself, in the thread: its copy over the message bar can be
    // drawn earlier, from the waiting list
    await page.waitForSelector("[data-transcript-viewport] [data-inline-approval]", { state: "attached" });
    await page.waitForTimeout(3_000);
    const seen = await page.evaluate(() => {
      const pane = document.querySelector<HTMLElement>("[data-transcript-viewport]")!;
      const box = pane.getBoundingClientRect();
      const floating = document.querySelector("[data-approval-fallback]");
      const strip = document.querySelector("[data-composer-waiting-overlay]")?.getBoundingClientRect();
      const floor = strip && strip.height > 0 ? strip.top : document.querySelector("[data-composer-dock]")!.getBoundingClientRect().top;
      const visible = [...pane.querySelectorAll<HTMLElement>("[data-chat-bubble]")].filter((node) => {
        const at = node.getBoundingClientRect();
        return at.height > 0 && at.bottom > box.top + 56 && at.top < floor;
      }).length;
      return { scrollTop: Math.round(pane.scrollTop), room: pane.scrollHeight - pane.clientHeight, floating: Boolean(floating), visible };
    });
    console.log(`${tag} ${shot.id}: ${JSON.stringify(seen)}`);
    if (seen.visible === 0) failed = true;
    await page.screenshot({ path: join(outDir, `${tag}-${shot.id}.png`) });
    await page.close();
  }
} finally {
  await browser.close();
  await ui.close();
  await fixture.close();
}
process.exit(failed ? 1 : 0);
