// The working-folder right refusal (#8266): "Choosing a working folder needs
// the right to choose your bots' working folder" (folders.botWorkingFolder)
// on an organization server, where a person sheet `sagax_bots: use` takes the
// folder key with the other bot-owner keys (server/org/org-permissions.ts).
// Through the real server and the fake Perspicax directory:
//
//   WF-1  a project place (server/routes/bots-core-projects.ts): a member
//         without the folder right is refused 403, the folder keeps no place,
//         and back to "manage" the same place is his to pick
//   WF-2  a task's folder (server/routes/bots-core-tasks.ts): the new task's
//         cwd is refused the same way, no task is created, and back to
//         "manage" the same task opens in that folder
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { freePortBlock } from "../testing/ports.ts";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ORG_KEY = "sk-ant-test-org-key-000000";
const ALICE: FakeOidcUser = { sub: "01J9PWALICE000000000000A", name: "Alice", preferred_username: "alice", role: "admin", teams: [] };
const BOB: FakeOidcUser = { sub: "01J9PWBOb000000000000B", name: "Bob", preferred_username: "bob", role: "employee", teams: [] };
const FOLDER_KEY = "folders.botWorkingFolder";

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home = "";
let dataDir = "";
let log = "";
let idp: FakeOidcProvider;

type Auth = { cookie?: string };
const api = async (method: string, path: string, auth?: Auth, body?: unknown): Promise<{ status: number; body: any; text: string }> => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(auth?.cookie ? { cookie: auth.cookie } : {}) },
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

/** A sign-in refreshes the directory, but fire and forget, and a call while
 * one refresh runs joins it: sign in again until the viewer shows the change. */
async function signInUntil(user: FakeOidcUser, ready: (viewer: Record<string, unknown>) => boolean): Promise<Auth> {
  return waitFor(async () => {
    const auth = await signIn(user);
    return ready((await api("GET", "/api/config", auth)).body.viewer) ? auth : null;
  });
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

/** Give Bob a person sheet narrowing (undefined: none, the member defaults). */
function setBob(rights: "manage" | "use" | undefined) {
  idp.directoryPeople = [ALICE, BOB].map((user) => ({
    ...idp.personOf(user),
    ...(user === BOB && rights ? { sagax_bots: rights } : {}),
  }));
}

async function start() {
  child = spawn(process.execPath, ["--experimental-strip-types", join(SERVER_DIR, "index.ts")], {
    cwd: join(SERVER_DIR, ".."),
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      HOME: home, USERPROFILE: home, SAGAX_PORT: String(PORT), SAGAX_WEBHOOK_PORT: String(PORT + 1),
      SAGAX_IDENTITY: "perspicax",
      SAGAX_PERSPICAX_ISSUER: idp.issuer,
      SAGAX_PUBLIC_URL: BASE,
      SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"),
      // the directory refreshes at boot and at every sign-in only
      SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
      SAGAX_ANTHROPIC_API_KEY: ORG_KEY,
      SAGAX_ORG_NAME: "Acme",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (c) => (log += c));
  child.stderr!.on("data", (c) => (log += c));
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server never came up:\n${log}`);
    await sleep(150);
  }
}

posixOnly("Working-folder right on an organization server (#8266)", () => {
  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ALICE });
    setBob(undefined);
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-working-folder-right-"));
    dataDir = join(home, ".sagax");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({
      instances: { claude: { driver: "claudeAgent", config: { cli: FAKE_CLAUDE, fullAuto: true } } },
    }));
    await start();
    // wait for the boot directory so both people are listed
    const alice = await signIn(ALICE);
    await waitFor(async () => {
      const got = (await api("GET", "/api/org/directory", alice)).body.people as Array<{ login: string }> | undefined;
      return got && got.length === 2 ? got : null;
    });
  }, 60_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  it("WF-1: a project place is refused to a member without the folder right, and nothing is stored", async () => {
    // Bob owns the bot and its folder while he can manage bots
    setBob(undefined);
    let bob = await signInUntil(BOB, (viewer) => viewer.botsReadOnly !== true);
    const bot = await api("POST", "/api/bots", bob, { name: "Folders" });
    expect(bot.status, bot.text).toBe(201);
    const botId = bot.body.bot.id as string;
    const place = join(dataDir, "workspaces", botId, "place");
    mkdirSync(place, { recursive: true });
    const folder = await api("POST", `/api/bots/${botId}/projects`, bob, { name: "Nimbus" });
    expect(folder.status, folder.text).toBe(201);
    const folderId = folder.body.project.id as string;

    // sagax_bots "use" takes the folder key with the bot-owner keys
    setBob("use");
    bob = await signInUntil(BOB, (viewer) => viewer.botsReadOnly === true);
    expect((await api("GET", "/api/config", bob)).body.viewer.permissions).not.toContain(FOLDER_KEY);

    const refused = await api("PATCH", `/api/bots/${botId}/projects/${folderId}`, bob, {
      project: { place: { where: "cloud", folder: place } },
    });
    // Refused 403: on this route the ownership gate answers first for a
    // member without bots.create (sagax_bots "use" takes it too), and the
    // folder-right gate stands behind it for anyone who passes.
    expect(refused.status, refused.text).toBe(403);

    // nothing stored: the folder carries no place
    const listed = (await api("GET", "/api/bots?messages=0", bob)).body.bots.find((b: any) => b.id === botId);
    expect(listed.projects.find((f: any) => f.id === folderId)?.project?.place).toBeUndefined();

    // back to "manage" the same place is his to choose, and is stored resolved
    setBob("manage");
    bob = await signInUntil(BOB, (viewer) => viewer.botsReadOnly !== true);
    const allowed = await api("PATCH", `/api/bots/${botId}/projects/${folderId}`, bob, {
      project: { place: { where: "cloud", folder: place } },
    });
    expect(allowed.status, allowed.text).toBe(200);
    expect(allowed.body.project.project.place.folder).toBe(resolve(place));
  }, 120_000);

  it("WF-2: a task's folder is refused the same way, and no task is created", async () => {
    setBob("manage");
    let bob = await signInUntil(BOB, (viewer) => viewer.botsReadOnly !== true);
    const bot = await api("POST", "/api/bots", bob, { name: "Task folder" });
    expect(bot.status, bot.text).toBe(201);
    const botId = bot.body.bot.id as string;
    const place = join(dataDir, "workspaces", botId, "place");
    mkdirSync(place, { recursive: true });
    const before = ((await api("GET", "/api/bots?messages=0", bob)).body.bots.find((b: any) => b.id === botId).tasks as any[]).length;

    setBob("use");
    bob = await signInUntil(BOB, (viewer) => viewer.botsReadOnly === true);
    expect((await api("GET", "/api/config", bob)).body.viewer.permissions).not.toContain(FOLDER_KEY);

    const refused = await api("POST", `/api/bots/${botId}/tasks`, bob, { title: "No folder", cwd: place });
    expect(refused.status, refused.text).toBe(403);
    expect(refused.body).toMatchObject({ error: "forbidden", permission: FOLDER_KEY });

    // nothing stored: no new task, none with a folder
    const after = (await api("GET", "/api/bots?messages=0", bob)).body.bots.find((b: any) => b.id === botId);
    expect(after.tasks).toHaveLength(before);
    expect(after.tasks.some((t: any) => t.cwd)).toBe(false);

    // back to "manage" the same task opens in that folder
    setBob("manage");
    bob = await signInUntil(BOB, (viewer) => viewer.botsReadOnly !== true);
    const allowed = await api("POST", `/api/bots/${botId}/tasks`, bob, { title: "In place", cwd: place });
    expect(allowed.status, allowed.text).toBe(201);
    expect(allowed.body.task.cwd).toBe(resolve(place));
  }, 120_000);
});