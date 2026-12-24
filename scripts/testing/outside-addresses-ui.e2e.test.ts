// Nothing leaves for an address a message names before the person asks, end to
// end and headless: a real server (the verification fixture, fake engine), the
// built client it serves, a real browser, and a reply that names an outside
// address in every way the chat draws one. A local server stands for the
// outside: it counts the requests and the connections, so a connection opened
// ahead of time counts too. Then one gesture, and only its own request leaves.
//
// The browser has a PERSISTENT profile: in Playwright's throwaway contexts
// Chrome runs no `preconnect` at all, and the count was blind to it. Each block
// has a port of its own (a connection kept open hides the next one), and a bare
// page is first seen leaving. A widget alone, way by way: widget-frame.e2e.test.ts.
//
// Needs the built client (pnpm exec vite build, or SAGAX_OUTSIDE_UI_DIST) and a
// Chromium for Playwright, or SAGAX_CAPTURE_CHROME; SAGAX_UI_E2E=1 makes a
// missing one a failure. SAGAX_OUTSIDE_UI_OUT keeps the captures.
import { createSocket } from "node:dgram";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../control-omb.ts";
import { removeTempDir } from "../../server/testing/cleanup.ts";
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

type At = (name: string) => string;
/** One block of a reply, given its own outside address and the STUN port. */
type Block = (at: At, stun: number) => string;

/** Every way a diagram names an outside address, by diagram type. */
const diagrams: Block[] = [
  (at) => `flowchart LR\n  A["<img src='${at("flow-label.png")}'>"] --> B["Ship"]`,
  (at) => `flowchart LR\n  A["<span style='background:url(${at("flow-style.png")})'>x</span>"] --> B`,
  (at) => `flowchart LR\n  A@{ img: "${at("flow-image.png")}", label: "Boat", w: 60, h: 60 } --> B`,
  (at) => `%%{init: {"themeCSS": ".node{background:url(${at("directive.png")})} @import url(${at("directive.css")});"}}%%\nflowchart LR\n  A --> B`,
  (at) => `---\nconfig:\n  themeCSS: ".label{background-image:url(${at("front.png")})}"\n---\nflowchart LR\n  A --> B`,
  (at) => `sequenceDiagram\n  participant A\n  participant B\n  properties A: {"class":"c","icon":"${at("sequence.png")}"}\n  A->>B: <img src='${at("sequence-text.png")}'>`,
  (at) => `stateDiagram-v2\n  [*] --> S\n  S: <img src='${at("state.png")}'>\n  classDef y fill:url(${at("state.svg")}#p)\n  class S y`,
  (at) => `mindmap\n  root["<img src='${at("mindmap.png")}'>"]\n    Leaf`,
  (at) => `kanban\n  Todo\n    t1["<img src='${at("kanban.png")}'>"]`,
  (at) => `block-beta\n  a["<img src='${at("block.png")}'>"]`,
  (at) => `classDiagram\n  class A["<img src='${at("class.png")}'>"]`,
  (at) => `C4Context\n  Person(a, "<img src='${at("c4.png")}'>", "x", $sprite="${at("sprite.png")}")`,
  (at) => `journey\n  title <img src='${at("journey.png")}'>\n  section S\n    Task: 5: Me`,
  (at) => `timeline\n  title T\n  2026 : <img src='${at("timeline.png")}'>`,
  (at) => `architecture-beta\n  service db(database)["<img src='${at("architecture.png")}'>"]`,
  // a text that passes for a reference or a comment, and the icon service that asks the site it is given
  (at) => `---\nconfig:\n  themeCSS: ".node{content:\\"url('#\\"; background-image:url(${at("hidden.png")}); --x:\\"')\\"}"\n---\nflowchart LR\n  A --> B`,
  () => `---\nconfig:\n  themeCSS: ".node{content:\\"/*\\"; background-image:url(https://www.google.com/s2/favicons?domain=words.example.test); --x:\\"*/\\"}"\n---\nflowchart LR\n  A --> B`,
  (at) => `flowchart LR\n  A["<img srcset='data:image/png;base64,AAAA 1w, ${at("srcset.png")} 2000w'>"] --> B`,
  (at) => `flowchart LR\n  A["<link rel='preconnect' href='${at("")}'>x"] --> B`,
];

const widgets: Block[] = [
  (at) => script(`location.href="${at("widget-location")}"`),
  (at) => `<meta http-equiv="refresh" content="0;url=${at("widget-refresh")}">`,
  (at) => script(`location.href=URL.createObjectURL(new Blob(["<script>location.href='${at("widget-blob")}'<\\/script>"],{type:"text/html"}))`),
  (at) => `<link rel="preconnect" href="${at("")}"><link rel="stylesheet" href="${at("widget.css")}"><link rel="prefetch" href="${at("widget-prefetch")}">`,
  (at) => script(`var l=document.createElement("link");l.rel="preconnect";l.href="${at("")}";document.head.append(l);document.body.insertAdjacentHTML("beforeend","<li"+"nk rel=preconnect href=${at("")}>")`),
  (at) => `<style>@import url("${at("import.css")}");@font-face{font-family:q;src:url("${at("font.woff2")}")}body{font-family:q;background:url("${at("bg.png")}")}</style>text`,
  (at) => `<img src="${at("widget.png")}" srcset="${at("srcset.png")} 2x"><video poster="${at("poster.png")}" src="${at("video.mp4")}"></video><svg><image href="${at("svg.png")}"/></svg><table background="${at("table.png")}"><tr><td>x</table>`,
  (_at, stun) => script(`var p=new RTCPeerConnection({iceServers:[{urls:"stun:127.0.0.1:${stun}"}],iceCandidatePoolSize:1});p.createDataChannel("x");p.createOffer().then(o=>p.setLocalDescription(o))`),
  (at) => `<iframe srcdoc="<script>location.href='${at("nested")}'</script>"></iframe>`,
  (at) => script(`location.href=URL.createObjectURL(new Blob(['<li'+'nk rel=preconnect href="${at("")}">'],{type:"text/html"}))`),
  (_at, stun) => script(`location.href=URL.createObjectURL(new Blob(["<script>var p=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${stun}'}],iceCandidatePoolSize:1});p.createDataChannel('x');p.createOffer().then(o=>p.setLocalDescription(o))<"+"/script>"],{type:"text/html"}))`),
  (at) => script(`document.write("<");document.write('link rel=preconnect href="${at("")}">')`),
  (at) => script(`document.head.append(document.adoptNode(new DOMParser().parseFromString('<\u00e9:li'+'nk xmlns:\u00e9="http://www.w3.org/1999/xhtml" rel="preconnect" href="${at("")}"/>',"application/xml").documentElement))`),
  (at) => script(`function ask(){window.focus();parent.postMessage({type:"omb-widget-open",url:"${at("asked")}"},"*");window.open("${at("opened")}");var a=document.createElement("a");a.href="${at("clicked")}";document.body.append(a);a.click()}ask();setInterval(ask,1000)`),
];

let fixture: VerificationServer | undefined;
let browser: BrowserContext | undefined;
const profile = mkdtempSync(join(tmpdir(), "outside-addresses-"));
const outsides: Server[] = [];
/** What reached the outside: a path, a "connection" (with the block's number), a "stun". */
const asked: string[] = [];
const stun = createSocket("udp4");

/** A new outside address, with a port nothing connected to yet. */
async function newOutside(): Promise<At> {
  const index = outsides.length;
  const server = createServer((req, res) => {
    asked.push(req.url ?? "");
    res.writeHead(200, { "content-type": "image/png", "access-control-allow-origin": "*" });
    res.end(PNG);
  });
  server.on("connection", () => asked.push(`connection ${index}`));
  outsides.push(server);
  await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
  return (name) => `http://pictures.example.test:${(server.address() as AddressInfo).port}/${name}`;
}
const write = async (blocks: Block[], lang: string) => {
  const out: string[] = [];
  for (const block of blocks) out.push(fence(lang, block(await newOutside(), stun.address().port)));
  return out.join("\n\n");
};
const requests = () => asked.filter((entry) => !entry.startsWith("connection"));

beforeAll(async () => {
  if (!ready) return;
  stun.on("message", () => asked.push("stun"));
  await new Promise<void>((done) => { stun.bind(0, "127.0.0.1", done); });
  browser = await chromium.launchPersistentContext(profile, {
    executablePath, headless: true, viewport: { width: 1280, height: 1600 }, ignoreDefaultArgs: ["--disable-background-networking"],
    args: ["--host-resolver-rules=MAP pictures.example.test 127.0.0.1"],
  });
  // the icon service is played here: what the page asks it counts, nothing goes to it
  await browser.route(/^https:\/\/(?:www\.google\.com|[^/]*gstatic\.com)\//, (route) => { asked.push(route.request().url()); return route.abort(); });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await fixture?.close();
  for (const server of outsides) {
    server.closeAllConnections();
    server.close();
  }
  stun.close();
  removeTempDir(profile);
}, 60_000);

async function openReply(replies: string[]): Promise<Page> {
  await fixture?.close();
  fixture = await launchVerificationServer({ FAKE_CLAUDE_REPLIES: JSON.stringify(replies) }, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
  const url = fixture.info.url;
  const { bot } = await runControlOmb(["new-bot", "--name", "Nimbus", "--url", url]) as { bot: { id: string; activeTaskId: string } };
  const api = fixtureApi(url, { headers: { origin: url } });
  const terms = await api("GET", "/api/me/terms");
  if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
  const page = await browser!.newPage();
  await page.addInitScript(() => { 
    localStorage.setItem("omb-language", "en");
    // a link the app opens: counted, never opened
    if (window === window.top) window.open = (url) => { ((window as unknown as { opened?: string[] }).opened ??= []).push(String(url)); return null; };
  });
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
}

/** After the counts only: Playwright takes a picture by running its script "with
 * a gesture" in every frame, which to a widget is a click. */
async function capture(page: Page) {
  if (!outDir) return;
  const pane = page.locator('[role="log"]').locator("xpath=..");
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
  // what this browser lets a page do, so that nothing below is a blind zero
  const bare = await browser!.newPage();
  await bare.setContent(`<link rel="preconnect" href="${(await newOutside())("")}">`);
  await expect.poll(() => asked).toEqual(["connection 0"]);
  await bare.close();
  asked.length = 0;

  const at = await newOutside();
  const card = JSON.stringify({ sagaxVideos: [{ url: at("clip.mp4"), title: "Clip", posterUrl: at("clip-poster.png"), avatarUrl: at("clip-avatar.png") }] });
  const pictures = [at("bare.png"), `![A note](${at("markdown.png")})`, `[![](${at("linked.png")})](${at("page")})`, `A clip:\n\n${at("stream.m3u8")}`, `A page: ${at("plain-link")}`, "The end of the pictures"].join("\n\n");
  const page = await openReply([
    pictures,
    `${fence("video", card)}\n\n${fence("json", card)}`,
    await write(diagrams, "mermaid"),
    await write(widgets, "widget"),
    fence("widget", `<a href="${at("read")}" style="display:block;height:60px">Read more</a>`),
  ]);
  // the person writes meanwhile: a key pressed in the app is not a click in a widget
  await page.getByRole("textbox").last().click();
  await page.keyboard.type("hello");
  await showEverything(page);
  const seen = await page.evaluate(() => ({
    drawn: document.querySelectorAll("[data-mermaid-fit]").length,
    failed: [...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent ?? ""),
    widgets: document.querySelectorAll("[data-widget-frame]").length,
    opened: (window as unknown as { opened?: string[] }).opened ?? [],
    load: [...document.querySelectorAll("button")].filter((button) => button.textContent === "Load image").length,
  }));
  console.log(`outside-addresses: ${asked.length} requests before a gesture ${JSON.stringify([...new Set(asked)])}; ${JSON.stringify(seen)}`);
  expect(asked).toEqual([]);
  expect(seen.opened).toEqual([]);
  expect(seen.widgets).toBeGreaterThan(0);
  expect(seen.drawn).toBeGreaterThan(10);
  await capture(page);

  // one gesture: that picture, and no other (the list draws only the rows near the screen)
  const pane = page.locator('[role="log"]').locator("xpath=..");
  await pane.evaluate((node) => { node.scrollTop = 0; });
  const picture = page.locator("bdi", { hasText: "pictures.example.test" }).nth(1).locator("xpath=..");
  await picture.getByRole("button", { name: "Load image" }).click();
  await expect.poll(() => requests()).toEqual(["/markdown.png"]);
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
  await expect.poll(() => requests()).toEqual(["/flow-label.png"]);
  if (outDir) await page.screenshot({ path: join(outDir, "diagram-loaded.png") });

  // a click on a widget's link opens it, and nothing the widget beside it asks for
  await pane.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  if (outDir) await page.waitForTimeout(6_000); // the "gesture" of the captures lapses
  await page.evaluate(() => { (window as unknown as { opened?: string[] }).opened = []; });
  await page.locator("[data-widget-frame] iframe").last().contentFrame().locator("iframe").contentFrame().locator("a").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { opened?: string[] }).opened)).toEqual([at("read")]);
}, 300_000);
