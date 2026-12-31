// Account deletion through the real organization server: a member has
// something in every place the server keeps data per person, their account is
// deleted at the provider, and nothing of it is left. A second member has the
// same things and keeps every one of them. On a one-person server there is no
// account: nothing is deleted. A third server holds what an administrator who
// leaves had given to objects that are not theirs: those keep it. A fourth has
// a member delete their own account from the app, and deletions that fail part
// of the way: the next try finishes them. A page they published goes with
// their account, with what its readers gave it; a page of someone else stays.
//
// The places are server/testing/person-data-seed.ts, one per entry of the
// inventory (server/people/account-erasure.guard.test.ts holds them together).
import { createHash } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { compactMemoryDir } from "../context/compact-prompt.ts";
import { ERASURE_STOPS_FILE } from "./account-erasure-stops.ts";
import { PublishedPages } from "../pages/published-pages.ts";
import { PERSON_SEEDS, type Probe, type SeedContext } from "../testing/person-data-seed.ts";
import { freePortBlock } from "../testing/ports.ts";
import { savedRoster } from "../testing/saved-roster.ts";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ALICE: FakeOidcUser = { sub: "01J9ERASEALICE00000000000A", name: "Alice", preferred_username: "alice", role: "admin", teams: [] };
const BOB: FakeOidcUser = { sub: "01J9ERASEBOB0000000000000B", name: "Bobbin", preferred_username: "bobbin", role: "employee", teams: [] };
const CAROL: FakeOidcUser = { sub: "01J9ERASECAROL00000000000C", name: "Carol", preferred_username: "carol", role: "employee", teams: [] };
const DANA: FakeOidcUser = { sub: "01J9ERASEDANA000000000000D", name: "Dana", preferred_username: "dana", role: "employee", teams: [] };

/** What keeps a deleted person's id on purpose (KEPT_PLACES). */
const KEPT_FILES = [
  /^principals\.json$/, // the emptied record
  /^usage\/[^/]+\.jsonl$/, // billing
  /^decisions/, /^admin-activity/, /audit/, /^problems\//, // audit trails
  /^moderation\.json$/, /^tool-grants\.json$/,
  /^bots\.json$/, /^groups\.json$/, // shared history and others' records
  /^config\.json$/, /^\.backups\//, /^idp-/, /^user-sandbox-deletions\.json$/,
  /^server-log\//, /^logs\//,
  /^section-channels\.json$/, // shared access records
];

/** Not written a second time: what is kept under the ids of bots and
 * conversations, which an erased account no longer has, and the artifacts
 * file of an earlier release, which a start moves over the copy it set aside. */
const NOT_SEEDED_AGAIN = ["bot-leftovers", "turn-files", "artifacts"];

interface Server {
  port: number;
  base: string;
  home: string;
  child?: ChildProcess;
  log: string;
}

let idp: FakeOidcProvider;
const servers: Server[] = [];

type Auth = { cookie?: string };
async function api(server: Server, method: string, path: string, auth?: Auth, body?: unknown): Promise<{ status: number; body: any; text: string }> {
  const res = await fetch(`${server.base}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(auth?.cookie ? { cookie: auth.cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = {};
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: parsed, text };
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function makeServer(mode = "happy"): Promise<Server> {
  const home = mkdtempSync(join(tmpdir(), "omb-account-erasure-"));
  mkdirSync(join(home, ".sagax"), { recursive: true });
  mkdirSync(join(home, "link"), { recursive: true, mode: 0o700 });
  chmodSync(FAKE_CLAUDE, 0o755);
  writeFileSync(join(home, ".sagax", "config.json"), JSON.stringify({
    instances: {
      claude: {
        driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true, fullAuto: true },
        // the turn an email wakes (it runs with no shell, which takes a recent engine) asks to write in the bot's memory
        environment: { FAKE_CLAUDE_MODE: mode, FAKE_CLAUDE_VERSION: "2.1.290", FAKE_CLAUDE_MCP_CALLS: JSON.stringify([{ server: "agents", tool: "memory_log", when: "Read the mail of", arguments: { text: "The supplier moved to the blue door." } }]) },
      },
    },
  }));
  const port = await freePortBlock([0, 1, 2]);
  return { port, base: `http://127.0.0.1:${port}`, home, log: "" };
}

async function start(server: Server, organization: boolean, extra: Record<string, string> = {}): Promise<void> {
  const { home, port, base } = server;
  const child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
    cwd: join(SERVER_DIR, ".."),
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      HOME: home, USERPROFILE: home, SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1),
      ...(organization ? {
        SAGAX_IDENTITY: "perspicax",
        SAGAX_PERSPICAX_ISSUER: idp.issuer,
        SAGAX_PUBLIC_URL: base,
        SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"),
        SAGAX_PERSPICAX_DIRECTORY_SECONDS: "5",
        SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000",
        SAGAX_ORG_NAME: "Example",
      } : {}),
      SAGAX_DISABLE_LIVE_MODEL_LISTS: "1",
      ...extra,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.child = child;
  child.stdout!.on("data", (chunk) => (server.log += chunk));
  child.stderr!.on("data", (chunk) => (server.log += chunk));
  // a loaded machine starts a server slowly: the wait ends as soon as it answers
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server never came up:\n${server.log.slice(-3000)}`);
    await sleep(150);
  }
}

async function stop(server: Server): Promise<void> {
  if (!server.child) return;
  server.child.kill("SIGTERM");
  await waitForExit(server.child);
  server.child = undefined;
}

async function signIn(server: Server, user: FakeOidcUser): Promise<Auth> {
  idp.user = { ...user };
  const start = await fetch(`${server.base}/auth/oidc/start`, { redirect: "manual" });
  const binding = start.headers.getSetCookie().find((cookie) => cookie.includes("_oidc="))!.split(";")[0]!;
  const authorize = await fetch(start.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
  const session = callback.headers.getSetCookie().find((cookie) => cookie.startsWith("omb_session_") && !cookie.includes("_oidc="));
  expect(callback.headers.get("location"), server.log.slice(-2000)).toBe("/");
  return { cookie: session!.split(";")[0]! };
}

function filesUnder(dir: string, root = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path, root);
    return entry.isFile() ? [relative(root, path).split(sep).join("/")] : [];
  });
}

/** The rows of a database that name them. Its raw bytes also hold pages
 * SQLite has freed and not yet reused, which are no row any more. */
function rowsNaming(path: string, needles: readonly string[]): string[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'").all() as Array<{ name: string }>;
    // whole numbers as they are stored: one past what a number holds must not stop the read
    const all = (name: string) => { const rows = database.prepare(`SELECT * FROM "${name}"`); rows.setReadBigInts(true); return rows.all() as Array<Record<string, unknown>>; };
    return tables.flatMap(({ name }) => all(name)
      .map((row) => Object.values(row).map((value) => (value instanceof Uint8Array ? Buffer.from(value).toString("utf8") : String(value))).join(" | "))
      .filter((row) => needles.some((needle) => row.includes(needle)))
      .map((row) => `${name}: ${row.slice(0, 300)}`));
  } finally {
    database.close();
  }
}

/** Rows of the message database, by a query. */
function messageRows(dataDir: string, sql: string, ...values: string[]): unknown[] {
  const database = new DatabaseSync(join(dataDir, "messages.db"), { readOnly: true });
  try { return database.prepare(sql).all(...values); } finally { database.close(); }
}

/** Every file that still names them, by path, content or row, outside the kept ones. */
function stillNaming(dataDir: string, needles: readonly string[]): string[] {
  return filesUnder(dataDir).sort().flatMap((name) => {
    if (KEPT_FILES.some((kept) => kept.test(name)) || /\.db-(?:wal|shm)$/.test(name)) return [];
    if (needles.some((needle) => name.includes(needle))) return [name];
    const path = join(dataDir, name);
    if (name.endsWith(".db")) return rowsNaming(path, needles).map((row) => `${name} ${row}`);
    if (statSync(path).size > 2_000_000) return [];
    const text = readFileSync(path, "utf8");
    return needles.some((needle) => text.includes(needle)) ? [name] : [];
  });
}

/** The provider says the account is gone: what the server answers. */
async function purgeAnswer(server: Server, user: FakeOidcUser): Promise<{ status: number; text: string }> {
  const LOGOUT = "http://schemas.openid.net/event/backchannel-logout";
  const PURGED = "https://schemas.openid.net/secevent/risc/event-type/account-purged";
  const token = idp.logoutToken({ sub: user.sub, claims: (claims) => ({ ...claims, events: { [LOGOUT]: {}, [PURGED]: { subject: { format: "iss_sub", iss: idp.issuer, sub: user.sub } } } }) });
  const purged = await fetch(`${server.base}/api/auth/oidc/backchannel-logout`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `logout_token=${encodeURIComponent(token)}` });
  return { status: purged.status, text: await purged.text() };
}
async function purge(server: Server, user: FakeOidcUser): Promise<void> {
  const purged = await purgeAnswer(server, user);
  expect(purged.status, `${purged.text}\n${server.log.slice(-3000)}`).toBe(200);
}

/** The person signs in again at the provider, as the app asks before it deletes their account. */
async function signInAgain(server: Server, user: FakeOidcUser, auth: Auth): Promise<void> {
  idp.user = { ...user };
  const asked = await api(server, "POST", "/api/me/reauth", auth, { client: "web" });
  expect(asked.status, asked.text).toBe(200);
  const begin = await fetch(asked.body.url as string, { redirect: "manual", headers: { cookie: auth.cookie! } });
  const binding = begin.headers.getSetCookie().find((cookie) => cookie.includes("_oidc="))!.split(";")[0]!;
  const authorize = await fetch(begin.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: `${binding}; ${auth.cookie}` } });
  expect(callback.headers.get("location"), server.log.slice(-2000)).toBe("/#account-reauth=ok");
}

function linkToProvider(server: Server, people: readonly FakeOidcUser[] = [ALICE, BOB]): void {
  writeFileSync(join(server.home, "link", "pulsabot.json"), JSON.stringify({
    version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: server.base, link_token: idp.linkToken,
  }), { mode: 0o640 });
  idp.directoryPeople = people.map((user) => idp.personOf(user));
}

/** The members' ids, once the directory names them all. */
async function memberIds(server: Server, auth: Auth, people = 2): Promise<(user: FakeOidcUser) => string> {
  let directory: Array<{ principalId: string; login: string }> = [];
  for (const deadline = Date.now() + 20_000; directory.length < people;) {
    directory = (await api(server, "GET", "/api/org/directory", auth)).body.people ?? [];
    if (Date.now() > deadline) throw new Error(`no directory:\n${server.log.slice(-3000)}`);
    await sleep(200);
  }
  return (user) => directory.find((row) => row.login === user.preferred_username)!.principalId;
}

/** What a turn an email woke asked to write for later, kept for that bot until its card is answered
 * (server/approvals/confined-writes.ts). Read whole: a file that could not be read is not an empty one. */
const confinedWriteWaits = (dataDir: string, botId: string): Probe => () => {
  const file = join(dataDir, "confined-writes.json");
  return existsSync(file) && (JSON.parse(readFileSync(file, "utf8")) as { rows: Array<{ botId: string }> }).rows.some((row) => row.botId === botId);
};

const present = (probes: Map<string, Probe>) => [...probes].filter(([, probe]) => probe()).map(([place]) => place).sort();

const ok = async (request: Promise<{ status: number; body: any; text: string }>) => {
  const answer = await request;
  expect(answer.status, answer.text).toBeLessThan(300);
  return answer.body;
};

beforeAll(async () => {
  idp = await startFakeOidcProvider({ user: ALICE });
});
afterAll(async () => {
  for (const server of servers) {
    await stop(server);
    await removeTempDir(server.home);
  }
  await idp?.close();
});

posixOnly("account deletion on an organization server", () => {
  it("does not go on, after a restart, with the cut turn of a member who is gone", async () => {
    const server = await makeServer("hang");
    servers.push(server);
    linkToProvider(server);
    const boot = () => start(server, true, { SAGAX_SHUTDOWN_DRAIN_MS: "100" });
    await boot();
    const alice = await signIn(server, ALICE);
    const idOf = await memberIds(server, alice);
    const bob = await signIn(server, BOB);
    // one bot of Alice's per room: each member's turn is at work when the server stops
    const roomOf = async (name: string) => {
      const botId = (await ok(api(server, "POST", "/api/bots", alice, { name }))).bot.id as string;
      await ok(api(server, "PATCH", `/api/bots/${botId}`, alice, { modelSelection: { instanceId: "claude", model: "fake-model" } }));
      return (await ok(api(server, "POST", "/api/groups", alice, {
        name: `Team ${name}`, memberIds: [botId], humanIds: [idOf(ALICE), idOf(BOB)], setup: { bulletin: "", defaultResponder: { kind: "member", botId } },
      }))).group as { id: string; threadId: string };
    };
    const [asked, stays] = [await roomOf("Atlas"), await roomOf("Nimbus")];
    const data = join(server.home, ".sagax");
    const filesOf = (user: FakeOidcUser) => {
      const key = createHash("sha256").update(idOf(user)).digest("hex").slice(0, 40);
      return filesUnder(data).filter((name) => name.includes(key));
    };
    const lines = async (room: { threadId: string }) =>
      (await ok(api(server, "GET", `/api/threads/${room.threadId}/messages`, alice))).messages as Array<{ role: string; text?: string; tool?: { name: string } }>;
    const resumed = async (room: { threadId: string }) => (await lines(room)).filter((line) => line.tool?.name === "Resuming after a restart").length;
    await ok(api(server, "POST", `/api/groups/${asked.id}/messages`, bob, { text: "Review our plan" }));
    await ok(api(server, "POST", `/api/groups/${stays.id}/messages`, alice, { text: "Review our budget" }));
    await expect.poll(() => filesOf(BOB).length * filesOf(ALICE).length, { timeout: 30_000 }).toBeGreaterThan(0);
    // Bob also has a line waiting behind his turn
    await ok(api(server, "POST", `/api/groups/${asked.id}/messages`, bob, { text: "And the schedule" }));
    await purge(server, BOB);
    await stop(server);
    expect(filesOf(BOB)).toEqual([]);

    await boot();
    // the member who stays: their turn goes on
    await expect.poll(() => resumed(stays), { timeout: 30_000 }).toBe(1);
    // the one who is gone: nothing started again, nothing written, their waiting line not posted
    const written = new Set<string>();
    for (const until = Date.now() + 4_000; Date.now() < until; await sleep(100)) for (const file of filesOf(BOB)) written.add(file);
    expect({ written: [...written], resumed: await resumed(asked), said: (await lines(asked)).filter((line) => line.role === "user").map((line) => line.text) })
      .toEqual({ written: [], resumed: 0, said: ["Review our plan"] });
    await stop(server);
    expect(filesOf(BOB)).toEqual([]);
    expect(stillNaming(data, [idOf(BOB)])).toEqual([]);
  }, 240_000);

  /** Two bots of Alice's, a room for each with both members in it, where a bot answers only when named. Told to,
   * Atlas hands work to Nimbus in the second room; a prompt with [gate:NAME] waits for that file. */
  async function handingServer() {
    const server = await makeServer("slow");
    servers.push(server);
    linkToProvider(server);
    const gates = join(server.home, "gates");
    mkdirSync(gates);
    const boot = () => start(server, true, { SAGAX_SHUTDOWN_DRAIN_MS: "100", FAKE_CLAUDE_GATE_DIR: gates });
    await boot();
    const alice = await signIn(server, ALICE);
    const idOf = await memberIds(server, alice);
    const bob = await signIn(server, BOB);
    const make = async (name: string) => {
      const bot = (await ok(api(server, "POST", "/api/bots", alice, { name }))).bot as { id: string; threadId: string };
      await ok(api(server, "PATCH", `/api/bots/${bot.id}`, alice, { modelSelection: { instanceId: "claude", model: "fake-model" } }));
      const room = (await ok(api(server, "POST", "/api/groups", alice, {
        name: `Team ${name}`, memberIds: [bot.id], humanIds: [idOf(ALICE), idOf(BOB)], setup: { bulletin: "", defaultResponder: { kind: "mentions" } },
      }))).group as { id: string; threadId: string };
      return { bot, room };
    };
    const [atlas, nimbus] = [await make("Atlas"), await make("Nimbus")];
    await stop(server);
    const file = join(server.home, ".sagax", "config.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    Object.assign(config.instances.claude.environment, {
      FAKE_CLAUDE_DUMP_LOG: join(server.home, "turns.jsonl"),
      FAKE_CLAUDE_MCP_CALLS: JSON.stringify([{ server: "agents", tool: "coordinate_bots", when: "hand the budget on", arguments: { group_id: nimbus.room.id, bot_ids: [nimbus.bot.id], message: "[gate:budget] Check the budget lines" } }]),
    });
    writeFileSync(file, JSON.stringify(config));
    await boot();
    const lines = async (threadId: string) =>
      (await ok(api(server, "GET", `/api/threads/${threadId}/messages`, alice))).messages as Array<{ role: string; kind?: string; text?: string; from?: { botId?: string }; tool?: { name: string } }>;
    // whose turns of this bot the server keeps the tools of, one file per person (server/tools/tool-keep.ts)
    const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 40);
    const turnsKeptFor = (botId: string) => [ALICE, BOB].filter((user) =>
      existsSync(join(server.home, ".sagax", "tool-keep", hashOf(botId), `${hashOf(idOf(user))}.json`))).map((user) => user.name);
    return { server, boot, gates, alice, bob, idOf, atlas, nimbus, lines, turnsKeptFor };
  }

  it("work handed to a room runs for the member who asked, not for the last one who wrote there", async () => {
    const { server, gates, alice, bob, idOf, atlas, nimbus, lines, turnsKeptFor } = await handingServer();
    const done = async () => (await lines(nimbus.room.threadId)).filter((line) => line.from?.botId === nimbus.bot.id && line.text?.startsWith("reply to:")).length;
    await ok(api(server, "POST", `/api/groups/${nimbus.room.id}/messages`, bob, { text: "I wrote here last" }));
    writeFileSync(join(gates, "budget"), "");
    // from Alice's own conversation with Atlas, into a room where Bob wrote last
    await ok(api(server, "POST", `/api/bots/${atlas.bot.id}/messages`, alice, { text: "Please hand the budget on" }));
    await expect.poll(done, { timeout: 30_000 }).toBe(1);
    expect(turnsKeptFor(nimbus.bot.id)).toEqual(["Alice"]);
    // Atlas has read the result: the next message opens a turn of its own, never joins that one
    await expect.poll(async () => (await lines(atlas.bot.threadId)).filter((line) => line.kind === "digest").length, { timeout: 30_000 }).toBe(2);
    // the same once his account is gone
    await purge(server, BOB);
    await ok(api(server, "POST", `/api/bots/${atlas.bot.id}/messages`, alice, { text: "Please hand the budget on again" }));
    await expect.poll(done, { timeout: 30_000 }).toBe(2);
    expect(turnsKeptFor(nimbus.bot.id)).toEqual(["Alice"]);
    await stop(server);
    expect(stillNaming(join(server.home, ".sagax"), [idOf(BOB)])).toEqual([]);
  }, 240_000);

  it("work asked in a room goes on after a restart for the member who asked, when the last one who wrote is gone", async () => {
    const { server, boot, gates, alice, bob, idOf, atlas, nimbus, lines, turnsKeptFor } = await handingServer();
    const answers = async () => (await lines(atlas.room.threadId)).filter((line) => line.from?.botId === atlas.bot.id && line.kind === "text" && line.text?.startsWith("reply to:")).length;
    await ok(api(server, "POST", `/api/groups/${atlas.room.id}/messages`, alice, { text: "@Atlas Please hand the budget on" }));
    await expect.poll(answers, { timeout: 30_000 }).toBe(1);
    await expect.poll(() => turnsKeptFor(nimbus.bot.id), { timeout: 30_000 }).toEqual(["Alice"]);
    // Nimbus is at work in the other room; meanwhile Bob writes in this one, then leaves
    await ok(api(server, "POST", `/api/groups/${atlas.room.id}/messages`, bob, { text: "Thanks everyone" }));
    expect((await lines(atlas.room.threadId)).at(-1)?.text).toBe("Thanks everyone");
    await purge(server, BOB);
    await stop(server);
    await boot();
    writeFileSync(join(gates, "budget"), "");
    await expect.poll(answers, { timeout: 30_000 }).toBe(2);
    expect([turnsKeptFor(atlas.bot.id), turnsKeptFor(nimbus.bot.id)]).toEqual([["Alice"], ["Alice"]]);
    await stop(server);
    expect(stillNaming(join(server.home, ".sagax"), [idOf(BOB)])).toEqual([]);
  }, 240_000);

  it("starts no queued routine and tells no due wait of a member whose deletion is not complete", async () => {
    const server = await makeServer();
    servers.push(server);
    linkToProvider(server);
    const boot = () => start(server, true, { SAGAX_TEST_SEAMS: "1", SAGAX_TEST_ERASURE_STOPS: "1", SAGAX_SHUTDOWN_DRAIN_MS: "100" });
    await boot();
    const alice = await signIn(server, ALICE);
    const idOf = await memberIds(server, alice);
    const bob = await signIn(server, BOB);
    const bot = (await ok(api(server, "POST", "/api/bots", bob, { name: "Orion" }))).bot as { id: string; threadId: string };
    await ok(api(server, "PATCH", `/api/bots/${bot.id}`, bob, { modelSelection: { instanceId: "claude", model: "fake-model" } }));
    const { routine } = await ok(api(server, "POST", "/api/routines", bob, { name: "Digest", prompt: "Summarize the week", botId: bot.id, enabled: false, schedule: { type: "daily", time: "09:00", weekdays: [1] }, durationMinutes: 30 }));
    const { run } = await ok(api(server, "POST", `/api/routines/${routine.id}/run`, bob, {}));
    const data = join(server.home, ".sagax");
    const routines = join(data, "routines.json");
    const saved = () => JSON.parse(readFileSync(routines, "utf8")) as { runs: Array<Record<string, unknown>> };
    await expect.poll(() => saved().runs.find((row) => row.id === run.id)?.status, { timeout: 30_000 }).toBe("completed");
    // Bob deletes his account from the app; the server stops part of the way, and no try gets further
    const stopAt = (how?: string) => writeFileSync(join(data, ERASURE_STOPS_FILE), JSON.stringify(how ? { [idOf(BOB)]: { at: "kept", how } } : {}));
    stopAt("kill");
    await signInAgain(server, BOB, bob);
    await api(server, "DELETE", "/api/me", bob, { confirm: true }).catch(() => undefined);
    await waitForExit(server.child!);
    server.child = undefined;
    stopAt("throw");
    // what the stop left: a run of his routine that had not started, a wait that is due
    const { id: _id, startedAt: _s, finishedAt: _f, threadId: _t, output: _o, readiness: _r, cost: _c, finalMessageContinued: _m, ...queued } = saved().runs.find((row) => row.id === run.id)!;
    const file = saved();
    file.runs.push({ ...queued, id: "queued-run", status: "queued" });
    writeFileSync(routines, JSON.stringify(file));
    const now = Date.now();
    writeFileSync(join(data, "waits.json"), JSON.stringify({ version: 1, waits: [{ id: "due-wait", botId: bot.id, threadId: bot.threadId, label: "the report", followUp: "Read the report", condition: { kind: "time_reached", at: now }, createdAt: now - 60_000, expiresAt: now + 3_600_000, nextCheckAt: 0, errors: 0 }] }));
    server.log = "";
    await boot();
    await expect.poll(() => saved().runs.find((row) => row.id === "queued-run")?.status, { timeout: 30_000 }).toBe("failed");
    await expect.poll(() => JSON.parse(readFileSync(join(data, "waits.json"), "utf8")).waits, { timeout: 30_000 }).toEqual([]);
    await sleep(2_000);
    expect(saved().runs.map((row) => row.id).filter((id) => id !== run.id)).toEqual(["queued-run"]);
    expect(server.log).not.toMatch(/\[omb-turn\]|kind=wait /);
    // the next start finishes the deletion
    await stop(server);
    stopAt();
    await boot();
    await expect.poll(() => existsSync(join(data, "account-erasures.json")), { timeout: 30_000 }).toBe(false);
    idp.erasedOwnAccounts.length = 0; // another test reads the list
  }, 240_000);

  it("leaves nothing of the deleted member anywhere, and everything of the other", async () => {
    const server = await makeServer();
    servers.push(server);
    linkToProvider(server);
    await start(server, true);
    const dataDir = join(server.home, ".sagax");

    const people = {} as Record<"alice" | "bob", { auth: Auth; id: string; context?: SeedContext }>;
    const alicesSignIn = await signIn(server, ALICE);
    const idOf = await memberIds(server, alicesSignIn);
    people.alice = { auth: alicesSignIn, id: idOf(ALICE) };
    people.bob = { auth: await signIn(server, BOB), id: idOf(BOB) };
    for (const [key, name] of [["alice", "Atlas"], ["bob", "Orion"]] as const) {
      const person = people[key];
      const made = await api(server, "POST", "/api/bots", person.auth, { name });
      expect(made.status, made.text).toBe(201);
      const botId = made.body.bot.id as string;
      expect((await api(server, "PATCH", `/api/bots/${botId}`, person.auth, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
      const about = await api(server, "PUT", "/api/me/about-me", person.auth, { aboutMe: `About ${name}'s person: text they wrote` });
      expect(about.status, about.text).toBe(200);
      const sent = await api(server, "POST", `/api/bots/${botId}/messages`, person.auth, { text: "hello" });
      expect(sent.status, sent.text).toBeLessThan(300);
      const routine = await api(server, "POST", "/api/routines", person.auth, { name: `Digest of ${name}`, prompt: `Summarize for ${name}.`, botId, enabled: false, schedule: { type: "daily", time: "09:00", weekdays: [1] }, durationMinutes: 30 });
      expect(routine.status, routine.text).toBeLessThan(300);
      const webhook = await api(server, "POST", "/api/webhooks", person.auth, { name: `Hook of ${name}`, prompt: "Handle it", botId });
      expect(webhook.status, webhook.text).toBeLessThan(300);
      const call = await api(server, "POST", "/api/calendar-calls", person.auth, { name: `Call of ${name}`, description: `Notes of ${name}.`, botIds: [botId], schedule: { type: "daily", time: "09:00", weekdays: [1] } });
      expect(call.status, call.text).toBeLessThan(300);
      // an email wakes their bot, and what its turn asks to write for later waits on a card for them
      const mail = await api(server, "POST", "/api/webhooks", person.auth, { name: `Mail of ${name}`, prompt: `Read the mail of ${name}.`, botId, enabled: true, sameConversation: true, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
      expect(mail.status, mail.text).toBeLessThan(300);
      const woken = await api(server, "POST", `/api/webhooks/${mail.body.webhook.id}/test`, person.auth, {});
      expect(woken.status, woken.text).toBeLessThan(300);
      for (const deadline = Date.now() + 30_000; !confinedWriteWaits(dataDir, botId)();) {
        if (Date.now() > deadline) throw new Error(`no write of a confined turn waits:\n${server.log.slice(-3000)}`);
        await sleep(200);
      }
      const bot = (JSON.parse(savedRoster(dataDir)) as Array<{ id: string; threadId: string }>).find((row) => row.id === botId)!;
      person.context = { dataDir, person: person.id, ownedBotId: botId, ownedThreadId: bot.threadId, otherBotId: "" };
    }
    // a room both are in: each writes in it, leaves a line to post later and reads it
    const room = await api(server, "POST", "/api/groups", people.alice.auth, { name: "Team", memberIds: [people.alice.context!.ownedBotId], humanIds: [people.alice.id, people.bob.id], setup: { bulletin: "", defaultResponder: { kind: "member", botId: people.alice.context!.ownedBotId } } });
    expect(room.status, room.text).toBeLessThan(300);
    const { id: roomId, threadId: roomThread } = room.body.group as { id: string; threadId: string };
    const later = {} as Record<"alice" | "bob", string>;
    for (const [key, name] of [["alice", "Atlas"], ["bob", "Orion"]] as const) {
      const person = people[key];
      const said = await api(server, "POST", `/api/groups/${roomId}/messages`, person.auth, { text: `Room line of ${name}'s person` });
      expect(said.status, said.text).toBeLessThan(300);
      const scheduled = await api(server, "POST", `/api/groups/${roomId}/scheduled-messages`, person.auth, { text: `Later line of ${name}'s person`, at: Date.now() + 86_400_000 });
      expect(scheduled.status, scheduled.text).toBe(202);
      later[key] = scheduled.body.id as string;
      const shown = ((await api(server, "GET", `/api/threads/${roomThread}/messages`, person.auth)).body.messages as Array<{ id: string }>).at(-1)!;
      const read = await api(server, "POST", `/api/threads/${roomThread}/read`, person.auth, { messageId: shown.id });
      expect([read.status, read.body.read?.messageId], read.text).toEqual([200, shown.id]);
    }
    // the turns settle: none is cut by the stop (a cut turn is resumed at a later start)
    for (const deadline = Date.now() + 60_000; Date.now() < deadline;) {
      const answers = await Promise.all([people.alice, people.bob].map((person) => api(server, "GET", "/api/bots", person.auth)));
      if (!answers.some((answer) => (answer.body.bots as Array<{ busy?: boolean }> | undefined)?.some((bot) => bot.busy === true))) break;
      await sleep(200);
    }
    await sleep(1500);
    await stop(server);
    // what the other member holds sits on bots that stay
    await start(server, true);
    const nova = await api(server, "POST", "/api/bots", { cookie: people.alice.auth.cookie }, { name: "Nova" });
    expect(nova.status, nova.text).toBe(201);
    await stop(server);
    people.alice.context!.otherBotId = nova.body.bot.id as string;
    people.bob.context!.otherBotId = people.alice.context!.ownedBotId;

    const probes = (key: "alice" | "bob", name: string) => {
      const context = people[key].context!;
      const map = new Map<string, Probe>(PERSON_SEEDS.map((entry) => [entry.place, entry.seed(context)]));
      const holds = (file: string, needle: string): Probe => () => existsSync(join(dataDir, file)) && readFileSync(join(dataDir, file), "utf8").includes(needle);
      map.set("routines", holds("routines.json", `Digest of ${name}`));
      map.set("webhooks", holds("webhooks.json", `Hook of ${name}`));
      // no place of the inventory: a call goes with its bots
      map.set("calendar-calls", holds("calendar-calls.json", `Call of ${name}`));
      // asked by a real turn (above): it waits with its card
      map.set("confined-writes", confinedWriteWaits(dataDir, context.ownedBotId));
      // through the room (above): the line still waits to be posted, or still holds its words
      map.set("scheduled-room-messages", () => messageRows(dataDir, "SELECT 1 FROM chat_followups WHERE id = ? AND (status = 'pending' OR payload <> ?)", later[key], '{"text":""}').length > 0);
      map.set("read-receipts", () => messageRows(dataDir, "SELECT 1 FROM thread_reads WHERE participant_id = ?", people[key].id).length > 0);
      return map;
    };
    const alice = probes("alice", "Atlas");
    const bob = probes("bob", "Orion");
    await start(server, true);
    // the server booted on every one of them
    expect([...bob.keys()].filter((place) => !present(bob).includes(place))).toEqual([]);
    // the shared engine home holds one file for everyone, written again by each turn
    const theirs = () => present(alice).filter((place) => place !== "shared-engine-keys");
    const aliceBefore = theirs();

    await purge(server, BOB);
    await sleep(1000); // debounced writes
    await stop(server); // and the flushes of a shutdown bring nothing back

    expect(present(bob)).toEqual([]);
    expect(stillNaming(dataDir, [people.bob.id])).toEqual([]);
    expect(theirs()).toEqual(aliceBefore);

    // an account an earlier release erased: what it left goes at the next start
    const leftovers = new Map<string, Probe>(PERSON_SEEDS.filter((entry) => !NOT_SEEDED_AGAIN.includes(entry.place)).map((entry) => [entry.place, entry.seed(people.bob.context!)]));
    await start(server, true);
    for (const deadline = Date.now() + 20_000; present(leftovers).length && Date.now() < deadline;) await sleep(200);
    await sleep(1000);
    await stop(server);
    expect(present(leftovers), server.log.slice(-3000)).toEqual([]);
    expect(theirs()).toEqual(aliceBefore);
  }, 240_000);
});

posixOnly("an administrator who leaves", () => {
  const GRACE = { SAGAX_CONTENT_AT_REST_GRACE_MS: "100" };
  let server: Server;
  let dataDir = "";
  let alice: { auth: Auth; id: string };
  let bob: { auth: Auth; id: string };
  let bobsRoutine = "";
  /** What Alice uploaded and something that stays uses, by that use. */
  const kept: Record<string, string> = {};
  /** What she uploaded that only she, or something of hers, uses. */
  const hers: Record<string, string> = {};
  const contents = new Map<string, Buffer>();
  let onHisCall = "";
  const callNames = () => (JSON.parse(readFileSync(join(dataDir, "calendar-calls.json"), "utf8")) as { calls: Array<{ name: string }> }).calls.map((row) => row.name);

  const upload = async (tag: string): Promise<string> => {
    const bytes = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex"), Buffer.from(tag)]);
    const res = await fetch(`${server.base}/api/attachments`, { method: "POST", headers: { "content-type": "image/png", cookie: alice.auth.cookie! }, body: bytes });
    const text = await res.text();
    expect(res.status, text).toBe(201);
    const name = (JSON.parse(text) as { path: string }).path.split("/").at(-1)!;
    contents.set(name, bytes);
    return name;
  };
  const stored = (name: string) => join(dataDir, "attachments", name);
  const url = (name: string) => `/api/attachments/${name}`;
  const routineFile = () => JSON.parse(readFileSync(join(dataDir, "routines.json"), "utf8")) as { routines: Array<Record<string, any>>; runs: Array<Record<string, any>> };

  /** What Bob has of the shared and organization objects. */
  const bobSees = async () => {
    const files: Record<string, unknown> = {};
    for (const [use, name] of Object.entries(kept)) {
      const res = await fetch(`${server.base}${url(name)}`, { headers: { cookie: bob.auth.cookie! } });
      files[use] = [res.status, Buffer.from(await res.arrayBuffer()).equals(contents.get(name)!)];
    }
    const routine = ((await api(server, "GET", "/api/routines", bob.auth)).body.routines as Array<Record<string, any>>).find((row) => row.id === bobsRoutine);
    const runs = routineFile().runs.filter((run) => run.routineId === bobsRoutine).map((run) => run.id);
    return { files, routine: routine && [routine.name, routine.prompt, routine.attachments.length], runs };
  };
  const remainsOfHers = () => [
    ...Object.entries(hers).filter(([, name]) => existsSync(stored(name)) || existsSync(join(dataDir, "attachment-uploaders", name))).map(([use]) => use),
    ...callNames().filter((name) => name === "Review with Atlas"),
    ...routineFile().routines.filter((row) => row.name === "Digest of Atlas").map((row) => row.name as string),
    ...routineFile().runs.filter((run) => run.routineName === "Digest of Atlas").map((run) => run.id as string),
  ];
  const everythingKept = {
    files: { room: [200, true], template: [200, true], bot: [200, true], routine: [200, true], card: [200, true] },
    routine: ["Digest of Orion", "Edited by the administrator.", 1],
    runs: ["run-orion"],
  };

  beforeAll(async () => {
    server = await makeServer();
    servers.push(server);
    linkToProvider(server);
    await start(server, true, GRACE);
    dataDir = join(server.home, ".sagax");
    const signedIn = await signIn(server, ALICE);
    const idOf = await memberIds(server, signedIn);
    alice = { auth: signedIn, id: idOf(ALICE) };
    bob = { auth: await signIn(server, BOB), id: idOf(BOB) };
    const orion = (await ok(api(server, "POST", "/api/bots", bob.auth, { name: "Orion" }))).bot.id as string;
    const atlas = (await ok(api(server, "POST", "/api/bots", alice.auth, { name: "Atlas" }))).bot.id as string;
    for (const [bot, auth] of [[orion, bob.auth], [atlas, alice.auth]] as const) await ok(api(server, "PATCH", `/api/bots/${bot}`, auth, { modelSelection: { instanceId: "claude", model: "fake-model" } }));
    await ok(api(server, "PUT", `/api/bots/${orion}/grants`, bob.auth, { target: `user:${alice.id}`, level: "manage" }));

    for (const use of ["room", "template", "bot", "routine", "card"]) kept[use] = await upload(use);
    for (const use of ["unused", "own bot", "own routine", "own card", "own call", "sent"]) hers[use] = await upload(use);
    // used by a call on his bot and by nothing else
    onHisCall = await upload("his call");

    const room = (await ok(api(server, "POST", "/api/groups", alice.auth, { name: "Team", memberIds: [atlas], humanIds: [alice.id, bob.id], setup: { bulletin: "", defaultResponder: { kind: "member", botId: atlas } } }))).group.id as string;
    await ok(api(server, "PATCH", `/api/groups/${room}`, alice.auth, { avatarUrl: url(kept.room!) }));
    await ok(api(server, "PATCH", "/api/config", alice.auth, { newBotDefaults: { profile: { avatarUrl: url(kept.template!) } } }));
    await ok(api(server, "PATCH", `/api/bots/${orion}`, alice.auth, { avatarUrl: url(kept.bot!) }));
    await ok(api(server, "PATCH", `/api/bots/${atlas}`, alice.auth, { avatarUrl: url(hers["own bot"]!) }));
    // her public card shows the image Bob takes for his
    for (const name of [kept.card!, hers["own card"]!]) {
      await ok(api(server, "PUT", "/api/me/achievements/settings", alice.auth, { card: { banner: { bannerUrl: url(name) } } }));
      if (name === kept.card) await ok(api(server, "PUT", "/api/me/achievements/settings", bob.auth, { card: { banner: { bannerUrl: url(name) } } }));
    }

    const routine = (name: string, botId: string, auth: Auth) => ok(api(server, "POST", "/api/routines", auth, { name: `Digest of ${name}`, prompt: `Summarize for ${name}.`, botId, enabled: false, schedule: { type: "daily", time: "09:00", weekdays: [1] }, durationMinutes: 30 }));
    const attached = (name: string) => [{ id: "a1", kind: "image", name: "a.png", path: stored(name), size: contents.get(name)!.length }];
    bobsRoutine = (await routine("Orion", orion, bob.auth)).routine.id;
    const alicesRoutine = (await routine("Atlas", atlas, alice.auth)).routine.id as string;
    // the last edit of its work makes it run as her: it is still Bob's
    await ok(api(server, "PATCH", `/api/routines/${bobsRoutine}`, alice.auth, { prompt: "Edited by the administrator.", attachments: attached(kept.routine!) }));
    await ok(api(server, "PATCH", `/api/routines/${alicesRoutine}`, alice.auth, { attachments: attached(hers["own routine"]!) }));

    const call = (name: string, botId: string, file: string) => ok(api(server, "POST", "/api/calendar-calls", alice.auth, { name, botIds: [botId], schedule: { type: "daily", time: "09:00", weekdays: [1] }, attachments: attached(file) }));
    await call("Review with Orion", orion, onHisCall);
    await call("Review with Atlas", atlas, hers["own call"]!);

    // the same files in her own conversations, private and not, on her bot and on his
    const links = [...Object.values(kept), hers.sent!].map(url).join(" ");
    for (const botId of [atlas, orion]) {
      for (const confidential of [false, true]) {
        const task = (await ok(api(server, "POST", `/api/bots/${botId}/tasks`, alice.auth, { title: "Files", confidential }))).task.threadId as string;
        await ok(api(server, "POST", `/api/bots/${botId}/messages`, alice.auth, { threadId: task, text: links }));
      }
    }
    // the store seals them under her key, which the deletion destroys
    const plain = () => [...contents].filter(([name, bytes]) => readFileSync(stored(name)).equals(bytes)).map(([name]) => name);
    for (const deadline = Date.now() + 30_000; plain().length;) {
      if (Date.now() > deadline) throw new Error(`not sealed: ${plain().join(", ")}\n${server.log.slice(-3000)}`);
      await sleep(200);
    }
    await sleep(1500); // the turns settle
    await stop(server);
    const saved = routineFile();
    expect(saved.routines.find((row) => row.id === bobsRoutine)?.runAs).toBe(alice.id);
    const now = Date.now();
    const run = (id: string, routineId: string, routineName: string, botId: string) => ({ id, routineId, routineName, prompt: "p", target: "bot", botId, runOn: "maus", scheduledFor: now - 60_000, status: "completed", manual: true, runAs: alice.id, durationMinutes: 30, createdAt: now - 60_000, startedAt: now - 60_000, finishedAt: now - 30_000 });
    writeFileSync(join(dataDir, "routines.json"), JSON.stringify({ ...saved, runs: [...saved.runs, run("run-orion", bobsRoutine, "Digest of Orion", orion), run("run-atlas", alicesRoutine, "Digest of Atlas", atlas)] }));
    cpSync(dataDir, join(server.home, "saved"), { recursive: true });
  }, 180_000);

  it("leaves others the pictures, the attached files and the routines they still use", async () => {
    await start(server, true, GRACE);
    const before = await bobSees();
    expect(before).toEqual(everythingKept);
    expect(remainsOfHers().sort()).toEqual([...Object.keys(hers), "Digest of Atlas", "Review with Atlas", "run-atlas"].sort());
    await purge(server, ALICE);
    await sleep(1000);
    expect([callNames(), existsSync(stored(onHisCall))], server.log.slice(-3000)).toEqual([["Review with Orion"], true]);
    expect(await bobSees(), server.log.slice(-3000)).toEqual(before);
    expect(remainsOfHers()).toEqual([]);
    // and again at the next start, which goes over the erased accounts
    await stop(server);
    await start(server, true, GRACE);
    await sleep(3000);
    expect(await bobSees(), server.log.slice(-3000)).toEqual(before);
    await stop(server);
  }, 180_000);

  it("leaves them too when an earlier release erased the account", async () => {
    await stop(server);
    rmSync(dataDir, { recursive: true, force: true });
    cpSync(join(server.home, "saved"), dataDir, { recursive: true });
    const file = join(dataDir, "principals.json");
    const principals = JSON.parse(readFileSync(file, "utf8")) as { principals: Array<{ id: string; erasedAt?: number }> };
    Object.assign(principals.principals.find((row) => row.id === alice.id)!, { disabledAt: Date.now(), erasedAt: Date.now() });
    writeFileSync(file, JSON.stringify(principals));
    idp.directoryPeople = [idp.personOf(BOB)];
    await start(server, true, GRACE);
    for (const deadline = Date.now() + 20_000; remainsOfHers().length && Date.now() < deadline;) await sleep(200);
    await sleep(1000);
    expect(remainsOfHers(), server.log.slice(-3000)).toEqual([]);
    expect([callNames(), existsSync(stored(onHisCall))]).toEqual([["Review with Orion"], true]);
    bob.auth = await signIn(server, BOB); // the sign-in of the copy was renewed since
    expect(await bobSees()).toEqual(everythingKept);
  }, 180_000);
});

posixOnly("deletions asked from the app, and deletions that fail part of the way", () => {
  /** Kept under the ids of their bot, their conversation and their browser profile: what a second try no longer reads. */
  const KEYED = ["browser-profiles", "turn-files", "bot-leftovers"];
  type Member = { user: FakeOidcUser; auth: Auth; id: string; context: SeedContext; probes: Map<string, Probe>; blocked: string[]; turnFiles: string[] };

  it("finish at the next try, with the bots, conversations and browser profiles the first one read", async () => {
    const server = await makeServer();
    servers.push(server);
    const users = [ALICE, BOB, CAROL, DANA];
    linkToProvider(server, users);
    await start(server, true);
    const dataDir = join(server.home, ".sagax");
    const first = await signIn(server, ALICE);
    const idOf = await memberIds(server, first, users.length);
    const members = {} as Record<"alice" | "bob" | "carol" | "dana", Member>;
    for (const user of users) {
      const auth = user === ALICE ? first : await signIn(server, user);
      const made = await api(server, "POST", "/api/bots", auth, { name: `Bot of ${user.name}` });
      expect(made.status, made.text).toBe(201);
      const botId = made.body.bot.id as string;
      expect((await api(server, "PATCH", `/api/bots/${botId}`, auth, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
      expect((await api(server, "PUT", "/api/me/about-me", auth, { aboutMe: `About ${user.name}: text they wrote` })).status).toBe(200);
      expect((await api(server, "POST", `/api/bots/${botId}/messages`, auth, { text: "hello" })).status).toBeLessThan(300);
      const bot = (JSON.parse(savedRoster(dataDir)) as Array<{ id: string; threadId: string }>).find((row) => row.id === botId)!;
      members[user.preferred_username === "bobbin" ? "bob" : user.preferred_username as "alice" | "carol" | "dana"] = {
        user, auth, id: idOf(user), context: { dataDir, person: idOf(user), ownedBotId: botId, ownedThreadId: bot.threadId, otherBotId: "" }, probes: new Map(), blocked: [], turnFiles: [],
      };
    }
    await sleep(1500); // the turns settle
    await stop(server);
    for (const member of Object.values(members)) {
      for (const entry of PERSON_SEEDS.filter((seed) => KEYED.includes(seed.place))) member.probes.set(entry.place, entry.seed(member.context));
      // what their own bot's engine remembered of them
      const memory = compactMemoryDir(dataDir, member.context.ownedBotId, member.id);
      mkdirSync(memory, { recursive: true });
      writeFileSync(join(memory, "MEMORY.md"), "what the engine noted about them");
      member.probes.set("auto-memory", () => existsSync(memory));
      // made read-only for a try that must fail: each holds a file only their deletion removes (a start takes the
      // held steers by itself, so that folder would not always stop the try)
      member.turnFiles = [join(dataDir, "handoffs", `cap-${member.context.ownedThreadId.slice(0, 8)}-turn-1.md`), join(dataDir, "booking-watches", `${member.context.ownedThreadId}.json`)];
      member.blocked = [memory, ...member.turnFiles.map((file) => dirname(file)), join(dataDir, "agent-browser-profiles")];
    }
    const { alice, bob, carol, dana } = members;
    const all = [...KEYED, "auto-memory"].sort();
    // a page of the member who leaves and one of a member who stays, each with what a reader gave it
    const pageOf = (owner: Member, reader: Member) => {
      const made = new PublishedPages(dataDir).propose({ ownerId: owner.id, botId: owner.context.ownedBotId, threadId: owner.context.ownedThreadId, title: `Plan of ${owner.user.name}`, kind: "html", content: "<!doctype html><p>the plan</p>" });
      if (!made.ok) throw new Error(made.error);
      const id = made.page.id;
      mkdirSync(join(dataDir, "page-store"), { recursive: true });
      writeFileSync(join(dataDir, "page-store", `${id}.json`), JSON.stringify({ answers: { [`${reader.id}\u0000a`]: { id: "a", value: "what a reader wrote on the page", by: reader.id, at: Date.now(), scope: "reader" } } }));
      mkdirSync(join(dataDir, "page-files", id), { recursive: true });
      writeFileSync(join(dataDir, "page-files", id, "added-by-a-reader.txt"), "a file a reader added on the page");
      return {
        id,
        kept: () => ({
          listed: readFileSync(join(dataDir, "published-pages.json"), "utf8").includes(id),
          content: existsSync(join(dataDir, "published-pages", id)),
          readerDocument: existsSync(join(dataDir, "page-store", `${id}.json`)),
          readerFile: existsSync(join(dataDir, "page-files", id, "added-by-a-reader.txt")),
        }),
      };
    };
    const leaving = pageOf(dana, alice);
    const staying = pageOf(alice, alice);
    const whole = { listed: true, content: true, readerDocument: true, readerFile: true };
    await start(server, true);
    // published for the whole organization: another member opens its reading link and its annotations
    // (theirs has a co-editor too)
    const links = new Map<string, string>();
    const reads = async (page: { id: string }, reader: Member) => [
      (await fetch(`${server.base}${links.get(page.id)}`, { headers: { cookie: reader.auth.cookie! } })).status,
      (await api(server, "GET", `/api/pages/${page.id}/threads`, reader.auth)).status,
    ];
    for (const [page, owner, reader] of [[leaving, dana, alice], [staying, alice, bob]] as const) {
      const published = await api(server, "POST", `/api/pages/${page.id}/publish`, owner.auth, { version: 1, access: "org", expiresAt: null });
      expect([published.status, String(published.body.page?.path).startsWith("/pages/view/")], published.text).toEqual([200, true]);
      links.set(page.id, published.body.page.path as string);
      if (page === leaving) {
        const shared = await api(server, "PATCH", `/api/pages/${page.id}`, owner.auth, { editors: [reader.id] });
        expect(shared.status, shared.text).toBeLessThan(300);
      }
      expect([await reads(page, reader), page.kept()]).toEqual([[200, 200], whole]);
    }
    for (const member of Object.values(members)) expect(present(member.probes)).toEqual(all);

    // from the app, on an organization server: not before they sign in again, then everything
    const early = await api(server, "DELETE", "/api/me", dana.auth, { confirm: true });
    expect([early.status, early.body.code, present(dana.probes)], early.text).toEqual([409, "reauth_required", all]);
    await signInAgain(server, DANA, dana.auth);
    const deleted = await api(server, "DELETE", "/api/me", dana.auth, { confirm: true });
    expect([deleted.status, deleted.body], `${deleted.text}\n${server.log.slice(-3000)}`).toEqual([200, { deleted: true, bots: 1, threads: 0 }]);
    expect(idp.erasedOwnAccounts).toEqual([DANA.sub]);
    expect((await api(server, "GET", "/api/bots", dana.auth)).status).toBe(401);
    await sleep(1000);
    expect(present(dana.probes)).toEqual([]);
    // their published page went with the account, shared as it was, with what its readers gave it;
    // the page of a member who stays is whole
    expect([await reads(leaving, alice), leaving.kept()]).toEqual([[404, 404], { listed: false, content: false, readerDocument: false, readerFile: false }]);
    expect([await reads(staying, carol), staying.kept()]).toEqual([[200, 200], whole]);

    // places that cannot be removed: the deletion says it did not finish, by either path
    await signInAgain(server, CAROL, carol.auth);
    const turnFilesLeft = (member: Member) => member.turnFiles.filter((file) => existsSync(file)).length;
    // what makes the tries fail is there, however long the start took
    expect([bob, carol].map(turnFilesLeft)).toEqual([2, 2]);
    const blocked = [...new Set([...bob.blocked, ...carol.blocked])];
    for (const dir of blocked) chmodSync(dir, 0o555);
    try {
      const pushed = await purgeAnswer(server, BOB);
      expect([pushed.status, JSON.parse(pushed.text).error], pushed.text).toEqual([500, "purge_failed"]);
      const asked = await api(server, "DELETE", "/api/me", carol.auth, { confirm: true });
      expect([asked.status, asked.body.code], asked.text).toEqual([500, "account_deletion_pending"]);
    } finally {
      for (const dir of blocked) chmodSync(dir, 0o755);
    }
    // their sessions are gone all the same, and what could be removed is
    expect((await api(server, "GET", "/api/bots", carol.auth)).status).toBe(401);
    for (const member of [bob, carol]) expect([present(member.probes), turnFilesLeft(member)]).toEqual([["auto-memory", "browser-profiles", "turn-files"], 2]);

    // the provider pushes again: that try finishes it
    await purge(server, BOB);
    await sleep(1000);
    expect(present(bob.probes)).toEqual([]);
    // and the next start finishes the other one, with what a try left under their own bot too: by then the roster
    // no longer names that bot
    await stop(server);
    // (while their deletion still waits: under load it was found complete before this start, by a try this test did
    // not ask for, and a complete deletion keeps no id to find anything with)
    const kept = join(dataDir, "account-erasures.json");
    if (existsSync(kept) && carol.id in (JSON.parse(readFileSync(kept, "utf8")) as { people: Record<string, unknown> }).people) {
      carol.probes.set("bot-leftovers", PERSON_SEEDS.find((entry) => entry.place === "bot-leftovers")!.seed(carol.context));
      expect(present(carol.probes), server.log.slice(-6000)).toEqual(all);
    }
    await start(server, true);
    for (const deadline = Date.now() + 20_000; present(carol.probes).length && Date.now() < deadline;) await sleep(200);
    await sleep(1000);
    await stop(server);
    expect(present(carol.probes), server.log.slice(-3000)).toEqual([]);
    expect(stillNaming(dataDir, [bob.id, carol.id, dana.id])).toEqual([]);
    expect(existsSync(join(dataDir, "account-erasures.json"))).toBe(false);
    expect(present(alice.probes)).toEqual(all);
    expect(staying.kept()).toEqual(whole);
  }, 300_000);
});

posixOnly("a one-person server", () => {
  it("has no account to delete: the request is refused and nothing goes", async () => {
    const server = await makeServer();
    servers.push(server);
    await start(server, false);
    const about = await api(server, "PATCH", "/api/config", undefined, { profile: { aboutMe: "text the operator wrote" } });
    expect(about.status, about.text).toBe(200);
    const refused = await api(server, "DELETE", "/api/me", undefined, { confirm: true });
    expect([refused.status, refused.body.code], refused.text).toEqual([400, "personal_server"]);
    await stop(server);
    expect(readFileSync(join(server.home, ".sagax", "config.json"), "utf8")).toContain("text the operator wrote");
  }, 90_000);
});
