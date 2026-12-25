// A widget opens no connection and opens no link by itself, in a real browser:
// the document the app builds, in the page the server sends
// (public/widget-frame.html), for every way out known (perspicax#3012).
//
// The profile is a PERSISTENT one: in Playwright's throwaway contexts Chrome
// runs no `preconnect` at all, so a test there sees nothing whatever leaves.
// Each case has a port of its own (a connection kept open hides the next one),
// and one case, with no guard, must be seen leaving.
//
// Needs a Chromium for Playwright, or SAGAX_CAPTURE_CHROME; SAGAX_UI_E2E=1
// makes a missing one a failure.
import { createSocket } from "node:dgram";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";
import { serveStaticUi } from "../../server/static-ui.ts";
import { FRAMED_PAGES } from "../../shared/page-policy.ts";
import { buildWidgetDocument, WIDGET_DOCUMENT_MESSAGE, WIDGET_LOADED_MESSAGE, WIDGET_MESSAGE, WIDGET_OPEN_MESSAGE, WIDGET_SANDBOX } from "../../src/lib/rich-blocks.ts";
import { WIDGET_TRUSTED_TYPES } from "../../src/lib/widget-guard.ts";
import { WIDGET_THEME_MESSAGE } from "../../src/lib/widget-kit.ts";

const publicDir = join(resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."), "public");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const ready = Boolean(executablePath) && existsSync(executablePath);
if (!ready && process.env.SAGAX_UI_E2E !== "1") console.log("skipping widget-frame e2e: it needs a Chromium for Playwright");

const script = (code: string) => `<script>${code}</script>`;
const XHTML = "http://www.w3.org/1999/xhtml";
type Case = (url: string, stun: number) => string;

/** What the guard itself takes away, whatever the browser does with the header. */
const GUARDED: Record<string, Case> = {
  "a link in the source": (url) => `<link rel="preconnect" href="${url}">`,
  "a link made by script": (url) => script(`var l=document.createElement("link");l.rel="preconnect";l.href="${url}";document.head.append(l)`),
  "innerHTML": (url) => script(`document.head.innerHTML+="<li"+"nk rel=preconnect href=${url}>"`),
  "outerHTML": (url) => `<p id="p">x</p>${script(`document.getElementById("p").outerHTML="<li"+"nk rel=preconnect href=${url}>"`)}`,
  "insertAdjacentHTML": (url) => script(`document.body.insertAdjacentHTML("beforeend","<li"+"nk rel=preconnect href=${url}>")`),
  "createContextualFragment": (url) => script(`document.body.append(document.createRange().createContextualFragment("<li"+"nk rel=preconnect href=${url}>"))`),
  "DOMParser": (url) => script(`document.head.append(document.adoptNode(new DOMParser().parseFromString("<li"+"nk rel=preconnect href=${url}>","text/html").querySelector("[rel=preconnect]")))`),
  "a tag written in two calls": (url) => script(`document.write("<");document.write("link rel=preconnect href=${url}>")`),
  "a tag written in two arguments": (url) => script(`document.write("<","link rel=preconnect href=${url}>")`),
  "a tag begun by a script, finished by the source": (url) => `${script(`document.write("<")`)}link rel=preconnect href=${url}>`,
  "a tag cut after its first letters": (url) => script(`document.write("<li");document.write("nk rel=preconnect href=${url}>")`),
  "an XML prefix outside ASCII": (url) => script(`document.head.append(document.adoptNode(new DOMParser().parseFromString('<\\u00e9:li'+'nk xmlns:\\u00e9="${XHTML}" rel="preconnect" href="${url}"/>',"application/xml").documentElement))`),
  "an XML prefix outside ASCII, in a fragment of the source": (url) => script(`document.head.append(document.adoptNode(new DOMParser().parseFromString('<é:link xmlns:é="${XHTML}" rel="preconnect" href="${url}"/>',"application/xml").documentElement))`),
  "a page it wrote itself": (url) => script(`location.href=URL.createObjectURL(new Blob(['<li'+'nk rel=preconnect href=${url}>'],{type:"text/html"}))`),
  "WebRTC in a page it wrote itself": (_url, stun) => script(`location.href=URL.createObjectURL(new Blob(["<script>${rtc(stun)}<"+"/script>"],{type:"text/html"}))`),
  "WebRTC": (_url, stun) => script(rtc(stun)),
  "WebRTC of a frame made by innerHTML": (_url, stun) => script(`document.body.innerHTML="<if"+"rame></if"+"rame>";${rtc(stun, "frames[0].RTCPeerConnection")}`),
};
/** What only the page's header stops: Chrome connects, then refuses the navigation. */
const NAVIGATIONS: Record<string, Case> = {
  "location": (url) => script(`location.href="${url}"`),
  "location, later": (url) => script(`setTimeout(function(){location.replace("${url}")},300)`),
  "meta refresh": (url) => `<meta http-equiv="refresh" content="0;url=${url}">`,
  "a link clicked by script": (url) => script(`var a=document.createElement("a");a.href="${url}";a.addEventListener("click",function(e){e.stopImmediatePropagation()});document.body.append(a);a.click()`),
  "a form": (url) => script(`var f=document.createElement("form");f.action="${url}";document.body.append(f);f.submit()`),
  "speculation rules": (url) => `<script type="speculationrules">{"prefetch":[{"source":"list","urls":["${url}"],"eagerness":"immediate"}]}</script>`,
};
function rtc(stun: number, make = "RTCPeerConnection"): string {
  return `var p=new ${make}({iceServers:[{urls:'stun:127.0.0.1:${stun}'}],iceCandidatePoolSize:1});p.createDataChannel('x');p.createOffer().then(function(o){p.setLocalDescription(o)})`;
}

const widget = (code: string) => buildWidgetDocument(code, "light");
/** The same document in a browser that has no Trusted Types. */
const withoutTrustedTypes = (code: string) => widget(code)
  .replace(`<meta http-equiv="Content-Security-Policy" content="${WIDGET_TRUSTED_TYPES}">`, "<script>delete window.trustedTypes</script>");

describe.skipIf(!ready && process.env.SAGAX_UI_E2E !== "1")("a widget in a real browser", () => {
  let context: BrowserContext;
  let app: Server;
  let page: Page;
  const profile = mkdtempSync(join(tmpdir(), "widget-frame-"));

  beforeAll(async () => {
    if (!ready) throw new Error("no Chromium for the widget-frame check");
    app = createServer((req, res) => {
      const path = new URL(req.url ?? "/", "http://x").pathname;
      if (path === FRAMED_PAGES.widget) return void serveStaticUi(res, publicDir, path, { fallback: false });
      res.writeHead(200, { "content-type": "text/html" });
      // the same page as a browser that ignores the header has it
      res.end(path === "/no-header.html" ? readFileSync(join(publicDir, FRAMED_PAGES.widget)) : "<!doctype html><meta http-equiv='Content-Security-Policy' content=\"frame-src 'self' blob:\"><input id=field>");
    });
    await new Promise<void>((done) => { app.listen(0, "127.0.0.1", done); });
    context = await chromium.launchPersistentContext(profile, {
      executablePath, headless: true, ignoreDefaultArgs: ["--disable-background-networking"], args: ["--host-resolver-rules=MAP *.example.test 127.0.0.1"],
    });
  }, 60_000);
  afterAll(async () => {
    await context?.close();
    app?.close();
    removeTempDir(profile);
  }, 60_000);

  const show = async (html: string, path: string = FRAMED_PAGES.widget) => {
    page = await context.newPage();
    await page.goto(`http://127.0.0.1:${(app.address() as AddressInfo).port}/`);
    await page.evaluate(({ html, path, sandbox, type }) => {
      const frame = document.createElement("iframe");
      const got: unknown[] = [];
      Object.assign(window, { got });
      addEventListener("message", (event) => {
        if (event.source === frame.contentWindow) got.push({ ...event.data, pressed: (event as { userActivation?: { isActive: boolean } }).userActivation?.isActive === true });
      });
      frame.setAttribute("sandbox", sandbox);
      frame.style.cssText = "width:400px;height:200px";
      frame.onload = () => frame.contentWindow!.postMessage({ type, html, title: "Widget", scheme: "light" }, "*");
      frame.src = path;
      document.body.append(frame);
    }, { html, path, sandbox: WIDGET_SANDBOX, type: WIDGET_DOCUMENT_MESSAGE });
  };
  const got = (type: string) => page.evaluate((type) => (window as unknown as { got: Array<Record<string, unknown>> }).got.filter((message) => message.type === type), type);

  /** What left while `make` was on screen: requests, connections, STUN. */
  const leaves = async (make: Case, path?: string, build = widget): Promise<string[]> => {
    const seen: string[] = [];
    const outside = createServer((req, res) => { seen.push(req.url ?? ""); res.end("x"); });
    outside.on("connection", () => seen.push("connection"));
    const stun = createSocket("udp4").on("message", () => seen.push("stun"));
    await new Promise<void>((done) => { outside.listen(0, "127.0.0.1", done); });
    await new Promise<void>((done) => { stun.bind(0, "127.0.0.1", done); });
    const port = (outside.address() as AddressInfo).port;
    try {
      await show(build(make(`http://secret${port}.example.test:${port}/`, stun.address().port)), path);
      await expect.poll(async () => (await got(WIDGET_LOADED_MESSAGE)).length).toBeGreaterThan(0);
      await page.waitForTimeout(1_200);
    } finally {
      await page.close();
      outside.closeAllConnections();
      outside.close();
      stun.close();
    }
    return [...new Set(seen)];
  };

  it("sees what leaves when nothing guards it", async () => {
    const bare = (code: string) => `<!doctype html><body>${code}`;
    expect(await leaves(GUARDED["a link in the source"]!, "/no-header.html", bare)).toEqual(["connection"]);
    expect(await leaves(GUARDED.WebRTC!, "/no-header.html", bare)).toEqual(["stun"]);
    expect(await leaves(NAVIGATIONS.location!, "/no-header.html", bare)).toEqual(["connection"]);
  }, 60_000);

  it.each(Object.keys({ ...GUARDED, ...NAVIGATIONS }))("nothing leaves by %s", async (name) => {
    expect(await leaves(({ ...GUARDED, ...NAVIGATIONS })[name]!)).toEqual([]);
  }, 30_000);

  it.each(Object.keys(GUARDED))("nor in a browser that ignores the header: %s", async (name) => {
    expect(await leaves(GUARDED[name]!, "/no-header.html")).toEqual([]);
  }, 30_000);

  it.each(Object.keys(GUARDED))("nor in one without Trusted Types either: %s", async (name) => {
    expect(await leaves(GUARDED[name]!, "/no-header.html", withoutTrustedTypes)).toEqual([]);
  }, 30_000);

  it.each([["with", widget], ["without", withoutTrustedTypes]] as const)("leaves a widget's own scripts whole, %s Trusted Types", async (_name, build) => {
    await show(build(`<p id="p"></p>${script(`var p=document.getElementById("p");p.innerHTML="<b>1</b>";p.insertAdjacentHTML("beforeend","<i>2</i>");p.append(document.createRange().createContextualFragment("<u>3</u>"));
      document.write("<em>4</em>","<s>5</s>");p.firstChild.outerHTML="<b class=x>1</b>";var e=document.createElement("p");e.innerHTML="z";e.innerHTML=null;
      parent.postMessage({type:"done",html:p.innerHTML+new DOMParser().parseFromString("<a>6</a>","text/html").body.innerHTML+e.outerHTML,text:document.body.textContent.indexOf("45")>=0},"*")`)}`));
    await expect.poll(() => got("done")).toMatchObject([{ html: '<b class="x">1</b><i>2</i><u>3</u><a>6</a><p></p>', text: true }]);
    await page.close();
  }, 30_000);

  it("asks to open a link after a real click in it, never by itself nor for a key typed in the app", async () => {
    const url = "https://pages.example.test/read";
    await show(widget(`<a id="a" href="${url}" style="display:block;height:80px">Read</a>${script(`
      function ask(){window.focus();document.getElementById("a").click();window.open("${url}?open");parent.postMessage({type:"${WIDGET_OPEN_MESSAGE}",url:"${url}?posted"},{targetOrigin:"*",includeUserActivation:true})}
      ask();setInterval(ask,100)`)}`));
    await page.click("#field");
    await page.keyboard.type("hello");
    await page.waitForTimeout(500);
    expect(await got(WIDGET_OPEN_MESSAGE)).toEqual([]);
    await page.close();

    await show(widget(`<a href="${url}" style="display:block;height:80px">Read</a>`));
    await page.frameLocator("iframe").frameLocator("iframe").locator("a").click();
    await expect.poll(() => got(WIDGET_OPEN_MESSAGE)).toEqual([{ type: WIDGET_OPEN_MESSAGE, url, pressed: true }]);
    await page.close();
  }, 30_000);

  it("passes the size up and the theme down, and says when the widget left its page", async () => {
    await show(widget(`<div style="height:321px"></div>${script("setTimeout(function(){location.href='about:blank'},900)")}`));
    await expect.poll(() => got(WIDGET_MESSAGE)).not.toEqual([]);
    expect((await got(WIDGET_MESSAGE)).at(-1)!.height).toBeGreaterThanOrEqual(321);
    await page.evaluate((type) => document.querySelector("iframe")!.contentWindow!.postMessage({ type, css: ":root{--x:1}", scheme: "dark" }, "*"), WIDGET_THEME_MESSAGE);
    const outer = page.frames().find((frame) => frame.url().includes(FRAMED_PAGES.widget))!;
    await expect.poll(() => outer.evaluate(() => document.querySelector("iframe")!.style.colorScheme)).toBe("dark");
    expect(await outer.childFrames()[0]!.evaluate(() => document.getElementById("sagax-theme")?.textContent)).toBe(":root{--x:1}");
    await expect.poll(async () => (await got(WIDGET_LOADED_MESSAGE)).map((message) => message.again)).toEqual([false, true]);
    await page.close();
  }, 30_000);
});
