// Account deletion through the real organization server: a member has
// something in every place the server keeps data per person, their account is
// deleted at the provider, and nothing of it is left. A second member has the
// same things and keeps every one of them. On a one-person server there is no
// account: nothing is deleted.
//
// The places are server/testing/person-data-seed.ts, one per entry of the
// inventory (server/people/account-erasure.guard.test.ts holds them together).
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { PERSON_SEEDS, type Probe, type SeedContext } from "../testing/person-data-seed.ts";
import { freePortBlock } from "../testing/ports.ts";
import { savedRoster } from "../testing/saved-roster.ts";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ALICE: FakeOidcUser = { sub: "01J9ERASEALICE00000000000A", name: "Alice", preferred_username: "alice", role: "admin", teams: [] };
const BOB: FakeOidcUser = { sub: "01J9ERASEBOB0000000000000B", name: "Bobbin", preferred_username: "bobbin", role: "employee", teams: [] };

/** What keeps a deleted person's id on purpose (KEPT_PLACES). */
const KEPT_FILES = [
  /^principals\.json$/, // the emptied record
  /^usage\/[^/]+\.jsonl$/, // billing
  /^decisions/, /^admin-activity/, /audit/, /^problems\//, // audit trails
  /^moderation\.json$/, /^tool-grants\.json$/,
  /^messages\.db/, /^bots\.json$/, /^groups\.json$/, // shared history and others' records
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

async function makeServer(): Promise<Server> {
  const home = mkdtempSync(join(tmpdir(), "omb-account-erasure-"));
  mkdirSync(join(home, ".sagax"), { recursive: true });
  mkdirSync(join(home, "link"), { recursive: true, mode: 0o700 });
  chmodSync(FAKE_CLAUDE, 0o755);
  writeFileSync(join(home, ".sagax", "config.json"), JSON.stringify({
    instances: {
      claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true, fullAuto: true } },
    },
  }));
  const port = await freePortBlock([0, 1, 2]);
  return { port, base: `http://127.0.0.1:${port}`, home, log: "" };
}

async function start(server: Server, organization: boolean): Promise<void> {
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
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.child = child;
  child.stdout!.on("data", (chunk) => (server.log += chunk));
  child.stderr!.on("data", (chunk) => (server.log += chunk));
  const deadline = Date.now() + 30_000;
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
    return tables.flatMap(({ name }) => (database.prepare(`SELECT * FROM "${name}"`).all() as Array<Record<string, unknown>>)
      .map((row) => Object.values(row).map((value) => (value instanceof Uint8Array ? Buffer.from(value).toString("utf8") : String(value))).join(" | "))
      .filter((row) => needles.some((needle) => row.includes(needle)))
      .map((row) => `${name}: ${row.slice(0, 300)}`));
  } finally {
    database.close();
  }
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

const present = (probes: Map<string, Probe>) => [...probes].filter(([, probe]) => probe()).map(([place]) => place).sort();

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
  it("leaves nothing of the deleted member anywhere, and everything of the other", async () => {
    const server = await makeServer();
    servers.push(server);
    writeFileSync(join(server.home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: server.base, link_token: idp.linkToken,
    }), { mode: 0o640 });
    idp.directoryPeople = [idp.personOf(ALICE), idp.personOf(BOB)];
    await start(server, true);
    const dataDir = join(server.home, ".sagax");

    const people = {} as Record<"alice" | "bob", { auth: Auth; id: string; context?: SeedContext }>;
    const alicesSignIn = await signIn(server, ALICE);
    // the directory names both members, their ids with it
    let directory: Array<{ principalId: string; login: string }> = [];
    for (const deadline = Date.now() + 20_000; directory.length < 2;) {
      directory = (await api(server, "GET", "/api/org/directory", alicesSignIn)).body.people ?? [];
      if (Date.now() > deadline) throw new Error(`no directory:\n${server.log.slice(-3000)}`);
      await sleep(200);
    }
    const idOf = (user: FakeOidcUser) => directory.find((row) => row.login === user.preferred_username)!.principalId;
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
      const bot = (JSON.parse(savedRoster(dataDir)) as Array<{ id: string; threadId: string }>).find((row) => row.id === botId)!;
      person.context = { dataDir, person: person.id, ownedBotId: botId, ownedThreadId: bot.threadId, otherBotId: "" };
    }
    await sleep(1500); // the turns settle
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

    const LOGOUT = "http://schemas.openid.net/event/backchannel-logout";
    const PURGED = "https://schemas.openid.net/secevent/risc/event-type/account-purged";
    const token = idp.logoutToken({ sub: BOB.sub, claims: (claims) => ({ ...claims, events: { [LOGOUT]: {}, [PURGED]: { subject: { format: "iss_sub", iss: idp.issuer, sub: BOB.sub } } } }) });
    const purged = await fetch(`${server.base}/api/auth/oidc/backchannel-logout`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `logout_token=${encodeURIComponent(token)}` });
    expect(purged.status, `${await purged.clone().text()}\n${server.log.slice(-3000)}`).toBe(200);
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
  }, 180_000);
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
