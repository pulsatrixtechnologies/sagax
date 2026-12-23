import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { FRAMED_PAGES, PAGE_POLICY, pageDrawsPicture } from "./page-policy.ts";
import { WIDGET_CSP } from "../src/lib/rich-blocks.ts";
import { isGifHostFile } from "./bare-image-urls.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const directive = (policy: string, name: string) => policy.split("; ").find((part) => part.startsWith(`${name} `))?.split(" ").slice(1) ?? [];

describe("the page's policy", () => {
  it("is the one index.html carries, before anything the page loads", () => {
    const page = read("index.html");
    const at = page.indexOf(`<meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}" />`);
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(page.indexOf("<link"));
    expect(at).toBeLessThan(page.indexOf("<script"));
  });

  it("lets no picture, frame, sheet or font come from any host at all", () => {
    for (const name of ["img-src", "frame-src", "style-src", "font-src", "object-src"]) {
      const sources = directive(PAGE_POLICY, name);
      expect(sources, name).toContain("'self'");
      expect(sources.filter((source) => /^(?:\*|https?:|https?:\/\/\*)$/.test(source)), name).toEqual([]);
    }
  });

  it("allows no service that goes to an address it is given", () => {
    expect(PAGE_POLICY).not.toMatch(/google\.com|gstatic/);
  });

  it("keeps the frames the app frames unable to load more than their part", () => {
    const picture = read(`public${FRAMED_PAGES.picture}`);
    expect(picture).toContain("default-src 'none'; img-src http: https: data:;");
    expect(picture).not.toMatch(/script-src|<script/);
    // a widget's page: the widget's own policy, and a frame that shows its srcdoc only
    expect(read(`public${FRAMED_PAGES.widget}`)).toContain(`content="${WIDGET_CSP.replace("frame-src 'none'", "frame-src about:")}"`);
    expect(read(FRAMED_PAGES.diagram.slice(1))).toContain("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src data:; connect-src 'self';");
  });
});

describe("pageDrawsPicture", () => {
  const page = "https://sagax.example.test/chat";
  it.each([
    "/api/attachments/a.png", "data:image/png;base64,AAAA", "blob:https://sagax.example.test/1", "https://sagax.example.test/x.png", "",
    "https://pbs.twimg.com/media/a.jpg", "https://media3.giphy.com/media/a/giphy.gif", "https://i.ytimg.com/vi/x/hqdefault.jpg",
  ])("is the page's own to draw: %s", (src) => expect(pageDrawsPicture(src, page)).toBe(true));

  it.each([
    "https://pictures.example.test/a.png", "//pictures.example.test/a.png", "\\\\pictures.example.test\\a.png", "http://pbs.twimg.com/a.jpg",
    "https://giphy.com.example.test/a.gif", "https://evilgiphy.com/a.gif", "https://giphy.com/a.gif", "https://www.google.com/url?q=x",
    // a service that asks the site it is given for its icon carries words out (perspicax#3012)
    "https://www.google.com/s2/favicons?domain=acme.test&sz=64", "https://ssl.gstatic.com/images/a.png", "https://media.giphy.com:8443/a.gif", "http://sagax.example.test/x.png",
  ])("needs the frame: %s", (src) => expect(pageDrawsPicture(src, page)).toBe(false));

  it("draws every GIF host file the chat shows at once", () => {
    for (const url of ["https://media3.giphy.com/media/abc/giphy.gif", "https://i.giphy.com/media/abc/giphy.webp", "https://media.tenor.com/xyz/cat.gif", "https://c.tenor.com/xyz/cat.gif"]) {
      expect(isGifHostFile(url)).toBe(true);
      expect(pageDrawsPicture(url, page)).toBe(true);
    }
  });
});
