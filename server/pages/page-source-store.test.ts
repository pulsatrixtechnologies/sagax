// A page that refreshes itself is a page of the registry (M-20261210-003,
// D-20261209-036): the artifact store's interface over published-pages.json,
// with the artifact store's own rules (pause after failures, versions,
// restore), and one refresher.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createArtifactStore, type ArtifactRun } from "../artifacts/artifacts.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { ARTIFACT_LIMITS, summarizeArtifact, type ArtifactsFrame } from "../../shared/artifacts.ts";
import { createArtifactRefresher } from "./page-source-refresh.ts";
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

  it("a deleted conversation keeps a pinned page with its bot and the rest with the conversation", async () => {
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
    // the removal is the registry's one ordered delete (settle, then
    // remove): the page goes once the order has run (review of #7910,
    // finding 6; the old code removed it in the same tick)
    await vi.waitFor(() => expect(store.get(plain.artifact.id)).toBeNull());
    expect(store.removeBot("bot-a")).toBe(1);
    await vi.waitFor(() => expect(store.all()).toEqual([]));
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
