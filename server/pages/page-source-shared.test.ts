// A page that refreshes itself, read as a page (M-20261210-003,
// D-20261209-036): the catalogue numbers its versions as the page registry
// does, never by its run counter `rev`, so a card or a Library row opens the
// version that is there; its wrapper hands its frame the new data the app
// posts, so it opens in the page reader like any page. Shared by link, its
// reader sees "Les dernières données" (D-20261210-033): the data as of its
// last refresh, stored, read only; the reader never runs its source, never
// refreshes it, never reaches its person's tools.
import { mkdtempSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";

import type { ArtifactStore } from "../artifacts/artifacts.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createArtifactRoutes } from "../routes/artifacts.ts";
import { createPageCatalogRoutes } from "../routes/page-catalog.ts";
import { handlePublishedPagePublic, type PageViewer, type PublicPageOptions } from "../routes/published-pages.ts";
import { PASS, type RouteContext } from "../routes/table.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { artifactBridge } from "../../src/lib/artifact-document.ts";
import { ARTIFACT_DATA_MESSAGE, type Artifact } from "../../shared/artifacts.ts";
import type { PublishedPageSummary } from "../../shared/published-pages.ts";
import { createPageSourceStore } from "./page-source-store.ts";
import { PublishedPages } from "./published-pages.ts";
import { WRAPPER_DATA_RELAY_SOURCE } from "./published-pages-render.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) void removeTempDir(dir); });

const OWNER = "pr_owner";
const READER = "pr_reader";
const widget = { title: "Open tickets", html: "<div id=n></div><script>sagax.onData(function(d){n.textContent=d.count})</script>" };
const source = { kind: "tool", tool: "tickets_count", args: {} };

function world() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-page-shared-"));
  dirs.push(dir);
  let clock = 1_800_000_000_000;
  const now = () => clock;
  const pages = new PublishedPages(dir, now);
  const store = createPageSourceStore({ pages, file: join(dir, "page-sources.json"), now });
  return { dir, pages, store, now, tick: (ms = 1_000) => { clock += ms; } };
}

const auth = (principalId: string, admin = false): RequestAuth => ({ kind: "session", session: { principalId }, via: "cookie", scopes: admin ? ["client", "admin"] : ["client"] }) as unknown as RequestAuth;
const viewerOf = (who: RequestAuth) => (who as unknown as { session: { principalId: string } }).session.principalId;

/** What the refresher was told to watch: a watched page runs on its interval. */
const watched: string[] = [];
/** The server's own verdict (server/index.ts artifactRouteDeps, private conversations). */
const artifactDeps = (store: ArtifactStore, refreshNow?: (artifact: Artifact) => Promise<Artifact | null>) => ({
  artifacts: () => store,
  watch: (ids: string[]) => { watched.push(...ids); },
  mayUseBot: (_who: RequestAuth, botId: string) => botId === "bot-a",
  mayView: (who: RequestAuth, artifact: Artifact) => who.scopes.includes("admin") || !artifact.ownerPrincipalId || artifact.ownerPrincipalId === viewerOf(who),
  ...(refreshNow ? { refreshNow } : {}),
});

const pageDeps = (pages: PublishedPages) => ({ pages, isPerson: () => true, origin: () => "http://x", reachable: () => false, owner: viewerOf, reader: () => null }) as never;

/** The catalogue, then the artifact routes, as the server chains them. */
async function api(store: ArtifactStore, pages: PublishedPages, who: RequestAuth, method: string, path: string, refreshNow?: (artifact: Artifact) => Promise<Artifact | null>, body: unknown = {}) {
  const url = new URL(`http://x${path}`);
  for (const route of [createPageCatalogRoutes({ pages: pageDeps(pages), artifacts: () => artifactDeps(store, refreshNow) }), createArtifactRoutes(artifactDeps(store, refreshNow))]) {
    const sent: Array<{ status: number; body: any }> = [];
    const out = await route({
      req: { headers: {} } as unknown as IncomingMessage,
      res: { setHeader: () => {} } as unknown as ServerResponse,
      url, path: url.pathname, method, auth: who,
      json: ((_res: ServerResponse, status: number, body: unknown) => { sent.push({ status, body }); }) as RouteContext["json"],
      readBody: async () => body,
    } as RouteContext);
    if (out !== PASS) return sent[0]!;
  }
  return { status: 404, body: null };
}

/** A page made with a source, three runs, a new document, two more runs. */
function madeAndRun(w: ReturnType<typeof world>) {
  const made = w.store.create("bot-a", "t1", { ...widget, source, interval_seconds: 60 }, OWNER);
  if (!made.ok) throw new Error(made.error);
  const id = made.artifact.id;
  for (let count = 1; count <= 3; count += 1) { w.tick(); w.store.recordRun(id, { ok: true, value: { count } }); }
  w.tick();
  expect(w.store.update("bot-a", id, { html: "<p id=n></p><script>sagax.onData(function(d){n.textContent='v2 '+d.count})</script>" }).ok).toBe(true);
  for (let count = 4; count <= 5; count += 1) { w.tick(); w.store.recordRun(id, { ok: true, value: { count } }); }
  return id;
}

describe("the catalogue numbers a self-refreshing page as the page registry does", () => {
  it("its last version is the registry's last, never the run counter, for its person and for an admin alike", async () => {
    const w = world();
    const id = madeAndRun(w);
    const registry = w.pages.get(id)!.versions.map((version) => version.n);
    const head = registry.at(-1)!;
    // the run counter has moved past every version
    expect(w.store.get(id)!.rev).toBeGreaterThan(head);
    const listed = (await api(w.store, w.pages, auth(OWNER), "GET", "/api/pages?catalog=1")).body.pages as PublishedPageSummary[];
    expect(listed.map((page) => page.id)).toEqual([id]);
    expect(listed[0]!.versions.map((version) => version.n)).toEqual(registry);
    expect(listed[0]).toMatchObject({ status: "draft", access: "private", artifact: { id, rev: w.store.get(id)!.rev } });
    const opened = (await api(w.store, w.pages, auth(OWNER), "GET", `/api/pages/${id}`)).body.page as PublishedPageSummary;
    expect(opened.versions.map((version) => version.n)).toEqual(registry);
    // an admin the artifact routes let see it: the former artifact's entry, the registry's last version still
    const admin = (await api(w.store, w.pages, auth("pr_admin", true), "GET", `/api/pages/${id}`)).body.page as PublishedPageSummary;
    expect(admin.versions.at(-1)!.n).toBe(head);
    expect(admin.versions.map((version) => version.n)).toEqual(registry);
    // another person: nothing, as before
    expect((await api(w.store, w.pages, auth(READER), "GET", `/api/pages/${id}`)).status).toBe(404);
    expect((await api(w.store, w.pages, auth(READER), "GET", "/api/pages?catalog=1")).body.pages).toEqual([]);
  });

  it("follows its sharing: once its person shares it, the catalogue says so", async () => {
    const w = world();
    const id = madeAndRun(w);
    const head = w.pages.get(id)!.versions.at(-1)!.n;
    expect(w.pages.publish(id, { version: head, access: "link", expiresAt: null })).toMatchObject({ status: "published", currentVersion: head });
    const opened = (await api(w.store, w.pages, auth(OWNER), "GET", `/api/pages/${id}`)).body.page as PublishedPageSummary;
    expect(opened).toMatchObject({ status: "published", access: "link", currentVersion: head, artifact: { id } });
    expect(opened.url).toBeTruthy();
  });
});

type Answer = { status: number; body: string };
/** The public page routes as a browser reaches them (server/routes/published-pages.ts). */
async function hit(w: ReturnType<typeof world>, viewer: PageViewer, url: string, headers: Record<string, string> = {}): Promise<Answer> {
  const options: PublicPageOptions = {
    pages: w.pages, viewer: () => viewer, names: () => ({ botName: "Helper", personName: "Sam" }), separate: null,
    // server/index-leaves/publishedPageOptions.ts: the stored last data, read, never run
    sourceData: (page) => w.store.get(page.id)?.data ?? null,
  };
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.url = url;
  req.headers = { host: "sagax.example.com", "accept-language": "en", ...headers };
  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  const done = new Promise<Answer>((resolve) => {
    res.write = ((chunk: unknown) => { if (chunk) chunks.push(Buffer.from(chunk as string)); return true; }) as typeof res.write;
    res.end = ((chunk?: unknown) => {
      if (chunk) chunks.push(Buffer.from(chunk as string));
      resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") });
      return res;
    }) as typeof res.end;
  });
  expect(handlePublishedPagePublic(options, req, res, new URL(url, "http://x").pathname, "GET")).toBe(true);
  return done;
}

const frameOf = (wrapper: string) => /<iframe src="([^"]+)"/.exec(wrapper)![1]!.replace(/&amp;/g, "&");
const owner: PageViewer = { principalId: OWNER, computerOwner: false };

/** A script run in a bare window: its parent, its own listeners. */
function windowRunning(source: string, parent: { postMessage(message: unknown): void } | "self", frame?: { postMessage(message: unknown): void }) {
  const listeners: Array<(event: { source: unknown; data: unknown }) => void> = [];
  const win: Record<string, unknown> = { addEventListener: (_type: string, fn: (event: { source: unknown; data: unknown }) => void) => listeners.push(fn), console };
  win.window = win;
  win.parent = parent === "self" ? win : parent;
  win.document = { querySelector: () => (frame ? { contentWindow: frame } : null) };
  win.dispatchEvent = () => true;
  win.CustomEvent = class { type: string; constructor(type: string) { this.type = type; } };
  vm.runInNewContext(source.replace(/^<script>|<\/script>$/g, ""), Object.assign(win, { Object }));
  return { win, deliver: (from: unknown, data: unknown) => listeners.forEach((fn) => fn({ source: from, data })) };
}

describe("its wrapper relays the new data the app posts", () => {
  it("is in the wrapper of a page that refreshes itself only", async () => {
    const w = world();
    const id = madeAndRun(w);
    const head = w.pages.get(id)!.versions.at(-1)!.n;
    const preview = await hit(w, owner, `/pages/preview/${id}/${head}`);
    expect(preview.status).toBe(200);
    expect(preview.body).toContain(WRAPPER_DATA_RELAY_SOURCE);
    const plain = w.pages.propose({ ownerId: OWNER, botId: "bot-a", threadId: "t2", title: "Plain", kind: "html", content: "<p>plain</p>" });
    if (!plain.ok) throw new Error(plain.error);
    const other = await hit(w, owner, `/pages/preview/${plain.page.id}/1`);
    expect(other.status).toBe(200);
    expect(other.body).not.toContain(WRAPPER_DATA_RELAY_SOURCE);
  });

  it("hands the frame the data its parent posts, that message only, downward only, and the page's bridge reads it", () => {
    // the page's own frame: its data bridge, listening to the wrapper (its parent)
    const wrapperWindow = { postMessage: (_message: unknown) => {} };
    const page = windowRunning(artifactBridge({ count: 1 }, 10), wrapperWindow);
    const seen: unknown[] = [];
    (page.win.sagax as { onData(fn: (data: unknown, at: number | null) => void): void }).onData((data, at) => seen.push([data, at]));
    expect(seen).toEqual([[{ count: 1 }, 10]]);
    const toFrame: unknown[] = [];
    const frame = { postMessage: (message: unknown) => { toFrame.push(message); page.deliver(wrapperWindow, message); } };
    const app = { postMessage: (_message: unknown) => { throw new Error("nothing goes up"); } };
    const wrapper = windowRunning(WRAPPER_DATA_RELAY_SOURCE, app, frame);
    wrapper.deliver(app, { type: ARTIFACT_DATA_MESSAGE, data: { count: 2 }, at: 20, extra: "dropped" });
    expect(toFrame).toEqual([{ type: ARTIFACT_DATA_MESSAGE, data: { count: 2 }, at: 20 }]);
    expect(seen.at(-1)).toEqual([{ count: 2 }, 20]);
    expect((page.win.sagax as { data: unknown }).data).toEqual({ count: 2 });
    // from the frame itself, from anyone else, or another message: nothing
    wrapper.deliver(frame, { type: ARTIFACT_DATA_MESSAGE, data: { count: 3 }, at: 30 });
    wrapper.deliver({ postMessage() {} }, { type: ARTIFACT_DATA_MESSAGE, data: { count: 4 }, at: 40 });
    wrapper.deliver(app, { type: "sagax-other", data: { count: 5 } });
    wrapper.deliver(app, "sagax-artifact-data");
    expect(toFrame).toHaveLength(1);
    // a wrapper opened on its own (no parent) relays nothing
    const alone = windowRunning(WRAPPER_DATA_RELAY_SOURCE, "self", frame);
    alone.deliver(alone.win, { type: ARTIFACT_DATA_MESSAGE, data: { count: 6 }, at: 60 });
    expect(toFrame).toHaveLength(1);
  });
});

const reader: PageViewer = { principalId: READER, computerOwner: false };
/** What the page's frame was given: window.sagax.data and its time. */
const frameData = (frame: string) => /data:(.*?),updatedAt:(null|\d+),onData:/.exec(frame)?.slice(1, 3);

describe("shared by link, its reader sees its last data (D-20261210-033)", () => {
  /** Its person, another signed-in person and an anonymous reader, each through the reading link. */
  async function readAll(w: ReturnType<typeof world>, path: string) {
    const out: Record<string, { wrapper: number; frame?: string }> = {};
    for (const [name, viewer] of [["owner", owner], ["reader", reader], ["anonymous", null]] as const) {
      const wrapper = await hit(w, viewer, path);
      out[name] = wrapper.status === 200 ? { wrapper: 200, frame: (await hit(w, viewer, frameOf(wrapper.body), { "sec-fetch-dest": "iframe" })).body } : { wrapper: wrapper.status };
    }
    return out;
  }

  it("gives every reader the stored last data, the same as its person's, then the next refresh's, and runs nothing", async () => {
    const w = world();
    const id = madeAndRun(w);
    const head = w.pages.get(id)!.versions.at(-1)!.n;
    const published = w.pages.publish(id, { version: head, access: "link", expiresAt: null });
    if ("ok" in published) throw new Error(published.error);
    const path = w.pages.path(published.linkId!);
    const stored = w.store.get(id)!.data!;
    expect(stored.value).toEqual({ count: 5 });
    const revBefore = w.store.get(id)!.rev;
    const first = await readAll(w, path);
    for (const name of ["owner", "reader", "anonymous"]) {
      expect(first[name]!.wrapper, name).toBe(200);
      expect(frameData(first[name]!.frame!), name).toEqual([JSON.stringify(stored.value), String(stored.at)]);
      // the source itself (its tool, its arguments) never reaches a frame
      expect(first[name]!.frame, name).not.toContain("tickets_count");
    }
    // reading ran nothing and recorded nothing
    expect(w.store.get(id)!.rev).toBe(revBefore);
    // its person's next refresh: every reader gets the new data
    w.tick();
    w.store.recordRun(id, { ok: true, value: { count: 6 } });
    const next = w.store.get(id)!.data!;
    const second = await readAll(w, path);
    for (const name of ["owner", "reader", "anonymous"]) {
      expect(frameData(second[name]!.frame!), name).toEqual(['{"count":6}', String(next.at)]);
    }
  });

  it("shared with the organization: a signed-in reader gets the same data, an anonymous one nothing", async () => {
    const w = world();
    const id = madeAndRun(w);
    const head = w.pages.get(id)!.versions.at(-1)!.n;
    const published = w.pages.publish(id, { version: head, access: "org", expiresAt: null });
    if ("ok" in published) throw new Error(published.error);
    const read = await readAll(w, w.pages.path(published.linkId!));
    expect(frameData(read.reader!.frame!)).toEqual(['{"count":5}', String(w.store.get(id)!.data!.at)]);
    expect(read.anonymous).toEqual({ wrapper: 404 });
  });

  it("not shared, no one else reads it: its preview and its frame stay its person's", async () => {
    const w = world();
    const id = madeAndRun(w);
    const head = w.pages.get(id)!.versions.at(-1)!.n;
    expect((await hit(w, reader, `/pages/preview/${id}/${head}`)).status).toBe(404);
    expect((await hit(w, null, `/pages/preview/${id}/${head}`)).status).toBe(404);
    const mine = await hit(w, owner, `/pages/preview/${id}/${head}`);
    expect((await hit(w, reader, frameOf(mine.body), { "sec-fetch-dest": "iframe" })).status).toBe(404);
  });

  it("its reader cannot refresh it nor read its data through any route that runs or returns its source", async () => {
    const w = world();
    const id = madeAndRun(w);
    const head = w.pages.get(id)!.versions.at(-1)!.n;
    w.pages.publish(id, { version: head, access: "link", expiresAt: null });
    const runs: string[] = [];
    const refreshNow = async (artifact: Artifact) => { runs.push(artifact.id); return artifact; };
    for (const [method, path] of [
      ["POST", `/api/bots/bot-a/artifacts/${id}/refresh`],
      ["GET", `/api/bots/bot-a/artifacts/${id}`],
      ["GET", `/api/bots/bot-a/artifacts/${id}?versions=1`],
      ["GET", `/api/bots/bot-a/artifacts/${id}/thumbnail`],
      ["GET", `/api/pages/${id}`],
    ] as const) {
      const answer = await api(w.store, w.pages, auth(READER), method, path, refreshNow);
      expect(answer.status, `${method} ${path}`).toBe(404);
      expect(JSON.stringify(answer.body ?? {}), path).not.toContain("count");
    }
    expect((await api(w.store, w.pages, auth(READER), "GET", "/api/bots/bot-a/artifacts", refreshNow)).body.artifacts).toEqual([]);
    expect((await api(w.store, w.pages, auth(READER), "GET", "/api/pages?catalog=1", refreshNow)).body.pages).toEqual([]);
    // nor make it run on its interval by watching it
    watched.length = 0;
    expect((await api(w.store, w.pages, auth(READER), "POST", "/api/artifacts/watch", refreshNow, { ids: [id] })).body).toEqual({ ok: true, watching: 0 });
    expect(watched).toEqual([]);
    expect(runs).toEqual([]);
    // its person still can
    expect((await api(w.store, w.pages, auth(OWNER), "POST", `/api/bots/bot-a/artifacts/${id}/refresh`, refreshNow)).status).toBe(200);
    expect(runs).toEqual([id]);
  });
});
