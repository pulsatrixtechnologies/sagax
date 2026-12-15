// The wiring of a person's Memory to the server: each of today's stores is
// read for the person behind the request and for nobody else.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { json, readBody } from "../harness/http.ts";
import { deleteGroupMemory, saveGroupMemory } from "../memory/group-memory.ts";
import { personMemoryKey } from "../memory/team-memory-scope.ts";
import { recordsForTurnBot, turnIsRecordsOwners } from "../person-memory/turn-records.ts";
import { dispatchRoutes, type RouteHandler } from "../routes/table.ts";
import type { ThreadFile } from "../threads/thread-files.ts";
import { wirePersonMemoryRecords } from "./personMemoryRecords.ts";

const roomsToRemove: string[] = [];
const servers: Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const id of roomsToRemove.splice(0)) deleteGroupMemory(id);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const BASE = "/api/me/memory-records";
const LOCAL = "pr_local";
const session = (who: string): RequestAuth => ({
  kind: "session", via: "bearer", scopes: ["client"],
  session: { id: who, label: who, scopes: ["client"], createdAt: 0, expiresAt: 0, lastUsedAt: 0, principalId: who } as never,
} as RequestAuth);
const OPERATOR: RequestAuth = { kind: "loopback", scopes: ["client", "admin"] };
const principalOf = (auth: RequestAuth) => (auth.kind === "session" ? (auth.session as { principalId?: string }).principalId ?? null : null);

const teamEntry = (id: string, name: string, detail: string) => ({
  id, kind: "person", name, detail, aliases: [], status: "accepted", source: { botId: "b", botName: "B", threadId: "t", at: Date.parse("2026-11-20T12:00:00Z") }, updatedAt: Date.parse("2026-11-20T12:00:00Z"),
});
const file = (id: string, name: string): ThreadFile => ({ id: id.repeat(24), messageId: "m", source: "upload", path: `/x/${name}`, name, at: Date.parse("2026-11-21T12:00:00Z"), size: 1, available: true });

/** A server several people use (`organization`), or one person's own. */
function host(organization: boolean, groupIds: { ada: string; bob: string }, access?: Parameters<typeof wirePersonMemoryRecords>[2]) {
  const dataDir = mkdtempSync(join(tmpdir(), "person-memory-wiring-"));
  dirs.push(dataDir);
  const ROUTES: RouteHandler[] = [];
  const bots = [
    { id: "bot-ada", name: "Nimbus", ownerUserId: "pr_ada", threadId: "t-ada" },
    { id: "bot-bob", name: "Ember", ownerUserId: "pr_bob", threadId: "t-bob" },
    { id: "bot-local", name: "Atlas", ownerUserId: LOCAL, threadId: "t-local" },
    { id: "bot-ada-hidden", name: "Scratch", ownerUserId: "pr_ada", threadId: "t-scratch", hidden: true },
  ];
  const notes: Record<string, Record<string, string>> = {
    "bot-ada": { "MEMORY.md": "- 2026-11-01 · from chat \"Day\" · Ada's own note", "memory/company.md": "- 2026-10-01 · from chat \"Setup\" · Ada's office closes at 5 pm" },
    "bot-bob": { "MEMORY.md": "- 2026-11-01 · from chat \"Day\" · Bob's own note", "memory/company.md": "- 2026-10-01 · from chat \"Setup\" · Bob's office closes at 6 pm" },
    "bot-local": { "MEMORY.md": "- 2026-11-01 · from chat \"Day\" · The operator's own note" },
  };
  const team: Record<string, unknown[]> = {
    [personMemoryKey("pr_ada")]: [teamEntry("e-ada", "Cleo Supplier", "Sells to Ada")],
    [personMemoryKey("pr_bob")]: [teamEntry("e-bob", "Dax Buyer", "Buys from Bob")],
    "": [teamEntry("e-solo", "Eve Partner", "Known on a personal server")],
    Sales: [teamEntry("e-sales", "Finn Lead", "In the Sales section")],
  };
  const aboutMe: Record<string, string> = { pr_ada: "Ada writes this about herself.", pr_bob: "Bob writes this about himself.", [LOCAL]: "The operator writes this." };
  const groups = [
    { id: groupIds.ada, name: "Ada's room", threadId: "t-room-ada", humanIds: ["pr_ada"] },
    { id: groupIds.bob, name: "Bob's room", threadId: "t-room-bob", humanIds: ["pr_bob"] },
  ];
  const files: Record<string, ThreadFile[]> = { "t-ada": [file("a", "ada-quote.pdf")], "t-bob": [file("b", "bob-quote.pdf")], "t-room-ada": [file("c", "ada-room.pdf")], "t-room-bob": [file("d", "bob-room.pdf")], "t-local": [file("e", "operator.pdf")] };
  const bag = {
    ROUTES,
    DATA_DIR: dataDir,
    IDENTITY: { kind: organization ? "perspicax" : "local" },
    WORKSPACE_OWNER: "@workspace",
    cfg: { profile: { name: "Olive Operator" } },
    perspicaxDirectory: null,
    memoryDate: (now: Date = new Date("2026-12-13T12:00:00Z")) => now.toISOString().slice(0, 10),
    localPrincipalId: () => LOCAL,
    sessionPrincipal: principalOf,
    viewerIsOperator: (auth: RequestAuth) => (auth.kind === "loopback" ? auth.trust !== "service" : principalOf(auth) === LOCAL),
    groupReaderId: (auth: RequestAuth) => (auth.kind === "loopback" ? LOCAL : principalOf(auth) ?? undefined),
    groupVisible: (group: { humanIds?: string[] }, viewer: string) => (group.humanIds ?? []).includes(viewer),
    effectiveBotOwner: (bot: { ownerUserId?: string }) => bot.ownerUserId ?? LOCAL,
    personDisplayName: (person: { name?: string } | undefined) => person?.name ?? "",
    principals: { byId: (id: string) => ({ id, name: id === "pr_ada" ? "Ada Example" : "Bob Sample" }) },
    personAboutMe: {
      ofBot: (id: string) => (id === LOCAL ? { person: null } : organization ? { person: id } : null),
      read: (owner: { person: string | null }) => aboutMe[owner.person ?? LOCAL] ?? "",
      learned: () => [],
    },
    teamMemoryPersonScoped: () => organization,
    teamMemoryKeyFor: (_section: string, owner: string) => personMemoryKey(owner),
    teamMemory: { list: (key: string) => team[key] ?? [] },
    memoryOverview: (botId: string) => ({ index: { bytes: (notes[botId]?.["MEMORY.md"] ?? "").length }, topics: notes[botId]?.["memory/company.md"] ? [{ path: "memory/company.md", name: "company.md", bytes: 10, modifiedAt: 5 }] : [], logs: botId === "bot-ada" ? [{ path: "memory/log/2026-11-08.md", name: "2026-11-08.md", bytes: 8, modifiedAt: 7 }] : [] }),
    readMemoryDoc: (botId: string, path: string) => ({ text: notes[botId]?.[path] ?? "" }),
    store: {
      bots, groups, isConfidentialThread: (id: string) => id === "t-scratch", sections: ["Sales"], groupTasks: () => [],
      bot: (id: string) => bots.find((bot) => bot.id === id),
      groupByThread: (threadId: string) => groups.find((group) => group.threadId === threadId),
      // a direct conversation another member opened with Ada's bot
      taskByThread: (botId: string, threadId: string) => (botId === "bot-ada" && threadId === "t-ada-with-bob" ? { ownerPrincipalId: "pr_bob" } : undefined),
    },
  };
  /** Who each thread's running turn speaks for (server/turns/thread-speakers.ts). */
  const speakers = new Map<string, { origin: string; fromBotId?: string; principalId?: string }>();
  Object.assign(bag, { turnSpeakers: speakers });
  const seen: string[] = [];
  wirePersonMemoryRecords(() => bag, async (threadId) => { seen.push(threadId); return files[threadId] ?? []; }, access);
  let current: RequestAuth = OPERATOR;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (!await dispatchRoutes(ROUTES, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: current, json, readBody })) json(res, 404, {});
    } catch (error) { json(res, 500, { error: String(error) }); }
  });
  servers.push(server);
  const listening = new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  const call = async (auth: RequestAuth, method: string, path: string, body?: unknown) => {
    current = auth;
    const response = await fetch(`http://127.0.0.1:${await listening}${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });
    return { status: response.status, body: await response.json() as any };
  };
  return { call, seen, dataDir, speakers };
}

let serial = 0;
function rooms(): { ada: string; bob: string } {
  serial += 1;
  const ids = { ada: `g-ada-${process.pid}-${serial}`, bob: `g-bob-${process.pid}-${serial}` };
  roomsToRemove.push(ids.ada, ids.bob);
  saveGroupMemory(ids.ada, "- 2026-11-05 · from chat \"Room\" · Ada's room meets on Mondays");
  saveGroupMemory(ids.bob, "- 2026-11-05 · from chat \"Room\" · Bob's room meets on Tuesdays");
  return ids;
}

const allText = async (call: ReturnType<typeof host>["call"], auth: RequestAuth) => {
  const list = (await call(auth, "GET", `${BASE}/list`)).body.records as Array<{ id: string }>;
  const texts = await Promise.all(list.map(async (record) => (await call(auth, "GET", `${BASE}/record?id=${encodeURIComponent(record.id)}`)).body.record.text as string));
  return { ids: list.map((record) => record.id).sort(), text: texts.join("\n") };
};

describe("a member of a server several people use", () => {
  it("gets their own stores copied, and nothing of another person's or of the operator's", async () => {
    const { call, seen } = host(true, rooms());
    const ada = session("pr_ada");
    expect((await call(ada, "POST", `${BASE}/migration`, { action: "run" })).body.migration).toMatchObject({ state: "done", matches: true });
    const mine = await allText(call, ada);
    expect(mine.ids).toEqual(["companies/my-organization", "documents/ada-quote-pdf", "documents/ada-room-pdf", "groups/ada-s-room", "people/cleo-supplier", "people/me"]);
    for (const own of ["Ada writes this about herself.", "Sells to Ada", "Ada's office closes at 5 pm", "Ada's room meets on Mondays"]) expect(mine.text).toContain(own);
    for (const other of ["Bob", "operator", "Eve Partner", "Finn Lead", "6 pm", "Tuesdays"]) expect(mine.text).not.toContain(other);
    expect((await call(ada, "GET", `${BASE}/record?id=people/me`)).body.record.title).toBe("Ada Example");
    // only her own conversations were listed for files, as her own Library lists them: her bots' and her room's
    expect([...new Set(seen)].sort()).toEqual(["t-ada", "t-room-ada"]);

    // her bots' own notes are listed where they are: not Bob's, not a hidden bot's
    const notes = (await call(ada, "GET", `${BASE}/list?kind=notes`)).body.notes;
    expect(notes.map((note: { botId: string; path: string }) => [note.botId, note.path])).toEqual([["bot-ada", "MEMORY.md"], ["bot-ada", "memory/company.md"], ["bot-ada", "memory/log/2026-11-08.md"]]);
    expect((await call(ada, "GET", `${BASE}/search?q=note`)).body.notes.map((note: { botId: string }) => note.botId)).toEqual(["bot-ada"]);
    expect((await call(ada, "GET", `${BASE}/search?q=Bob`)).body).toMatchObject({ hits: [], notes: [] });
  });

  it("leaves the operator of that server with their own Memory, in the data folder", async () => {
    const { call } = host(true, rooms());
    await call(session("pr_ada"), "POST", `${BASE}/migration`, { action: "run" });
    await call(OPERATOR, "POST", `${BASE}/migration`, { action: "run" });
    const own = await allText(call, OPERATOR);
    expect(own.ids).toEqual(["documents/operator-pdf", "people/me"]);
    expect(own.text).toContain("The operator writes this.");
    for (const other of ["Ada", "Bob", "Cleo", "Dax"]) expect(own.text).not.toContain(other);
    expect((await call(OPERATOR, "GET", `${BASE}/record?id=people/me`)).body.record.title).toBe("Olive Operator");
  });
});

describe("the records a turn may open", () => {
  it("on a server several people use: the bot's own person's, and nothing in another member's conversation", () => {
    host(true, rooms());
    const own = recordsForTurnBot("bot-ada", "t-ada");
    expect(own?.root).toContain(join("principals", "pr_ada"));
    // a room she is in opens her records too; what shows there is decided fact by fact
    expect(recordsForTurnBot("bot-ada", "t-room-ada")?.root).toBe(own!.root);
    // another member talking to her bot opens neither her records nor anyone's
    expect(recordsForTurnBot("bot-ada", "t-ada-with-bob")).toBeNull();
    expect(recordsForTurnBot("bot-missing", "t-ada")).toBeNull();
  });

  it("a turn another person's bot asked for opens nothing, and the person's own bots still open theirs", () => {
    const { speakers } = host(true, rooms());
    const asked = (speaker: { origin: string; fromBotId?: string; principalId?: string }, threadId = "t-ada") => {
      speakers.set(threadId, speaker);
      return recordsForTurnBot("bot-ada", threadId);
    };
    expect(asked({ origin: "person", principalId: "pr_ada" })).not.toBeNull();
    // a colleague's bot asks hers: it gets nothing of her records through her bot's answer
    expect(asked({ origin: "peer", fromBotId: "bot-bob" })).toBeNull();
    // a bot this server does not know is nobody's own
    expect(asked({ origin: "peer", fromBotId: "bot-gone" })).toBeNull();
    expect(asked({ origin: "peer" })).toBeNull();
    // her own other bot asks for her
    expect(asked({ origin: "peer", fromBotId: "bot-ada-hidden" })).not.toBeNull();
    expect(asked({ origin: "peer", fromBotId: "bot-ada-hidden", principalId: "pr_ada" })).not.toBeNull();
    // her own other bot relays a turn that speaks for another member
    expect(asked({ origin: "peer", fromBotId: "bot-ada-hidden", principalId: "pr_bob" })).toBeNull();
    // in a room, what shows is decided fact by fact, whoever's bot speaks
    expect(asked({ origin: "peer", fromBotId: "bot-bob" }, "t-room-ada")).not.toBeNull();
  });

  it("a room's turn is her own only when she speaks: another member's turn still shows her records as chips", () => {
    const { speakers } = host(true, rooms());
    const owners = (speaker: { origin: string; fromBotId?: string; principalId?: string } | null, threadId = "t-room-ada") => {
      if (speaker) speakers.set(threadId, speaker);
      else speakers.delete(threadId);
      return turnIsRecordsOwners("bot-ada", threadId);
    };
    expect(owners({ origin: "person", principalId: "pr_ada" })).toBe(true);
    expect(owners({ origin: "person", principalId: "pr_bob" })).toBe(false);
    expect(owners({ origin: "peer", fromBotId: "bot-bob" })).toBe(false);
    expect(owners({ origin: "peer", fromBotId: "bot-ada-hidden" })).toBe(true);
    expect(owners(null)).toBe(true);
    // a direct conversation opens her records only on her own turn
    expect(owners({ origin: "person", principalId: "pr_ada" }, "t-ada")).toBe(true);
  });

  it("on a personal server every conversation is its one person's", () => {
    const { dataDir, speakers } = host(false, rooms());
    expect(recordsForTurnBot("bot-local", "t-local")?.root).toBe(join(dataDir, "memory"));
    expect(recordsForTurnBot("bot-ada", "t-ada-with-bob")).not.toBeNull();
    // its bots ask one another for the same person; a bot recorded to someone else is not theirs
    speakers.set("t-local", { origin: "peer", fromBotId: "bot-local", principalId: "someone-signed-in" });
    expect(recordsForTurnBot("bot-local", "t-local")).not.toBeNull();
    speakers.set("t-local", { origin: "peer", fromBotId: "bot-ada" });
    expect(recordsForTurnBot("bot-local", "t-local")).toBeNull();
  });
});

describe("a personal server", () => {
  it("copies every section's entries and every group's memory for its one person", async () => {
    const { call } = host(false, rooms());
    expect((await call(OPERATOR, "POST", `${BASE}/migration`, { action: "run" })).body.migration.matches).toBe(true);
    const own = await allText(call, OPERATOR);
    expect(own.ids).toEqual(expect.arrayContaining(["people/eve-partner", "people/finn-lead", "people/me", "groups/ada-s-room", "groups/bob-s-room"]));
    expect(own.text).toContain("The operator writes this.");
  });
});

// Manual edits now copy the full record, including imported sources, to the saver alone.
it.each([
  ["me", "people/me"], ["group", "groups/ada-s-room"], ["document", "documents/ada-quote-pdf"],
  ["person", "people/cleo-supplier"], ["company", "companies/my-organization"],
  ["project", ""], ["decision", ""], ["promise", ""],
])("mirrors manual %s saves only to the saver's linked personal space", async (kind, importedId) => {
  const mirror = { push: vi.fn(), forget: vi.fn() };
  const issuer = "https://example.test";
  let linked = false;
  const access = { issuer, linked: () => linked, client: { call: vi.fn() }, mirror };
  const { call } = host(true, rooms(), access);
  const ada = session("pr_ada");
  if (ada.kind !== "session") throw new Error("expected a session");
  Object.assign(ada.session, { idp: { sub: "ada", iss: issuer } });
  await call(ada, "POST", BASE + "/migration", { action: "run" });
  const route = BASE + "/record";
  const initial = importedId
    ? await call(ada, "GET", route + "?id=" + importedId)
    : await call(ada, "POST", route, { kind, title: "Example" });
  const { id, text, hash } = initial.body.record;
  const edit = async (previous: string, expectedHash: string) => {
    const result = await call(ada, "PUT", route, {
      id, text: previous.replace("## Facts", "Edited\n\n## Facts"), expectedHash,
    });
    expect(result.status).toBe(200);
    return result.body.record;
  };
  const local = await edit(text, hash);
  expect(mirror.push).not.toHaveBeenCalled();
  expect(mirror.forget).not.toHaveBeenCalled();
  expect(access.client.call).not.toHaveBeenCalled();

  linked = true;
  const saved = await edit(local.text, local.hash);
  const corrected = await edit(saved.text, saved.hash);
  const key = "record:" + id;
  expect(mirror.push.mock.calls).toEqual([saved, corrected].map((record) => [
    "pr_ada", key, {
      scope: "me", topic: "sagax-records", title: record.title, body: record.text,
      tags: expect.arrayContaining(["source:sagax", "kind:" + kind]),
    },
  ]));
  expect((await call(ada, "DELETE", route + "?id=" + id)).status).toBe(200);
  expect(mirror.forget.mock.calls).toEqual([["pr_ada", key]]);
});

it("imports the signed-in local operator's own console notes only with a matching session", async () => {
  const issuer = "https://example.test";
  const client = { call: vi.fn(async (_id: string, _method: string, path: string) => ({
    ok: true as const, status: 200, body: path.endsWith("/tree") ? { tiers: [] } : { collections: [] },
  })) };
  const mirror = { push: vi.fn(), forget: vi.fn() };
  const { call } = host(true, rooms(), { issuer, linked: () => true, client, mirror });
  await call(OPERATOR, "POST", BASE + "/migration", { action: "run" });
  expect(client.call).not.toHaveBeenCalled();
  const auth = session(LOCAL);
  if (auth.kind !== "session") throw new Error("expected a session");
  Object.assign(auth.session, { idp: { sub: "local", iss: issuer } });
  await call(auth, "POST", BASE + "/migration", { action: "run" });
  expect(mirror.push).not.toHaveBeenCalled();
  expect(client.call).toHaveBeenCalledWith(LOCAL, "GET", "/api/v1/memory/read/tree");
});
