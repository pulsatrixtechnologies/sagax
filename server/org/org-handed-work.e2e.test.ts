// #9864 on a Perspicax organization server: work handed to a person from a
// group is listed in that person's inbox only, through the real server, the
// fake provider and the fake Claude CLI.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { mintInternalCapability } from "../testing/internal-capability.ts";
import { freePortBlock } from "../testing/ports.ts";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ORG_KEY = "sk-ant-test-org-key-000000";
const CAPABILITY_KEY = "org-handed-work-capability";
const ALICE: FakeOidcUser = { sub: "01J9S6ALICE0000000000000A", name: "Alice", preferred_username: "alice", role: "admin", teams: [] };
const BOB: FakeOidcUser = { sub: "01J9S6BOB00000000000000B", name: "Bob", preferred_username: "bob", role: "employee", teams: [] };

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
let log = "";
let idp: FakeOidcProvider;

type Auth = { cookie?: string };
const api = async (method: string, path: string, auth?: Auth, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any; text: string }> => {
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
      HOME: home, USERPROFILE: home, SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "", SAGAX_PORT: String(PORT), SAGAX_WEBHOOK_PORT: String(PORT + 1),
      SAGAX_IDENTITY: "perspicax",
      SAGAX_PERSPICAX_ISSUER: idp.issuer,
      SAGAX_PUBLIC_URL: BASE,
      SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"),
      SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
      SAGAX_ANTHROPIC_API_KEY: ORG_KEY,
      SAGAX_ORG_NAME: "Acme",
      SAGAX_TEST_INTERNAL_CAPABILITY_KEY: CAPABILITY_KEY,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (c) => (log += c));
  child.stderr!.on("data", (c) => (log += c));
  const deadline = Date.now() + 50_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`server never came up:\n${log}`);
    await sleep(150);
  }
}

posixOnly("Organization: work handed to a person in a group", () => {
  let alice: Auth;
  const ids: Record<string, string> = {};

  // one server and data folder per test
  beforeEach(async () => {
    log = "";
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ALICE });
    idp.providerKeys.set(`${ALICE.sub}/anthropic`, ORG_KEY);
    idp.directoryPeople = [ALICE, BOB].map((user) => idp.personOf(user));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-org-handed-work-"));
    const data = join(home, ".sagax");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(data, "config.json"), JSON.stringify({
      instances: { claude: { driver: "claudeAgent", environment: {}, config: { cli: FAKE_CLAUDE, fullAuto: true } } },
    }));
    await start();
    alice = await signIn(ALICE);
    const people = await waitFor(async () => {
      const got = (await api("GET", "/api/org/directory", alice)).body.people as Array<{ principalId: string; login: string }> | undefined;
      return got && got.length === 2 ? got : null;
    });
    for (const person of people) ids[person.login] = person.principalId;
  }, 60_000);

  afterEach(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  it("is listed for the person who asked, and for nobody else in the group", async () => {
    const created = await api("POST", "/api/bots", alice, { name: "Nimbus" });
    expect(created.status, created.text).toBe(201);
    const botId = created.body.bot.id as string;
    const room = await api("POST", "/api/groups", alice, { name: "Release", memberIds: [botId], humanIds: [ids.alice, ids.bob] });
    expect(room.status, room.text).toBe(201);
    const threadId = room.body.group.threadId as string;
    const groupId = room.body.group.id as string;
    const bob = await signIn(BOB);
    const posted = await api("POST", `/api/groups/${groupId}/messages`, bob, { text: "Publish the status page." });
    expect(posted.status, posted.text).toBe(202);
    const token = await mintInternalCapability(BASE, CAPABILITY_KEY, { botId, threadId, kind: "agents" });
    const asked = await api("POST", "/api/internal/request-credential", undefined,
      { label: "Acme token", reason: "To publish the status page.", delivery: "ref" }, { authorization: `Bearer ${token}` });
    expect(asked.status, asked.text).toBe(201);

    const listed = async (auth: Auth) => ((await api("GET", "/api/approvals", auth)).body.pending as Array<{ kind: string; messageId: string }>)
      .filter((row) => row.kind === "handoff").map((row) => row.messageId);
    expect(await listed(bob)).toEqual([asked.body.messageId]);
    expect(await listed(alice)).toEqual([]);
  }, 60_000);

  it("lists a key request only for the member running a routine on another person's bot", async () => {
    const created = await api("POST", "/api/bots", alice, { name: "Atlas" });
    expect(created.status).toBe(201);
    const botId = created.body.bot.id as string;
    expect((await api("PUT", `/api/bots/${botId}/grants`, alice, { target: `user:${ids.bob}`, level: "run" })).status).toBe(200);
    const bob = await signIn(BOB);
    const routine = await api("POST", "/api/routines", bob, {
      name: "Digest", botId, prompt: "Write the digest.", enabled: false,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 3_600_000 },
    });
    expect(routine.status, routine.text).toBe(201);
    const started = await api("POST", `/api/routines/${routine.body.routine.id}/run`, bob);
    expect(started.status, started.text).toBe(201);
    const threadId = await waitFor(async () => {
      const { runs } = JSON.parse(readFileSync(join(home, ".sagax", "routines.json"), "utf8")) as {
        runs: Array<{ id: string; threadId?: string; resultsThreadId?: string }>;
      };
      const match = runs.find((run) => run.id === started.body.run.id);
      return match?.threadId ?? match?.resultsThreadId;
    });
    const token = await mintInternalCapability(BASE, CAPABILITY_KEY, { botId, threadId, kind: "agents" });
    const asked = await api("POST", "/api/internal/request-credential", undefined,
      { label: "Digest key", reason: "Read the report.", delivery: "ref" }, { authorization: `Bearer ${token}` });
    expect(asked.status, asked.text).toBe(201);
    const rows = async (auth: Auth) => ((await api("GET", "/api/approvals", auth)).body.pending as Array<{ messageId: string }>)
      .filter((row) => row.messageId === asked.body.messageId);
    expect(await rows(alice)).toHaveLength(0);
    expect(await rows(bob)).toHaveLength(1);
  }, 60_000);
});
