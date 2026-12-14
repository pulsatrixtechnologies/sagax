import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { requiredScope, type RequestAuth } from "../auth/request-auth.ts";
import { policyFor } from "../tools/tool-policy.ts";
import { json, readBody } from "../harness/http.ts";
import { aboutMeItems, libraryItems, personEntryItems } from "../person-memory/legacy-items.ts";
import { createPersonMemoryHub, memoryOwnerOf, memoryRoot, type BotNoteFile, type MemoryOwner } from "../person-memory/memory-hub.ts";
import { createPersonMemoryRoutes } from "./person-memory.ts";
import { dispatchRoutes } from "./table.ts";

const servers: Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const BASE = "/api/me/memory-records";
const LOCAL = "pr_local";
const session = (who: string | undefined, scopes: string[] = ["client"]): RequestAuth => ({
  kind: "session", via: "bearer", scopes,
  session: { id: who ?? "device", label: who ?? "device", scopes, createdAt: 0, expiresAt: 0, lastUsedAt: 0, ...(who ? { principalId: who } : {}) } as never,
} as RequestAuth);
const ADA = session("pr_ada");
const BOB = session("pr_bob");
/** An organization administrator: admin scope, a person of their own. */
const ADMIN = session("pr_admin", ["client", "admin"]);
const OPERATOR: RequestAuth = { kind: "loopback", scopes: ["client", "admin"] };
/** A bot's shell on the server: loopback, with no person behind it. */
const BOT_SHELL: RequestAuth = { kind: "loopback", scopes: ["client"], trust: "service" };
/** A device paired on an organization server with no person behind it. */
const NOBODY = session(undefined);

/** What today's stores hold, per person. Bob has nothing at all. */
const ABOUT: Record<string, string> = { pr_ada: "I manage purchasing.\n- 2026-11-02 · learned by Nimbus · Is vegetarian" };
const NOTES: Record<string, BotNoteFile[]> = {
  pr_ada: [{ botId: "bot-ada", botName: "Nimbus", path: "MEMORY.md", title: "Nimbus", bytes: 40, updatedAt: 1 }],
  pr_admin: [{ botId: "bot-admin", botName: "Ember", path: "MEMORY.md", title: "Ember", bytes: 12, updatedAt: 1 }],
};
const NOTE_TEXT: Record<string, string> = { "bot-ada": "- 2026-11-01 · from chat \"Day\" · Ada negotiates the walnut order", "bot-admin": "- 2026-11-01 · from chat \"Day\" · Budget review" };

function serve(options?: { noteRoot?: string; onChanged?: (paths: string[]) => void }): { dataDir: string; call(auth: RequestAuth, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> } {
  const dataDir = mkdtempSync(join(tmpdir(), "person-memory-routes-"));
  dirs.push(dataDir);
  const person = (owner: MemoryOwner) => owner.person ?? LOCAL;
  const hub = createPersonMemoryHub({
    dataDir,
    // the server's own rule, on an organization server: the operator is the local person, a
    // session with no person behind it is nobody (server/people/viewer-identity.ts)
    ownerOf: (auth) => memoryOwnerOf(auth, {
      operator: (caller) => (caller.kind === "loopback" ? caller.trust !== "service" : (caller.session as { principalId?: string }).principalId === LOCAL),
      principal: (caller) => (caller.kind === "session" ? (caller.session as { principalId?: string }).principalId : null),
    }),
    sealScope: (owner) => ({ owner: person(owner) }),
    notes: (owner) => NOTES[person(owner)] ?? [],
    noteText: (owner, botId) => ((NOTES[person(owner)] ?? []).some((note) => note.botId === botId) ? NOTE_TEXT[botId] ?? "" : ""),
    ...(options?.noteRoot ? { noteFile: (_owner: MemoryOwner, botId: string, path: string) => join(options.noteRoot!, botId, path) } : {}),
    ...(options?.onChanged ? { changed: (_memory: unknown, _auth: RequestAuth, paths: string[]) => options.onChanged!(paths) } : {}),
    otherSources: () => [],
    legacy: (owner) => ({
      "about-me": () => aboutMeItems({ title: person(owner) === "pr_ada" ? "Ada Example" : "Me", text: ABOUT[person(owner)] ?? "", learned: [], today: "2026-12-13" }),
      "person-entries": () => personEntryItems({
        entries: person(owner) === "pr_ada"
          ? [{ id: "e-1", kind: "person", name: "Cleo Supplier", detail: "Sells the walnut boards", aliases: [], status: "accepted", source: { botId: "bot-ada", threadId: "t-1", at: Date.parse("2026-11-20T12:00:00Z") }, updatedAt: Date.parse("2026-11-20T12:00:00Z") }]
          : [],
        dayOf: (ms) => new Date(ms).toISOString().slice(0, 10),
        today: "2026-12-13",
      }),
      library: () => libraryItems({
        files: person(owner) === "pr_ada" ? [{ threadId: "t-1", id: "a".repeat(24), name: "walnut-quote.pdf", at: Date.parse("2026-11-21T12:00:00Z"), holder: "Nimbus" }] : [],
        dayOf: (ms) => new Date(ms).toISOString().slice(0, 10),
        today: "2026-12-13",
      }),
    }),
  });
  const routes = [createPersonMemoryRoutes(hub)];
  let current: RequestAuth = OPERATOR;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (!await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: current, json, readBody })) json(res, 404, { from: "inline" });
    } catch (error) { json(res, 500, { error: String(error) }); }
  });
  servers.push(server);
  const listening = new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  return {
    dataDir,
    async call(auth, method, path, body) {
      current = auth;
      const response = await fetch(`http://127.0.0.1:${await listening}${path}`, {
        method,
        ...(body !== undefined ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}),
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

const count = (body: any, kind: string) => body.kinds.find((entry: { kind: string }) => entry.kind === kind)?.count;

describe("a person's own Memory", () => {
  it("is classed as the person's own: every route opens to a member's session, with or without an organization", () => {
    const routes: Array<[string, string]> = [
      ["GET", BASE], ["GET", `${BASE}/list`], ["GET", `${BASE}/record`], ["POST", `${BASE}/record`], ["PUT", `${BASE}/record`], ["DELETE", `${BASE}/record`],
      ["GET", `${BASE}/search`], ["GET", `${BASE}/sources`], ["GET", `${BASE}/changes`], ["POST", `${BASE}/record-fact`], ["POST", `${BASE}/undo`], ["GET", `${BASE}/migration`], ["POST", `${BASE}/migration`],
    ];
    for (const [method, path] of routes) {
      expect(requiredScope(method, path, { orgDirectory: true, orgPairing: true }), `${method} ${path}`).toBe("client");
      expect(policyFor(method, path)).toMatchObject({ matched: true, tier: method === "GET" ? "read" : "write", defaultEnabled: true });
      expect(requiredScope(method, path, {}), `${method} ${path}`).toBe("client");
    }
    expect(requiredScope("GET", `${BASE}/people/pr_ada`, {})).toBe("admin");
  });

  it("answers an empty Memory with every kind at zero and nothing to list", async () => {
    const { call, dataDir } = serve();
    const overview = await call(BOB, "GET", BASE);
    expect(overview.status).toBe(200);
    expect(overview.body.kinds.map((entry: { kind: string }) => entry.kind)).toEqual(["person", "company", "project", "decision", "promise", "document", "group", "notes"]);
    expect(overview.body.kinds.every((entry: { count: number }) => entry.count === 0)).toBe(true);
    expect(overview.body).toMatchObject({ total: 0, me: null });
    // nothing to copy: the copy ends at once and its counts match
    expect((await call(BOB, "POST", `${BASE}/migration`, { action: "run" })).body.migration).toMatchObject({ state: "done", read: 0, landed: 0, matches: true });
    expect((await call(BOB, "GET", `${BASE}/list`)).body).toEqual({ kind: null, records: [], notes: [] });
    expect((await call(BOB, "GET", `${BASE}/list?kind=notes`)).body.notes).toEqual([]);
    expect((await call(BOB, "GET", `${BASE}/search?q=walnut`)).body).toEqual({ query: "walnut", hits: [], notes: [] });
    expect((await call(BOB, "GET", `${BASE}/sources`)).body.sources).toEqual([]);
    expect((await call(BOB, "GET", `${BASE}/changes`)).body).toEqual({ changes: [], undoable: null });
    expect((await call(BOB, "GET", `${BASE}/record?id=people/me`)).status).toBe(404);
    expect((await call(BOB, "POST", `${BASE}/undo`, {})).status).toBe(404);
    expect((await call(BOB, "GET", `${BASE}/list?kind=secrets`)).status).toBe(400);
    expect(existsSync(join(dataDir, "principals", "pr_bob", "memory", "people"))).toBe(false);
  });

  it("fills by itself the first time it is opened, and answers a full Memory by kind, by record and by words", async () => {
    const { call } = serve();
    // opening the Memory starts the copy and does not wait for it
    expect((await call(ADA, "GET", BASE)).status).toBe(200);
    let overview = await call(ADA, "GET", BASE);
    for (let i = 0; i < 100 && overview.body.migration.state !== "done"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      overview = await call(ADA, "GET", BASE);
    }
    expect(overview.body.migration).toMatchObject({ state: "done", read: 4, landed: 4, waiting: 0, matches: true });
    expect(count(overview.body, "person")).toBe(1);
    expect(count(overview.body, "document")).toBe(1);
    expect(count(overview.body, "notes")).toBe(1);
    expect(overview.body.total).toBe(3);
    expect(overview.body.me).toMatchObject({ id: "people/me", kind: "me", title: "Ada Example", factCount: 2 });

    const people = await call(ADA, "GET", `${BASE}/list?kind=person`);
    expect(people.body.records).toEqual([expect.objectContaining({ id: "people/cleo-supplier", kind: "person", title: "Cleo Supplier", factCount: 1, latest: "2026-11-20", edited: false })]);
    expect(people.body.records[0]).not.toHaveProperty("text");
    expect((await call(ADA, "GET", `${BASE}/list?kind=notes`)).body.notes).toEqual(NOTES.pr_ada);

    const record = (await call(ADA, "GET", `${BASE}/record?id=${encodeURIComponent("people/cleo-supplier")}`)).body.record;
    expect(record.facts).toEqual([{
      mark: expect.stringMatching(/^[0-9a-f]{4}$/), date: "2026-11-20", source: "conversation", text: "Sells the walnut boards", until: null, struck: false, replacedBy: null,
      sources: [{ source: "sagax-chat", item: "thread:t-1", read: "2026-11-20", sure: 0.6, quote: null }],
    }]);
    expect(record.hash).toMatch(/^[0-9a-f]{64}$/);

    const found = await call(ADA, "GET", `${BASE}/search?q=${encodeURIComponent("WALNUT")}`);
    expect(found.body.hits.map((hit: { id: string; where: string }) => [hit.id, hit.where])).toEqual([["documents/walnut-quote-pdf", "title"], ["people/cleo-supplier", "fact"]]);
    expect(found.body.notes).toEqual([expect.objectContaining({ botId: "bot-ada", path: "MEMORY.md", line: expect.stringContaining("walnut order") })]);

    const sources = (await call(ADA, "GET", `${BASE}/sources`)).body.sources;
    expect(sources.map((source: { id: string; facts: number }) => [source.id, source.facts])).toEqual([["about-me", 2], ["sagax-chat", 1], ["sagax-library", 1], ["sagax-notes", 0]]);
  });

  it("saves, refuses a stale save, lists the change and takes it back", async () => {
    const { call } = serve();
    const created = await call(ADA, "POST", `${BASE}/record`, { kind: "project", title: "Order portal" });
    expect(created.status).toBe(201);
    expect(created.body.record).toMatchObject({ id: "projects/order-portal", kind: "project", title: "Order portal", edited: true, factCount: 0, facts: [] });
    const { text, hash } = created.body.record;

    const saved = await call(ADA, "PUT", `${BASE}/record`, { id: "projects/order-portal", text: text.replace("## Facts", "## Facts\n- 2026-12-13 · from you · Goes live in March"), expectedHash: hash });
    expect(saved.status).toBe(200);
    expect(saved.body.record.facts[0].sources).toEqual([expect.objectContaining({ source: "you", sure: 1 })]);
    expect(saved.body.record.facts).toEqual([expect.objectContaining({ date: "2026-12-13", source: "you", text: "Goes live in March" })]);

    // a second window still holds the first version
    const stale = await call(ADA, "PUT", `${BASE}/record`, { id: "projects/order-portal", text, expectedHash: hash });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "conflict", currentHash: saved.body.record.hash });

    const changes = (await call(ADA, "GET", `${BASE}/changes`)).body;
    expect(changes.changes.map((change: { actor: string; files: unknown[] }) => [change.actor, change.files])).toEqual([
      ["person", [{ path: "projects/order-portal", kind: "edited" }]],
      ["person", [{ path: "projects/order-portal", kind: "created" }]],
    ]);
    expect(changes.undoable).toBe(changes.changes[0].id);
    // the earlier text a row keeps for an undo never rides in the list
    expect(JSON.stringify(changes)).not.toContain("\"before\"");

    expect((await call(ADA, "POST", `${BASE}/undo`, {})).body).toMatchObject({ ok: true, undone: changes.changes[0].id });
    expect((await call(ADA, "GET", `${BASE}/record?id=projects/order-portal`)).body.record.facts).toEqual([]);
    expect((await call(ADA, "DELETE", `${BASE}/record?id=projects/order-portal`)).body.ok).toBe(true);
    expect((await call(ADA, "GET", `${BASE}/record?id=projects/order-portal`)).status).toBe(404);
    expect((await call(ADA, "PATCH", `${BASE}/record`)).status).toBe(405);
  });

  it("corrects one fact once, strikes the bot note in the same row, and does not mirror the note", async () => {
    const noteRoot = mkdtempSync(join(tmpdir(), "record-fact-notes-"));
    dirs.push(noteRoot);
    mkdirSync(join(noteRoot, "bot-ada"), { recursive: true });
    const fact = "Approves purchases up to 5,000 $";
    const next = "Approves purchases up to 2,000 $";
    const notePath = join(noteRoot, "bot-ada", "MEMORY.md");
    const noteText = `- 2026-12-01 · from email · ${fact} · ^b2c3\n`;
    writeFileSync(notePath, noteText, { mode: 0o600 });
    const seen: string[][] = [];
    const { call } = serve({ noteRoot, onChanged: (paths) => { seen.push(paths); } });
    const created = await call(ADA, "POST", `${BASE}/record`, { kind: "company", title: "Example Furniture" });
    expect(created.status).toBe(201);
    const saved = await call(ADA, "PUT", `${BASE}/record`, {
      id: "companies/example-furniture",
      text: created.body.record.text.replace("## Facts", `## Facts\n- 2026-12-01 · from email · ${fact}`),
      expectedHash: created.body.record.hash,
    });
    expect(saved.status).toBe(200);
    const mark = saved.body.record.facts[0].mark as string;
    expect((await call(ADA, "POST", `${BASE}/record-fact`, { id: "companies/example-furniture", mark })).status).toBe(400);
    seen.length = 0;
    const corrected = await call(ADA, "POST", `${BASE}/record-fact`, { id: "companies/example-furniture", mark, text: next });
    expect(corrected.status).toBe(200);
    expect(corrected.body.changed).toBe(true);
    expect(corrected.body.change.files).toEqual([
      { path: "companies/example-furniture", kind: "edited" },
      { path: "bot:bot-ada|MEMORY.md", kind: "edited" },
    ]);
    expect(corrected.body.change.label).toBe("Corrected one fact");
    expect(corrected.body.change.summary).toEqual({ from: fact, to: next });
    expect(JSON.stringify(corrected.body.change)).not.toContain("\"before\"");
    expect(seen).toEqual([["companies/example-furniture"]]);
    expect(corrected.body.record.facts.filter((row: { struck: boolean }) => !row.struck).map((row: { text: string }) => row.text)).toEqual([next]);
    expect(readFileSync(notePath, "utf8")).toContain(`~~${fact}~~`);
    expect(readFileSync(notePath, "utf8")).toContain(`from you · ${next}`);
    const same = await call(ADA, "POST", `${BASE}/record-fact`, { id: "companies/example-furniture", previous: next, text: next });
    expect(same.status).toBe(200);
    expect(same.body.changed).toBe(false);
    const undone = await call(ADA, "POST", `${BASE}/undo`, { id: corrected.body.change.id });
    expect(undone.body.ok).toBe(true);
    expect(readFileSync(notePath, "utf8")).toBe(noteText);
    expect((await call(BOB, "POST", `${BASE}/record-fact`, { id: "companies/example-furniture", mark, text: "Something else entirely" })).status).toBe(404);
  });

  it("undoes the copy of the earlier memory, and runs it again when asked", async () => {
    const { call } = serve();
    await call(ADA, "POST", `${BASE}/migration`, { action: "run" });
    expect((await call(ADA, "GET", BASE)).body.total).toBe(3);
    const undone = await call(ADA, "POST", `${BASE}/migration`, { action: "undo" });
    expect(undone.body).toMatchObject({ ok: true, removed: 4, kept: 0, migration: { state: "undone" } });
    // opening the Memory again does not start the copy behind the person's back
    expect((await call(ADA, "GET", BASE)).body).toMatchObject({ total: 0, me: null, migration: { state: "undone" } });
    expect((await call(ADA, "POST", `${BASE}/migration`, { action: "run" })).body.migration).toMatchObject({ state: "done", landed: 4, matches: true });
  });
});

describe("one person's Memory is never another's", () => {
  it("answers each person from their own folder only: another member, an administrator and the operator see none of it", async () => {
    const { call, dataDir } = serve();
    await call(ADA, "POST", `${BASE}/migration`, { action: "run" });
    const secret = await call(ADA, "POST", `${BASE}/record`, { kind: "person", title: "Private Contact", text: "A walnut secret only Ada knows.\n" });
    expect(secret.status).toBe(201);
    expect(readdirSync(join(dataDir, "principals")).sort()).toEqual(["pr_ada"]);

    for (const other of [BOB, ADMIN, OPERATOR]) {
      const overview = await call(other, "GET", BASE);
      expect(overview.body.total, JSON.stringify(other.scopes)).toBe(0);
      expect(overview.body.me).toBeNull();
      expect((await call(other, "GET", `${BASE}/list`)).body.records).toEqual([]);
      expect((await call(other, "GET", `${BASE}/search?q=walnut`)).body.hits).toEqual([]);
      expect((await call(other, "GET", `${BASE}/sources`)).body.sources.filter((source: { facts: number }) => source.facts > 0)).toEqual([]);
      expect((await call(other, "GET", `${BASE}/changes`)).body.changes).toEqual([]);
      // Ada's ids name nothing in their folder, and naming her changes nothing
      for (const id of ["people/private-contact", "people/me", "people/cleo-supplier"]) {
        expect((await call(other, "GET", `${BASE}/record?id=${encodeURIComponent(id)}`)).status).toBe(404);
        expect((await call(other, "GET", `${BASE}/record?id=${encodeURIComponent(id)}&person=pr_ada&principalId=pr_ada`)).status).toBe(404);
      }
      // no id reaches across folders
      for (const id of ["../pr_ada/memory/people/private-contact", "people/../../pr_ada/memory/people/me", "principals/pr_ada/memory/people/me", `${join(dataDir, "principals", "pr_ada", "memory", "people")}/me`]) {
        expect((await call(other, "GET", `${BASE}/record?id=${encodeURIComponent(id)}`)).status).toBe(404);
        expect((await call(other, "PUT", `${BASE}/record`, { id, text: "taken over" })).status).toBe(400);
        expect((await call(other, "DELETE", `${BASE}/record?id=${encodeURIComponent(id)}`)).status).toBe(404);
      }
      // an undo reaches the caller's own journal: there is nothing of Ada's to take back
      expect((await call(other, "POST", `${BASE}/undo`, {})).status).toBe(404);
      expect((await call(other, "POST", `${BASE}/undo`, { id: secret.body.change.id })).status).toBe(404);
    }

    // another person's bot: its notes are never listed nor searched for someone else
    expect((await call(ADMIN, "GET", `${BASE}/list?kind=notes`)).body.notes.map((note: BotNoteFile) => note.botId)).toEqual(["bot-admin"]);
    expect((await call(ADMIN, "GET", `${BASE}/search?q=walnut`)).body.notes).toEqual([]);
    expect((await call(BOB, "GET", `${BASE}/search?q=walnut`)).body.notes).toEqual([]);

    // a record Bob writes under the same name is his own file; Ada's is untouched
    const bobs = await call(BOB, "POST", `${BASE}/record`, { kind: "person", title: "Private Contact" });
    expect(bobs.body.record.id).toBe("people/private-contact");
    expect(bobs.body.record.text).not.toContain("walnut");
    await call(BOB, "POST", `${BASE}/migration`, { action: "undo" });
    await call(ADMIN, "POST", `${BASE}/migration`, { action: "undo" });
    const adas = (await call(ADA, "GET", `${BASE}/record?id=people/private-contact`)).body.record;
    expect(adas.notes).toBe("A walnut secret only Ada knows.");
    expect((await call(ADA, "GET", BASE)).body.total).toBe(4);
    // the operator's own Memory is the data folder's, a member's is in their private space
    expect(existsSync(join(dataDir, "principals", "pr_ada", "memory", "people", "private-contact.md"))).toBe(true);
    expect(existsSync(join(dataDir, "principals", "pr_bob", "memory", "people", "private-contact.md"))).toBe(true);
    expect(existsSync(join(dataDir, "memory", "people", "private-contact.md"))).toBe(false);
  });

  it("answers nobody when no person is behind the request: a bot's shell, a device with no person", async () => {
    const { call, dataDir } = serve();
    await call(ADA, "POST", `${BASE}/migration`, { action: "run" });
    for (const caller of [BOT_SHELL, NOBODY]) {
      for (const [method, path, body] of [
        ["GET", BASE], ["GET", `${BASE}/list`], ["GET", `${BASE}/record?id=people/me`], ["GET", `${BASE}/search?q=walnut`], ["GET", `${BASE}/sources`], ["GET", `${BASE}/changes`], ["GET", `${BASE}/migration`],
        ["POST", `${BASE}/record`, { kind: "person", title: "X" }], ["PUT", `${BASE}/record`, { id: "people/me", text: "x" }], ["DELETE", `${BASE}/record?id=people/me`],
        ["POST", `${BASE}/undo`, {}], ["POST", `${BASE}/migration`, { action: "undo" }],
      ] as Array<[string, string, unknown?]>) {
        const answer = await call(caller, method, path, body);
        expect(answer.status, `${method} ${path}`).toBe(403);
        expect(JSON.stringify(answer.body)).not.toContain("walnut");
      }
    }
    expect(existsSync(join(dataDir, "memory"))).toBe(false);
    expect((await call(ADA, "GET", BASE)).body.total).toBe(3);
  });

  it("names a person's folder from who signed in, never from what was asked", () => {
    const viewer = {
      operator: (auth: RequestAuth) => (auth.kind === "loopback" ? auth.trust !== "service" : (auth.session as { principalId?: string }).principalId === LOCAL),
      principal: (auth: RequestAuth) => (auth.kind === "session" ? (auth.session as { principalId?: string }).principalId : null),
    };
    expect(memoryOwnerOf(OPERATOR, viewer)).toEqual({ person: null });
    expect(memoryOwnerOf(session(LOCAL), viewer)).toEqual({ person: null });
    expect(memoryOwnerOf(ADA, viewer)).toEqual({ person: "pr_ada" });
    expect(memoryOwnerOf(session("PR_Ada "), viewer)).toEqual({ person: "pr_ada" });
    expect(memoryOwnerOf(ADMIN, viewer)).toEqual({ person: "pr_admin" });
    expect(memoryOwnerOf(BOT_SHELL, viewer)).toBeNull();
    expect(memoryOwnerOf({ kind: "loopback", scopes: ["client"], relay: "worker" }, viewer)).toBeNull();
    expect(memoryOwnerOf(NOBODY, viewer)).toBeNull();
    expect(memoryOwnerOf(session("../pr_ada"), viewer)).toBeNull();
    expect(memoryRoot("/data", { person: null })).toBe(join("/data", "memory"));
    expect(memoryRoot("/data", { person: "pr_ada" })).toBe(join("/data", "principals", "pr_ada", "memory"));
    for (const bad of ["../pr_ada", "pr_ada/..", "", ".", "a/b"]) expect(memoryRoot("/data", { person: bad })).toBeNull();
  });
});

it("counts all seven record kinds separately from the person's own record and working notes", async () => {
  const { call } = serve();
  await call(ADA, "POST", BASE + "/migration", { action: "run" });
  for (const kind of ["company", "project", "decision", "promise", "group"]) {
    const created = await call(ADA, "POST", BASE + "/record", { kind, title: "Review" });
    expect(created.status).toBe(201);
    if (kind === "promise" || kind === "decision") expect(created.body.record.id).toMatch(/s\/\d{4}-\d{2}-\d{2}-review$/);
  }
  const { body } = await call(ADA, "GET", BASE);
  expect(body.total).toBe(8);
  expect(body.kinds.map((tile: { count: number }) => tile.count)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  expect(body.me.id).toBe("people/me");
});
