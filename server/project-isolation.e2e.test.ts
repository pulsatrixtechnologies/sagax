// Project folders are a person's own (M-20261216-012), on an organization
// server, through the real server and the fake provider:
//
//   PI-1  another person (an org admin with a grant) never receives the
//         project sub-object, cannot patch, delete or reorder a folder
//         that carries one; the person still can
//   PI-2  a place is checked where it lives: a cloud folder outside the
//         member's own server folders is refused, the resolved path is
//         stored, and a computer place must name one of the person's
//         computers
//   PI-3  the bot path files only folders the person may see, by the same
//         rule as the routes, and never names a hidden project folder
//   PI-4  the route wiring: another person's thread is refused into a
//         project on create and on move, and accepted into a plain folder
//   PI-5  a project's instructions and files: absent to another person on
//         every content route and in the bot's Files (tree and download),
//         and workspace_read of projects/ answers the project person's
//         turn only; attach_file and a bot's send_prompt files (ask_bot,
//         delegate_bot) leave them out of another person's thread, by any
//         spelling, and keep them in the person's own (a chat link:
//         server/routes/threads-http.test.ts)
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "./testing/fake-oidc-provider.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ORG_KEY = "sk-ant-test-org-key";
const CAP_KEY = "projone-isolation-test-capability-key-0123456789";
const ALICE: FakeOidcUser = { sub: "01J9PTALICE0000000000000A", email: "alice@example.test", name: "Alice", preferred_username: "alice", role: "employee" };
const BOB: FakeOidcUser = { sub: "01J9PTBOB00000000000000B", email: "bob@example.test", name: "Bob", preferred_username: "bob", role: "employee" };
const DAVE: FakeOidcUser = { sub: "01J9PTDAVE00000000000000D", email: "dave@example.test", name: "Dave", preferred_username: "dave", role: "admin" };

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
let dataDir: string;
let log = "";
let idp: FakeOidcProvider;

type Auth = { cookie: string };
const api = async (method: string, path: string, auth?: Auth, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: any; text: string }> => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(auth?.cookie ? { cookie: auth.cookie } : {}),
      ...headers,
    },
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

async function waitFor<T>(read: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out. server log:\n${log.slice(-3000)}`);
    await sleep(150);
  }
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
      SAGAX_ANTHROPIC_API_KEY: ORG_KEY,
      SAGAX_ORG_NAME: "Acme",
      SAGAX_TEST_INTERNAL_CAPABILITY_KEY: CAP_KEY,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (c) => (log += c));
  child.stderr!.on("data", (c) => (log += c));
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`server never came up:\n${log.slice(-3000)}`);
    await sleep(150);
  }
}

const mintedToken = async (botId: string, threadId: string) => {
  const minted = await api("POST", "/api/testing/internal-capability", undefined, { botId, threadId, kind: "agents", depth: 0 }, { "x-openmausbot-test-capability": CAP_KEY });
  expect(minted.status, minted.text).toBe(201);
  return { authorization: `Bearer ${minted.body.token}` };
};

posixOnly("Project folders stay the person's own on an organization server", () => {
  let alice: Auth;
  let ids: Record<"alice" | "bob" | "dave", string>;
  let botId = "";
  let nimbusId = "";
  let readingId = "";

  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ALICE });
    idp.directoryPeople = [ALICE, BOB, DAVE].map((user) => idp.personOf(user));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-project-isolation-"));
    dataDir = join(home, ".openmausbot");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({
      instances: { claude: { driver: "claudeAgent", config: { cli: FAKE_CLAUDE, fullAuto: true } } },
    }));
    await start();
    alice = await signIn(ALICE);
    const people = await waitFor(async () => {
      const got = await api("GET", "/api/org/directory", alice);
      const list = got.body.people as Array<{ principalId: string; login: string }> | undefined;
      return list && list.length === 3 ? list : null;
    });
    const idOf = (login: string) => people.find((person) => person.login === login)!.principalId;
    ids = { alice: idOf("alice"), bob: idOf("bob"), dave: idOf("dave") };

    const created = await api("POST", "/api/bots", alice, { name: "Proj one" });
    expect(created.status, created.text).toBe(201);
    botId = created.body.bot.id;
    // a folder inside the person's own bot workspace on the server
    mkdirSync(join(dataDir, "workspaces", botId, "place"), { recursive: true });
    const folders = await api("POST", `/api/bots/${botId}/projects`, alice, { name: "Nimbus" });
    nimbusId = folders.body.project.id;
    readingId = (await api("POST", `/api/bots/${botId}/projects`, alice, { name: "Reading" })).body.project.id;
    const seeded = await api("PATCH", `/api/bots/${botId}/projects/${nimbusId}`, alice, {
      project: { description: "private plans", place: { where: "cloud", folder: join(dataDir, "workspaces", botId, "place") } },
    });
    expect(seeded.status, seeded.text).toBe(200);
    expect(seeded.body.project.project.description).toBe("private plans");
    // share the bot with bob and dave so they hold a copy to leak from
    for (const person of [ids.bob, ids.dave]) {
      const granted = await api("POST", `/api/bots/${botId}/direct-grants`, alice, { userId: person });
      expect(granted.status, granted.text).toBe(200);
    }
  }, 60_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  it("PI-1: another person never receives, changes, deletes or reorders a project folder", async () => {
    const dave = await signIn(DAVE);
    const listed = await api("GET", "/api/bots?messages=0", dave);
    const davesBot = listed.body.bots.find((bot: any) => bot.id === botId);
    expect(davesBot, "dave holds a copy of the shared bot").toBeTruthy();
    expect(JSON.stringify(davesBot.projects)).not.toContain("private plans");
    expect(davesBot.projects.some((folder: any) => folder.id === nimbusId)).toBe(false);

    // a folder that carries a project is absent to him
    expect((await api("PATCH", `/api/bots/${botId}/projects/${nimbusId}`, dave, { name: "X" })).status).toBe(404);
    expect((await api("DELETE", `/api/bots/${botId}/projects/${nimbusId}`, dave)).status).toBe(404);
    expect((await api("PATCH", `/api/bots/${botId}/projects/${nimbusId}`, dave, { project: { description: "y" } })).status).toBe(404);
    // out of the reorder permutation, and out of its response
    expect((await api("PATCH", `/api/bots/${botId}/projects/order`, dave, { projectIds: [readingId, nimbusId] })).status).toBe(400);
    const aliceView = await api("GET", "/api/bots?messages=0", alice);
    expect(aliceView.body.bots.find((bot: any) => bot.id === botId).projects.map((folder: any) => folder.id)).toEqual([nimbusId, readingId]);
    // he orders the folders he sees; the project keeps its place, unnamed to him
    const ordered = await api("PATCH", `/api/bots/${botId}/projects/order`, dave, { projectIds: [readingId] });
    expect(ordered.status, ordered.text).toBe(200);
    expect(ordered.body.projects.map((folder: any) => folder.id)).toEqual([readingId]);
    expect(JSON.stringify(ordered.body)).not.toContain("private plans");
    expect((await api("GET", "/api/bots?messages=0", alice)).body.bots.find((bot: any) => bot.id === botId).projects.map((folder: any) => folder.id)).toEqual([nimbusId, readingId]);
    // the plain folder stays his to edit, without any project sub-object
    const plain = await api("PATCH", `/api/bots/${botId}/projects/${readingId}`, dave, { name: "Reading" });
    expect(plain.status).toBe(200);
    expect(plain.body.project).not.toHaveProperty("project");
  });

  it("PI-2: a place is checked where it lives, never on the server disk for a computer", async () => {
    const outside = join(home, "outside");
    mkdirSync(outside, { recursive: true });
    const refused = await api("PATCH", `/api/bots/${botId}/projects/${nimbusId}`, alice, {
      project: { place: { where: "cloud", folder: outside } },
    });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("folder_outside_own_space");

    // the resolved path is stored, not the raw text
    const raw = join(dataDir, "workspaces", botId, "place") + "/./";
    const normalized = await api("PATCH", `/api/bots/${botId}/projects/${nimbusId}`, alice, {
      project: { place: { where: "cloud", folder: raw } },
    });
    expect(normalized.status, normalized.text).toBe(200);
    expect(normalized.body.project.project.place.folder).toBe(resolve(join(dataDir, "workspaces", botId, "place")));

    // a computer place must name one of the person's own computers
    const unknownDevice = await api("PATCH", `/api/bots/${botId}/projects/${nimbusId}`, alice, {
      project: { place: { where: "this_computer", device: "a-computer-that-is-not-alices", folder: join(dataDir, "workspaces", botId, "place") } },
    });
    expect(unknownDevice.status).toBe(400);
    expect(unknownDevice.body.code).toBe("project_place_device_unknown");
    const noDevice = await api("PATCH", `/api/bots/${botId}/projects/${nimbusId}`, alice, {
      project: { place: { where: "this_computer", folder: join(dataDir, "workspaces", botId, "place") } },
    });
    expect(noDevice.status).toBe(400);
    expect(noDevice.body.code).toBe("project_place_device_required");
  });

  it("PI-3: the bot path files only folders the person may see", async () => {
    const bob = await signIn(BOB);
    const listed = await api("GET", "/api/bots?messages=0", bob);
    const bobsBot = listed.body.bots.find((bot: any) => bot.id === botId);
    expect(JSON.stringify(bobsBot.projects)).not.toContain("private plans");

    const opened = await api("POST", `/api/bots/${botId}/tasks`, bob, { title: "Bob's thread" });
    expect(opened.status, opened.text).toBe(201);
    const bobToken = await mintedToken(botId, opened.body.task.threadId);
    const refused = await api("POST", "/api/internal/threads", undefined, { title: "File it", message: "Put this in the project folder.", folder: "Nimbus" }, bobToken);
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain("the folders are: Reading");
    // the plain folder takes it, by name
    const accepted = await api("POST", "/api/internal/threads", undefined, { title: "File it", message: "Put this in the plain folder.", folder: "reading" }, bobToken);
    expect(accepted.status, accepted.text).toBe(201);
    expect(accepted.body.threadId).toBeTruthy();
    // the project's person files into the project folder
    const aliceBot = (await api("GET", "/api/bots?messages=0", alice)).body.bots.find((bot: any) => bot.id === botId);
    const aliceToken = await mintedToken(botId, aliceBot.threadId);
    const forAlice = await api("POST", "/api/internal/threads", undefined, { title: "Project thread", message: "Work in the project folder.", folder: "Nimbus" }, aliceToken);
    expect(forAlice.status, forAlice.text).toBe(201);
  });

  it("PI-4: another person's thread is refused into a project and accepted into a plain folder", async () => {
    const bob = await signIn(BOB);
    const listed = await api("GET", "/api/bots?messages=0", bob);
    const bobThread = listed.body.bots.find((bot: any) => bot.id === botId).tasks.find((task: any) => !task.projectId);
    const onCreate = await api("POST", `/api/bots/${botId}/tasks`, bob, { title: "Into the project", projectId: nimbusId });
    expect(onCreate.status).toBe(400);
    const onMove = await api("PATCH", `/api/bots/${botId}/tasks/${bobThread.threadId}`, bob, { projectId: nimbusId });
    expect(onMove.status).toBe(400);
    const plainMove = await api("PATCH", `/api/bots/${botId}/tasks/${bobThread.threadId}`, bob, { projectId: readingId });
    expect(plainMove.status, plainMove.text).toBe(200);
    expect(plainMove.body.task.projectId).toBe(readingId);
  });

  it("PI-5: a project's instructions and files are its person's own", async () => {
    const saved = await api("PUT", `/api/bots/${botId}/projects/${nimbusId}/instructions`, alice, { text: "# Nimbus\n- Answer in French." });
    expect(saved.status, saved.text).toBe(200);
    expect(saved.body.project.project.instructions.bytes).toBe(28);
    const upload = await fetch(`${BASE}/api/bots/${botId}/projects/${nimbusId}/files?name=brief.md`, { method: "POST", headers: { cookie: alice.cookie, "content-type": "application/octet-stream" }, body: "Nimbus brief" });
    expect(upload.status).toBe(201);
    const content = await api("GET", `/api/bots/${botId}/projects/${nimbusId}/content`, alice);
    expect(content.body.files.map((file: any) => file.name)).toEqual(["brief.md"]);
    expect(content.body.instructions.text).toContain("Answer in French");

    // to anyone else the project is absent, whatever the route
    const dave = await signIn(DAVE);
    expect((await api("GET", `/api/bots/${botId}/projects/${nimbusId}/content`, dave)).status).toBe(404);
    expect((await api("PUT", `/api/bots/${botId}/projects/${nimbusId}/instructions`, dave, { text: "x" })).status).toBe(404);
    expect((await api("DELETE", `/api/bots/${botId}/projects/${nimbusId}/files?name=brief.md`, dave)).status).toBe(404);
    const davesCopy = (await api("GET", "/api/bots?messages=0", dave)).body.bots.find((bot: any) => bot.id === botId);
    expect(JSON.stringify(davesCopy.projects)).not.toContain("instructions");
    // nor in the bot's Files, which an admin or an edit grant opens: not listed, never served
    const davesFiles = await api("GET", `/api/bots/${botId}/workspace`, dave);
    expect(davesFiles.status, davesFiles.text).toBe(200);
    expect(davesFiles.body.entries.map((entry: any) => entry.path).filter((shown: string) => shown.startsWith("projects"))).toEqual([]);
    const download = (file: string) => `/api/bots/${botId}/workspace/download?path=${encodeURIComponent(file)}`;
    for (const file of [`projects/${nimbusId}/INSTRUCTIONS.md`, `projects/${nimbusId}/files/brief.md`]) {
      const served = await api("GET", download(file), dave);
      expect(served.status, file).toBe(404);
      expect(served.text).not.toMatch(/Answer in French|Nimbus brief/);
    }
    // the person still finds them there
    const alicesFiles = await api("GET", `/api/bots/${botId}/workspace`, alice);
    expect(alicesFiles.body.entries.map((entry: any) => entry.path)).toContain(`projects/${nimbusId}/INSTRUCTIONS.md`);
    expect((await api("GET", download(`projects/${nimbusId}/files/brief.md`), alice)).text).toBe("Nimbus brief");

    // workspace_read of projects/: the person's own thread reads it, another person's thread gets nothing
    const bob = await signIn(BOB);
    const bobThread = (await api("GET", "/api/bots?messages=0", bob)).body.bots.find((bot: any) => bot.id === botId).tasks[0].threadId;
    const path = `/api/internal/workspace/read?path=${encodeURIComponent(`projects/${nimbusId}/INSTRUCTIONS.md`)}`;
    const bobRead = await api("GET", path, undefined, undefined, await mintedToken(botId, bobThread));
    expect(bobRead.body).toMatchObject({ exists: false });
    expect(bobRead.text).not.toContain("Answer in French");
    // nor a page made from that file in his thread (propose_page path, the same rule)
    const bobPage = await api("POST", "/api/internal/options-card", undefined, { tool: "propose_page", title: "Notes", kind: "markdown", path: `projects/${nimbusId}/INSTRUCTIONS.md` }, await mintedToken(botId, bobThread));
    expect(bobPage.status, bobPage.text).toBe(404);
    expect(bobPage.text).not.toContain("Answer in French");
    const aliceBot = (await api("GET", "/api/bots?messages=0", alice)).body.bots.find((bot: any) => bot.id === botId);
    const aliceRead = await api("GET", path, undefined, undefined, await mintedToken(botId, aliceBot.threadId));
    expect(aliceRead.body.text).toContain("Answer in French");
  });

  it("PI-5: attach_file and send_prompt files leave a project's files out of another person's thread", async () => {
    // brief.md was added by the case above
    const bob = await signIn(BOB);
    const bobThread = (await api("GET", "/api/bots?messages=0", bob)).body.bots.find((bot: any) => bot.id === botId).tasks[0].threadId as string;
    const aliceThread = (await api("GET", "/api/bots?messages=0", alice)).body.bots.find((bot: any) => bot.id === botId).threadId as string;
    const workspace = join(dataDir, "workspaces", botId);
    const brief = join(workspace, "projects", nimbusId, "files", "brief.md");
    const spellings = [`projects/${nimbusId}/files/brief.md`, `Projects/${nimbusId}/files/brief.md`, `projectſ/${nimbusId}/files/brief.md`, brief];

    // attach_file
    const attach = async (threadId: string, path: string) => api("POST", "/api/internal/attach-file", undefined, { path }, await mintedToken(botId, threadId));
    for (const path of spellings) {
      const refused = await attach(bobThread, path);
      expect(refused.status, `${path}: ${refused.text}`).toBe(404);
      expect(refused.text).not.toContain("Nimbus brief");
    }
    const attached = await attach(aliceThread, `projects/${nimbusId}/files/brief.md`);
    expect(attached.status, attached.text).toBe(200);

    // send_prompt files from the bot (ask_bot, delegate_bot): to the person's other bot
    const other = await api("POST", "/api/bots", alice, { name: "Proj two" });
    expect(other.status, other.text).toBe(201);
    const send = async (threadId: string, file: string) => api("POST", "/api/internal/agent-api/send_prompt", undefined,
      { agent_id: other.body.bot.id, prompt: "Read the brief.", mode: "async", files: [file] }, await mintedToken(botId, threadId));
    const sent = await send(aliceThread, `projects/${nimbusId}/files/brief.md`);
    expect(sent.status, sent.text).toBe(200);
    expect(sent.body).toMatchObject({ accepted: true, files: 1 });
    for (const file of spellings.slice(0, 3)) {
      const refused = await send(bobThread, file);
      expect(refused.status, `${file}: ${refused.text}`).toBe(404);
      expect(refused.text).toContain("file_not_found");
    }
  }, 60_000);
});