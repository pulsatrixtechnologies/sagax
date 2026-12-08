// D-20261207-039 through the real server: an administrator names her own
// Claude sign-in as the organization's account for bots in the console, and
// names Nimbus, a member's bot. Nimbus's routine then runs from her folder,
// never from its owner's own sign-in; a chat turn with Nimbus keeps today's
// who pays (D-20261207-042); with the account signed out the routine waits
// and its owner's account is never touched (D-20261207-043); the owner takes
// the bot off it without an admin (D-20261207-044).
//
// Fixture: Erin (organization admin) and Ada (member), both signed in to
// their own Claude subscription on this server; the fake Claude CLI logs
// every turn (FAKE_CLAUDE_DUMP_LOG) with its CLAUDE_CONFIG_DIR.
import { spawn, type ChildProcess } from "node:child_process";
import { request } from "node:http";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { freePortBlock } from "../testing/ports.ts";
import { waitForServerReady } from "../testing/server-ready.ts";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ERIN: FakeOidcUser = { sub: "01J9OBAERIN00000000000000E", email: "erin@example.test", name: "Erin", preferred_username: "erin", role: "admin" };
const ADA: FakeOidcUser = { sub: "01J9OBAADA000000000000000A", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "employee" };

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
let turns = "";
let log = "";
let idp: FakeOidcProvider;

type Auth = { cookie?: string; bearer?: string };
const api = async (method: string, path: string, auth?: Auth, body?: unknown): Promise<{ status: number; body: any; text: string }> => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(auth?.cookie ? { cookie: auth.cookie } : {}),
      ...(auth?.bearer ? { authorization: `Bearer ${auth.bearer}` } : {}),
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
    if (Date.now() > deadline) throw new Error(`timed out. server log:\n${log.slice(-4000)}`);
    await sleep(150);
  }
}

/** One console call, as the console signs it for this person. */
const admin = (method: string, sub: string, user: FakeOidcUser, body?: unknown) =>
  api(method, `/api/org/admin/${sub}`, { bearer: idp.consoleAssertion({ sub: user.sub, aud: BASE, role: user.role === "admin" ? "admin" : "employee", teams: [] }) }, body);

type Run = { id: string; routineId: string; status: string; error?: string; readiness?: Array<{ code: string; params?: Record<string, string> }> };
async function runNow(auth: Auth, routineId: string): Promise<Run> {
  const started = await api("POST", `/api/routines/${routineId}/run`, auth, {});
  expect(started.status, started.text).toBe(201);
  const id = started.body.run.id as string;
  return waitFor(async () => (((await api("GET", "/api/routines", auth)).body.runs ?? []) as Run[]).find((r) => r.id === id && ["completed", "failed", "blocked", "cancelled"].includes(r.status)), 60_000);
}
const usageRows = () => {
  const dir = join(home, ".sagax", "usage");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith(".jsonl")).sort().flatMap((name) => readFileSync(join(dir, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as {
    access?: string; payerPrincipalId?: string; ownerPrincipalId?: string; trigger?: { kind: string; routineId?: string };
  }));
};
async function openStream(auth: Auth): Promise<{ text: () => string; close: () => void }> {
  const { body } = await api("POST", "/api/auth/stream-ticket", auth);
  return new Promise((resolve, reject) => {
    let received = "";
    const req = request(`${BASE}/api/events?ticket=${encodeURIComponent(body.ticket)}`, { headers: { accept: "text/event-stream" } }, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { received += chunk; });
      resolve({ text: () => received, close: () => req.destroy() });
    });
    req.on("error", reject);
    req.end();
  });
}
type Notified = { kind: string; botId: string; title: string; body: string; audience?: string[] };
const notificationsIn = (text: string): Notified[] => text.split("\n")
  .filter((line) => line.startsWith("data: "))
  .flatMap((line) => { try { return [JSON.parse(line.slice(6)) as { kind?: string; notification?: Notified }]; } catch { return []; } })
  .filter((frame) => frame.kind === "notify" && frame.notification)
  .map((frame) => frame.notification!);
const loginOf = (principalId: string) => join(home, ".sagax", "principals", principalId, "claude");
function signInOnServer(principalId: string) {
  const dir = loginOf(principalId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, ".pulsabot-login.json"), JSON.stringify({ at: Date.now() }), { mode: 0o600 });
}
const turnCount = () => existsSync(turns) ? readFileSync(turns, "utf8").split("\n").filter(Boolean).length : 0;
/** The first turn logged after `before` whose prompt holds `text`. */
async function turnAfter(before: number, text: string): Promise<{ env: Record<string, string> }> {
  return waitFor(async () => {
    if (!existsSync(turns)) return null;
    for (const line of readFileSync(turns, "utf8").split("\n").filter(Boolean).slice(before)) {
      try {
        const turn = JSON.parse(line) as { env: Record<string, string>; prompt: unknown };
        if (JSON.stringify(turn.prompt).includes(text)) return turn;
      } catch { /* a partial last line */ }
    }
    return null;
  }, 30_000);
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
      SAGAX_PERSPICAX_DIRECTORY_SECONDS: "5",
      SAGAX_ORG_NAME: "Acme",
      SAGAX_DISABLE_LIVE_MODEL_LISTS: "1",
      SAGAX_CONTENT_ENCRYPTION: "off",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (c) => (log += c));
  child.stderr!.on("data", (c) => (log += c));
  await waitForServerReady(child, BASE, () => log);
}

posixOnly("an organization account for bots' routines (D-20261207-039)", () => {
  let erin: Auth;
  let ada: Auth;
  const ids: Record<string, string> = {};
  let nimbus = "";
  let routineId = "";
  let accountId = "";

  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ERIN });
    idp.directoryPeople = [ERIN, ADA].map((user) => idp.personOf(user));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-org-bot-account-"));
    const data = join(home, ".sagax");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    turns = join(home, "claude-turns.jsonl");
    writeFileSync(join(data, "config.json"), JSON.stringify({
      instances: {
        // a subscription engine: each person's own sign-in runs it
        claude: { driver: "claudeAgent", environment: { FAKE_CLAUDE_DUMP_LOG: turns, FAKE_CLAUDE_TOOL_CALLS: "[]" }, config: { cli: FAKE_CLAUDE, fullAuto: true } },
      },
    }));
    await start();
    erin = await signIn(ERIN);
    const people = await waitFor(async () => {
      const got = (await api("GET", "/api/org/directory", erin)).body.people as Array<{ principalId: string; login: string }> | undefined;
      return got && got.length === 2 ? got : null;
    });
    for (const person of people) ids[person.login] = person.principalId;
    signInOnServer(ids.erin!);
    signInOnServer(ids.ada!);
    ada = await signIn(ADA);
    await waitFor(async () => idp.delegationOf(ADA.sub) !== null);
    const created = await api("POST", "/api/bots", ada, { name: "Nimbus" });
    expect(created.status, created.text).toBe(201);
    nimbus = created.body.bot.id;
    expect((await api("PATCH", `/api/bots/${nimbus}`, ada, { proactiveMode: "off", modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
    const routine = await api("POST", "/api/routines", ada, { name: "Global digest", botId: nimbus, prompt: "Write the global digest.", enabled: false,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 86_400_000 } });
    expect(routine.status, routine.text).toBe(201);
    routineId = routine.body.routine.id;
  }, 90_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  it("before any account: Nimbus's routine runs on its owner's own sign-in (today)", async () => {
    const ran = await runNow(ada, routineId);
    expect(ran.status, ran.error).toBe("completed");
    expect((await turnAfter(0, "Write the global digest.")).env.CLAUDE_CONFIG_DIR).toBe(loginOf(ids.ada!));
  }, 90_000);

  it("the administrator names her own sign-in and names Nimbus; the owner sees it", async () => {
    const caps = await admin("GET", "capabilities", ERIN);
    expect(caps.body.routes).toEqual(expect.arrayContaining(["GET bot-accounts", "POST bot-accounts", "POST bot-accounts/{id}/bots", "POST bot-accounts/{id}/bots/{bot}/remove"]));
    // a member's console is refused, and Ada's own sign-in is no admin's to name
    expect((await admin("GET", "bot-accounts", ADA)).status).toBe(403);
    const signIns = (await admin("GET", "bot-accounts/sign-ins", ERIN)).body.signIns as Array<{ driver: string; instanceId: string }>;
    expect(signIns).toEqual([expect.objectContaining({ driver: "claudeAgent", instanceId: "claude", added: false, state: "connected" })]);
    const adaStream = await openStream(ada);
    const named = await admin("POST", "bot-accounts", ERIN, { label: "Acme routines", driver: "claudeAgent", instanceId: "claude" });
    expect(named.status, named.text).toBe(201);
    accountId = named.body.account.id;
    const authorized = await admin("POST", `bot-accounts/${accountId}/bots`, ERIN, { botId: nimbus });
    expect(authorized.status, authorized.text).toBe(200);
    expect(authorized.body.account).toMatchObject({ state: "connected", holder: { principalId: ids.erin }, bots: [{ id: nimbus, owner: { principalId: ids.ada } }] });
    // D-20261207-044: at once, and its owner hears it with how to take it off
    const told = await waitFor(async () => notificationsIn(adaStream.text()).find((n) => n.kind === "admin-action" && n.botId === nimbus) ?? null, 15_000);
    expect(told.body).toContain("Acme routines");
    expect(told.body).toContain("leave the organization account");
    adaStream.close();
    // ids only on disk
    expect(readFileSync(join(home, ".sagax", "org-bot-accounts.json"), "utf8")).not.toMatch(/token|secret/i);
    expect((await api("GET", `/api/bots/${nimbus}/org-accounts`, ada)).body).toEqual({ accounts: [{ id: accountId, label: "Acme routines", provider: "claudeAgent", engine: expect.any(String) }] });
  });

  it("Nimbus's routine runs from the administrator's folder, never its owner's, recorded as the organization's", async () => {
    const before = turnCount();
    const ran = await runNow(ada, routineId);
    expect(ran.status, ran.error).toBe("completed");
    const turn = await turnAfter(before, "Write the global digest.");
    expect(turn.env.CLAUDE_CONFIG_DIR).toBe(loginOf(ids.erin!));
    // the holder's own claude.ai connectors are never mounted for Ada's bot
    expect(turn.env.ENABLE_CLAUDEAI_MCP_SERVERS).toBe("false");
    const paid = await waitFor(async () => usageRows().findLast((row) => row.trigger?.kind === "routine" && row.trigger.routineId === routineId && row.access === "org-account") ?? null, 15_000);
    expect(paid.payerPrincipalId ?? null).not.toBe(ids.ada);
  }, 90_000);

  it("a chat turn with Nimbus keeps today's who pays: its owner's own sign-in (D-20261207-042)", async () => {
    const before = turnCount();
    const own = await api("POST", `/api/bots/${nimbus}/tasks`, ada, { title: "Ada's own" });
    expect(own.status, own.text).toBe(201);
    const asked = await api("POST", `/api/bots/${nimbus}/messages`, ada, { text: "ada asks nimbus", threadId: own.body.task.threadId });
    expect(asked.status, asked.text).toBe(202);
    expect((await turnAfter(before, "ada asks nimbus")).env.CLAUDE_CONFIG_DIR).toBe(loginOf(ids.ada!));
  }, 60_000);

  it("the account signed out: the routine waits, saying so, and never runs on its owner's sign-in (D-20261207-043)", async () => {
    const erinStream = await openStream(erin);
    rmSync(join(loginOf(ids.erin!), ".pulsabot-login.json"));
    expect((await admin("POST", `bot-accounts/${accountId}/test`, ERIN)).body.state).toBe("signed_out");
    const before = turnCount();
    const started = await api("POST", `/api/routines/${routineId}/run`, ada, {});
    expect(started.status, started.text).toBe(201);
    const id = started.body.run.id as string;
    // D-20261207-043: the run is held, not blocked. runNow only returns a terminal status.
    const ran = await waitFor(async () => (((await api("GET", "/api/routines", ada)).body.runs ?? []) as Run[]).find((r) => r.id === id && r.status === "waiting"), 60_000);
    expect(ran.status).toBe("waiting");
    expect(ran.readiness?.find((check) => check.code === "engine_org_account")?.params).toMatchObject({ account: "Acme routines" });
    await sleep(500);
    expect(turnCount()).toBe(before);
    // the account's holder hears it too
    const waits = await waitFor(async () => notificationsIn(erinStream.text()).find((n) => n.kind === "notice" && n.title === "Nimbus's routines wait for Acme routines") ?? null, 15_000);
    expect(waits.body).toContain("signed out");
    const stopped = await api("POST", `/api/routine-runs/${id}/cancel`, ada, {});
    expect(stopped.status, stopped.text).toBe(200);
    erinStream.close();
    signInOnServer(ids.erin!);
  }, 90_000);

  it("the owner takes Nimbus off the account without an admin: its routines are hers again", async () => {
    expect((await api("PATCH", `/api/bots/${nimbus}/org-accounts`, ada, { leave: "all" })).body.accounts).toEqual([]);
    const before = turnCount();
    const ran = await runNow(ada, routineId);
    expect(ran.status, ran.error).toBe("completed");
    expect((await turnAfter(before, "Write the global digest.")).env.CLAUDE_CONFIG_DIR).toBe(loginOf(ids.ada!));
  }, 90_000);
});
