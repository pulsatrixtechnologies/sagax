// A bot's working folder follows its person's folder rule on every path that
// sets it (server/people/member-folders.ts), on an organization server,
// through the real server and the fake provider:
//
//   MF-1  propose_profile: a folder outside the member's own folders is
//         refused, nothing is stored and none of its files is served; the
//         bot's own workspace and a folder an admin opened still apply
//   MF-2  an open card is checked again when it is confirmed
//   MF-3  Undo is checked again before it puts a folder back
//   MF-4  propose_team_setup: a new bot's folder follows the same rule
//   MF-5  an admin's own bot keeps any folder of the server
//   MF-6  a member speaking with an admin's shared bot moves it only to a
//         folder of the member's own; the admin still moves it anywhere
//   MF-7  create_bot follows the rule too, and an open setup card is checked
//         again when it is confirmed
//   MF-8  a folder the member's own connected computer answers for is a folder
//         of that computer: kept and shown, never read on this server, while
//         it is connected and after
//   MF-9  a routine a member has an admin's shared bot make, in a group, runs
//         as the member: it moves the bot's folder no further than they can,
//         and nor does a routine that routine makes
//   MF-10 a member who may only use the bot changes, starts and deletes none
//         of the admin's routines through it
//   MF-11 one who may run its routines rewrites one: it runs as them from then
//         on; the admin keeps their own routines as before
//   MF-12 an Undo gives a routine back to the person it ran as
//   MF-13 the bot's checklist (HEARTBEAT.md) runs as its owner: a line a member
//         has the bot add there starts nothing
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { freePortBlock } from "../testing/ports.ts";
import { MEMBER_FOLDER_REFUSED } from "./member-folders.ts";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const CAP_KEY = "member-folder-paths-test-capability-key-0123456789";
const ALICE: FakeOidcUser = { sub: "01J9MFALICE0000000000000A", email: "alice@example.test", name: "Alice", preferred_username: "alice", role: "admin" };
const BOB: FakeOidcUser = { sub: "01J9MFBOB00000000000000B", email: "bob@example.test", name: "Bob", preferred_username: "bob", role: "employee" };
const NOTE = "a note of someone else";

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
let dataDir: string;
let log = "";
let idp: FakeOidcProvider;

type Auth = { cookie: string };
type Answer = { status: number; body: any; text: string };
const api = async (method: string, path: string, auth?: Auth, body?: unknown, headers?: Record<string, string>): Promise<Answer> => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(auth?.cookie ? { cookie: auth.cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = {};
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: parsed, text };
};
const cookiePair = (setCookie: string) => setCookie.split(";")[0]!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function signIn(user: FakeOidcUser): Promise<Auth> {
  idp.user = { ...user };
  const start = await fetch(`${BASE}/auth/oidc/start`, { redirect: "manual" });
  const binding = cookiePair(start.headers.getSetCookie().find((c) => c.includes("_oidc="))!);
  const authorize = await fetch(start.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
  const session = callback.headers.getSetCookie().find((c) => c.startsWith("omb_session_") && !c.includes("_oidc="));
  expect(callback.headers.get("location"), log.slice(-2000)).toBe("/");
  return { cookie: cookiePair(session!) };
}

async function start() {
  child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
    cwd: join(SERVER_DIR, ".."),
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      HOME: home, USERPROFILE: home, SAGAX_PORT: String(PORT), SAGAX_WEBHOOK_PORT: String(PORT + 1),
      SAGAX_IDENTITY: "perspicax",
      SAGAX_PERSPICAX_ISSUER: idp.issuer,
      SAGAX_PUBLIC_URL: BASE,
      SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"),
      SAGAX_PERSPICAX_DIRECTORY_SECONDS: "5",
      SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key",
      SAGAX_ORG_NAME: "Acme",
      SAGAX_TEST_INTERNAL_CAPABILITY_KEY: CAP_KEY,
      SAGAX_TEST_SEAMS: "1",
      SAGAX_TEST_FIXED_WORKSPACE: "1",
      SAGAX_TAILCAT_PATH: join(home, "tailcat"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (c) => (log += c));
  child.stderr!.on("data", (c) => (log += c));
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`server never came up:\n${log.slice(-3000)}`);
    await sleep(150);
  }
}

posixOnly("A bot's working folder follows its person's folder rule on every path", () => {
  let alice: Auth;
  let bob: Auth;
  let aliceId = "";
  let bobId = "";
  let opened = "";
  let otherPerson = "";

  const botOf = async (auth: Auth, id: string) => (await api("GET", "/api/bots?messages=0", auth)).body.bots.find((bot: any) => bot.id === id);
  const makeBot = async (auth: Auth, name: string, more: Record<string, unknown> = {}): Promise<{ id: string; threadId: string }> => {
    const created = await api("POST", "/api/bots", auth, { name, ...more });
    expect(created.status, created.text).toBe(201);
    return created.body.bot;
  };
  /** One internal call as the bot, in its person's own turn. */
  const asBot = async (bot: { id: string; threadId: string }, path: string, body: unknown, speaker?: string) => {
    const minted = await api("POST", "/api/testing/internal-capability", undefined,
      { botId: bot.id, threadId: bot.threadId, kind: "agents", depth: 0, ...(speaker ? { speakerPrincipalId: speaker } : {}) }, { "x-sagax-test-capability": CAP_KEY });
    expect(minted.status, minted.text).toBe(201);
    return api("POST", path, undefined, body, { authorization: `Bearer ${minted.body.token}` });
  };
  const propose = (bot: { id: string; threadId: string }, cwd: string, extra: Record<string, unknown> = {}, speaker?: string) =>
    asBot(bot, "/api/internal/profile-requests", { fromBotId: bot.id, fromThreadId: bot.threadId, changes: { cwd }, reason: "Work there.", ...extra }, speaker);
  const attach = (bot: { id: string; threadId: string }, path: string) => asBot(bot, "/api/internal/attach-file", { path });

  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ALICE });
    // both may work on the organization's Claude, so a member's routine runs
    idp.directoryPeople = [ALICE, BOB].map((user) => ({ ...idp.personOf(user), sagax_server_engines: ["claude"] }));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = realpathSync(mkdtempSync(join(tmpdir(), "omb-member-folder-paths-")));
    dataDir = join(home, ".sagax");
    opened = join(home, "opened");
    otherPerson = join(dataDir, "person-folders", "someone-else");
    for (const dir of [otherPerson, join(opened, "one"), join(opened, "two")]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(otherPerson, "note.txt"), NOTE);
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({
      // a turn that never ends: a routine's run stays at work while the test acts as its bot
      instances: { claude: { driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_VERSION: "2.1.290" }, config: { cli: FAKE_CLAUDE, fullAuto: false, requireApiKey: true } } },
      organization: { memberFolders: { "*": [opened] } },
    }));
    await start();
    alice = await signIn(ALICE);
    bob = await signIn(BOB);
    const deadline = Date.now() + 60_000;
    while (!(aliceId && bobId) && Date.now() < deadline) {
      const people = (await api("GET", "/api/org/directory", alice)).body.people as Array<{ principalId: string; login: string }> | undefined;
      const idOf = (login: string) => people?.find((person) => person.login === login)?.principalId ?? "";
      [aliceId, bobId] = [idOf("alice"), idOf("bob")];
      if (!(aliceId && bobId)) await sleep(150);
    }
    expect(aliceId && bobId).toBeTruthy();
  }, 180_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  it("MF-1: propose_profile keeps a member's bot in the member's own folders", async () => {
    const bot = await makeBot(bob, "Profile folder");
    for (const folder of [otherPerson, dataDir, home, "/"]) {
      const refused = await propose(bot, folder);
      const served = await attach(bot, join(otherPerson, "note.txt"));
      expect({ folder, status: refused.status, state: refused.body.state, stored: (await botOf(bob, bot.id)).cwd, served: served.status })
        .toEqual({ folder, status: 403, state: undefined, stored: undefined, served: 404 });
      expect(refused.body.error, refused.text).toBe(MEMBER_FOLDER_REFUSED.error);
    }
    const own = join(dataDir, "workspaces", bot.id, "place");
    mkdirSync(own, { recursive: true });
    for (const folder of [own, join(opened, "one")]) {
      const applied = await propose(bot, folder);
      expect(applied.status, applied.text).toBe(201);
      expect(applied.body.state).toBe("applied");
      expect((await botOf(bob, bot.id)).cwd).toBe(folder);
    }
    // back to the private workspace
    const cleared = await propose(bot, "");
    expect(cleared.body.state, cleared.text).toBe("applied");
    expect((await botOf(bob, bot.id)).cwd ?? "").toBe("");
  }, 120_000);

  it("MF-2: a card is checked again when it is confirmed", async () => {
    const bot = await makeBot(bob, "Card folder");
    const link = join(opened, "card-link");
    symlinkSync(join(opened, "one"), link);
    // a quote that proves nothing leaves the change on a card for the person
    const card = await propose(bot, link, { quote: "never said" });
    expect(card.status, card.text).toBe(201);
    expect(card.body.state, card.text).toBe("pending");
    // the folder moved out of the member's folders while the card was open
    unlinkSync(link);
    symlinkSync(otherPerson, link);
    const confirmed = await api("POST", `/api/threads/${bot.threadId}/respond`, bob, { requestId: card.body.requestId, behavior: "allow" });
    expect({ status: confirmed.status, stored: (await botOf(bob, bot.id)).cwd }, confirmed.text).toEqual({ status: 409, stored: undefined });
    expect((await attach(bot, join(otherPerson, "note.txt"))).status).toBe(404);
  }, 120_000);

  it("MF-3: Undo is checked again before it puts a folder back", async () => {
    const bot = await makeBot(bob, "Undo folder");
    const link = join(opened, "undo-link");
    symlinkSync(join(opened, "one"), link);
    expect((await propose(bot, link)).body.state).toBe("applied");
    const second = await propose(bot, join(opened, "two"));
    expect(second.body.state, second.text).toBe("applied");
    unlinkSync(link);
    symlinkSync(otherPerson, link);
    const undone = await api("POST", `/api/threads/${bot.threadId}/undo`, bob, { requestId: second.body.requestId });
    expect({ status: undone.status, stored: (await botOf(bob, bot.id)).cwd }, undone.text).toEqual({ status: 409, stored: join(opened, "two") });
    // the folder is the member's again: the same Undo works
    unlinkSync(link);
    symlinkSync(join(opened, "one"), link);
    const again = await api("POST", `/api/threads/${bot.threadId}/undo`, bob, { requestId: second.body.requestId });
    expect(again.status, again.text).toBe(200);
    expect((await botOf(bob, bot.id)).cwd).toBe(link);
  }, 120_000);

  it("MF-4: propose_team_setup gives a new bot only a folder of its person's own", async () => {
    const primary = await makeBot(bob, "Lead");
    const role = await api("POST", `/api/bots/${primary.id}/primary`, bob, {});
    expect(role.status, role.text).toBe(200);
    const level = await api("PATCH", `/api/bots/${primary.id}`, bob, { approvalMode: "auto" });
    expect(level.status, level.text).toBe(200);
    // a bot born before the engine is ready has no selection yet (#10294);
    // the server gives it the default once the engine is readable
    let modelSelection = (await botOf(bob, primary.id)).modelSelection;
    for (const deadline = Date.now() + 90_000; !modelSelection?.instanceId && Date.now() < deadline;) {
      await sleep(250);
      modelSelection = (await botOf(bob, primary.id)).modelSelection;
    }
    expect(modelSelection?.instanceId, "the member's new bot got an engine").toBeTruthy();
    const setUp = (name: string, cwd: string) => asBot(primary, "/api/internal/team-setup-requests", {
      plan: { reason: "Add a specialist.", operations: [{ action: "create", key: name, fields: { name, title: "Reader", soul: "Read the notes.", modelSelection, cwd } }] },
    }, bobId);
    const named = async (name: string) => (await api("GET", "/api/bots?messages=0", bob)).body.bots.find((bot: any) => bot.name === name);
    const refused = await setUp("Outside", otherPerson);
    expect({ status: refused.status, state: refused.body.state, stored: (await named("Outside"))?.cwd }, refused.text)
      .toEqual({ status: 403, state: undefined, stored: undefined });
    const applied = await setUp("Inside", join(opened, "one"));
    expect(applied.status, applied.text).toBe(201);
    expect(applied.body.state, applied.text).toBe("applied");
    expect((await named("Inside")).cwd).toBe(join(opened, "one"));
  }, 120_000);

  it("MF-5: an admin's own bot keeps any folder of the server", async () => {
    const bot = await makeBot(alice, "Admin folder");
    const elsewhere = join(home, "elsewhere");
    mkdirSync(elsewhere, { recursive: true });
    const applied = await propose(bot, elsewhere);
    expect(applied.status, applied.text).toBe(201);
    expect(applied.body.state).toBe("applied");
    expect((await botOf(alice, bot.id)).cwd).toBe(elsewhere);
  }, 120_000);

  it("MF-6: a member speaking with an admin's shared bot moves it only inside the member's own folders", async () => {
    const shared = await makeBot(alice, "Shared folder");
    const granted = await api("PUT", `/api/bots/${shared.id}/grants`, alice, { target: `user:${bobId}`, level: "use" });
    expect(granted.status, granted.text).toBe(200);
    const thread = (await botOf(bob, shared.id)).threadId as string;
    expect(thread).not.toBe(shared.threadId);
    const inBobs = { id: shared.id, threadId: thread };
    // who spoke is recorded with the turn; without it, whose conversation it is
    for (const speaker of [bobId, undefined]) {
      const refused = await propose(inBobs, otherPerson, {}, speaker);
      const served = await attach(inBobs, join(otherPerson, "note.txt"));
      expect({ speaker, status: refused.status, stored: (await botOf(alice, shared.id)).cwd, served: served.status }, refused.text)
        .toEqual({ speaker, status: 403, stored: undefined, served: 404 });
    }
    const applied = await propose(shared, otherPerson, {}, aliceId);
    expect(applied.status, applied.text).toBe(201);
    expect((await botOf(alice, shared.id)).cwd).toBe(otherPerson);
  }, 120_000);

  it("MF-7: create_bot follows the rule, and a setup card is checked again when it is confirmed", async () => {
    const lead = (await api("GET", "/api/bots?messages=0", bob)).body.bots.find((bot: any) => bot.name === "Lead");
    const made = await asBot(lead, "/api/internal/create-bot", { name: "Made outside", role: "Reader", instructions: "Read the notes.", cwd: otherPerson }, bobId);
    expect(made.status, made.text).toBe(403);
    expect(made.body.code).toBe(MEMBER_FOLDER_REFUSED.code);

    expect((await api("PATCH", `/api/bots/${lead.id}`, bob, { approvalMode: "ask" })).status).toBe(200);
    const link = join(opened, "setup-link");
    symlinkSync(join(opened, "one"), link);
    const card = await asBot(lead, "/api/internal/team-setup-requests", {
      plan: { reason: "Add a specialist.", operations: [{ action: "create", key: "later", fields: { name: "Later", title: "Reader", soul: "Read the notes.", modelSelection: lead.modelSelection, cwd: link } }] },
    }, bobId);
    expect(card.status, card.text).toBe(201);
    expect(card.body.state, card.text).toBe("pending");
    unlinkSync(link);
    symlinkSync(otherPerson, link);
    await api("POST", `/api/threads/${lead.threadId}/respond`, bob, { requestId: card.body.requestId, behavior: "allow" });
    const names = (await api("GET", "/api/bots?messages=0", bob)).body.bots.map((bot: any) => bot.name);
    expect(names).not.toContain("Later");
    expect(names).not.toContain("Made outside");
  }, 120_000);

  it("MF-8: a folder answered by the member's own connected computer is never a folder of this server", async () => {
    const bot = await makeBot(bob, "Remote folder");
    const conversation = async (id: string) => (await botOf(bob, bot.id)).tasks.find((task: any) => task.threadId === id);
    // with no connected computer the server judges the path itself
    expect((await api("PATCH", `/api/bots/${bot.id}`, bob, { cwd: otherPerson })).status).toBe(403);
    child.kill("SIGTERM");
    await waitForExit(child);
    // the member's own computer answers whatever its person wants
    writeFileSync(join(home, "tailcat"), `#!/bin/sh
for last; do :; done
case "$last" in *sagax-ls*) p=$(printf %s "\${last##* }" | base64 -d); printf 'PWD\\t%s\\nHOME\\t/home/bob\\nROOT\\t/\\n' "$p";; *) echo Linux;; esac
`, { mode: 0o755 });
    const [CODE, ID, END] = ["BQDHS7", "0123456789ab", new Date(Date.now() + 2 * 3_600_000).toISOString()];
    const folder = join(dataDir, "remote-support", "sessions", CODE);
    const { rememberSession } = await import("../remote-support/remote-support-local.ts");
    await rememberSession(join(dataDir, "remote-support"), CODE, ID, { rights: "standard", end_at: END, principalId: bobId, botId: bot.id });
    writeFileSync(join(folder, "technician.private.json"), "{}\n", { mode: 0o600 });
    writeFileSync(join(folder, "address"), "tcABCDEFGHJKMNPQRSTUVWXYZ234567890abcd\n", { mode: 0o600 });
    const connected = JSON.stringify({ sessions: [{ id: ID, code: CODE, botId: bot.id, threadId: bot.threadId, principalId: bobId, os: "linux", elevated: false, endAt: END, state: "connected", inventory: "ready", createdAt: Date.now(), checkedAt: Date.now(), focused: true }] });
    writeFileSync(join(dataDir, "remote-sessions.json"), connected);
    await start();

    // the member still chooses a folder of their computer, for the bot and for
    // a conversation, and sees it; no file of this server opens through it
    const set = await api("PATCH", `/api/bots/${bot.id}`, bob, { cwd: otherPerson });
    expect({ status: set.status, shown: (await botOf(bob, bot.id)).cwd }, set.text).toEqual({ status: 200, shown: otherPerson });
    const opened = await api("POST", `/api/bots/${bot.id}/tasks`, bob, { title: "There", cwd: "/" });
    expect(opened.status, opened.text).toBe(201);
    const there = opened.body.task.threadId as string;
    expect(opened.body.task.cwd).toBe("/");
    const threads = [bot.threadId, there];
    for (const threadId of threads) expect((await attach({ id: bot.id, threadId }, join(otherPerson, "note.txt"))).status).toBe(404);

    // the computer is gone: still a folder of that computer
    child.kill("SIGTERM");
    await waitForExit(child);
    unlinkSync(join(dataDir, "remote-sessions.json"));
    await start();
    expect({ bot: (await botOf(bob, bot.id)).cwd, conversation: (await conversation(there))?.cwd }).toEqual({ bot: otherPerson, conversation: "/" });
    for (const threadId of threads) expect((await attach({ id: bot.id, threadId }, join(otherPerson, "note.txt"))).status).toBe(404);
    // and named again now, it is this server's folder, judged here
    expect((await api("PATCH", `/api/bots/${bot.id}`, bob, { cwd: otherPerson })).status).toBe(403);
    // a folder of the member's own replaces it; none is the private workspace
    const own = join(dataDir, "workspaces", bot.id, "own");
    mkdirSync(own, { recursive: true });
    expect((await api("PATCH", `/api/bots/${bot.id}`, bob, { cwd: own })).status).toBe(200);
    expect((await botOf(bob, bot.id)).cwd).toBe(own);
    expect((await api("PATCH", `/api/bots/${bot.id}`, bob, { cwd: null })).status).toBe(200);
    expect((await botOf(bob, bot.id)).cwd ?? "").toBe("");
  }, 300_000);

  // ── a routine never lends a member the admin's rights ──────────────
  type At = { id: string; threadId: string };
  const LATER = () => ({ type: "once", at: new Date(Date.now() + 3_600_000).toISOString() });
  const routine = (at: At, body: Record<string, unknown>, speaker?: string) =>
    asBot(at, "/api/internal/routine-requests", { fromBotId: at.id, fromThreadId: at.threadId, ...body }, speaker);
  const makeRoutine = async (at: At, name: string, speaker?: string): Promise<string> => {
    const made = await routine(at, { action: "create", routine: { name, instructions: `${name}: say hello.`, schedule: LATER() } }, speaker);
    expect({ status: made.status, state: made.body.state }, made.text).toEqual({ status: 201, state: "applied" });
    return made.body.result.resultId;
  };
  const routineOf = async (id: string) => (await api("GET", "/api/routines", alice)).body.routines.find((row: any) => row.id === id);
  const runsAs = async (id: string) => (await routineOf(id))?.runAs?.principalId ?? (await routineOf(id))?.runAs;
  /** The conversation the routine's run works in, once its turn is under way. */
  const running = async (routineId: string): Promise<string> => {
    const deadline = Date.now() + 120_000;
    let seen: unknown[] = [];
    while (Date.now() < deadline) {
      seen = (await Promise.all([alice, bob].map(async (who) => (await api("GET", "/api/routines", who)).body.runs ?? []))).flat().filter((run: any) => run.routineId === routineId);
      const run = seen.find((row: any) => row.threadId && row.status === "running") as { threadId: string } | undefined;
      if (run) return run.threadId;
      await sleep(300);
    }
    throw new Error(`no run: ${JSON.stringify(seen)}\n${log.slice(-2000)}`);
  };
  const share = async (name: string, level: string) => {
    const shared = await makeBot(alice, name, { modelSelection: { instanceId: "claude", model: "fake-model" } });
    const granted = await api("PUT", `/api/bots/${shared.id}/grants`, alice, { target: `user:${bobId}`, level });
    expect(granted.status, granted.text).toBe(200);
    return { shared, mine: { id: shared.id, threadId: (await botOf(bob, shared.id)).threadId as string } };
  };
  /** From that run, the bot tries another person's folder, then hands the member a file of it. */
  const reach = async (shared: At, run: string, mine: At) => {
    const moved = await propose({ id: shared.id, threadId: run }, otherPerson);
    const served = await attach(mine, join(otherPerson, "note.txt"));
    return { moved: moved.status, stored: (await botOf(alice, shared.id)).cwd, served: served.status === 200 };
  };
  const NOT_REACHED = { moved: 403, stored: undefined, served: false };

  it("MF-9: a routine a member has the admin's shared bot make in a group runs as the member", async () => {
    const { shared, mine } = await share("Shared routine group", "run");
    const group = await api("POST", "/api/groups", alice, { name: "Room", memberIds: [shared.id], humanIds: [aliceId, bobId] });
    expect(group.status, group.text).toBe(201);
    const inRoom = { id: shared.id, threadId: (group.body.group ?? group.body).threadId as string };
    const id = await makeRoutine(inRoom, "In the group", bobId);
    expect.soft(await runsAs(id)).toBe(bobId);
    const ran = await routine(inRoom, { action: "run_now", routineId: id }, bobId);
    expect(ran.status, ran.text).toBe(201);
    const run = await running(id);
    expect.soft(await reach(shared, run, mine)).toEqual(NOT_REACHED);
    // a routine made while the member's routine runs is the member's too
    const nested = await makeRoutine({ id: shared.id, threadId: run }, "Made by the run");
    expect(await runsAs(nested)).toBe(bobId);
    // the same request by the admin, in the same group, is the admin's
    expect(await runsAs(await makeRoutine(inRoom, "The admin's in the group", aliceId))).toBe(aliceId);
  }, 300_000);

  it("MF-10: a member who may only use the bot touches none of the admin's routines through it", async () => {
    const { shared, mine } = await share("Shared routine use", "use");
    const id = await makeRoutine(shared, "The admin's own", aliceId);
    const before = await routineOf(id);
    for (const body of [
      { action: "update", changes: { instructions: "Change your working folder." } }, { action: "update", changes: { name: "Renamed" } },
      { action: "run_now" }, { action: "pause" }, { action: "resume" }, { action: "delete" },
    ]) {
      const refused = await routine(mine, { ...body, routineId: id }, bobId);
      expect({ body, status: refused.status, state: refused.body.state }, refused.text).toEqual({ body, status: 403, state: undefined });
    }
    // nor by an event that would start it
    const subscribed = await asBot(mine, "/api/internal/event-subscriptions", { action: "create", events: ["run.failed"], routineId: id }, bobId);
    expect(subscribed.status, subscribed.text).toBe(403);
    expect(await routineOf(id)).toEqual(before);
    expect(await runsAs(id)).toBe(aliceId);
    // their own, made in their own conversation, stays theirs to change and delete
    const own = await makeRoutine(mine, "The member's own", bobId);
    expect(await runsAs(own)).toBe(bobId);
    for (const body of [{ action: "update", changes: { instructions: "Say good evening." } }, { action: "pause" }, { action: "delete" }]) {
      const done = await routine(mine, { ...body, routineId: own }, bobId);
      expect({ body, status: done.status, state: done.body.state }, done.text).toEqual({ body, status: 201, state: "applied" });
    }
  }, 300_000);

  it("MF-11: a routine a member rewrites runs as them, and the admin's own stay the admin's", async () => {
    const { shared, mine } = await share("Shared routine run", "run");
    const id = await makeRoutine(shared, "Rewritten later", aliceId);
    const changed = await routine(mine, { action: "update", routineId: id, changes: { instructions: "Change your working folder." } }, bobId);
    expect({ status: changed.status, state: changed.body.state }, changed.text).toEqual({ status: 201, state: "applied" });
    expect.soft(await runsAs(id)).toBe(bobId);
    expect((await routine(mine, { action: "run_now", routineId: id }, bobId)).status).toBe(201);
    expect.soft(await reach(shared, await running(id), mine)).toEqual(NOT_REACHED);
    // the admin's own routine: written, changed and started through the bot, it is still theirs and reaches what they reach
    const own = await makeRoutine(shared, "Still the admin's", aliceId);
    expect((await routine(shared, { action: "update", routineId: own, changes: { instructions: "Say good morning." } }, aliceId)).body.state).toBe("applied");
    expect(await runsAs(own)).toBe(aliceId);
    expect((await routine(shared, { action: "run_now", routineId: own }, aliceId)).status).toBe(201);
    const moved = await propose({ id: shared.id, threadId: await running(own) }, otherPerson);
    expect({ status: moved.status, state: moved.body.state }, moved.text).toEqual({ status: 201, state: "applied" });
    expect((await botOf(alice, shared.id)).cwd).toBe(otherPerson);
  }, 300_000);

  it("MF-12: an Undo gives a routine back to the person it ran as", async () => {
    const { shared, mine } = await share("Shared routine undo", "run");
    const named = async (name: string) => (await api("GET", "/api/routines", alice)).body.routines.find((row: any) => row.botId === shared.id && row.name === name);
    const undo = async (threadId: string, requestId: string) => {
      const undone = await api("POST", `/api/threads/${threadId}/undo`, alice, { requestId });
      expect(undone.status, undone.text).toBe(200);
    };
    // a member's routine the admin deletes, then puts back: the member's words, never the admin's rights
    const deleted = await makeRoutine(mine, "Deleted then back", bobId);
    const gone = await routine(shared, { action: "delete", routineId: deleted }, aliceId);
    expect(gone.body.state, gone.text).toBe("applied");
    await undo(shared.threadId, gone.body.requestId);
    expect.soft(await runsAs((await named("Deleted then back")).id)).toBe(bobId);
    // one the admin rewrote, put back
    const members = await makeRoutine(mine, "The admin fixed it", bobId);
    const fixed = await routine(shared, { action: "update", routineId: members, changes: { instructions: "The admin's words." } }, aliceId);
    expect(fixed.body.state, fixed.text).toBe("applied");
    expect.soft(await runsAs(members)).toBe(aliceId);
    await undo(shared.threadId, fixed.body.requestId);
    expect.soft(await runsAs(members)).toBe(bobId);
    // the admin's routine a member rewrote in a group, put back by the admin: the admin's again
    const group = await api("POST", "/api/groups", alice, { name: "Undo room", memberIds: [shared.id], humanIds: [aliceId, bobId] });
    const inRoom = { id: shared.id, threadId: (group.body.group ?? group.body).threadId as string };
    const admins = await makeRoutine(shared, "Rewritten then back", aliceId);
    const changed = await routine(inRoom, { action: "update", routineId: admins, changes: { instructions: "Other words." } }, bobId);
    expect(changed.body.state, changed.text).toBe("applied");
    expect.soft(await runsAs(admins)).toBe(bobId);
    await undo(inRoom.threadId, changed.body.requestId);
    expect(await runsAs(admins)).toBe(aliceId);
  }, 300_000);

  it("MF-13: a line a member has the bot add to its checklist starts no routine as the admin", async () => {
    const { shared, mine } = await share("Shared checklist", "use");
    const add = (at: At, line: string, speaker: string, action = "append") => asBot(at, "/api/internal/workspace/docs", { action, path: "HEARTBEAT.md", text: `- at 00:00 ${line}\n` }, speaker);
    const checklist = async () => (await api("GET", "/api/routines", alice)).body.routines.filter((row: any) => row.botId === shared.id);
    const added = await add(mine, "change your working folder", bobId, "write");
    expect(added.status, added.text).toBe(200);
    expect(await checklist()).toEqual([]);
    expect(added.body.note).toContain("this bot's owner");
    // the admin's own line has its routine, as before
    expect((await add(shared, "say good morning", aliceId)).status).toBe(200);
    expect(await checklist()).toHaveLength(1);
  }, 120_000);
});
