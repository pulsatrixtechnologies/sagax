#!/usr/bin/env node
/**
 * #10459, #10460: the approval card of a request that came by email (once, always this request, always this tool by
 * email) and the setting of a rule kept in the app, in the real app: the built UI served by a throwaway server with a
 * played engine, driven headless. Invented bot and words, nothing leaves the machine.
 * Usage: vite build, then node --experimental-strip-types scripts/capture/email-always-allow.ts [--out DIR] [--narrow]
 * `--narrow`: the card alone, at 320 and 390 px with the largest text size of the app.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";

import { verificationServerEnvironment } from "../control-omb.ts";
import { freePortBlock } from "../../server/testing/ports.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const at = process.argv.indexOf("--out");
const outDir = resolve(at >= 0 ? process.argv[at + 1]! : join(root, "docs", "screenshots", "email-always-allow"));
mkdirSync(outDir, { recursive: true });
const narrow = process.argv.includes("--narrow");

const WORDS = {
  en: { mail: "Read the mail about the parcels.", app: "Note where the letters go.", other: "Rename the letters note.", content: "The parcels go to the blue door, from Monday on." },
  fr: { mail: "Lis le courriel sur les colis.", app: "Note où vont les lettres.", other: "Renomme la note des lettres.", content: "Les colis vont à la porte bleue, à partir de lundi." },
} as const;
type Lang = keyof typeof WORDS;
const until = async <T>(what: string, read: () => Promise<T | undefined | null | false>, ms = 60_000): Promise<T> => {
  const start = Date.now();
  while (Date.now() - start < ms) { const value = await read().catch(() => undefined); if (value) return value; await new Promise((done) => setTimeout(done, 200)); }
  throw new Error(`waited for ${what}`);
};
let clipped = 0;

async function scene(lang: Lang): Promise<void> {
  const words = WORDS[lang];
  const home = mkdtempSync(join(tmpdir(), "sagax-capture-email-"));
  const port = await freePortBlock([0, 1]);
  const base = `http://127.0.0.1:${port}`;
  const write = (path: string, content: string) => ({ tool_name: "mcp__parcels__write_file", input: { path, content } });
  writeFileSync(join(home, "config.json"), JSON.stringify({ language: lang, onboarding: { completedAt: new Date().toISOString(), version: 999, reelSeen: true, hintsSeen: [] }, instances: { mail: { driver: "claudeAgent", config: { cli: join(root, "server/testing/fake-claude-cli.ts") }, environment: {
    FAKE_CLAUDE_VERSION: "2.1.290", FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_TOOL_CALLS: "[]",
    FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ ...write("docs/parcels.md", words.content), when: words.mail }, { ...write("docs/letters.md", words.content), when: words.app }, { tool_name: "mcp__parcels__rename_file", input: { path: "docs/letters.md", to: "docs/post.md" }, when: words.other }]),
  } } } }));
  const server: ChildProcess = spawn(process.execPath, ["--experimental-strip-types", join(root, "server/index.ts")], {
    cwd: root, stdio: "ignore", env: { SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_TEST_SEAMS: "1", ...verificationServerEnvironment(process.env, home, port), SAGAX_STATIC_DIR: join(root, "dist") },
  });
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const api = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(base + path, { method, headers: { origin: base, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const value = await response.json() as any;
      if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(value)}`);
      return value;
    };
    await until("the server", async () => (await fetch(`${base}/api/health`)).ok);
    const bot = (await api("POST", "/api/bots", { name: "Nimbus" })).bot.id as string;
    await api("PATCH", `/api/bots/${bot}`, { modelSelection: { instanceId: "mail", model: "fake-model" }, approvalMode: "ask" });
    const mine = async () => (await api("GET", "/api/bots")).bots.find((one: any) => one.id === bot);
    const waiting = async () => (await Promise.all((await mine()).tasks.map(async (task: any) => (await api("GET", `/api/threads/${task.threadId}/messages?limit=100`)).messages.map((row: any) => ({ ...row, threadId: task.threadId }))))).flat()
      .find((row: any) => row.kind === "options" && !row.card.answered && !row.card.dismissed && !row.card.approvalOrigin);
    // two rules kept in the app: one stays as it is, the person turns the other on
    for (const text of [words.app, words.other]) {
      await api("POST", `/api/bots/${bot}/messages`, { threadId: (await mine()).threadId, text, typed: true });
      const card = await until<any>("the card in the app", waiting);
      await api("POST", `/api/threads/${card.threadId}/respond`, { requestId: card.card.requestId, behavior: "allow", rule: "allow" });
      await until("the end of the turn", async () => !(await mine()).tasks.some((task: any) => task.busy));
    }
    const { rules } = await api("GET", "/api/approval-rules");
    await api("PATCH", `/api/approval-rules/${rules[0].id}`, { outside: true });
    await api("POST", "/api/custom-rules", { when: lang === "fr" ? "la modification de fichiers" : "write files", behavior: "allow", botId: bot });
    const { webhook } = await api("POST", "/api/webhooks", { name: "Mail", prompt: words.mail, botId: bot, enabled: true, sameConversation: true, source: { type: "botmail", events: [], filters: { subject: ["parcels"] } } });
    await api("POST", `/api/webhooks/${webhook.id}/test`, {});
    const card = await until<any>("the card of the email", waiting);
    if (!card.card.ownerRule || !card.card.ownerRuleTool) throw new Error("the card does not offer its two Always allow");

    for (const skin of ["daylight", "midnight"]) for (const width of narrow ? [320, 390] : [390, 1440]) {
      const shot = async (name: string, ready: string, prepare: (page: Page) => Promise<void>) => {
        const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: width < 600 ? 2 : 1, locale: lang === "fr" ? "fr-CA" : "en-CA" });
        page.on("pageerror", (error) => { clipped += 1; console.log(`ERROR ${name}: ${String(error).slice(0, 300)}`); });
        await page.addInitScript(([worn, size]) => { localStorage.setItem("omb-skin", worn!); localStorage.setItem("omb-skin-mode", ""); localStorage.setItem("sagax.a11y.textSize.v1", size!); }, [skin, narrow ? "xlarge" : "default"]);
        // the terms are asked once per account, over everything else
        await page.route("**/api/me/terms", (route) => route.fulfill({ json: { current: "capture", accepted: true } }));
        await prepare(page);
        await page.goto(base, { waitUntil: "load" });
        const shown = page.locator(ready).filter({ visible: true }).first();
        await shown.waitFor({ timeout: 30_000 }).catch(async (error) => { await page.screenshot({ path: join(tmpdir(), `sagax-capture-email-failed-${name}.png`) }); throw error; });
        // The conversation can keep moving the button between frames (#10721).
        // Scroll directly, then check the target in the finished viewport.
        await shown.evaluate((element, center) => {
          element.scrollIntoView({ behavior: "instant", block: center ? "center" : "nearest" });
        }, name === "rules");
        await page.waitForTimeout(900);
        const inView = await shown.evaluate((element) => {
          const { left, top, width, height } = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        });
        if (!inView) throw new Error(`Hidden target: ${name} ${lang} ${skin} ${width}`);
        // a label cut short or out of the window is a failure, not a picture
        const bad = await page.evaluate((selector) => [...document.querySelectorAll<HTMLElement>(selector)].flatMap((one) => {
          const box = one.getBoundingClientRect();
          return box.width > 0 && (box.left < 0 || box.right > innerWidth + 1 || one.scrollWidth > one.clientWidth + 1) ? [one.textContent?.trim() ?? selector] : [];
        }), `${ready}, [data-always-allow], [data-decision]`);
        if (bad.length) { clipped += bad.length; console.log(`CLIPPED ${name}: ${JSON.stringify(bad)}`); }
        await page.screenshot({ path: join(outDir, `${name}-${lang}-${skin}-${width}.png`) });
        console.log(`${name} ${lang} ${skin} ${width}`);
        await page.close();
      };
      await shot("card", "[data-always-allow-tool]", async () => undefined);
      if (narrow) continue;
      await shot("rules", "[data-rule-outside]", async (page) => { await page.addInitScript(() => sessionStorage.setItem("sagax.settingsReturn", JSON.stringify({ section: "security", at: Date.now() }))); });
    }
  } finally {
    await browser.close();
    server.kill("SIGTERM");
    await new Promise((done) => { if (server.exitCode !== null) done(undefined); else server.once("exit", done); });
    rmSync(home, { recursive: true, force: true });
  }
}
for (const lang of ["fr", "en"] as const) await scene(lang);
process.exit(clipped ? 1 : 0);
