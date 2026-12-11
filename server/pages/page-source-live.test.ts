// A page that refreshes itself is followed live like any open page
// (D-20261211-001, D-20261211-002): each run that stores new data raises one
// page.changed frame (shared/page-changed.ts) for its person's open reader
// on the app's live stream, and its reading link hears the same change on
// the link's own stream, scoped to that one page, for whoever may read the
// link, signed in or not. The link reader then reads the stored last data
// (D-20261210-033): it never runs the source, never reaches its person's
// tools. A person whose page space is full keeps the refresh; only a new
// layout waits for room (D-20261211-003).
import { mkdtempSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { handlePublishedPagePublic, type PageViewer, type PublicPageOptions } from "../routes/published-pages.ts";
import { PAGE_CHANGED_FRAME, type PageChangedFrame } from "../../shared/page-changed.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import { READER_BOOT_ID } from "../../shared/page-reader.ts";
import { pageChangedFrameAllowed } from "./page-changed-audience.ts";
import { PageLive } from "./page-live.ts";
import { createArtifactRefresher } from "./page-source-refresh.ts";
import { createPageSourceStore } from "./page-source-store.ts";
import { PublishedPages } from "./published-pages.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) void removeTempDir(dir); });

const OWNER = "pr_owner";
const READER = "pr_reader";
const widget = { title: "Open tickets", html: "<div id=n></div><script>sagax.onData(function(d){n.textContent=d.count})</script>" };
const source = { kind: "tool", tool: "tickets_count", args: {} };

function world() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-page-live-"));
  dirs.push(dir);
  let clock = 1_800_000_000_000;
  const now = () => clock;
  const pages = new PublishedPages(dir, now);
  const live = new PageLive();
  const frames: PageChangedFrame[] = [];
  // server/index.ts: the app's live stream, and the page's reading links
  const store = createPageSourceStore({ pages, file: join(dir, "page-sources.json"), now, onPageChanged: (frame) => { frames.push(frame); live.link(frame); } });
  const made = store.create("bot-a", "t1", { ...widget, source, interval_seconds: 60 }, OWNER);
  if (!made.ok) throw new Error(made.error);
  return { dir, pages, store, live, frames, now, id: made.artifact.id, tick: (ms = 1_000) => { clock += ms; } };
}

const owner: PageViewer = { principalId: OWNER, computerOwner: false };
const reader: PageViewer = { principalId: READER, computerOwner: false };
const admin: PageViewer = { principalId: "pr_admin", computerOwner: false };

/** Who hears a frame on the app's live stream (server/index-leaves/sseFrameFor.ts). */
const hears = (w: ReturnType<typeof world>, frame: PageChangedFrame, viewer: PageViewer) =>
  pageChangedFrameAllowed(frame as never, viewer, { pages: w.pages });

describe("each refresh is one live change for its person's open page (D-20261211-001)", () => {
  it("new data raises one data frame its person hears, a new document a version frame; a failed run or a pin raises nothing", () => {
    const w = world();
    w.tick();
    w.store.recordRun(w.id, { ok: true, value: { count: 1 } });
    expect(w.frames).toEqual([{ kind: PAGE_CHANGED_FRAME, pageId: w.id, change: "data", audience: OWNER }]);
    expect(hears(w, w.frames[0]!, owner)).toBe(true);
    // another person, and an admin, hear nothing of it
    expect(hears(w, w.frames[0]!, reader)).toBe(false);
    expect(hears(w, w.frames[0]!, admin)).toBe(false);
    w.tick();
    w.store.recordRun(w.id, { ok: false, error: "down" });
    w.store.setFlags(w.id, { favorite: true });
    expect(w.frames).toHaveLength(1);
    w.tick();
    expect(w.store.update("bot-a", w.id, { html: "<p id=n></p>" }).ok).toBe(true);
    const head = w.pages.get(w.id)!.versions.at(-1)!.n;
    expect(w.frames.at(-1)).toEqual({ kind: PAGE_CHANGED_FRAME, pageId: w.id, change: "version", version: head, published: false });
    expect(hears(w, w.frames.at(-1)!, owner)).toBe(true);
    expect(hears(w, w.frames.at(-1)!, reader)).toBe(false);
  });
});

describe("a full page space keeps the refresh; only a new layout waits (D-20261211-003)", () => {
  it("the one refresher still runs it and its reader hears the new data, while a new document is refused", async () => {
    const w = world();
    // the person's 50 MB are taken
    w.pages.countKeptBytes((id) => (id === w.id ? PAGE_LIMITS.bytesPerOwner : 0));
    let runs = 0;
    const refresher = createArtifactRefresher({ store: w.store, now: w.now, run: async () => ({ ok: true, value: { count: ++runs } }) });
    refresher.watch([w.id]);
    w.tick(61_000);
    await refresher.tick();
    expect(runs).toBe(1);
    expect(w.store.get(w.id)!.data!.value).toEqual({ count: 1 });
    expect(w.frames.map((frame) => frame.change)).toEqual(["data"]);
    w.tick(61_000);
    refresher.watch([w.id]);
    await refresher.tick();
    expect(w.store.get(w.id)!.data!.value).toEqual({ count: 2 });
    // a new layout is a new version: it waits for room, with the page cap's words
    expect(w.store.update("bot-a", w.id, { html: "<p>new layout</p>" })).toEqual({ ok: false, status: 409, error: "This person's pages are full; they must delete some first." });
    expect(w.frames.map((frame) => frame.change)).toEqual(["data", "data"]);
  });
});

type Opened = { status: number; text(): string; close(): void };
/** The public page routes as a browser reaches them; a stream stays open until closed. */
function open(w: ReturnType<typeof world>, viewer: PageViewer, url: string): Promise<Opened> {
  const options: PublicPageOptions = {
    pages: w.pages, viewer: () => viewer, names: () => ({ botName: "Helper", personName: "Sam" }), separate: null,
    sourceData: (page) => w.store.get(page.id)?.data ?? null,
    linkLive: (pageId, res) => w.live.joinLink(pageId, res),
  };
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.url = url;
  req.headers = { host: "sagax.example.com", "accept-language": "en" };
  const res = new ServerResponse(req);
  const chunks: string[] = [];
  return new Promise<Opened>((resolve) => {
    const answer = (): Opened => ({ status: res.statusCode, text: () => chunks.join(""), close: () => { req.emit("close"); } });
    res.write = ((chunk: unknown) => { chunks.push(String(chunk)); return true; }) as typeof res.write;
    res.end = ((chunk?: unknown) => { if (chunk) chunks.push(String(chunk)); resolve(answer()); return res; }) as typeof res.end;
    expect(handlePublishedPagePublic(options, req, res, new URL(url, "http://x").pathname, "GET")).toBe(true);
    // a stream does not end: it answered once its head is out
    if (res.headersSent) resolve(answer());
  });
}

const tokenOf = (path: string) => path.slice("/pages/view/".length);
const CHANGE = 'event: page.changed\ndata: {"change":"data"}\n\n';

function shared(w: ReturnType<typeof world>, access: "link" | "org") {
  w.tick();
  w.store.recordRun(w.id, { ok: true, value: { count: 5 } });
  const head = w.pages.get(w.id)!.versions.at(-1)!.n;
  const published = w.pages.publish(w.id, { version: head, access, expiresAt: null });
  if ("ok" in published) throw new Error(published.error);
  return tokenOf(w.pages.path(published.linkId!));
}

describe("its reading link follows it live, on that page only (D-20261211-002)", () => {
  it("its person, another person and an anonymous reader hear each refresh and read the same stored data; nothing runs for them", async () => {
    const w = world();
    const token = shared(w, "link");
    const streams = {
      owner: await open(w, owner, `/pages/live/${token}`),
      reader: await open(w, reader, `/pages/live/${token}`),
      anonymous: await open(w, null, `/pages/live/${token}`),
    };
    // another page of the same person, shared too: its stream hears nothing of this one
    const other = createPageSourceStore({ pages: w.pages, file: join(w.dir, "page-sources.json"), now: w.now }).create("bot-a", "t2", { ...widget, source, interval_seconds: 60 }, OWNER);
    if (!other.ok) throw new Error(other.error);
    const otherHead = w.pages.get(other.artifact.id)!.versions.at(-1)!.n;
    const otherShared = w.pages.publish(other.artifact.id, { version: otherHead, access: "link", expiresAt: null });
    if ("ok" in otherShared) throw new Error(otherShared.error);
    const otherStream = await open(w, null, `/pages/live/${tokenOf(w.pages.path(otherShared.linkId!))}`);
    for (const stream of [...Object.values(streams), otherStream]) expect(stream.status).toBe(200);
    const runsBefore = w.store.get(w.id)!.rev;
    w.tick();
    w.store.recordRun(w.id, { ok: true, value: { count: 6 } });
    const stored = w.store.get(w.id)!.data!;
    for (const [name, stream] of Object.entries(streams)) {
      expect(stream.text(), name).toBe(`: open\n\n${CHANGE}`);
      // never an id, never a person
      expect(stream.text(), name).not.toContain(w.id);
      expect(stream.text(), name).not.toContain(OWNER);
      const data = await open(w, name === "owner" ? owner : name === "reader" ? reader : null, `/pages/data/${token}`);
      expect(data.status, name).toBe(200);
      expect(JSON.parse(data.text()), name).toEqual({ value: { count: 6 }, at: stored.at });
      expect(data.text(), name).not.toContain("tickets_count");
    }
    expect(otherStream.text()).toBe(": open\n\n");
    // reading recorded no run
    expect(w.store.get(w.id)!.rev).toBe(runsBefore + 1);
    // a closed stream leaves: the next refresh reaches the others only
    streams.anonymous.close();
    w.tick();
    w.store.recordRun(w.id, { ok: true, value: { count: 7 } });
    expect(streams.anonymous.text()).toBe(`: open\n\n${CHANGE}`);
    expect(streams.reader.text()).toBe(`: open\n\n${CHANGE}${CHANGE}`);
  });

  it("shared with the organization: a signed-in reader follows it, an anonymous one gets the wrapper's 404", async () => {
    const w = world();
    const token = shared(w, "org");
    expect((await open(w, reader, `/pages/live/${token}`)).status).toBe(200);
    expect(JSON.parse((await open(w, reader, `/pages/data/${token}`)).text())).toMatchObject({ value: { count: 5 } });
    for (const path of [`/pages/live/${token}`, `/pages/data/${token}`]) {
      const answer = await open(w, null, path);
      expect(answer.status, path).toBe(404);
      expect(answer.text(), path).not.toContain("count");
    }
  });

  it("revoked, or a page that does not refresh itself, or a bad token: 404 to everyone", async () => {
    const w = world();
    const token = shared(w, "link");
    const plain = w.pages.propose({ ownerId: OWNER, botId: "bot-a", threadId: "t3", title: "Plain", kind: "html", content: "<p>plain</p>" });
    if (!plain.ok) throw new Error(plain.error);
    const plainShared = w.pages.publish(plain.page.id, { version: 1, access: "link", expiresAt: null });
    if ("ok" in plainShared) throw new Error(plainShared.error);
    const plainToken = tokenOf(w.pages.path(plainShared.linkId!));
    for (const viewer of [owner, reader, null]) {
      expect((await open(w, viewer, `/pages/live/${plainToken}`)).status).toBe(404);
      expect((await open(w, viewer, `/pages/data/${plainToken}`)).status).toBe(404);
      expect((await open(w, viewer, `/pages/data/${token}x`)).status).toBe(404);
    }
    expect(w.pages.revoke(w.id)).not.toHaveProperty("ok", false);
    for (const viewer of [owner, reader, null]) {
      expect((await open(w, viewer, `/pages/live/${token}`)).status).toBe(404);
      expect((await open(w, viewer, `/pages/data/${token}`)).status).toBe(404);
    }
  });

  it("its reading link's bar is told the page refreshes itself, and only then", async () => {
    const w = world();
    const token = shared(w, "link");
    const boot = (html: string) => JSON.parse(new RegExp(`<script type="application/json" id="${READER_BOOT_ID}">(.*?)</script>`).exec(html)?.[1] ?? "null") as { refreshes?: boolean } | null;
    expect(boot((await open(w, null, `/pages/view/${token}`)).text())).toMatchObject({ refreshes: true });
    const plain = w.pages.propose({ ownerId: OWNER, botId: "bot-a", threadId: "t3", title: "Plain", kind: "html", content: "<p>plain</p>" });
    if (!plain.ok) throw new Error(plain.error);
    const plainShared = w.pages.publish(plain.page.id, { version: 1, access: "link", expiresAt: null });
    if ("ok" in plainShared) throw new Error(plainShared.error);
    const plainBoot = boot((await open(w, null, w.pages.path(plainShared.linkId!))).text());
    expect(plainBoot).not.toBeNull();
    expect(plainBoot).not.toHaveProperty("refreshes");
  });
});
