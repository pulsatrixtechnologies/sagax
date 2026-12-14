// A page that refreshes itself is a page of the registry (M-20261210-003,
// D-20261209-036): the artifact store's interface over published-pages.json,
// with the artifact store's own rules (pause after failures, versions,
// restore), and one refresher.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createArtifactStore, type ArtifactRun } from "../artifacts/artifacts.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createArtifactRoutes } from "../routes/artifacts.ts";
import type { RouteContext } from "../routes/table.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { insert } from "../testing/page-live-updates.ts";
import { ARTIFACT_LIMITS, summarizeArtifact, type ArtifactsFrame } from "../../shared/artifacts.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import { createArtifactRefresher } from "./page-source-refresh.ts";
import { PageSessions } from "./page-session.ts";
import { createPageSourceStore, joinArtifactStores } from "./page-source-store.ts";
import { PublishedPages } from "./published-pages.ts";
import { pageDocument } from "./published-pages-render.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) removeTempDir(dir); });

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-page-sources-"));
  dirs.push(dir);
  let clock = 1_000_000;
  const frames: ArtifactsFrame[] = [];
  const now = () => clock;
  const open = () => {
    const pages = new PublishedPages(dir, now);
    return { pages, store: createPageSourceStore({ pages, file: join(dir, "page-sources.json"), now, onChange: (frame) => frames.push(frame) }) };
  };
  return { dir, frames, open, tick: (ms = 1) => { clock += ms; }, now };
}

const widget = { title: "Open tickets", html: "<div id=n></div><script>sagax.onData(function(d){n.textContent=d.count})</script>" };
const source = { kind: "tool", tool: "cw_psa_query", args: { resource: "tickets" } };

describe("a page that refreshes itself", () => {
  it("is a private page of the registry: a draft, no link, its person's, under its own id", () => {
    const { dir, frames, open } = setup();
    const { pages, store } = open();
    const made = store.create("bot-a", "t1", { ...widget, source, interval_seconds: 60 }, "ana@example.test");
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const id = made.artifact.id;
    expect(id).toMatch(/^art_/);
    const page = pages.get(id)!;
    expect(page).toMatchObject({ botId: "bot-a", threadId: "t1", ownerId: "ana@example.test", status: "draft", access: "private", currentVersion: null, audience: { kind: "person" }, pinned: false, selfRefresh: { source, intervalSeconds: 60 } });
    expect(page.linkId).toBeUndefined();
    expect(page.versions).toHaveLength(1);
    expect(pages.content(id, 1)).toBe(widget.html);
    expect(made.artifact).toMatchObject({ id, botId: "bot-a", threadId: "t1", ownerPrincipalId: "ana@example.test", title: "Open tickets", html: widget.html, rev: 1, intervalSeconds: 60, refresh: { state: "idle", failures: 0 } });
    expect(frames).toEqual([{ kind: "artifacts", botId: "bot-a", artifactId: id }]);
    // one registry: the page index holds it, nothing else
    expect(JSON.parse(readFileSync(join(dir, "published-pages.json"), "utf8")).pages.map((entry: { id: string }) => entry.id)).toEqual([id]);
    // survives a restart
    expect(open().store.get(id)).toMatchObject({ ...made.artifact, html: widget.html });
  });

  it("pauses after three failures in a row, keeps the last data beside the index, and Refresh now clears the pause", () => {
    const { dir, open, tick } = setup();
    const { store } = open();
    const made = store.create("bot-a", "t1", { ...widget, source, interval_seconds: 30 });
    if (!made.ok) throw new Error("create");
    const id = made.artifact.id;
    const index = readFileSync(join(dir, "published-pages.json"), "utf8");
    tick();
    expect(store.recordRun(id, { ok: true, value: { count: 4 } })).toMatchObject({ data: { value: { count: 4 } }, refresh: { state: "ok", failures: 0 } });
    // a run's result is kept beside the index: the index is not rewritten
    expect(readFileSync(join(dir, "published-pages.json"), "utf8")).toBe(index);
    expect(JSON.parse(readFileSync(join(dir, "page-sources.json"), "utf8")).pages[id].data.value).toEqual({ count: 4 });
    for (let failure = 1; failure <= ARTIFACT_LIMITS.maxFailures; failure += 1) {
      tick();
      const after = store.recordRun(id, { ok: false, error: "boom" })!;
      expect(after.refresh.failures).toBe(failure);
      expect(after.refresh.state).toBe(failure === ARTIFACT_LIMITS.maxFailures ? "paused" : "error");
      // the last good data stays
      expect(after.data?.value).toEqual({ count: 4 });
    }
    expect(store.resume(id)).toMatchObject({ refresh: { state: "idle", failures: 0 } });
    expect(open().store.get(id)?.data?.value).toEqual({ count: 4 });
  });

  it("keeps earlier documents as page versions, with their data, and puts one back", () => {
    const { open, tick } = setup();
    const { pages, store } = open();
    const made = store.create("bot-a", "t1", { ...widget, source, interval_seconds: 30 });
    if (!made.ok) throw new Error("create");
    const id = made.artifact.id;
    tick();
    store.recordRun(id, { ok: true, value: { count: 1 } });
    tick();
    const changed = store.update("bot-a", id, { html: "<p>v2</p>", title: "Tickets" });
    expect(changed).toMatchObject({ ok: true, artifact: { html: "<p>v2</p>", title: "Tickets" } });
    // another bot never changes it
    expect(store.update("bot-b", id, { html: "<p>x</p>" })).toMatchObject({ ok: false, status: 404 });
    const page = pages.get(id)!;
    expect(page.versions.map((version) => version.n)).toEqual([1, 3]);
    expect(store.versions(id)).toMatchObject([{ rev: 1, title: "Open tickets", html: widget.html, source, data: { value: { count: 1 } } }]);
    expect(store.versionMarks(id)).toEqual([{ rev: 1, at: expect.any(Number), title: "Open tickets", bytes: Buffer.byteLength(widget.html) }]);
    tick();
    const back = store.restore("bot-a", id, 1);
    expect(back).toMatchObject({ ok: true, artifact: { html: widget.html, title: "Open tickets", data: { value: { count: 1 } } } });
    expect(store.versions(id).map((version) => version.rev)).toEqual([1, 3]);
  });

  it("its pin is the page's pin, its window the page's window", () => {
    const { open } = setup();
    const { pages, store } = open();
    const made = store.create("bot-a", "t1", { ...widget, favorite: true, popped: true, bounds: { x: 10, y: 20, width: 400, height: 300 } });
    if (!made.ok) throw new Error("create");
    const id = made.artifact.id;
    expect(pages.get(id)).toMatchObject({ pinned: true, window: { open: true, bounds: { x: 10, y: 20, width: 400, height: 300 } } });
    expect(store.setFlags(id, { favorite: false, popped: false })).toMatchObject({ ok: true, artifact: { favorite: false, popped: false } });
    expect(pages.get(id)).toMatchObject({ pinned: false, window: { bounds: { x: 10, y: 20, width: 400, height: 300 } } });
    expect(pages.get(id)!.window!.open).toBeUndefined();
    // the person's pin from the page's own route reads back as the favorite
    pages.setPinned(id, true);
    expect(store.get(id)?.favorite).toBe(true);
  });

  it("a deleted conversation keeps a pinned page with its bot and the rest with the conversation", () => {
    const { open } = setup();
    const { store } = open();
    const pinned = store.create("bot-a", "t1", { ...widget, favorite: true });
    const plain = store.create("bot-a", "t1", widget);
    if (!pinned.ok || !plain.ok) throw new Error("create");
    expect(store.detachThread("t1")).toBe(1);
    expect(store.get(pinned.artifact.id)?.threadId).toBeUndefined();
    expect(store.get(plain.artifact.id)?.threadId).toBe("t1");
    expect(store.remove(plain.artifact.id, "bot-b")).toBe(false);
    expect(store.remove(plain.artifact.id, "bot-a")).toBe(true);
    expect(store.get(plain.artifact.id)).toBeNull();
    expect(store.removeBot("bot-a")).toBe(1);
    expect(store.all()).toEqual([]);
  });

  it("is refreshed by the one refresher, which also runs the published pages' declared data in its pass", async () => {
    const { open, tick, now } = setup();
    const { store } = open();
    const made = store.create("bot-a", "t1", { ...widget, source, interval_seconds: 30, favorite: true });
    if (!made.ok) throw new Error("create");
    const runs: string[] = [];
    const refresher = createArtifactRefresher({ store, now, run: async (artifact): Promise<ArtifactRun> => { runs.push(artifact.id); return { ok: true, value: { count: runs.length } }; } });
    tick(31_000);
    await refresher.tick();
    expect(runs).toEqual([made.artifact.id]);
    expect(store.get(made.artifact.id)?.data?.value).toEqual({ count: 1 });
    // not due again before its interval
    await refresher.tick();
    expect(runs).toHaveLength(1);
  });

  it("reads the stored artifacts beside the pages until they move, and makes new ones as pages", () => {
    const { dir, open } = setup();
    const { pages, store } = open();
    const earlier = createArtifactStore({ file: join(dir, "artifacts.json") });
    const old = earlier.create("bot-a", "t1", widget);
    if (!old.ok) throw new Error("create");
    const both = joinArtifactStores(store, earlier);
    const made = both.create("bot-a", "t1", { ...widget, source, interval_seconds: 30 });
    if (!made.ok) throw new Error("create");
    expect(pages.get(made.artifact.id)?.selfRefresh).toBeDefined();
    expect(both.all().map((artifact) => artifact.id).sort()).toEqual([made.artifact.id, old.artifact.id].sort());
    expect(both.update("bot-a", old.artifact.id, { title: "Renamed" })).toMatchObject({ ok: true, artifact: { title: "Renamed" } });
    expect(pages.get(old.artifact.id)).toBeNull();
  });

  it("its page frame carries the data bridge its document reads, with the data for its person only", () => {
    const html = "<div id=n></div><script>sagax.onData(function(d){n.textContent=d.count})</script>";
    const mine = pageDocument({ kind: "html", title: "t", content: html }, { sourceData: { value: { count: 7 }, at: 5 } });
    expect(mine).toContain('data:{"count":7},updatedAt:5,onData:');
    // the bridge comes before the document's own script
    expect(mine.indexOf("onData:function")).toBeLessThan(mine.indexOf(html));
    const theirs = pageDocument({ kind: "html", title: "t", content: html }, { sourceData: null });
    expect(theirs).toContain("data:null,updatedAt:null,onData:");
    expect(theirs).not.toContain('"count"');
    // any other page: the frame it always had
    expect(pageDocument({ kind: "html", title: "t", content: html }, {})).not.toContain("onData:function");
  });

  it("keeps 31 documents as the artifact store did, and counts in the person's one cap of pages", () => {
    const { open, tick } = setup();
    const { pages, store } = open();
    const made = store.create("bot-a", "t1", { ...widget, source, interval_seconds: 30 }, "ana@example.test");
    if (!made.ok) throw new Error("create");
    for (let n = 0; n < 35; n += 1) {
      tick();
      expect(store.update("bot-a", made.artifact.id, { html: `<p>${n}</p>` }).ok).toBe(true);
    }
    expect(pages.get(made.artifact.id)!.versions).toHaveLength(31);
    expect(store.versions(made.artifact.id)).toHaveLength(30);
    // D-20261210-034 "Un seul plafond" (this test said the opposite, separate caps, before the
    // owner's answer): the page that refreshes itself is one of the person's 50, so 49 more fit
    for (let n = 0; n < 49; n += 1) {
      const proposed = pages.propose({ ownerId: "ana@example.test", botId: "bot-b", threadId: `t${n}`, title: `P${n}`, kind: "markdown", content: "# x" });
      expect(proposed.ok, `page ${n}`).toBe(true);
    }
    expect(pages.propose({ ownerId: "ana@example.test", botId: "bot-b", threadId: "t-last", title: "One more", kind: "markdown", content: "# x" })).toMatchObject({ ok: false });
  });

  it("reads a page's document only when asked: the refresher and a list never do", () => {
    const { dir, now } = setup();
    const registry = new PublishedPages(dir, now);
    let reads = 0;
    const pages = Object.assign(Object.create(registry) as PublishedPages, { content: (id: string, n: number) => { reads += 1; return registry.content(id, n); } });
    const store = createPageSourceStore({ pages, file: join(dir, "page-sources.json"), now });
    for (let n = 0; n < 3; n += 1) store.create("bot-a", "t1", { ...widget, source, interval_seconds: 30 });
    reads = 0;
    const listed = store.all().map(summarizeArtifact);
    expect(listed).toHaveLength(3);
    expect(listed[0]).not.toHaveProperty("html");
    expect(reads).toBe(0);
    expect(store.get(listed[0]!.id)!.html).toBe(widget.html);
    expect(reads).toBe(1);
  });
});

describe("a page that refreshes itself while its person writes in it", () => {
  const PERSON = "ana@example.test";

  /** The store and the live document on one registry, bound as page-lifecycle.ts binds them. */
  function world() {
    const { dir, frames, open } = setup();
    const { pages, store } = open();
    const sessions = new PageSessions(join(dir, "published-pages"), { pages });
    pages.bindLive(sessions);
    const create = () => {
      const made = store.create("bot-a", "t1", { ...widget, source, interval_seconds: 60 }, PERSON);
      if (!made.ok) throw new Error(made.error);
      return made.artifact.id;
    };
    return { dir, frames, pages, store, sessions, create };
  }

  /** Its person connected, "W" typed at the start; every version with its text, the close and the removal in the order they happen. */
  async function typing(w: ReturnType<typeof world>, id: string) {
    const order: string[] = [];
    w.pages.onVersion((pageId, n) => { if (pageId === id) order.push(`version ${n}: ${w.pages.content(id, n)}`); });
    w.pages.onRemoved((pageId) => { if (pageId === id) order.push("removed"); });
    const joined = await w.sessions.join(id, { name: "Ana", by: PERSON });
    if (!joined.ok) throw new Error(joined.error);
    joined.joined.listen({ update: () => {}, writers: () => {}, close: () => order.push("close"), error: (error) => order.push(error.code) });
    await joined.joined.push(insert(joined.joined.state, 0, "W"));
    return { order, leave: joined.joined.leave };
  }

  it("a new document and a run are filed as they always were, and the text being typed stays", async () => {
    const w = world();
    const id = w.create();
    const typed = `W${widget.html}`;
    const ana = await typing(w, id);
    // the bot's new document: one more version of the page, and nothing in the session moves
    expect(w.store.update("bot-a", id, { html: "<p>new</p>" })).toMatchObject({ ok: true, artifact: { rev: 2 } });
    expect(w.pages.get(id)!.versions.map((version) => [version.n, version.state])).toEqual([[1, "proposed"], [2, "proposed"]]);
    expect(w.pages.content(id, 2)).toBe("<p>new</p>");
    // a run's data is kept beside the index: no version
    expect(w.store.recordRun(id, { ok: true, value: { count: 7 } })?.data?.value).toEqual({ count: 7 });
    expect(w.pages.get(id)!.versions).toHaveLength(2);
    expect(w.sessions.text(id)).toBe(typed);
    expect(w.sessions.openCount(id)).toBe(1);
    expect(ana.order).toEqual([]);
    await ana.leave();
    // what was typed is the next version, after the store's own
    expect(w.pages.get(id)!.versions.map((version) => version.n)).toEqual([1, 2, 3]);
    expect(w.pages.content(id, 3)).toBe(typed);
    // with nobody writing the store goes on from there
    expect(w.store.update("bot-a", id, { html: "<p>later</p>" })).toMatchObject({ ok: true, artifact: { rev: 4 } });
    expect(w.pages.get(id)!.versions.map((version) => version.n)).toEqual([1, 2, 3, 4]);
    expect(w.store.get(id)?.data?.value).toEqual({ count: 7 });
  });

  /** The artifact route's DELETE as the page's person sends it: what was answered and what was audited. */
  async function routeDelete(w: ReturnType<typeof world>, id: string) {
    const audited: string[] = [];
    const route = createArtifactRoutes({ artifacts: () => w.store, mayUseBot: () => true, mayView: () => true, audit: (_auth, action) => audited.push(action) });
    const sent: Array<{ status: number; body: unknown }> = [];
    const url = new URL(`http://x/api/bots/bot-a/artifacts/${id}`);
    const answered = route({
      req: { headers: {} } as unknown as IncomingMessage,
      res: { setHeader: () => undefined } as unknown as ServerResponse,
      url,
      path: url.pathname,
      method: "DELETE",
      auth: { kind: "loopback", scopes: ["admin", "client"] } as unknown as RequestAuth,
      json: ((_res: ServerResponse, status: number, body: unknown) => { sent.push({ status, body }); }) as RouteContext["json"],
      readBody: (async () => undefined) as unknown as RouteContext["readBody"],
    });
    return { sent, audited, answered };
  }

  // each way answers its caller once the delete is done: nothing below waits for the page to disappear
  const ways: Array<{ name: string; remove(w: ReturnType<typeof world>, id: string): Promise<{ done: unknown; audited?: string[] }> }> = [
    { name: "the store's delete", remove: async (w, id) => ({ done: await w.store.remove(id, "bot-a") }) },
    {
      name: "the artifact route's DELETE",
      remove: async (w, id) => {
        const { sent, audited, answered } = await routeDelete(w, id);
        await answered;
        return { done: sent, audited };
      },
    },
    { name: "the bot's removal", remove: async (w) => ({ done: await w.store.removeBot("bot-a") }) },
  ];
  const DONE: Record<string, unknown> = { "the store's delete": true, "the artifact route's DELETE": [{ status: 200, body: { ok: true } }], "the bot's removal": 1 };

  it("the store's delete, the artifact route's DELETE and a bot's removal settle the session first, and answer once the page is gone", async () => {
    for (const way of ways) {
      const w = world();
      const id = w.create();
      const ana = await typing(w, id);
      w.frames.length = 0;
      const { done, audited } = await way.remove(w, id);
      // the state when the caller is answered: no waiting
      expect(done, way.name).toEqual(DONE[way.name]);
      if (audited) expect(audited, way.name).toEqual(["artifact.delete"]);
      expect(w.pages.get(id), way.name).toBeNull();
      expect(ana.order, way.name).toEqual([`version 2: W${widget.html}`, "close", "removed"]);
      expect(existsSync(join(w.dir, "published-pages", id)), way.name).toBe(false);
      expect(w.store.all(), way.name).toEqual([]);
      expect(w.frames.at(-1), way.name).toMatchObject({ kind: "artifacts", botId: "bot-a" });
      // nothing of it is left beside the index either
      expect(JSON.parse(readFileSync(join(w.dir, "page-sources.json"), "utf8")).pages, way.name).toEqual({});
    }
  });

  it("a removal that fails after the session was settled is not reported as done: no answer of success, no audit, no frame, no count", async () => {
    const FAILED: Record<string, unknown> = { "the store's delete": "rejected", "the artifact route's DELETE": "rejected", "the bot's removal": 0 };
    for (const way of ways) {
      const w = world();
      const id = w.create();
      const ana = await typing(w, id);
      w.frames.length = 0;
      // the index cannot be written, once: the registry's remove throws after the typed text was filed
      const remove = vi.spyOn(w.pages, "remove").mockImplementationOnce(() => { throw new Error("the index could not be written"); });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      let audited: string[] | undefined;
      try {
        const outcome = await way.remove(w, id).then((result) => { audited = result.audited; return result.done; }, () => "rejected");
        expect(outcome, way.name).toEqual(FAILED[way.name]);
        if (way.name === "the bot's removal") expect(warn, way.name).toHaveBeenCalledWith("[pages] 1 page(s) of a removed bot were not deleted");
      } finally {
        warn.mockRestore();
      }
      expect(remove, way.name).toHaveBeenCalledTimes(1);
      expect(audited ?? [], way.name).toEqual([]);
      // the page is still there with the version its typed text became, and nobody was told it went
      expect(ana.order, way.name).toEqual([`version 2: W${widget.html}`, "close"]);
      expect(w.pages.get(id)!.versions.map((version) => version.n), way.name).toEqual([1, 2]);
      expect(w.store.get(id), way.name).toMatchObject({ id });
      expect(w.frames, way.name).toEqual([]);
      expect(Object.keys(JSON.parse(readFileSync(join(w.dir, "page-sources.json"), "utf8")).pages), way.name).toEqual([id]);
      // the same delete again, now that the index writes: done, and said so
      expect((await way.remove(w, id)).done, way.name).toEqual(DONE[way.name]);
      expect(w.pages.get(id), way.name).toBeNull();
      expect(w.frames.at(-1), way.name).toMatchObject({ kind: "artifacts", botId: "bot-a" });
    }
  });

  it("a bot's removal that waited for a session never rejects: nobody awaits it, so a failure after the deletes is said on the server", async () => {
    const { dir, open } = setup();
    const { pages } = open();
    const sessions = new PageSessions(join(dir, "published-pages"), { pages });
    pages.bindLive(sessions);
    let listenerFails = false;
    const store = createPageSourceStore({ pages, file: join(dir, "page-sources.json"), onChange: () => { if (listenerFails) throw new Error("the listener failed"); } });
    const made = store.create("bot-a", "t1", { ...widget, source, interval_seconds: 60 }, PERSON);
    if (!made.ok) throw new Error(made.error);
    const joined = await sessions.join(made.artifact.id, { name: "Ana", by: PERSON });
    if (!joined.ok) throw new Error(joined.error);
    await joined.joined.push(insert(joined.joined.state, 0, "W"));
    listenerFails = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const removing = store.removeBot("bot-a");
      expect(removing).toBeInstanceOf(Promise);
      // the page did go, and that is still the count
      expect(await removing).toBe(1);
      expect(warn).toHaveBeenCalledWith("[pages] the removal of a bot's pages did not finish");
    } finally {
      warn.mockRestore();
    }
    expect(pages.get(made.artifact.id)).toBeNull();
  });

  it("a delete stopped because the typed text could not be filed answers why through each way, and the page stays", async () => {
    const stopped = expect.stringMatching(/^This page was not deleted: the text typed in it could not be saved as a version first\. /);
    const STOPPED: Record<string, unknown> = {
      "the store's delete": { ok: false, status: 409, error: stopped },
      "the artifact route's DELETE": [{ status: 409, body: { error: stopped } }],
      "the bot's removal": 0,
    };
    for (const way of ways) {
      const w = world();
      const id = w.create();
      const ana = await typing(w, id);
      w.frames.length = 0;
      // no room is left on the server: "W" cannot become a version
      w.pages.countKeptBytes(() => PAGE_LIMITS.totalBytes);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const { done, audited } = await way.remove(w, id);
        expect(done, way.name).toEqual(STOPPED[way.name]);
        expect(audited ?? [], way.name).toEqual([]);
      } finally {
        warn.mockRestore();
      }
      expect(ana.order, way.name).toEqual(["close"]);
      expect(w.pages.get(id)!.versions.map((version) => version.n), way.name).toEqual([1]);
      expect(w.sessions.text(id), way.name).toBe(`W${widget.html}`);
      expect(w.sessions.stored(id), way.name).toBe(true);
      expect(w.frames, way.name).toEqual([]);
    }
  });
});
