// M-20261207-060: a group two people made together, each with a bot of their
// own in it. A person asks their bot something there and the bot works on it.
// The runtime checks every live row each tick, the bot's own turn in the room
// (its root) included, and it judged that root by the rule for work handed
// INTO a room: the room holds another person's bot, so the root was refused
// ("Destination room includes another person's bot") while the engine turn
// went on. The refusal was written into the room as a red failed-turn row
// under the bot's name, beside its live "working" line, and the reply came
// after it anyway. A bot answering a person in a room people built is not
// work between two people's bots (docs/code/peers.md): the root keeps the
// root rule (the bot, the room's thread, its seat), the person sees no
// internal line, and work handed between the two people's bots is still
// refused, as a tool result the bot reads.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { freePortBlock } from "../testing/ports.ts";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ORG_KEY = "sk-ant-test-org-key-000000";
const CAPABILITY_KEY = "org-two-people-room-capability-key-0001";
const ADA: FakeOidcUser = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] };
const BEN: FakeOidcUser = { sub: "01J9S6BEN00000000000000B1", name: "Ben", preferred_username: "ben", email: "ben@acme.test", role: "employee", teams: [] };

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
let gates: string;
let log = "";
let idp: FakeOidcProvider;

type Auth = { cookie?: string };
type Row = { id?: string; role?: string; kind?: string; text?: string; from?: { botId?: string }; tool?: { name?: string; ok?: boolean } };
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
      // a turn whose words carry [gate:NAME] holds until <gates>/NAME exists
      FAKE_CLAUDE_MODE: "slow",
      FAKE_CLAUDE_GATE_DIR: gates,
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
    if (Date.now() > deadline) throw new Error(`server never came up:\n${log}`);
    await sleep(150);
  }
}

posixOnly("Organization: a group two people made, each with a bot in it (M-20261207-060)", () => {
  let ada: Auth;
  let ben: Auth;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ADA });
    idp.directoryPeople = [ADA, BEN].map((user) => idp.personOf(user));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-org-two-people-room-"));
    gates = join(home, "gates");
    mkdirSync(gates, { recursive: true });
    const data = join(home, ".sagax");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(data, "config.json"), JSON.stringify({
      // the organization's key pays every person's turn (org-sharing.e2e.test.ts)
      instances: { claude: { driver: "claudeAgent", access: "api", environment: {}, config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true } } },
    }));
    await start();
    ada = await signIn(ADA);
    const people = await waitFor(async () => {
      const got = (await api("GET", "/api/org/directory", ada)).body.people as Array<{ principalId: string; login: string }> | undefined;
      return got && got.length === 2 ? got : null;
    });
    for (const person of people) ids[person.login] = person.principalId;
    ben = await signIn(BEN);
  }, 60_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  const transcript = async (auth: Auth, threadId: string) => {
    const got = await api("GET", `/api/threads/${threadId}/messages?limit=80`, auth);
    return got.status === 200 ? (got.body.messages ?? []) as Row[] : [];
  };
  // a failed-turn row (shared/failed-turn.ts): what draws the red line
  const failedRows = (rows: Row[]) => rows.filter((m) => m.role === "bot" && m.kind === "activity" && m.tool?.ok === false && m.tool.name?.startsWith("error:"));
  const make = async (auth: Auth, name: string) => {
    const created = await api("POST", "/api/bots", auth, { name });
    expect(created.status, created.text).toBe(201);
    const bot = created.body.bot as { id: string; threadId: string };
    const model = await api("PATCH", `/api/bots/${bot.id}`, auth, { modelSelection: { instanceId: "claude", model: "fake-model" } });
    expect(model.status, model.text).toBe(200);
    return bot;
  };

  it("the bot asked in the group answers there with no internal line; work between the two people's bots is refused to the bot", async () => {
    const nimbus = await make(ada, "Nimbus");
    const helper = await make(ada, "Nimbus Helper");
    const orion = await make(ben, "Orion");
    // Ada opens the group with her bot and Ben; Ben puts his own bot in.
    const created = await api("POST", "/api/groups", ada, { name: "Launch plan", memberIds: [nimbus.id], humanIds: [ids.ada, ids.ben] });
    expect(created.status, created.text).toBe(201);
    const roomId = created.body.group.id as string;
    const roomThread = created.body.group.threadId as string;
    const added = await api("PATCH", `/api/groups/${roomId}`, ben, { memberIds: [nimbus.id, orion.id] });
    expect(added.status, added.text).toBe(200);
    expect(added.body.group.memberIds).toEqual(expect.arrayContaining([nimbus.id, orion.id]));

    // Ada asks her bot; its turn holds until the gate opens.
    const sent = await api("POST", `/api/groups/${roomId}/messages`, ada, { text: "@Nimbus [gate:answer] where is the launch plan at?" });
    expect(sent.status, sent.text).toBeLessThan(300);
    await waitFor(async () => ((await api("GET", "/api/groups", ada)).body.groups as Array<{ id: string; busyBotId?: string }> | undefined)
      ?.find((group) => group.id === roomId)?.busyBotId === nimbus.id);
    // The runtime checks every live row every 250 ms: give it a dozen ticks
    // while the turn runs.
    await sleep(3_000);
    expect(failedRows(await transcript(ada, roomThread)), "no internal line while the bot works").toEqual([]);

    // Asked in the group, the bot tries to hand work to a teammate, its own
    // person's or the other person's: refused, as its tool result, with what
    // it may do instead. Nothing lands in the group.
    const minted = await api("POST", "/api/testing/internal-capability", undefined,
      { botId: nimbus.id, threadId: roomThread, kind: "agents", roomCoordination: true }, { "x-openmausbot-test-capability": CAPABILITY_KEY });
    expect(minted.status, minted.text).toBe(201);
    const bearer = { authorization: `Bearer ${minted.body.token}` };
    for (const target of [helper.id, orion.id]) {
      const handed = await api("POST", "/api/internal/coordinate-bots", undefined, { botIds: [target], message: "Draft the launch checklist." }, bearer);
      expect(handed.status, handed.text).toBe(403);
      expect(handed.body.error).toContain("another person's bot");
      expect(handed.body.error, "the bot is told what to do instead").toMatch(/answer .* yourself|one plain sentence/i);
    }

    // The gate opens: the bot's reply lands in the group, and still no
    // internal line, during or after.
    writeFileSync(join(gates, "answer"), "");
    const rows = await waitFor(async () => {
      const got = await transcript(ada, roomThread);
      return got.some((m) => m.role === "bot" && m.kind === "text" && m.from?.botId === nimbus.id && m.text?.includes("reply to:")) ? got : null;
    });
    await sleep(1_000);
    expect(failedRows(await transcript(ada, roomThread)), JSON.stringify(rows.map((m) => m.tool?.name ?? m.text?.slice(0, 60)))).toEqual([]);
    expect(failedRows(await transcript(ben, roomThread)), "Ben reads the same group").toEqual([]);
  }, 120_000);
});
