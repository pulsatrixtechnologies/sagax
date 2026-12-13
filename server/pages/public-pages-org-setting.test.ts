// [M-20261210-018] "Sagax pages can be public": an organization admin's
// setting, off by default for every organization [D-20261210-027], whose
// public links answer "no longer available" while it is off and work again
// once it is on [D-20261210-028]. A one-person server keeps public links on.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { json, readBody } from "../harness/http.ts";
import { BOT_ACT_SESSION_LABEL } from "../auth/sessions.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { opsRoutes, type OpsDeps } from "../org/org-admin-ops.ts";
import { fakeConsole } from "../testing/console-context.ts";
import { createPublishedPageRoutes, handlePublishedPagePublic, type PageViewer, type PublicPageOptions } from "../routes/published-pages.ts";
import { PublishedPages } from "./published-pages.ts";
import { savePagesLinkSharing } from "./pages-policy.ts";

const now = Date.UTC(2026, 11, 10, 12);
const HTML = "<!doctype html><html><body><h1>Quarterly figures</h1></body></html>";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sagax-public-pages-"));
  dirs.push(dir);
  return dir;
}

/** A pages store of an organization server (people sign in with Perspicax)
 * or of a one-person server. */
const open = (dir: string, organization: boolean) => new PublishedPages(dir, () => now, () => organization);

function publish(pages: PublishedPages, ownerId: string | undefined, access: "org" | "link"): { id: string; path: string } {
  const made = pages.propose({ botId: "bot1", threadId: "t1", title: "Quarterly figures", kind: "html", content: HTML, ...(ownerId ? { ownerId } : {}) });
  if (!made.ok) throw new Error(made.error);
  const done = pages.publish(made.page.id, { version: 1, access, expiresAt: null });
  if ("ok" in done && done.ok === false) throw new Error(done.error);
  return { id: made.page.id, path: pages.path(pages.get(made.page.id)!.linkId!) };
}

type Answer = { status: number; body: string };
function request(path: string, method: string, headers: Record<string, string>): { req: IncomingMessage; res: ServerResponse; done: Promise<Answer> } {
  const req = new IncomingMessage(new Socket());
  req.method = method;
  req.url = path;
  req.headers = headers;
  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  let resolve!: (value: Answer) => void;
  const done = new Promise<Answer>((r) => { resolve = r; });
  res.write = ((chunk: unknown) => { if (chunk) chunks.push(Buffer.from(chunk as string)); return true; }) as typeof res.write;
  res.end = ((chunk?: unknown) => {
    if (chunk) chunks.push(Buffer.from(chunk as string));
    resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") });
    return res;
  }) as typeof res.end;
  return { req, res, done };
}

/** The reading link as a browser opens it (`lang`: its Accept-Language). */
async function readLink(pages: PublishedPages, path: string, viewer: PageViewer, lang = "en-CA"): Promise<Answer> {
  const options: PublicPageOptions = { pages, viewer: () => viewer, names: () => ({ botName: "Scout", personName: "Ada" }), separate: null, signInPath: (back) => `/sign-in?next=${encodeURIComponent(back)}` };
  const { req, res, done } = request(path, "GET", { host: "sagax.example.com", "accept-language": lang });
  expect(handlePublishedPagePublic(options, req, res, path, "GET")).toBe(true);
  return done;
}

const session = (principalId: string, bot = false): RequestAuth => ({
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: { id: `s_${principalId}`, principalId, ...(bot ? { ephemeral: true, label: BOT_ACT_SESSION_LABEL } : {}) } as never,
});

function routes(pages: PublishedPages) {
  return createPublishedPageRoutes({
    pages,
    owner: (auth) => auth.kind === "session" ? auth.session.principalId : undefined,
    isPerson: (auth) => auth.kind === "session" && Boolean(auth.session.principalId),
    isAdmin: (auth) => auth.kind === "session" && auth.session.principalId === "pr_admin",
    origin: () => "https://sagax.example.com",
    reachable: () => true,
    now: () => now,
  });
}

async function call(pages: PublishedPages, auth: RequestAuth, method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, any> | null }> {
  const { req, res, done } = request(path, method, { "content-type": "application/json" });
  process.nextTick(() => {
    if (body !== undefined) req.push(JSON.stringify(body));
    req.push(null);
  });
  const url = new URL(`http://x${path}`);
  await routes(pages)({ req, res, url, path: url.pathname, method, auth, json, readBody });
  const answer = await done;
  return { status: answer.status, body: answer.body ? JSON.parse(answer.body) as Record<string, any> : null };
}

/** The Perspicax console's Politiques over this server's console API
 * (`GET|POST settings`), on the real store, as server/index.ts wires it. */
function consoleOf(pages: PublishedPages) {
  const audited: Array<{ before: boolean; after: boolean }> = [];
  const deps: OpsDeps = {
    connections: async () => ({ engines: [], people: [], mcpServers: [], marketplaces: [], skills: [] }),
    test: async () => null,
    logs: () => ({ lines: [], next: null }),
    problems: () => [],
    settings: () => ({ org: { pagesLinkSharing: pages.policy().linkSharing }, policies: { allowedMarketplaces: null, allowedEngines: null, ownAccountsOutsideList: false, disabledModels: [], engineModels: {}, defaults: { engine: null, model: null, approvalMode: null } }, backup: { enabled: false, schedule: null, lastAt: null, ok: null } }),
    saveSettings: (changes) => {
      if (changes.pagesLinkSharing !== undefined) savePagesLinkSharing(pages, changes.pagesLinkSharing, (before, after) => audited.push({ before, after }));
    },
    now: () => now,
  };
  return { console: fakeConsole(opsRoutes(deps), () => now), audited };
}

describe("Sagax pages can be public: an organization setting, off by default", () => {
  it("is off for a new organization and for an existing one, and on for a one-person server", () => {
    expect(open(dataDir(), true).policy()).toEqual({ linkSharing: false, readerComments: true });
    expect(open(dataDir(), false).policy()).toEqual({ linkSharing: true, readerComments: true });
    // an organization from before the decision: an index with pages and no
    // policy, or the `linkSharing: true` written only because reader
    // comments were turned off; neither turns public pages on
    const before = dataDir();
    const old = open(before, false);
    const { path } = publish(old, "pr_ada", "link");
    old.setPolicy({ readerComments: false });
    const index = join(before, "published-pages.json");
    const raw = JSON.parse(readFileSync(index, "utf8")) as { policy?: unknown };
    writeFileSync(index, JSON.stringify({ ...raw, policy: { linkSharing: true, readerComments: false } }));
    expect(open(before, true).policy()).toEqual({ linkSharing: false, readerComments: false });
    const { policy: _gone, ...withoutPolicy } = raw;
    writeFileSync(index, JSON.stringify(withoutPolicy));
    expect(open(before, true).policy()).toEqual({ linkSharing: false, readerComments: true });
    // the same index on a one-person server: unchanged, still on
    expect(open(before, false).policy().linkSharing).toBe(true);
    expect(open(before, false).open(path.split("/").pop()!)).not.toBeNull();
  });

  it("refuses publishing to anyone with the link while off, for the person and for a bot acting for them, in plain words", async () => {
    const pages = open(dataDir(), true);
    const made = pages.propose({ botId: "bot1", threadId: "t1", title: "Quarterly figures", kind: "html", content: HTML, ownerId: "pr_ada" });
    if (!made.ok) throw new Error(made.error);
    const refusal = { error: "Your organization turned off public links for pages. Choose My organization instead.", code: "link_sharing_off" };
    expect(await call(pages, session("pr_ada"), "POST", `/api/pages/${made.page.id}/publish`, { version: 1, access: "link", expiresAt: null })).toEqual({ status: 403, body: refusal });
    expect(await call(pages, session("pr_ada", true), "POST", `/api/pages/${made.page.id}/publish`, { version: 1, access: "link", expiresAt: null })).toEqual({ status: 403, body: refusal });
    expect(pages.get(made.page.id)).toMatchObject({ status: "draft" });
    // shared with the organization, then asked to become a public link: the same refusal
    expect((await call(pages, session("pr_ada"), "POST", `/api/pages/${made.page.id}/publish`, { version: 1, access: "org", expiresAt: null })).status).toBe(200);
    expect(await call(pages, session("pr_ada", true), "PATCH", `/api/pages/${made.page.id}`, { access: "link" })).toEqual({ status: 403, body: refusal });
    expect((await call(pages, session("pr_ada"), "GET", "/api/pages/policy")).body).toEqual({ linkSharing: false, readerComments: true });
  });

  it("a public link answers no longer available while off, with no title or content, members still read it, and it works again once on", async () => {
    const dir = dataDir();
    const solo = open(dir, false);
    const { path } = publish(solo, "pr_ada", "link");
    const pages = open(dir, true);
    for (const lang of ["en-CA", "fr-CA"]) {
      const closed = await readLink(pages, path, null, lang);
      expect(closed.status).toBe(404);
      expect(closed.body).toContain(lang === "fr-CA" ? "Cette page n'est plus disponible." : "This page is no longer available.");
      expect(closed.body).not.toContain("Quarterly figures");
      expect(closed.body).not.toContain("<iframe");
      expect(closed.body).toContain(`/sign-in?next=`);
    }
    // a member of the organization, signed in, reads it as before
    const member = await readLink(pages, path, { principalId: "pr_bea", computerOwner: false });
    expect(member.status).toBe(200);
    expect(member.body).toContain("Quarterly figures");
    // turned on: the same link, untouched, reads for anyone again
    const { console, audited } = consoleOf(pages);
    expect((await console.call("POST", "settings", { body: { pagesLinkSharing: true } })).status).toBe(200);
    const reopened = await readLink(pages, path, null);
    expect(reopened.status).toBe(200);
    expect(reopened.body).toContain("Quarterly figures");
    // and off again: closed again, nothing deleted
    expect((await console.call("POST", "settings", { body: { pagesLinkSharing: false } })).status).toBe(200);
    expect((await readLink(pages, path, null)).body).toContain("This page is no longer available.");
    expect(audited).toEqual([{ before: false, after: true }, { before: true, after: false }]);
  });

  it("the console setting round-trips and holds across a restart", async () => {
    const dir = dataDir();
    const pages = open(dir, true);
    const { console, audited } = consoleOf(pages);
    expect((await console.call("GET", "settings")).body.org).toEqual({ pagesLinkSharing: false });
    const saved = await console.call("POST", "settings", { body: { pagesLinkSharing: true } });
    expect(saved.status).toBe(200);
    expect(saved.body.settings.org).toEqual({ pagesLinkSharing: true });
    expect((await console.call("GET", "settings")).body.org).toEqual({ pagesLinkSharing: true });
    expect(open(dir, true).policy().linkSharing).toBe(true);
    // the same value again changes nothing and writes no second audit row
    await console.call("POST", "settings", { body: { pagesLinkSharing: true } });
    expect(audited).toEqual([{ before: false, after: true }]);
    for (const body of [{ pagesLinkSharing: "yes" }, { pagesLinkSharing: null }]) {
      expect((await console.call("POST", "settings", { body })).status).toBe(400);
    }
    expect(open(dir, true).policy().linkSharing).toBe(true);
  });

  it("a one-person server is unchanged: its owner publishes a public link and anyone reads it", async () => {
    const pages = open(dataDir(), false);
    const { path } = publish(pages, undefined, "link");
    const read = await readLink(pages, path, null);
    expect(read.status).toBe(200);
    expect(read.body).toContain("Quarterly figures");
  });

  it("two organizations, two people: closing one organization's public pages leaves the other's link open", async () => {
    const closed = open(dataDir(), true);
    const opened = open(dataDir(), true);
    opened.setPolicy({ linkSharing: true });
    closed.setPolicy({ linkSharing: true });
    const ada = publish(closed, "pr_ada", "link");
    const bea = publish(opened, "pr_bea", "link");
    savePagesLinkSharing(closed, false, () => undefined);
    expect((await readLink(closed, ada.path, null)).body).toContain("This page is no longer available.");
    const other = await readLink(opened, bea.path, null);
    expect(other.status).toBe(200);
    expect(other.body).toContain("Quarterly figures");
    expect(opened.policy().linkSharing).toBe(true);
  });
});

describe("public links are managed in Perspicax on an organization server [D-20261210-031]", () => {
  it("the app route refuses and the value does not change; the console still writes it", async () => {
    const pages = open(dataDir(), true);
    const before = pages.policy();
    const stranger = await call(pages, session("pr_ada"), "PUT", "/api/admin/pages/policy", { linkSharing: true });
    expect(stranger.body?.code).toBe("admin_only");
    expect(pages.policy()).toEqual(before);
    const refused = await call(pages, session("pr_admin"), "PUT", "/api/admin/pages/policy", { linkSharing: true });
    expect(refused).toEqual({ status: 403, body: { error: "Managed in Perspicax", code: "managed_in_perspicax" } });
    expect(pages.policy()).toEqual(before);
    // naming reader comments in the same body still changes nothing
    const both = await call(pages, session("pr_admin"), "PUT", "/api/admin/pages/policy", { linkSharing: true, readerComments: false });
    expect(both.status).toBe(403);
    expect(pages.policy()).toEqual(before);
    const comments = await call(pages, session("pr_admin"), "PUT", "/api/admin/pages/policy", { readerComments: false });
    expect(comments).toEqual({ status: 200, body: { linkSharing: false, readerComments: false } });
    const { console: panel } = consoleOf(pages);
    expect((await panel.call("POST", "settings", { body: { pagesLinkSharing: true } })).status).toBe(200);
    expect(pages.policy().linkSharing).toBe(true);
    expect(pages.policy().readerComments).toBe(false);
  });

  it("a one-person server keeps the switch: the app route still writes it", async () => {
    const pages = open(dataDir(), false);
    const saved = await call(pages, session("pr_admin"), "PUT", "/api/admin/pages/policy", { linkSharing: false });
    expect(saved).toEqual({ status: 200, body: { linkSharing: false, readerComments: true } });
    expect(pages.policy().linkSharing).toBe(false);
  });
});
