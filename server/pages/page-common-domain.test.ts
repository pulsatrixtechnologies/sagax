// The common domain of link-shared pages (#6380): with SAGAX_PAGES_PUBLIC_LINKS
// the pages origin also opens their reading addresses, for readers who are not
// signed in there, and nothing else of the app.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { handlePagesOriginRequest, handlePublishedPagePublic, type PublicPageOptions } from "../routes/published-pages.ts";
import { commonDomainFromEnv } from "./page-common-domain.ts";
import { pageAddressFromLink } from "./page-slug.ts";
import type { PageViewer } from "./published-page-access.ts";
import { PublishedPages } from "./published-pages.ts";

const APP = "https://sagax.example.com";
const PAGES = "https://pages.example.net";
const separate = { pagesOrigin: new URL(PAGES), appOrigin: new URL(APP) };
const OWNER: PageViewer = { computerOwner: true };

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "sagax-common-"));
  dirs.push(dir);
  return dir;
}

function fixture(access: "link" | "org" | "private" = "link") {
  const pages = new PublishedPages(temp());
  pages.commonDomain = () => PAGES;
  const made = pages.propose({ botId: "bot1", threadId: "t1", title: "Rapport", kind: "html", content: "<!doctype html><h1>Rapport</h1>" });
  if (!made.ok) throw new Error(made.error);
  const published = pages.publish(made.page.id, { version: 1, access, expiresAt: null });
  if (!("id" in published)) throw new Error(published.error);
  const named = pages.setSlug(made.page.id, "rapport");
  if (!("id" in named)) throw new Error(named.error);
  const summary = () => pages.summary(pages.get(made.page.id)!, APP, true);
  return { pages, id: made.page.id, summary };
}

function options(pages: PublishedPages, extra: Partial<PublicPageOptions> = {}): PublicPageOptions {
  // the viewer is the owner on purpose: the common domain never uses a session
  return { pages, viewer: () => OWNER, names: () => ({ botName: "Scout", personName: "Ada" }), separate, commonDomain: PAGES, ...extra };
}

type Answer = { status: number; headers: Record<string, unknown>; body: string };
async function hit(opts: PublicPageOptions, url: string, headers: Record<string, string> = {}, method = "GET"): Promise<Answer> {
  const req = new IncomingMessage(new Socket());
  req.method = method;
  req.url = url;
  req.headers = { host: "pages.example.net", "accept-language": "fr-CA", ...headers };
  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  const done = new Promise<Answer>((resolve) => {
    res.end = ((chunk?: unknown) => {
      if (chunk) chunks.push(Buffer.from(chunk as string));
      resolve({ status: res.statusCode, headers: res.getHeaders(), body: Buffer.concat(chunks).toString("utf8") });
      return res;
    }) as typeof res.end;
  });
  const path = new URL(url, "http://x").pathname;
  expect(handlePagesOriginRequest(opts, req, res, path, method) || handlePublishedPagePublic(opts, req, res, path, method)).toBe(true);
  return done;
}

describe("the address of a link-shared page", () => {
  it("is its name on the common domain, and returns to the app address otherwise", () => {
    const { pages, id, summary } = fixture();
    expect(summary().url).toBe(`${PAGES}/pages/view/rapport`);
    expect(summary().path).toBe("/pages/view/rapport");
    pages.setPolicy({ linkSharing: false });
    expect(summary().url).toBe(`${APP}/pages/view/rapport`);
    pages.setPolicy({ linkSharing: true });
    pages.commonDomain = () => null;
    expect(summary().url).toBe(`${APP}/pages/view/rapport`);
    expect(pages.get(id)!.slug).toBe("rapport");
  });

  it.each(["org", "private"] as const)("stays on the app address for a %s page", (access) => {
    expect(fixture(access).summary().url).toBe(`${APP}/pages/view/rapport`);
  });

  it("is read back by the bot when pasted from either domain", () => {
    expect(pageAddressFromLink(`${PAGES}/pages/view/rapport`, APP, PAGES)).toBe("rapport");
    expect(pageAddressFromLink(`${APP}/pages/view/rapport`, APP, PAGES)).toBe("rapport");
    expect(pageAddressFromLink(`${PAGES}/pages/view/rapport`, APP)).toBe("");
    expect(pageAddressFromLink("https://other.example.org/pages/view/rapport", APP, PAGES)).toBe("");
  });

  it("uses the common domain only when the operator turns it on", () => {
    const pair = () => separate;
    expect(commonDomainFromEnv({ SAGAX_PAGES_PUBLIC_LINKS: "1" }, pair)()).toBe(PAGES);
    expect(commonDomainFromEnv({}, pair)()).toBeNull();
    expect(commonDomainFromEnv({ SAGAX_PAGES_PUBLIC_LINKS: "1" }, () => null)()).toBeNull();
  });
});

describe("reading on the common domain", () => {
  it("opens a link page by its name, with a frame only that domain and the app may frame", async () => {
    const { pages } = fixture();
    const wrapper = await hit(options(pages), "/pages/view/rapport");
    expect(wrapper.status).toBe(200);
    expect(wrapper.headers["set-cookie"]).toBeUndefined();
    const src = new URL(/<iframe src="([^"]+)"/.exec(wrapper.body)![1]!.replace(/&amp;/g, "&"));
    expect(src.origin).toBe(PAGES);
    const frame = await hit(options(pages), `${src.pathname}${src.search}`, { "sec-fetch-dest": "iframe" });
    expect(frame.status).toBe(200);
    expect(String(frame.headers["content-security-policy"])).toContain(`frame-ancestors ${APP} ${PAGES};`);
    expect((await hit(options(pages), "/pages/state/rapport")).status).toBe(200);
  });

  it.each(["org", "private"] as const)("answers 404 for a %s page, whatever session the request has, and offers no sign-in there", async (access) => {
    const { pages } = fixture(access);
    const answer = await hit(options(pages, { signInPath: () => "/sign-in-here" }), "/pages/view/rapport");
    expect(answer.status).toBe(404);
    expect(answer.body).not.toContain("/sign-in-here");
    expect((await hit(options(pages), "/pages/state/rapport")).status).toBe(404);
  });

  it("stops at once when the page is revoked", async () => {
    const { pages, id } = fixture();
    await pages.revokeSettled(id);
    expect((await hit(options(pages), "/pages/view/rapport")).status).toBe(404);
  });

  it("serves no app, API or preview, and nothing at all while the choice is off", async () => {
    const { pages, id } = fixture();
    for (const other of ["/", "/pair", "/api/pages", "/api/health", `/pages/preview/${id}/1`]) {
      expect((await hit(options(pages), other)).status).toBe(404);
    }
    expect((await hit(options(pages, { commonDomain: null }), "/pages/view/rapport")).status).toBe(404);
  });

  it("serves the reader bar's built files, never the app's page in their place", async () => {
    const staticDir = temp();
    mkdirSync(join(staticDir, "assets"));
    writeFileSync(join(staticDir, "index.html"), "<!doctype html>app");
    writeFileSync(join(staticDir, "assets", "shared~index~page-reader-1a2b.js"), "export {};");
    const { pages } = fixture();
    const opts = options(pages, { staticDir });
    expect((await hit(opts, "/assets/shared~index~page-reader-1a2b.js")).body).toBe("export {};");
    for (const other of ["/assets/missing.js", "/assets/../index.html", "/index.html"]) {
      expect((await hit(opts, other)).status).toBe(404);
    }
  });
});
