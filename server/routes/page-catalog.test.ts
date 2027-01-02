// The one catalogue of pages (D-20261209-036, server/routes/page-catalog.ts):
// a former artifact is listed once, as a page, under its own id, with its
// versions, its pin and its state; nobody lists, opens or sees a still of
// one they could not list and open before; a caller that does not ask keeps
// its two lists; nothing stored changes.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createArtifactStore } from "../artifacts/artifacts.ts";
import { createArtifactThumbnails } from "../artifacts/artifact-thumbnail.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { CLIENT_ALLOW } from "../auth/client-allow.ts";
import { json, readBody } from "../harness/http.ts";
import { createPageSourceStore, joinArtifactStores } from "../pages/page-source-store.ts";
import { PublishedPages } from "../pages/published-pages.ts";
import type { PublishedPageSummary } from "../../shared/published-pages.ts";
import { createArtifactRoutes, type ArtifactRouteDeps } from "./artifacts.ts";
import { createPageCatalogRoutes } from "./page-catalog.ts";
import { createPublishedPageRoutes, type PublishedPageRouteDeps } from "./published-pages.ts";
import { dispatchRoutes, type RouteHandler } from "./table.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const now = 1_800_000_000_000;
const HTML = "<!doctype html><html><body><h1>Tickets</h1></body></html>";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

const session = (principalId?: string, scopes: string[] = ["client"]): RequestAuth => ({
  kind: "session", via: "cookie", scopes, session: { id: `s-${principalId ?? "none"}`, ...(principalId ? { principalId } : {}) } as never,
} as RequestAuth);
const ada = session("pr_ada");
const bo = session("pr_bo");
const who = (auth: RequestAuth) => auth.kind === "session" ? auth.session.principalId : undefined;

type Answer = { status: number; headers: Record<string, unknown>; raw: Buffer; body: Record<string, any> | null };

/** An organization server with two stores, as server/index.ts wires them:
 * the catalogue ahead of the page routes, then the artifact routes. Ada and
 * Bo both use `shared-bot`; only Ada uses `ada-bot`. An artifact with an
 * owner is its owner's (private threads on), as on that server. */
function server(over: { captures?: string[]; thumbnail?: ArtifactRouteDeps["thumbnail"]; migrated?: boolean; solo?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-page-catalog-"));
  dirs.push(dir);
  const pages = new PublishedPages(dir, () => now);
  const legacy = createArtifactStore({ file: join(dir, "artifacts.json"), now: () => now });
  const artifacts = over.migrated
    ? joinArtifactStores(createPageSourceStore({ pages, file: join(dir, "page-sources.json"), now: () => now }), legacy)
    : legacy;
  const uses = (principalId: string | undefined, botId: string) => botId === "shared-bot" || (botId === "ada-bot" && principalId === "pr_ada");
  const stills = createArtifactThumbnails(async (document) => {
    const html = document();
    if (html === null) return null;
    over.captures?.push(html);
    return JPEG;
  }, () => "");
  const artifactDeps: ArtifactRouteDeps = {
    artifacts: () => artifacts,
    mayUseBot: (auth, botId) => uses(who(auth), botId),
    mayView: (auth, artifact) => auth.scopes.includes("admin") || !artifact.ownerPrincipalId || artifact.ownerPrincipalId === who(auth),
    thumbnail: over.thumbnail ?? ((artifact, look) => stills.get(artifact, look)),
  };
  const pageDeps: PublishedPageRouteDeps = {
    pages,
    owner: (auth) => over.solo ? undefined : who(auth),
    isPerson: (auth) => over.solo || Boolean(who(auth)),
    reader: (auth) => over.solo ? { computerOwner: true } : who(auth) ? { principalId: who(auth)!, computerOwner: false } : null,
    mayUseBot: (principalId, botId) => uses(principalId, botId),
    personName: (id) => id === "pr_ada" ? "Ada" : id === "pr_bo" ? "Bo" : "",
    origin: () => "https://sagax.example.com",
    reachable: () => true,
    now: () => now,
  };
  const chain: RouteHandler[] = [
    createPageCatalogRoutes({ pages: pageDeps, artifacts: () => artifactDeps }),
    createPublishedPageRoutes(pageDeps),
    createArtifactRoutes(artifactDeps),
  ];
  const pagesOnly: RouteHandler[] = [createPublishedPageRoutes(pageDeps)];
  const hit = async (routes: RouteHandler[], auth: RequestAuth, method: string, path: string, headers: Record<string, string> = {}): Promise<Answer> => {
    const req = new IncomingMessage(new Socket());
    req.method = method;
    req.url = path;
    req.headers = { "content-type": "application/json", ...headers };
    const res = new ServerResponse(req);
    const chunks: Buffer[] = [];
    let resolve!: (value: Answer) => void;
    const done = new Promise<Answer>((r) => { resolve = r; });
    res.end = ((chunk?: unknown) => {
      if (chunk) chunks.push(Buffer.from(chunk as string));
      const raw = Buffer.concat(chunks);
      let body: Answer["body"] = null;
      try { body = JSON.parse(raw.toString("utf8")) as Record<string, any>; } catch { /* an image */ }
      resolve({ status: res.statusCode, headers: res.getHeaders(), raw, body });
      return res;
    }) as typeof res.end;
    process.nextTick(() => req.push(null));
    const url = new URL(`http://x${path}`);
    expect(await dispatchRoutes(routes, { req, res, url, path: url.pathname, method, auth, json, readBody })).toBe(true);
    return done;
  };
  const call = (auth: RequestAuth, method: string, path: string, headers?: Record<string, string>) => hit(chain, auth, method, path, headers);
  const list = async (auth: RequestAuth, query = "?catalog=1") => {
    const answer = await call(auth, "GET", `/api/pages${query}`);
    expect(answer.status).toBe(200);
    return answer.body!.pages as PublishedPageSummary[];
  };
  const save = (botId: string, title: string, owner?: string, threadId = "t1") => {
    const result = artifacts.create(botId, threadId, { title, html: HTML }, owner);
    if (!result.ok) throw new Error(result.error);
    return result.artifact;
  };
  return { dir, pages, artifacts, call, list, save, pagesOnly: (auth: RequestAuth, path: string) => hit(pagesOnly, auth, "GET", path) };
}

function publishedPage(pages: PublishedPages, ownerId: string, botId = "shared-bot") {
  const result = pages.propose({ botId, threadId: "t1", title: "Rapport", kind: "html", content: HTML, ownerId });
  if (!result.ok) throw new Error(result.error);
  pages.publish(result.page.id, { version: 1, access: "private", expiresAt: null });
  return result.page.id;
}

const idsOf = (list: readonly { id: string }[]) => list.map((entry) => entry.id).sort();
const oldList = async (s: ReturnType<typeof server>, auth: RequestAuth) => idsOf((await s.call(auth, "GET", "/api/artifacts")).body!.artifacts);
const formerOf = (list: readonly PublishedPageSummary[]) => list.filter((page) => page.artifact !== undefined);

describe("a former artifact in the one catalogue", () => {
  it("is listed once as a page under its own id, with its versions, its pin and its state", async () => {
    const s = server();
    const saved = s.save("shared-bot", "Open tickets", "pr_ada");
    const withSource = s.artifacts.update("shared-bot", saved.id, { html: `${HTML}<!-- 2 -->`, source: { kind: "command", command: "cat stats.json" }, interval_seconds: 60 });
    expect(withSource.ok).toBe(true);
    s.artifacts.update("shared-bot", saved.id, { title: "Open tickets today", html: `${HTML}<!-- 3 -->` });
    s.artifacts.setFlags(saved.id, { favorite: true });
    s.artifacts.recordRun(saved.id, { ok: false, error: "The source failed." });
    const live = s.artifacts.get(saved.id)!;
    const real = publishedPage(s.pages, "pr_ada");

    const pages = await s.list(ada);
    expect(idsOf(pages)).toEqual([saved.id, real].sort());
    const entry = pages.find((page) => page.id === saved.id)!;
    expect(entry).toMatchObject({
      id: saved.id, title: "Open tickets today", botId: "shared-bot", threadId: "t1",
      // never published by the move: private, no link
      status: "draft", access: "private", currentVersion: null, expired: false,
      pinned: true,
      artifact: { id: saved.id, favorite: true, rev: live.rev, intervalSeconds: 60, refresh: { state: "error", failures: 1 }, source: { kind: "command" } },
    });
    expect(entry.url).toBeUndefined();
    expect(entry.artifact).not.toHaveProperty("html");
    // its versions are the artifact's kept documents then the live one, by rev
    const old = (await s.call(ada, "GET", `/api/bots/shared-bot/artifacts/${saved.id}?versions=1`)).body!;
    expect(entry.versions.map((version) => version.n)).toEqual([...old.versions.map((version: { rev: number }) => version.rev), old.artifact.rev]);
    expect(entry.versions).toHaveLength(3);
    expect(entry.versions.map((version) => version.title)).toEqual(["Open tickets", "Open tickets", "Open tickets today"]);
    expect(entry.versions.at(-1)).toMatchObject({ kind: "html", state: "proposed", bytes: Buffer.byteLength(live.html), botId: "shared-bot" });
    // by id: the same entry
    expect((await s.call(ada, "GET", `/api/pages/${saved.id}`)).body).toEqual({ page: entry });
  });

  it("uses the artifact reader for a visible source with an owner id on a solo server", async () => {
    const s = server({ migrated: true, solo: true });
    const reader = session(undefined, ["client", "admin"]);
    const saved = s.save("shared-bot", "Weekly figures", "pr_ada");
    const own = s.save("shared-bot", "Local figures");
    const joined = (await s.call(reader, "GET", "/api/pages?catalog=1")).body!;
    expect(joined.pages.find((page: { id: string }) => page.id === saved.id)?.artifactPreview).toBe(true);
    expect((await s.call(reader, "GET", `/api/pages/${own.id}`)).body!.page.artifactPreview).toBeUndefined();
    expect((await s.call(reader, "GET", `/api/pages/${saved.id}`)).body!.page.artifactPreview).toBe(true);
  });

  it("identifies preview fallback only for callers allowed to read the artifact", async () => {
    for (const migrated of [false, true]) {
      const s = server({ migrated });
      const saved = s.save("shared-bot", "Open tickets", "pr_ada");
      const admin = session("pr_bo", ["client", "admin"]);
      const page = `/api/pages/${saved.id}`;
      const artifact = `/api/bots/shared-bot/artifacts/${saved.id}`;
      const ownerView = (await s.call(ada, "GET", page)).body!.page;
      expect(ownerView.artifactPreview).toBe(migrated ? undefined : true);
      expect((await s.call(admin, "GET", page)).body!.page).toMatchObject({ artifactPreview: true, artifact: { id: saved.id } });
      expect((await s.call(admin, "GET", artifact)).body!.artifact.html).toBe(HTML);
      expect((await s.call(bo, "GET", page)).status).toBe(404);
      expect((await s.call(bo, "GET", artifact)).status).toBe(404);
    }
  });

  it("stays in its own list alone for a caller that does not ask for the catalogue", async () => {
    const s = server();
    const saved = s.save("shared-bot", "Open tickets", "pr_ada");
    const real = publishedPage(s.pages, "pr_ada");
    // an older app loads both lists: the artifact in one, the page in the other
    expect(idsOf(await s.list(ada, ""))).toEqual([real]);
    expect(idsOf(await s.list(ada, "?include=shared"))).toEqual([real]);
    expect(await oldList(s, ada)).toEqual([saved.id]);
    expect((await s.call(ada, "GET", "/api/pages")).body).not.toHaveProperty("catalog");
    // an app that asks is told the lists are joined, and gets each thing once
    const joined = (await s.call(ada, "GET", "/api/pages?catalog=1")).body!;
    expect(joined.catalog).toBe(true);
    expect(idsOf(joined.pages)).toEqual([saved.id, real].sort());
    expect(new Set(idsOf(joined.pages)).size).toBe(joined.pages.length);
  });

  it("changes nothing that is stored, and the old id still opens the same artifact", async () => {
    const s = server();
    const saved = s.save("shared-bot", "Open tickets", "pr_ada");
    s.artifacts.update("shared-bot", saved.id, { html: `${HTML}<!-- 2 -->` });
    const file = join(s.dir, "artifacts.json");
    const before = readFileSync(file, "utf8");
    const filesBefore = readdirSync(s.dir).sort();
    const opened = (await s.call(ada, "GET", `/api/bots/shared-bot/artifacts/${saved.id}`)).body!.artifact;

    await s.list(ada);
    await s.list(ada, "?catalog=1&include=shared");
    await s.call(ada, "GET", `/api/pages/${saved.id}`);
    await s.call(ada, "GET", `/api/bots/shared-bot/artifacts/${saved.id}/thumbnail`);

    expect(readFileSync(file, "utf8")).toBe(before);
    expect(readdirSync(s.dir).sort()).toEqual(filesBefore);
    expect(s.pages.get(saved.id)).toBeNull();
    // the address an older card, window or link holds
    expect((await s.call(ada, "GET", `/api/bots/shared-bot/artifacts/${saved.id}`)).body!.artifact).toEqual(opened);
    expect(opened).toMatchObject({ id: saved.id, html: `${HTML}<!-- 2 -->`, rev: 2 });
    // and its changes stay the artifact's: the pin shows on the page
    s.artifacts.setFlags(saved.id, { favorite: true });
    expect((await s.list(ada))[0]).toMatchObject({ id: saved.id, pinned: true });
    s.artifacts.remove(saved.id);
    expect(await s.list(ada)).toEqual([]);
    expect((await s.call(ada, "GET", `/api/pages/${saved.id}`)).status).toBe(404);
  });
});

describe("who a former artifact reaches", () => {
  /** Ada's and Bo's own, one nobody owns in the bot both use, one in the bot only Ada uses. */
  function seeded(over: Parameters<typeof server>[0] = {}) {
    const s = server(over);
    const adas = s.save("shared-bot", "Ada's board", "pr_ada").id;
    const bos = s.save("shared-bot", "Bo's board", "pr_bo").id;
    const everyones = s.save("shared-bot", "Team board").id;
    const adaBot = s.save("ada-bot", "Private bot board").id;
    return { s, adas, bos, everyones, adaBot };
  }

  it("lists for each person exactly what the artifact list gave them, in both directions", async () => {
    const { s, adas, bos, everyones, adaBot } = seeded();
    expect(idsOf(formerOf(await s.list(ada)))).toEqual([adas, everyones, adaBot].sort());
    expect(idsOf(formerOf(await s.list(bo)))).toEqual([bos, everyones].sort());
    for (const person of [ada, bo, session("pr_outside"), session("pr_admin", ["client", "admin"])]) {
      expect(idsOf(formerOf(await s.list(person)))).toEqual(await oldList(s, person));
      expect(idsOf(formerOf(await s.list(person, "?catalog=1&include=shared")))).toEqual(await oldList(s, person));
    }
  });

  it("opens by id only what that person could open, and reads like a missing page otherwise", async () => {
    const { s, adas, bos, everyones, adaBot } = seeded();
    const missing = await s.call(ada, "GET", "/api/pages/art_doesnotexist");
    expect(missing).toMatchObject({ status: 404, body: { code: "not_found" } });
    const cases: Array<[RequestAuth, string, string, boolean]> = [
      [ada, adas, "shared-bot", true], [ada, everyones, "shared-bot", true], [ada, adaBot, "ada-bot", true], [ada, bos, "shared-bot", false],
      [bo, bos, "shared-bot", true], [bo, everyones, "shared-bot", true], [bo, adas, "shared-bot", false], [bo, adaBot, "ada-bot", false],
    ];
    for (const [person, id, botId, allowed] of cases) {
      const page = await s.call(person, "GET", `/api/pages/${id}`);
      const artifact = await s.call(person, "GET", `/api/bots/${botId}/artifacts/${id}`);
      // the page answers when, and only when, the artifact route does
      expect([id, page.status === 200]).toEqual([id, allowed]);
      expect([id, artifact.status === 200]).toEqual([id, allowed]);
      if (allowed) expect(page.body!.page).toMatchObject({ id, artifact: { id } });
      else expect(page.body).toEqual(missing.body);
    }
  });

  it("serves a still only to who may open it, and checks again once it is drawn", async () => {
    const { s, adas, bos, everyones, adaBot } = seeded();
    const still = (person: RequestAuth, botId: string, id: string, headers?: Record<string, string>) => s.call(person, "GET", `/api/bots/${botId}/artifacts/${id}/thumbnail?theme=dark`, headers);
    const mine = await still(ada, "shared-bot", adas);
    expect(mine.status).toBe(200);
    expect(mine.headers["content-type"]).toBe("image/jpeg");
    expect(mine.headers["cache-control"]).toBe("private, no-cache");
    expect(mine.raw.equals(JPEG)).toBe(true);
    expect((await still(ada, "shared-bot", adas, { "if-none-match": String(mine.headers.etag) })).status).toBe(304);
    expect((await still(bo, "shared-bot", everyones)).status).toBe(200);
    expect((await still(ada, "ada-bot", adaBot)).status).toBe(200);
    // the other person's, in both directions, a kept still included
    expect((await still(bo, "shared-bot", adas)).status).toBe(404);
    expect((await still(bo, "shared-bot", adas, { "if-none-match": String(mine.headers.etag) })).status).toBe(404);
    expect((await still(ada, "shared-bot", bos)).status).toBe(404);
    expect((await still(bo, "ada-bot", adaBot)).status).toBe(404);
    // under another bot's address it is no artifact of that bot
    expect((await still(ada, "ada-bot", adas)).status).toBe(404);
    expect((await s.call(ada, "POST", `/api/bots/shared-bot/artifacts/${adas}/thumbnail`)).status).toBe(405);
    // a client session may ask for it, as for the artifact itself
    expect(CLIENT_ALLOW.some((row) => row.methods.includes("GET") && row.path.test(`/api/bots/shared-bot/artifacts/${adas}/thumbnail`))).toBe(true);

    // gone while it was being drawn: nothing is sent
    const racing = seeded({ thumbnail: async (artifact) => { racing.s.artifacts.remove(artifact.id); return { image: JPEG, etag: "\"x\"" }; } });
    expect((await racing.s.call(ada, "GET", `/api/bots/shared-bot/artifacts/${racing.adas}/thumbnail`)).status).toBe(404);
  });

  it("draws the still offline from what the store holds, in the widget's own sandbox", async () => {
    const captures: string[] = [];
    const s = server({ captures });
    const saved = s.save("shared-bot", "Open tickets", "pr_ada");
    s.artifacts.update("shared-bot", saved.id, { source: { kind: "command", command: "cat stats.json" }, interval_seconds: 60 });
    s.artifacts.recordRun(saved.id, { ok: true, value: { open: 7 } });
    const rev = s.artifacts.get(saved.id)!.rev;
    const path = `/api/bots/shared-bot/artifacts/${saved.id}/thumbnail`;
    expect((await s.call(ada, "GET", `${path}?theme=dark`)).status).toBe(200);
    expect(captures).toHaveLength(1);
    const document = captures[0]!;
    // read as UTF-8 by the renderer, so an accent in the widget stays an accent
    expect(document.startsWith('<!doctype html><meta charset="utf-8">')).toBe(true);
    expect(document).toContain('<iframe sandbox="allow-scripts" srcdoc="');
    expect(document).toContain('content="dark"');
    // the widget's own contract: its CSP with no network, and its last data
    expect(document).toContain("default-src &#39;none&#39;");
    expect(document).toContain("sagax-artifact-data");
    expect(document).toContain("{&quot;open&quot;:7}");
    // drawing ran no source and changed nothing
    expect(s.artifacts.get(saved.id)!.rev).toBe(rev);
    // the same document, data and look: the kept still, no second drawing
    await s.call(ada, "GET", `${path}?theme=dark`);
    expect(captures).toHaveLength(1);
    await s.call(ada, "GET", `${path}?theme=light`);
    expect(captures).toHaveLength(2);
    s.artifacts.recordRun(saved.id, { ok: true, value: { open: 8 } });
    await s.call(ada, "GET", `${path}?theme=dark`);
    expect(captures).toHaveLength(3);
    expect(captures[2]).toContain("{&quot;open&quot;:8}");
  });
});

describe("the pages around the catalogue", () => {
  it("keeps the Shared section and a person's own pages exactly as the page list gives them", async () => {
    const s = server();
    const adasPage = publishedPage(s.pages, "pr_ada");
    s.pages.setBotShared(adasPage, true);
    const bosPage = publishedPage(s.pages, "pr_bo");
    const bosArtifact = s.save("shared-bot", "Bo's board", "pr_bo").id;
    for (const [person, query] of [[bo, "?include=shared"], [bo, ""], [ada, "?include=shared"], [ada, ""]] as const) {
      const plain = (await s.pagesOnly(person, `/api/pages${query}`)).body!.pages as PublishedPageSummary[];
      const joined = await s.list(person, `${query ? `${query}&` : "?"}catalog=1`);
      // the page part is the page list's own answer, in its order
      expect(joined.filter((page) => page.artifact === undefined)).toEqual(plain);
    }
    const bos = await s.list(bo, "?include=shared&catalog=1");
    expect(bos.find((page) => page.id === adasPage)).toMatchObject({ sharedBy: "Ada", botShared: true });
    expect(idsOf(bos)).toEqual([adasPage, bosPage, bosArtifact].sort());
    // a former artifact is nobody's share: it never lands in the Shared section
    expect(formerOf(bos).every((page) => page.sharedBy === undefined && page.botShared !== true)).toBe(true);
  });

  it("passes on what is not a former artifact, and lists a caller the page list refuses only what it could list", async () => {
    const s = server();
    const real = publishedPage(s.pages, "pr_ada");
    const nobodys = s.save("shared-bot", "Team board").id;
    expect((await s.call(ada, "GET", `/api/pages/${real}`)).body!.page).toMatchObject({ id: real, status: "published" });
    expect((await s.call(ada, "GET", `/api/pages/${real}`)).body!.page).not.toHaveProperty("artifact");
    // writes on a former artifact's page address are not the catalogue's
    expect((await s.call(ada, "DELETE", `/api/pages/${nobodys}`)).status).toBe(404);
    expect(s.artifacts.get(nobodys)).not.toBeNull();
    // no person behind the session: the page list refuses, the artifact list never did
    const nobody = session();
    expect((await s.call(nobody, "GET", "/api/pages")).status).toBe(403);
    expect(await oldList(s, nobody)).toEqual([nobodys]);
    expect(idsOf(await s.list(nobody))).toEqual([nobodys]);
  });
});
