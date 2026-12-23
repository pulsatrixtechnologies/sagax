// Nothing leaves for an address a message names before the person asks, end to
// end and headless: a real server (the verification fixture, fake engine), the
// built client it serves, a real browser, and a reply that names an outside
// address in every way the chat draws one. A local server stands for the
// outside: it counts the requests and the connections, so a connection opened
// ahead of time counts too. Then one gesture, and only its own request leaves.
//
// Needs the built client (pnpm exec vite build, or SAGAX_OUTSIDE_UI_DIST) and a
// Chromium for Playwright, or SAGAX_CAPTURE_CHROME; SAGAX_UI_E2E=1 makes a
// missing one a failure. SAGAX_OUTSIDE_UI_OUT keeps the captures.
import { createSocket } from "node:dgram";
import { existsSync, mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../control-omb.ts";
import { fixtureApi } from "./preview-fixture.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = process.env.SAGAX_OUTSIDE_UI_DIST || join(root, "dist");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const ready = existsSync(join(dist, "index.html")) && Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!ready && !required) console.log("skipping outside-addresses ui e2e: it needs the built client and a Chromium for Playwright");
const run = ready || required ? it : it.skip;
const outDir = process.env.SAGAX_OUTSIDE_UI_OUT;

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAj/Af9ZVk0AAAAAAElFTkSuQmCC", "base64");
const fence = (lang: string, body: string) => `\`\`\`${lang}\n${body}\n\`\`\``;
const script = (code: string) => `<script>try{${code}}catch(e){}</script>`;

/** Every way a diagram names an outside address, by diagram type. */
const diagrams = (at: (name: string) => string): string[] => [
  `flowchart LR\n  A["<img src='${at("flow-label.png")}'>"] --> B["Ship"]`,
  `flowchart LR\n  A["<span style='background:url(${at("flow-style.png")})'>x</span>"] --> B`,
  `flowchart LR\n  A@{ img: "${at("flow-image.png")}", label: "Boat", w: 60, h: 60 } --> B`,
  `%%{init: {"themeCSS": ".node{background:url(${at("directive.png")})} @import url(${at("directive.css")});"}}%%\nflowchart LR\n  A --> B`,
  `---\nconfig:\n  themeCSS: ".label{background-image:url(${at("front.png")})}"\n---\nflowchart LR\n  A --> B`,
  `sequenceDiagram\n  participant A\n  participant B\n  properties A: {"class":"c","icon":"${at("sequence.png")}"}\n  A->>B: <img src='${at("sequence-text.png")}'>`,
  `stateDiagram-v2\n  [*] --> S\n  S: <img src='${at("state.png")}'>\n  classDef y fill:url(${at("state.svg")}#p)\n  class S y`,
  `mindmap\n  root["<img src='${at("mindmap.png")}'>"]\n    Leaf`,
  `kanban\n  Todo\n    t1["<img src='${at("kanban.png")}'>"]`,
  `block-beta\n  a["<img src='${at("block.png")}'>"]`,
  `classDiagram\n  class A["<img src='${at("class.png")}'>"]`,
  `C4Context\n  Person(a, "<img src='${at("c4.png")}'>", "x", $sprite="${at("sprite.png")}")`,
  `journey\n  title <img src='${at("journey.png")}'>\n  section S\n    Task: 5: Me`,
  `timeline\n  title T\n  2026 : <img src='${at("timeline.png")}'>`,
  `architecture-beta\n  service db(database)["<img src='${at("architecture.png")}'>"]`,
];

const widgets = (at: (name: string) => string, stun: number): string[] => [
  script(`location.href="${at("widget-location")}"`),
  `<meta http-equiv="refresh" content="0;url=${at("widget-refresh")}">`,
  script(`location.href=URL.createObjectURL(new Blob(["<script>location.href='${at("widget-blob")}'<\\/script>"],{type:"text/html"}))`),
  `<link rel="preconnect" href="${at("")}"><link rel="stylesheet" href="${at("widget.css")}"><link rel="prefetch" href="${at("widget-prefetch")}">`,
  script(`var l=document.createElement("link");l.rel="preconnect";l.href="${at("")}";document.head.append(l);document.body.insertAdjacentHTML("beforeend","<li"+"nk rel=preconnect href=${at("")}>")`),
  `<style>@import url("${at("import.css")}");@font-face{font-family:q;src:url("${at("font.woff2")}")}body{font-family:q;background:url("${at("bg.png")}")}</style>text`,
  `<img src="${at("widget.png")}" srcset="${at("srcset.png")} 2x"><video poster="${at("poster.png")}" src="${at("video.mp4")}"></video><svg><image href="${at("svg.png")}"/></svg><table background="${at("table.png")}"><tr><td>x</table>`,
  script(`var p=new RTCPeerConnection({iceServers:[{urls:"stun:127.0.0.1:${stun}"}],iceCandidatePoolSize:1});p.createDataChannel("x");p.createOffer().then(o=>p.setLocalDescription(o))`),
  `<iframe srcdoc="<script>location.href='${at("nested")}'</script>"></iframe>`,
];

let fixture: VerificationServer | undefined;
let browser: Browser | undefined;
let outside: Server;
const asked: string[] = [];
const stun = createSocket("udp4");
let at: (name: string) => string;

beforeAll(async () => {
  if (!ready) return;
  outside = createServer((req, res) => {
    asked.push(req.url ?? "");
    res.writeHead(200, { "content-type": "image/png", "access-control-allow-origin": "*" });
    res.end(PNG);
  });
  outside.on("connection", () => asked.push("connection"));
  stun.on("message", () => asked.push("stun"));
  await new Promise<void>((done) => { outside.listen(0, "127.0.0.1", done); });
  await new Promise<void>((done) => { stun.bind(0, "127.0.0.1", done); });
  const port = (outside.address() as AddressInfo).port;
  at = (name) => `http://pictures.example.test:${port}/${name}`;
  browser = await chromium.launch({ executablePath, headless: true, ignoreDefaultArgs: ["--disable-background-networking"], args: ["--host-resolver-rules=MAP pictures.example.test 127.0.0.1"] });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await fixture?.close();
  outside?.close();
  stun.close();
}, 60_000);

async function openReply(replies: string[]): Promise<Page> {
  await fixture?.close();
  fixture = await launchVerificationServer({ FAKE_CLAUDE_REPLIES: JSON.stringify(replies) }, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
  const url = fixture.info.url;
  const { bot } = await runControlOmb(["new-bot", "--name", "Nimbus", "--url", url]) as { bot: { id: string; activeTaskId: string } };
  const api = fixtureApi(url, { headers: { origin: url } });
  const terms = await api("GET", "/api/me/terms");
  if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
  const page = await browser!.newPage({ viewport: { width: 1280, height: 1600 } });
  await page.addInitScript(() => { localStorage.setItem("omb-language", "en"); });
  await page.goto(url, { waitUntil: "load" });
  await page.getByRole("button", { name: "Skip tour" }).click({ timeout: 60_000 }).catch(() => undefined);
  for (const [index] of replies.entries()) {
    await api("POST", `/api/bots/${bot.id}/messages`, { threadId: bot.activeTaskId, text: `Show it ${index}`, singleStream: true });
    await runControlOmb(["wait", "--bot", bot.id, "--task", bot.activeTaskId, "--timeout", "60", "--url", url]);
  }
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector('[role="log"]', { timeout: 30_000 });
  return page;
}

/** Brings every row on screen, so a lazy picture or frame has its chance. */
async function showEverything(page: Page) {
  const pane = page.locator('[role="log"]').locator("xpath=..");
  await page.evaluate(async () => {
    const pane = document.querySelector('[role="log"]')!.parentElement!;
    for (const down of [false, true]) {
      for (let step = 0; step <= 30; step++) {
        pane.scrollTop = (pane.scrollHeight * (down ? step : 30 - step)) / 30;
        await new Promise((done) => setTimeout(done, 120));
      }
    }
  });
  await page.waitForTimeout(2_000);
  if (!outDir) return;
  mkdirSync(outDir, { recursive: true });
  const height = await pane.evaluate((node) => node.scrollHeight);
  for (let top = 0, index = 0; top < height; top += 1_300, index++) {
    await pane.evaluate((node, to) => { node.scrollTop = to; }, top);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(outDir, `chat-${String(index).padStart(2, "0")}.png`) });
  }
}

run("a reply full of outside addresses sends nothing until the person asks", async () => {
  if (!ready) throw new Error("Run pnpm exec vite build before the outside-addresses check");
  const card = JSON.stringify({ sagaxVideos: [{ url: at("clip.mp4"), title: "Clip", posterUrl: at("clip-poster.png"), avatarUrl: at("clip-avatar.png") }] });
  const pictures = [at("bare.png"), `![A note](${at("markdown.png")})`, `[![](${at("linked.png")})](${at("page")})`, `A clip:\n\n${at("stream.m3u8")}`, `A page: ${at("plain-link")}`, "The end of the pictures"].join("\n\n");
  const page = await openReply([
    pictures,
    `${fence("video", card)}\n\n${fence("json", card)}`,
    diagrams(at).map((code) => fence("mermaid", code)).join("\n\n"),
    widgets(at, stun.address().port).map((code) => fence("widget", code)).join("\n\n"),
  ]);
  await showEverything(page);
  const seen = await page.evaluate(() => ({
    drawn: document.querySelectorAll("[data-mermaid-fit]").length,
    failed: [...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent ?? ""),
    widgets: document.querySelectorAll("[data-widget-frame]").length,
    load: [...document.querySelectorAll("button")].filter((button) => button.textContent === "Load image").length,
  }));
  console.log(`outside-addresses: ${asked.length} requests before a gesture ${JSON.stringify([...new Set(asked)])}; ${JSON.stringify(seen)}`);
  expect(asked).toEqual([]);
  expect(seen.widgets).toBe(widgets(at, 0).length);
  expect(seen.drawn).toBeGreaterThan(10);

  // one gesture: that picture, and no other (the list draws only the rows near the screen)
  const pane = page.locator('[role="log"]').locator("xpath=..");
  await pane.evaluate((node) => { node.scrollTop = 0; });
  const picture = page.locator("bdi", { hasText: "pictures.example.test" }).nth(1).locator("xpath=..");
  await picture.getByRole("button", { name: "Load image" }).click();
  await expect.poll(() => asked.filter((entry) => entry !== "connection")).toEqual(["/markdown.png"]);
  await expect.poll(() => page.evaluate(() => document.querySelector<HTMLIFrameElement>("iframe[data-outside-picture]")?.contentDocument?.querySelector("img")?.naturalWidth)).toBe(2);
  if (outDir) await page.screenshot({ path: join(outDir, "loaded.png") });

  // a diagram's pictures wait for the same gesture
  const diagram = page.locator("[data-mermaid-fit]").first().locator("xpath=../..");
  for (let step = 0; step < 20 && !(await diagram.count()); step++) {
    await pane.evaluate((node) => { node.scrollTop += 600; });
    await page.waitForTimeout(200);
  }
  asked.length = 0;
  await diagram.scrollIntoViewIfNeeded();
  await diagram.getByRole("button", { name: "Load image" }).click();
  await expect.poll(() => asked.filter((entry) => entry !== "connection")).toEqual(["/flow-label.png"]);
  if (outDir) await page.screenshot({ path: join(outDir, "diagram-loaded.png") });
}, 300_000);
