// The live document of one Page: two writers merge, a third person is a
// missing Page, and a full save does not replace an open session.
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyUpdate, Doc } from "yjs";
import WebSocket from "ws";

import type { RequestAuth } from "../auth/request-auth.ts";
import { json, readBody } from "../harness/http.ts";
import { createDesktopViewer } from "../routes/desktop-viewer.ts";
import { bindPageSessionUpgrade, isPageSessionPath } from "../routes/page-session.ts";
import { attachPageLifecycle } from "./page-lifecycle.ts";
import { createPublishedPageRoutes } from "../routes/published-pages.ts";
import { policyFor } from "../tools/tool-policy.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import { insert } from "./page-session-updates.ts";
import { PAGE_SESSION_TEXT, PageSessions } from "./page-session.ts";
import { PublishedPages } from "./published-pages.ts";

const dirs: string[] = [];
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function opened(redact?: (text: string) => string) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-pages-session-"));
  dirs.push(dir);
  const pages = new PublishedPages(dir, () => 1_800_000_000_000);
  const sessions = new PageSessions(join(dir, "published-pages"), { pages, ...(redact ? { redact } : {}) });
  const made = pages.propose({ botId: "bot1", threadId: "t1", title: "Note", kind: "html", content: "abcdef", ownerId: "pr_alice" });
  if (!made.ok) throw new Error(made.error);
  return { dir, pages, sessions, page: made.page };
}



function auth(principalId?: string): RequestAuth {
  return {
    kind: "session",
    via: "cookie",
    scopes: ["client"],
    session: { id: "s1", ...(principalId ? { principalId } : {}) } as never,
  };
}

function routes(pages: PublishedPages, sessions: PageSessions, extra: { ownerActive?: () => boolean } = {}) {
  return createPublishedPageRoutes({
    pages,
    sessions,
    owner: (who) => who.kind === "session" ? who.session.principalId : undefined,
    isPerson: (who) => who.kind === "session" && Boolean(who.session.principalId),
    origin: () => "http://127.0.0.1",
    reachable: () => true,
    personName: (id) => (id === "pr_alice" || id === "owner" ? "Ada" : id === "pr_bo" ? "Bo" : ""),
    reader: (who) => who.kind === "session" && who.session.principalId ? { principalId: who.session.principalId, computerOwner: false } : null,
    ...extra,
  });
}

async function call(pages: PublishedPages, sessions: PageSessions, principalId: string | undefined, method: string, path: string, body?: unknown) {
  const handler = routes(pages, sessions);
  const req = new IncomingMessage(new Socket());
  req.method = method;
  req.url = path;
  req.headers = { "content-type": "application/json" };
  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  const done = new Promise<{ status: number; body: Record<string, unknown> | null }>((resolve) => {
    res.write = ((chunk: unknown) => { if (chunk) chunks.push(Buffer.from(chunk as string)); return true; }) as typeof res.write;
    res.end = ((chunk?: unknown) => {
      if (chunk) chunks.push(Buffer.from(chunk as string));
      const text = Buffer.concat(chunks).toString("utf8");
      resolve({ status: res.statusCode, body: text ? JSON.parse(text) as Record<string, unknown> : null });
      return res;
    }) as typeof res.end;
  });
  process.nextTick(() => {
    if (body !== undefined) req.push(JSON.stringify(body));
    req.push(null);
  });
  await handler({ req, res, url: new URL(`http://127.0.0.1${path}`), path, method, auth: auth(principalId), json, readBody });
  return done;
}

async function listen(pages: PublishedPages, sessions: PageSessions) {
  const handler = routes(pages, sessions);
  const viewer = createDesktopViewer({
    acceptsUpgrade: (path) => isPageSessionPath(path),
    target: () => undefined,
    live: () => true,
  });
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const header = req.headers["x-person"];
    const principalId = typeof header === "string" ? header : undefined;
    await handler({ req, res, url, path: url.pathname, method: req.method ?? "GET", auth: auth(principalId), json, readBody });
  };
  const server = createServer((req, res) => { void handle(req, res); });
  viewer.attach(server, handle);
  bindPageSessionUpgrade((req) => viewer.upgradeOf(req));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  const close = () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closers.push(close);
  return { port: address.port, close };
}

class Refused extends Error {
  readonly status: number;
  readonly body: string;
  constructor(status: number, body: string) {
    super("refused");
    this.status = status;
    this.body = body;
  }
}

interface Opened {
  ws: WebSocket;
  welcome: { type: string; id: string; name: string; writers: { id: string; name: string; caret: { anchor: number; head: number } | null }[] };
  state: Uint8Array;
  texts: { type: string; id?: string; name?: string; writers?: Opened["welcome"]["writers"]; code?: string; error?: string }[];
  binaries: Uint8Array[];
}

function connect(port: number, pageId: string, person: string, headers: Record<string, string> = {}): Promise<Opened> {
  const opened: Opened = { ws: undefined as never, welcome: undefined as never, state: new Uint8Array(), texts: [], binaries: [] };
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/pages/${pageId}/session`, { headers: { "x-person": person, ...headers } });
    opened.ws = ws;
    let settled = false;
    ws.on("unexpected-response", (_req, res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      res.on("end", () => {
        if (!settled) reject(new Refused(res.statusCode ?? 0, Buffer.concat(chunks).toString("utf8")));
      });
    });
    ws.on("message", (data, isBinary) => {
      const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      if (isBinary) opened.binaries.push(new Uint8Array(buffer));
      else opened.texts.push(JSON.parse(buffer.toString("utf8")));
      const welcome = opened.texts.find((entry) => entry.type === "welcome");
      if (!settled && welcome && opened.binaries.length) {
        settled = true;
        opened.welcome = welcome as Opened["welcome"];
        opened.state = opened.binaries[0]!;
        resolve(opened);
      }
    });
    ws.on("error", () => { /* a refused upgrade also emits error */ });
  });
}

async function until(check: () => boolean) {
  for (let i = 0; i < 50; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("timed out");
}

describe("page writing session", () => {
  it("merges an insert from two connections and snapshots when the last one leaves", async () => {
    const { dir, pages, sessions, page } = opened();
    const { port } = await listen(pages, sessions);
    const ada = await connect(port, page.id, "pr_alice");
    const phone = await connect(port, page.id, "pr_alice");
    expect(ada.welcome.name).toBe("Ada");
    expect(phone.welcome.name).toBe("Ada");
    expect(ada.welcome.id).not.toBe(phone.welcome.id);
    expect(ada.welcome.id).not.toBe("pr_alice");
    expect(phone.welcome.writers.map((writer) => writer.name).sort()).toEqual(["Ada", "Ada"]);
    const file = join(dir, "published-pages", page.id, "1");
    const version = readFileSync(file);
    const left = insert(ada.state, 0, "X");
    const right = insert(phone.state, 6, "Y");
    ada.ws.send(left);
    phone.ws.send(right);
    await until(() => sessions.text(page.id) === "XabcdefY");
    await until(() => ada.binaries.length >= 2 && phone.binaries.length >= 2);
    expect(ada.binaries.slice(1)).toHaveLength(1);
    const doc = new Doc();
    applyUpdate(doc, ada.state);
    applyUpdate(doc, left);
    for (const update of ada.binaries.slice(1)) applyUpdate(doc, update);
    expect(doc.getText(PAGE_SESSION_TEXT).toString()).toBe("XabcdefY");
    doc.destroy();
    ada.ws.close();
    phone.ws.close();
    await until(() => sessions.openCount(page.id) === 0 && pages.get(page.id)!.versions.length === 2);
    expect(readFileSync(file).equals(version)).toBe(true);
    expect(pages.content(page.id, 1)).toBe("abcdef");
    expect(pages.content(page.id, 2)).toBe("XabcdefY");
    expect(pages.get(page.id)!.versions[1]).toMatchObject({ kind: "html", author: "person" });
  });

  it("a writer removed from the editors list loses its connections at once, and nothing of theirs lands after", async () => {
    const { pages, sessions, page } = opened();
    const { port } = await listen(pages, sessions);
    pages.setEditors(page.id, ["pr_bo"]);
    const bo = await connect(port, page.id, "pr_bo");
    const owner = await connect(port, page.id, "pr_alice");
    const closed = new Promise<void>((resolve) => bo.ws.on("close", () => resolve()));
    // an update Bo sent just before the removal is in flight; it must be dropped
    bo.ws.send(insert(bo.state, 3, "!"));
    await until(() => sessions.text(page.id) === "abc!def");
    const answered = await call(pages, sessions, "pr_alice", "PATCH", `/api/pages/${page.id}`, { editors: ["pr_carol"] });
    expect(answered.status).toBe(200);
    await closed;
    // the owner, still on the list, stays in the room
    expect(sessions.openCount(page.id)).toBe(1);
    // Bo may not come back in: their Page reads as missing
    await expect(connect(port, page.id, "pr_bo")).rejects.toMatchObject({ status: 404 });
    // and Bo is gone from the writers list the owner sees
    await until(() => owner.texts.some((frame) => frame.type === "writers" && !frame.writers?.some((writer) => writer.name === "Bo")));
    // the owner goes on writing in the room that is left
    owner.ws.send(insert(owner.state, 0, "O"));
    await until(() => sessions.text(page.id) === "Oabc!def");
    expect(sessions.text(page.id)).toBe("Oabc!def");
    owner.ws.close();
    // when the last writer leaves, the text left is kept as one more version
    await until(() => pages.get(page.id)!.versions.length === 2);
    expect(pages.content(page.id, 2)).toBe("Oabc!def");
    expect(sessions.stored(page.id)).toBe(true);
  });

  it("a refused update leaves the document and the log untouched", async () => {
    const { dir, pages, page } = opened();
    const life = attachPageLifecycle(dir, { onChange: () => () => {} }, pages, () => false);
    const sessions = life.pageSessions;
    const joined = await sessions.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!joined.ok) throw new Error(joined.error);
    // the person's share filled to just above the live document's bytes: an
    // update passes the log's own check but not the Page's room, so it is
    // refused and the text already stored stays
    const live = sessions.bytes(page.id);
    expect(live).toBeGreaterThan(0);
    // the share is filled to exactly the update's own size plus the 4-byte
    // log header, and the room check says the update does not fit whatever
    // the margin (pageRoom refuses on ">")
    const update = insert(joined.joined.state, 0, "Z");
    const versionBytes = page.versions.reduce((sum, version) => sum + version.bytes, 0);
    const kept = PAGE_LIMITS.bytesPerOwner - versionBytes - live - update.byteLength - 4;
    expect(update.byteLength).toBe(18);
    pages.countKeptBytes(() => kept);
    expect(pages.room({ pageId: page.id, ownerId: page.ownerId, botId: page.botId, bytes: update.byteLength + 4 })).toMatchObject({ code: "owner_full" });
    const errors: string[] = [];
    joined.joined.listen({ update: () => {}, writers: () => {}, close: () => {}, error: (error) => errors.push(error.code) });
    await joined.joined.push(insert(joined.joined.state, 0, "Z"));
    expect(errors).toContain("owner_full");
    expect(sessions.text(page.id)).toBe("abcdef");
    expect(sessions.bytes(page.id)).toBe(live);
    // with room again the same connection's next update lands, and leaving
    // files it as version 2
    pages.countKeptBytes(() => 0);
    await joined.joined.push(insert(joined.joined.state, 0, "Z"));
    expect(sessions.text(page.id)).toBe("Zabcdef");
    await joined.joined.leave();
    expect(pages.content(page.id, 2)).toBe("Zabcdef");
    // a settlement of a session with nobody connected (a restart before a
    // delete) files nothing new: the text left is version 2
    await sessions.snapshotAndClose(page.id, "pr_alice");
    expect(pages.get(page.id)!.versions).toHaveLength(2);
    expect(sessions.stored(page.id)).toBe(true);
  });

  it("a third principal gets 404 and none of the document", async () => {
    const { pages, sessions, page } = opened();
    const { port } = await listen(pages, sessions);
    const refused = await connect(port, page.id, "pr_cy").then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(Refused);
    expect(refused).toMatchObject({ status: 404 });
    expect((refused as Refused).body).not.toContain("abcdef");
    expect(pages.setEditors(page.id, ["pr_bo"])).toMatchObject({ id: page.id });
    const bo = await connect(port, page.id, "pr_bo");
    expect(bo.welcome.name).toBe("Bo");
    bo.ws.close();
  });

  it("refuses a cross-origin socket after the writer check, and a plain GET asks for an upgrade", async () => {
    const { pages, sessions, page } = opened();
    const { port } = await listen(pages, sessions);
    await expect(connect(port, page.id, "pr_cy", { origin: "https://evil.example" })).rejects.toMatchObject({ status: 404 });
    await expect(connect(port, page.id, "pr_alice", { origin: "https://evil.example" })).rejects.toMatchObject({ status: 403 });
    const answer = await call(pages, sessions, "pr_alice", "GET", `/api/pages/${page.id}/session`);
    expect(answer.status).toBe(426);
  });

  it("keeps the text when the last writer leaves only if it changed, and reloads it", async () => {
    const { dir, pages, sessions, page } = opened();
    const same = await sessions.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!same.ok) throw new Error(same.error);
    await same.joined.leave();
    expect(pages.get(page.id)!.versions).toHaveLength(1);
    expect(sessions.stored(page.id)).toBe(true);
    const again = await sessions.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!again.ok) throw new Error(again.error);
    await again.joined.push(insert(again.joined.state, 3, "Q"));
    expect(sessions.text(page.id)).toBe("abcQdef");
    await again.joined.leave();
    expect(pages.content(page.id, 2)).toBe("abcQdef");
    const reloaded = new PageSessions(join(dir, "published-pages"), { pages });
    const next = await reloaded.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!next.ok) throw new Error(next.error);
    expect(reloaded.text(page.id)).toBe("abcQdef");
    await next.joined.leave();
  });

  it("refuses an unreadable log, and only the page's person can clear it", async () => {
    const { dir, pages, sessions, page } = opened();
    const joined = await sessions.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!joined.ok) throw new Error(joined.error);
    await joined.joined.leave();
    writeFileSync(join(dir, "published-pages", page.id, "live", "log"), Buffer.from([0, 0, 0, 0]));
    const reloaded = new PageSessions(join(dir, "published-pages"), { pages });
    const refused = await reloaded.join(page.id, { name: "Ada", by: "pr_alice" });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.code).toBe("live_unreadable");
    expect(pages.content(page.id, 1)).toBe("abcdef");
    pages.setEditors(page.id, ["pr_bo"]);
    expect((await call(pages, sessions, "pr_bo", "DELETE", `/api/pages/${page.id}/session`)).status).toBe(404);
    expect((await call(pages, sessions, "pr_cy", "DELETE", `/api/pages/${page.id}/session`)).status).toBe(404);
    const still = await sessions.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!still.ok) throw new Error(still.error);
    const busy = await call(pages, sessions, "pr_alice", "DELETE", `/api/pages/${page.id}/session`);
    expect(busy).toMatchObject({ status: 409, body: { code: "live_session" } });
    await still.joined.leave();
    const cleared = await call(pages, sessions, "pr_alice", "DELETE", `/api/pages/${page.id}/session`);
    expect(cleared.status).toBe(200);
    expect(sessions.stored(page.id)).toBe(false);
    const fresh = new PageSessions(join(dir, "published-pages"), { pages });
    const seeded = await fresh.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!seeded.ok) throw new Error(seeded.error);
    expect(fresh.text(page.id)).toBe("abcdef");
    await seeded.joined.leave();
  });

  it("counts the live document in the page cap and does not apply an update that cannot be stored", async () => {
    const { dir, pages, page } = opened();
    const life = attachPageLifecycle(dir, { onChange: () => () => {} }, pages, () => false);
    const joined = await life.pageSessions.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!joined.ok) throw new Error(joined.error);
    const versionBytes = page.versions.reduce((sum, version) => sum + version.bytes, 0);
    const live = life.pageSessions.bytes(page.id);
    expect(live).toBeGreaterThan(0);
    const asked = PAGE_LIMITS.bytesPerOwner - versionBytes - live + 1;
    expect(pages.room({ pageId: page.id, ownerId: page.ownerId, botId: page.botId, bytes: asked })?.code).toBe("owner_full");
    // the share filled to one byte under the update's own size plus the log
    // header: the update cannot fit whatever the margin
    pages.countKeptBytes(() => PAGE_LIMITS.bytesPerOwner - insert(joined.joined.state, 0, "Z").byteLength - 8);
    const errors: string[] = [];
    joined.joined.listen({ update: () => {}, writers: () => {}, close: () => {}, error: (error) => errors.push(error.code) });
    await joined.joined.push(insert(joined.joined.state, 0, "Z"));
    expect(errors).toContain("owner_full");
    expect(life.pageSessions.text(page.id)).toBe("abcdef");
    await joined.joined.leave();
    expect(pages.get(page.id)!.versions).toHaveLength(1);
  });

  it("redacts a checkpoint and ignores a caret past the text", async () => {
    const { pages, sessions, page } = opened((text) => text.replace(/sk-[A-Za-z0-9]{10,}/g, "[secret]"));
    const joined = await sessions.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!joined.ok) throw new Error(joined.error);
    const seen: { caret: { anchor: number; head: number } | null }[] = [];
    joined.joined.listen({
      update: () => {},
      writers: (writers) => { const own = writers.find((writer) => writer.id === joined.joined.id); if (own) seen.push({ caret: own.caret }); },
      close: () => {},
      error: () => {},
    });
    await joined.joined.move({ anchor: 99, head: 99 });
    await joined.joined.move({ anchor: 2, head: 4 });
    expect(seen.at(-1)?.caret).toEqual({ anchor: 2, head: 4 });
    await joined.joined.push(insert(joined.joined.state, 6, " sk-abcdefghijklmnop"));
    await joined.joined.leave();
    expect(pages.content(page.id, 2)).toBe("abcdef [secret]");
    expect(sessions.text(page.id)).toBe("abcdef [secret]");
  });

  it("a conversation-only page stays with its person", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-pages-session-"));
    dirs.push(dir);
    const pages = new PublishedPages(dir, () => 1);
    const sessions = new PageSessions(join(dir, "published-pages"), { pages });
    const made = pages.propose({ botId: "bot1", threadId: "t1", title: "Note", kind: "html", content: "abcdef", ownerId: "pr_alice", conversationOnly: true });
    if (!made.ok) throw new Error(made.error);
    expect(pages.setEditors(made.page.id, ["pr_bo"])).toMatchObject({ ok: false, code: "conversation_only" });
    const { port } = await listen(pages, sessions);
    await expect(connect(port, made.page.id, "pr_bo")).rejects.toMatchObject({ status: 404 });
    const one = await connect(port, made.page.id, "pr_alice");
    const two = await connect(port, made.page.id, "pr_alice");
    expect(one.welcome.id).not.toBe(two.welcome.id);
    one.ws.close();
    two.ws.close();
    const quiet = routes(pages, sessions, { ownerActive: () => false });
    const req = new IncomingMessage(new Socket());
    req.method = "GET";
    req.url = `/api/pages/${made.page.id}/session`;
    const res = new ServerResponse(req);
    let status = 0;
    res.end = (() => { status = res.statusCode; return res; }) as typeof res.end;
    await quiet({ req, res, url: new URL(req.url, "http://127.0.0.1"), path: req.url, method: "GET", auth: auth("pr_alice"), json, readBody });
    expect(status).toBe(404);
  });

  it("does not acknowledge an update the disk refused", async () => {
    const { dir, sessions, page } = opened();
    const joined = await sessions.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!joined.ok) throw new Error(joined.error);
    const errors: string[] = [];
    joined.joined.listen({ update: () => {}, writers: () => {}, close: () => {}, error: (error) => errors.push(error.code) });
    chmodSync(join(dir, "published-pages", page.id, "live"), 0);
    try {
      await joined.joined.push(insert(joined.joined.state, 0, "Z"));
      expect(errors).toContain("live_persist");
      expect(sessions.text(page.id)).toBe("abcdef");
    } finally {
      chmodSync(join(dir, "published-pages", page.id, "live"), 0o700);
      await joined.joined.leave();
    }
  });

  it("is a write the person turns on, not an administrator's route", () => {
    const path = "/api/pages/abcdefgh1234/session";
    expect(policyFor("GET", path)).toMatchObject({ matched: true, tier: "write", readOnly: false, defaultEnabled: false });
    expect(policyFor("DELETE", path).tier).toBe("write");
    expect(policyFor("DELETE", path).defaultEnabled).toBe(false);
  });
});
