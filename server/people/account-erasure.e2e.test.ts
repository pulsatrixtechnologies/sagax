// Account deletion through the real organization server: a member has
// something in every place the server keeps data per person, their account is
// deleted at the provider, and nothing of it is left. A second member has the
// same things and keeps every one of them. On a one-person server there is no
// account: nothing is deleted. A third server holds what an administrator who
// leaves had given to objects that are not theirs: those keep it.
//
// The places are server/testing/person-data-seed.ts, one per entry of the
// inventory (server/people/account-erasure.guard.test.ts holds them together).
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
      claude: {
        driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true, fullAuto: true },
        // the turn an email wakes (it runs with no shell, which takes a recent engine) asks to write in the bot's memory
        environment: { FAKE_CLAUDE_VERSION: "2.1.290", FAKE_CLAUDE_MCP_CALLS: JSON.stringify([{ server: "agents", tool: "memory_log", when: "Read the mail of", arguments: { text: "The supplier moved to the blue door." } }]) },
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

/** The provider says the account is gone. */
async function purge(server: Server, user: FakeOidcUser): Promise<void> {
  const LOGOUT = "http://schemas.openid.net/event/backchannel-logout";
  const PURGED = "https://schemas.openid.net/secevent/risc/event-type/account-purged";
  const token = idp.logoutToken({ sub: user.sub, claims: (claims) => ({ ...claims, events: { [LOGOUT]: {}, [PURGED]: { subject: { format: "iss_sub", iss: idp.issuer, sub: user.sub } } } }) });
  const purged = await fetch(`${server.base}/api/auth/oidc/backchannel-logout`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `logout_token=${encodeURIComponent(token)}` });
  expect(purged.status, `${await purged.clone().text()}\n${server.log.slice(-3000)}`).toBe(200);
}

function linkToProvider(server: Server): void {
  writeFileSync(join(server.home, "link", "pulsabot.json"), JSON.stringify({
    version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: server.base, link_token: idp.linkToken,
  }), { mode: 0o640 });
  idp.directoryPeople = [idp.personOf(ALICE), idp.personOf(BOB)];
}

/** Both members' ids, once the directory names them. */
async function memberIds(server: Server, auth: Auth): Promise<(user: FakeOidcUser) => string> {
  let directory: Array<{ principalId: string; login: string }> = [];
  for (const deadline = Date.now() + 20_000; directory.length < 2;) {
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
      // no place of the inventory: a call goes with its bots
      map.set("calendar-calls", holds("calendar-calls.json", `Call of ${name}`));
      // asked by a real turn (above): it waits with its card
      map.set("confined-writes", confinedWriteWaits(dataDir, context.ownedBotId));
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
  const ok = async (request: Promise<{ status: number; body: any; text: string }>) => {
    const answer = await request;
    expect(answer.status, answer.text).toBeLessThan(300);
    return answer.body;
  };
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
