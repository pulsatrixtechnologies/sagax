// The live document of one Page: two writers merge, a third person is a
// missing Page, and a full save does not replace an open session.
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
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
import { insert } from "../testing/page-live-updates.ts";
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
  // as page-lifecycle.ts binds them: the registry tells the live document
  // when the editors list changes, and settles it before a revoke or a delete
  pages.bindLive(sessions);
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

  it("a writer taken off the editors list loses the connection at once, and the person keeps writing", async () => {
    const { pages, sessions, page } = opened();
    const { port } = await listen(pages, sessions);
    pages.setEditors(page.id, ["pr_bo"]);
    const bo = await connect(port, page.id, "pr_bo");
    const owner = await connect(port, page.id, "pr_alice");
    const closed = new Promise<void>((resolve) => bo.ws.on("close", () => resolve()));
    bo.ws.send(insert(bo.state, 3, "!"));
    await until(() => sessions.text(page.id) === "abc!def");
    const answered = await call(pages, sessions, "pr_alice", "PATCH", `/api/pages/${page.id}`, { editors: ["pr_carol"] });
    expect(answered.status).toBe(200);
    await closed;
    expect(bo.texts.some((frame) => frame.type === "error" && frame.code === "access_lost")).toBe(true);
    // the person stays in the room, and sees Bo gone from the writers
    expect(sessions.openCount(page.id)).toBe(1);
    await until(() => owner.texts.some((frame) => frame.type === "writers" && !frame.writers?.some((writer) => writer.name === "Bo")));
    // Bo does not come back in: the Page reads as missing
    await expect(connect(port, page.id, "pr_bo")).rejects.toMatchObject({ status: 404 });
    // what Bo wrote before stays for the person, who goes on writing
    owner.ws.send(insert(owner.state, 0, "O"));
    await until(() => sessions.text(page.id) === "Oabc!def");
    owner.ws.close();
    await until(() => pages.get(page.id)!.versions.length === 2);
    expect(pages.content(page.id, 2)).toBe("Oabc!def");
  });

  it("an update and a join still queued when their writer is removed do not land", async () => {
    const { pages, sessions, page } = opened();
    pages.setEditors(page.id, ["pr_bo"]);
    const bo = await sessions.join(page.id, { name: "Bo", by: "pr_bo" });
    if (!bo.ok) throw new Error(bo.error);
    const told: string[] = [];
    bo.joined.listen({ update: () => {}, writers: () => {}, close: () => told.push("close"), error: (error) => told.push(error.code) });
    // both are sent, then the person takes Bo off the list before their turn
    const pushing = bo.joined.push(insert(bo.joined.state, 0, "B"));
    const joining = sessions.join(page.id, { name: "Bo", by: "pr_bo" });
    expect(pages.setEditors(page.id, [])).toMatchObject({ id: page.id });
    await pushing;
    expect(told).toEqual(["access_lost", "close"]);
    expect(sessions.text(page.id)).toBe("abcdef");
    expect(await joining).toMatchObject({ ok: false, status: 404 });
    expect(sessions.openCount(page.id)).toBe(0);
    expect(pages.get(page.id)!.versions).toHaveLength(1);
  });

  it("the last writer removed leaves what was typed as a version", async () => {
    const { pages, sessions, page } = opened();
    pages.setEditors(page.id, ["pr_bo"]);
    const bo = await sessions.join(page.id, { name: "Bo", by: "pr_bo" });
    if (!bo.ok) throw new Error(bo.error);
    await bo.joined.push(insert(bo.joined.state, 6, "!"));
    const closed = new Promise<void>((resolve) => bo.joined.listen({ update: () => {}, writers: () => {}, close: resolve, error: () => {} }));
    pages.setEditors(page.id, []);
    await closed;
    expect(sessions.openCount(page.id)).toBe(0);
    expect(pages.content(page.id, 2)).toBe("abcdef!");
  });

  it("a revoke closes every socket and keeps the editors list: a listed editor writes again after it", async () => {
    const { pages, sessions, page } = opened();
    const { port } = await listen(pages, sessions);
    pages.setEditors(page.id, ["pr_bo"]);
    pages.publish(page.id, { version: 1, access: "org", expiresAt: null });
    const bo = await connect(port, page.id, "pr_bo");
    const owner = await connect(port, page.id, "pr_alice");
    const closed = Promise.all([bo, owner].map((one) => new Promise<void>((resolve) => one.ws.on("close", () => resolve()))));
    bo.ws.send(insert(bo.state, 6, "!"));
    await until(() => sessions.text(page.id) === "abcdef!");
    const revoked = await call(pages, sessions, "pr_alice", "POST", `/api/pages/${page.id}/revoke`);
    expect(revoked.status).toBe(200);
    await closed;
    // the link is gone and the typed text is a version; who may write is unchanged
    expect(pages.get(page.id)).toMatchObject({ status: "revoked", currentVersion: null, editors: ["pr_bo"] });
    expect(pages.content(page.id, 2)).toBe("abcdef!");
    const again = await connect(port, page.id, "pr_bo");
    const doc = new Doc();
    applyUpdate(doc, again.state);
    expect(doc.getText(PAGE_SESSION_TEXT).toString()).toBe("abcdef!");
    doc.destroy();
    again.ws.close();
    await until(() => sessions.openCount(page.id) === 0);
    expect(pages.get(page.id)!.versions).toHaveLength(2);
  });

  it("a version the cap refuses when a Page is settled is answered: the sockets close, the text stays and the next session files it", async () => {
    const { dir, pages, page } = opened();
    const life = attachPageLifecycle(dir, { onChange: () => () => {} }, pages, () => false);
    const sessions = life.pageSessions;
    const joined = await sessions.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!joined.ok) throw new Error(joined.error);
    const told: string[] = [];
    joined.joined.listen({ update: () => {}, writers: () => {}, close: () => told.push("close"), error: (error) => told.push(error.code) });
    await joined.joined.push(insert(joined.joined.state, 0, "Z"));
    // the person's share fills after the update landed: the text cannot become a version
    pages.countKeptBytes(() => PAGE_LIMITS.bytesPerOwner);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      expect(await sessions.snapshotAndClose(page.id, "pr_alice")).toMatchObject({ ok: false, status: 409, code: "owner_full" });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
    expect(told).toEqual(["close"]);
    expect(sessions.openCount(page.id)).toBe(0);
    expect(pages.get(page.id)!.versions).toHaveLength(1);
    // after a restart only the files are left, and they still hold the text;
    // with room again, the next session files it before anything else
    pages.countKeptBytes(() => 0);
    const restarted = new PageSessions(join(dir, "published-pages"), { pages });
    const next = await restarted.join(page.id, { name: "Ada", by: "pr_alice" });
    if (!next.ok) throw new Error(next.error);
    expect(restarted.text(page.id)).toBe("Zabcdef");
    expect(pages.content(page.id, 2)).toBe("Zabcdef");
    await next.joined.leave();
    expect(pages.get(page.id)!.versions).toHaveLength(2);
  });

  it("a solo save after a version was refused is refused with the same reason and keeps the typed text, for the page's person and for a listed editor", async () => {
    for (const person of ["pr_alice", "pr_bo"]) {
      const { dir, pages, page } = opened();
      const sessions = attachPageLifecycle(dir, { onChange: () => () => {} }, pages, () => false).pageSessions;
      pages.setEditors(page.id, ["pr_bo"]);
      pages.publish(page.id, { version: 1, access: "org", expiresAt: null });
      const joined = await sessions.join(page.id, { name: "Writer", by: person });
      if (!joined.ok) throw new Error(joined.error);
      await joined.joined.push(insert(joined.joined.state, 0, "Z"));
      // four bytes are left in the person's share: "Zabcdef" cannot become a
      // version, and a three-byte save alone would fit
      pages.countKeptBytes(() => PAGE_LIMITS.bytesPerOwner - 10);
      const save = () => call(pages, sessions, person, "POST", `/api/pages/${page.id}/versions`, { kind: "html", content: "<p>" });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        // the link is revoked: the socket closes, the version is refused, the text stays in the live files
        expect((await call(pages, sessions, "pr_alice", "POST", `/api/pages/${page.id}/revoke`)).status, person).toBe(200);
        expect(sessions.openCount(page.id), person).toBe(0);
        // the shorter save is not a way around it: accepted, it would drop the only copy of "Z"
        expect(await save(), person).toMatchObject({ status: 409, body: { code: "owner_full", error: expect.stringMatching(/^This save was not made: text typed earlier in this page could not be saved as a version first\. /) } });
      } finally {
        warn.mockRestore();
      }
      expect(pages.get(page.id)!.versions, person).toHaveLength(1);
      expect(sessions.stored(page.id), person).toBe(true);
      expect(sessions.text(page.id), person).toBe("Zabcdef");
      // with room again the same save files what was typed first, then itself
      pages.countKeptBytes(() => 0);
      expect(await save(), person).toMatchObject({ status: 201, body: { version: 3 } });
      expect(pages.content(page.id, 2), person).toBe("Zabcdef");
      expect(pages.content(page.id, 3), person).toBe("<p>");
      expect(sessions.stored(page.id), person).toBe(false);
    }
  });

  it("a solo save never drops a log it cannot read: it is refused until the page's person clears it", async () => {
    for (const person of ["pr_alice", "pr_bo"]) {
      const { dir, pages, sessions, page } = opened();
      pages.setEditors(page.id, ["pr_bo"]);
      const joined = await sessions.join(page.id, { name: "Writer", by: person });
      if (!joined.ok) throw new Error(joined.error);
      await joined.joined.push(insert(joined.joined.state, 0, "Z"));
      // the process stops with "Z" in the log only, and the log is damaged on disk
      const log = join(dir, "published-pages", page.id, "live", "log");
      const damaged = Buffer.concat([readFileSync(log), Buffer.from([0, 0, 0, 0])]);
      writeFileSync(log, damaged);
      const restarted = new PageSessions(join(dir, "published-pages"), { pages });
      pages.bindLive(restarted);
      const save = () => call(pages, restarted, person, "POST", `/api/pages/${page.id}/versions`, { kind: "html", content: "<p>" });
      expect(await save(), person).toMatchObject({ status: 409, body: { code: "live_unreadable" } });
      expect(pages.get(page.id)!.versions, person).toHaveLength(1);
      expect(readFileSync(log).equals(damaged), person).toBe(true);
      // clearing it is the page's person's own act, never an editor's; the save then goes through
      expect((await call(pages, restarted, "pr_bo", "DELETE", `/api/pages/${page.id}/session`)).status, person).toBe(404);
      expect(restarted.stored(page.id), person).toBe(true);
      expect((await call(pages, restarted, "pr_alice", "DELETE", `/api/pages/${page.id}/session`)).status, person).toBe(200);
      expect(await save(), person).toMatchObject({ status: 201, body: { version: 2 } });
      expect(pages.content(page.id, 2), person).toBe("<p>");
    }
  });

  it("the page's person is never stuck behind text that cannot be filed: with their share still full they clear the live document themselves, and the delete runs", async () => {
    const { dir, pages, sessions, page } = opened();
    const joined = await sessions.join(page.id, { name: "Writer", by: "pr_alice" });
    if (!joined.ok) throw new Error(joined.error);
    await joined.joined.push(insert(joined.joined.state, 0, "Z"));
    // four bytes are left in the person's share: "Zabcdef" cannot become a version
    pages.countKeptBytes(() => PAGE_LIMITS.bytesPerOwner - 10);
    const remove = () => call(pages, sessions, "pr_alice", "DELETE", `/api/pages/${page.id}`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      // the answer names the way out and what it costs; "delete some first" alone would send them in a circle
      expect(await remove()).toMatchObject({ status: 409, body: { code: "owner_full", error: expect.stringMatching(/ Its person can clear the live document, which drops that text, then delete the page\.$/) } });
    } finally {
      warn.mockRestore();
    }
    expect(sessions.text(page.id)).toBe("Zabcdef");
    // dropping the typed text is their own choice, made on their own page: no administrator, no room to free first
    expect((await call(pages, sessions, "pr_alice", "DELETE", `/api/pages/${page.id}/session`)).status).toBe(200);
    expect(sessions.stored(page.id)).toBe(false);
    expect((await remove()).status).toBe(200);
    expect(pages.get(page.id)).toBeNull();
    expect(existsSync(join(dir, "published-pages", page.id))).toBe(false);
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
    pages.countKeptBytes(() => PAGE_LIMITS.bytesPerOwner);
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
    // A folder where the log goes: no host writes that, while Windows keeps no
    // permission bits a chmod could take away.
    const log = join(dir, "published-pages", page.id, "live", "log");
    renameSync(log, `${log}.kept`);
    mkdirSync(log);
    try {
      await joined.joined.push(insert(joined.joined.state, 0, "Z"));
      expect(errors).toContain("live_persist");
      expect(sessions.text(page.id)).toBe("abcdef");
    } finally {
      rmdirSync(log);
      renameSync(`${log}.kept`, log);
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
