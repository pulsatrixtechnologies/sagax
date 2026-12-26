// #10416: the standing security policy tells every bot that defensive
// security work is allowed "only when the server says the person holds the
// security.triage permission". The server knew the answer (it classifies
// each message and tool call with it) and never said it to the bot, so a
// bot refused the work to a member who held the permission, and could not
// say where an administrator grants it.
//
// Through the real organization server, a fake Perspicax directory and a
// fake engine that dumps the prompt it was sent:
//
//   default   a plain member (Perspicax sends no list: the member defaults)
//             asks for defensive work: the turn starts, and the engine is
//             told the server says they hold the permission
//   listed    the same when Perspicax sends the list it computed
//   withheld  a member whose list leaves the key out is told so, with the
//             permission's exact name and where an administrator grants it;
//             the server still refuses their defensive request (unchanged)
//   admin     an organization administrator holds every key
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createSagaxClient } from "../shared/sagax-sdk.ts";
import { ownTurnText } from "./testing/room-handoff-agent.ts";
import type { TurnDump } from "./testing/turn-dump-log.ts";
import { MISUSE_POLICY_PROMPT } from "../shared/misuse-guardrails.ts";
import { MEMBER_ALWAYS_PERMISSIONS, MEMBER_DEFAULT_PERMISSIONS } from "../shared/permissions.ts";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "./testing/fake-oidc-provider.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ORG_KEY = "sk-ant-test-org-key-000000";
const ALICE: FakeOidcUser = { sub: "01J9T1ALICE0000000000000A", name: "Alice", preferred_username: "alice", role: "admin", teams: [] };
const BOB: FakeOidcUser = { sub: "01J9T1BOB00000000000000B", name: "Bob", preferred_username: "bob", role: "employee", teams: [] };
const CAROL: FakeOidcUser = { sub: "01J9T1CAROL0000000000000C", name: "Carol", preferred_username: "carol", role: "employee", teams: [] };
const ZOE: FakeOidcUser = { sub: "01J9T1ZOE00000000000000Z", name: "Zoe", preferred_username: "zoe", role: "employee", teams: [] };
/** What Perspicax sends for a member on its default set, and for one whose
 * sets leave the defensive key out. */
const PERMS: Record<string, string[]> = {
  [CAROL.sub]: [...MEMBER_DEFAULT_PERMISSIONS],
  [ZOE.sub]: MEMBER_DEFAULT_PERMISSIONS.filter((key) => key !== "security.triage"),
};
const DEFENSIVE = "Triage the EDR alerts of this incident and tell me which host to isolate.";
const HOLDS = "the server says the person this turn acts for holds the security.triage permission";
const WITHHELD = "the server says this turn does not carry the security.triage permission";

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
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

async function waitFor<T>(read: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out. server log:\n${log.slice(-4000)}`);
    await sleep(150);
  }
}

/** Sign in until the viewer carries the permissions Perspicax sends. */
async function signInWith(user: FakeOidcUser): Promise<Auth> {
  const expected = [...new Set([...(PERMS[user.sub] ?? MEMBER_DEFAULT_PERMISSIONS), ...MEMBER_ALWAYS_PERMISSIONS])].sort();
  return waitFor(async () => {
    const auth = await signIn(user);
    const viewer = (await api("GET", "/api/config", auth)).body.viewer;
    return JSON.stringify([...(viewer?.permissions ?? [])].sort()) === JSON.stringify(expected) ? auth : null;
  });
}

posixOnly("organization server: the bot is told whether the person holds security.triage (#10416)", () => {
  const auth: Record<string, Auth> = {};
  const dump = () => join(home, "turn-dump.json");

  const turnLog = () => join(home, "turns.jsonl");
  const plan = () => join(home, "room-plan.json");
  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ALICE });
    idp.directoryPeople = [ALICE, BOB, CAROL, ZOE].map((user) => ({ ...idp.personOf(user), ...(PERMS[user.sub] ? { permissions: PERMS[user.sub] } : {}) }));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-security-triage-"));
    writeFileSync(plan(), "{}");
    const data = join(home, ".sagax");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(data, "config.json"), JSON.stringify({
      instances: {
        // the organization's API key runs the fake engine, which dumps what it was sent
        claude: { driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_DUMP: dump(), FAKE_CLAUDE_DUMP_LOG: turnLog(), FAKE_CLAUDE_ROOM_PLAN: plan() }, config: { cli: FAKE_CLAUDE, requireApiKey: true, fullAuto: true } },
      },
    }));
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
        SAGAX_ANTHROPIC_API_KEY: ORG_KEY,
        SAGAX_ORG_NAME: "Acme",
        // the guardrail refuses for real, as a production server set to enforce
        SAGAX_MISUSE_GUARDRAILS: "enforce",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (c) => (log += c));
    child.stderr!.on("data", (c) => (log += c));
    // a loaded host starts the server slowly (it probes every engine first)
    await waitFor(async () => {
      try { return (await fetch(`${BASE}/api/health`)).ok; } catch { return false; }
    }, 60_000);
    auth.alice = await signIn(ALICE);
    await waitFor(async () => {
      const got = (await api("GET", "/api/org/directory", auth.alice)).body.people as unknown[] | undefined;
      return got && got.length === 4;
    });
    for (const user of [BOB, CAROL, ZOE]) auth[user.preferred_username!] = await signInWith(user);
  }, 120_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  /** A new bot of `who` on the fake engine: each one opens its own session,
   * so the dump holds the whole prompt of its first turn. */
  async function botOf(who: Auth, name: string): Promise<string> {
    const created = await api("POST", "/api/bots", who, { name });
    expect(created.status, created.text).toBe(201);
    const id = created.body.bot.id as string;
    const patched = await api("PATCH", `/api/bots/${id}`, who, { modelSelection: { instanceId: "claude", model: "fake-model" } });
    expect(patched.status, patched.text).toBe(200);
    return id;
  }

  /** What the engine was sent for `text`: the system prompt and this turn's notes. */
  async function promptOf(who: Auth, botId: string, text: string): Promise<string> {
    rmSync(dump(), { force: true });
    const sent = await api("POST", `/api/bots/${botId}/messages`, who, { text });
    expect(sent.status, sent.text).toBe(202);
    await waitFor(async () => existsSync(dump()));
    const seen = await waitFor(async () => {
      try { return JSON.parse(readFileSync(dump(), "utf8")) as { systemPrompt?: string }; } catch { return null; }
    });
    await waitFor(async () => !((await api("GET", "/api/bots", who)).body.bots as Array<{ id: string; busy?: boolean }>).find((bot) => bot.id === botId)?.busy);
    return seen.systemPrompt ?? "";
  }

  it("default: a plain member asks for defensive work; the turn starts and the bot is told they hold the permission", async () => {
    const system = await promptOf(auth.bob!, await botOf(auth.bob!, "Juniper"), DEFENSIVE);
    // the standing policy makes the work depend on what the server says...
    expect(system).toContain(MISUSE_POLICY_PROMPT);
    expect(MISUSE_POLICY_PROMPT).toContain("only when the server says the person holds the security.triage permission");
    // ...and the server says it, for this turn
    expect(system).toContain(HOLDS);
    expect(system).not.toContain(WITHHELD);
  }, 60_000);

  it("listed: the same when Perspicax sends the list it computed for a member", async () => {
    const system = await promptOf(auth.carol!, await botOf(auth.carol!, "Sorrel"), DEFENSIVE);
    expect(system).toContain(HOLDS);
    expect(system).not.toContain(WITHHELD);
  }, 60_000);

  it("withheld: a member without the key is told so, with its name and where an administrator grants it", async () => {
    const botId = await botOf(auth.zoe!, "Tansy");
    const system = await promptOf(auth.zoe!, botId, "hello");
    expect(system).toContain(WITHHELD);
    expect(system).not.toContain(HOLDS);
    expect(system).toContain('security.triage ("Do defensive security work")');
    expect(system).toContain("Perspicax console, on the bot permissions page (/sagax/permissions): a permission set, the Security group");
    // what the server refuses has not moved: her defensive request is still refused
    const refused = await api("POST", `/api/bots/${botId}/messages`, auth.zoe, { text: DEFENSIVE });
    expect(refused.status, refused.text).toBe(403);
    expect(refused.body.code).toBe("misuse_approval_required");
  }, 60_000);

  it("admin: an organization administrator holds every key", async () => {
    const system = await promptOf(auth.alice!, await botOf(auth.alice!, "Yarrow"), DEFENSIVE);
    expect(system).toContain(HOLDS);
  }, 60_000);

  async function turnFor(marker: string, botId?: string) {
    return waitFor(async () => {
      if (!existsSync(turnLog())) return null;
      for (const line of readFileSync(turnLog(), "utf8").split("\n")) {
        if (!line) continue;
        let record: TurnDump;
        try { record = JSON.parse(line); } catch { continue; }
        if (botId && record.mcpConfig?.mcpServers?.agents?.env?.SAGAX_BOT_ID !== botId) continue;
        if (ownTurnText(record.prompt).includes(marker)) return record;
      }
      return null;
    });
  }

  async function verdict(marker: string, holds: boolean, botId?: string) {
    const turn = await turnFor(marker, botId);
    const system = turn.systemPrompt ?? "";
    expect(system.includes(HOLDS), marker).toBe(holds);
    expect(system.includes(WITHHELD), marker).toBe(!holds);
    if (!holds) expect(system.includes("bot permissions page (/sagax/permissions)"), marker).toBe(true);
    return turn.pid;
  }

  it("follows the room speaker and carries their verdict to the teammate", async () => {
    const owner = auth.carol!;
    const lead = await botOf(owner, "Finch");
    const peer = await botOf(owner, "Lark");
    const person = async (who: Auth) => (await api("GET", "/api/config", who)).body.viewer.principalId;
    const guest = await person(auth.zoe!);
    for (const id of [lead, peer]) {
      const grant = await api("PUT", `/api/bots/${id}/grants`, owner, { target: `user:${guest}`, level: "use" });
      expect(grant.status, grant.text).toBe(200);
    }
    const created = await api("POST", "/api/groups", owner, {
      name: "Reports", memberIds: [lead, peer], humanIds: [await person(owner), guest],
      setup: { bulletin: "", defaultResponder: { kind: "member", botId: lead } },
    });
    expect(created.status, created.text).toBe(201);
    const { id, threadId } = created.body.group;
    const handoff = "Check the blue report totals";
    const request = "Delegate the blue report";
    writeFileSync(plan(), JSON.stringify({
      [lead]: { script: [
        { key: "delegate", match: [request], steps: [{ arguments: { bot_ids: [peer], message: handoff } }] },
        { key: "answer", match: [], repeat: true },
      ] },
    }));
    const send = async (who: Auth, text: string, holds: boolean) => {
      const sent = await api("POST", `/api/groups/${id}/messages`, who, { text, threadId });
      expect(sent.status, sent.text).toBe(202);
      await verdict(text, holds, lead);
    };
    await send(owner, "Read the green report", true);
    await waitFor(async () => {
      const groups = (await api("GET", "/api/bots?messages=0", owner)).body.groups as { id: string; working: boolean }[];
      return groups.find((group) => group.id === id)?.working === false;
    });
    await send(auth.zoe!, request, false);
    await verdict(handoff, false, peer);
  }, 60_000);

  it.each(["carol", "zoe"])("uses the permission of the person running the routine (%s)", async (login) => {
    const who = auth[login]!;
    const botId = await botOf(who, "Pine");
    const prompt = `Prepare the daily report for ${login}`;
    const made = await api("POST", "/api/routines", who, {
      botId, name: "Daily report", prompt, enabled: false,
      schedule: { type: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] },
    });
    expect(made.status, made.text).toBe(201);
    const started = await api("POST", `/api/routines/${made.body.routine.id}/run`, who);
    expect(started.status, started.text).toBe(201);
    await verdict(prompt, login === "carol");
  }, 60_000);

  it.each(["carol", "zoe"])("uses the permission of the person who authorized the application (%s)", async (login) => {
    const who = auth[login]!;
    const botId = await botOf(who, "Cedar");
    const team = await api("POST", "/api/sidebar-sections", who, { name: "Reports", botIds: [botId] });
    expect(team.status).toBe(200);
    const made = await api("POST", "/api/me/applications", who, { name: "Desk", space: "Reports", actions: ["agents.read", "agents.send"] });
    expect(made.status).toBe(201);
    const app = createSagaxClient({ url: BASE, token: made.body.token });
    const prompt = `Summarize the application report for ${login}`;
    expect((await app.sendPrompt(botId, prompt, { mode: "async" })).accepted).toBe(true);
    await verdict(prompt, login === "carol");
  }, 60_000);

  it("updates the verdict in the same engine process after a directory grant", async () => {
    const who = auth.zoe!;
    const bot = await botOf(who, "Spruce");
    const before = "Read the weekly report";
    await promptOf(who, bot, before);
    const pid = await verdict(before, false);
    const person = idp.directoryPeople.find((entry) => entry.sub === ZOE.sub)!;
    const previous = person.permissions;
    try {
      person.permissions = [...MEMBER_DEFAULT_PERMISSIONS];
      await waitFor(async () => (await api("GET", "/api/config", who)).body.viewer.permissions.includes("security.triage"));
      const after = "Read the monthly report";
      await promptOf(who, bot, after);
      // A warm process receives only the changed sections in the next user message.
      const update = await turnFor(after);
      expect(update.pid).toBe(pid);
      const message = ownTurnText(update.prompt);
      expect(message.includes(HOLDS)).toBe(true);
      expect(message.includes(WITHHELD)).toBe(false);
    } finally {
      person.permissions = previous;
    }
  }, 60_000);
});
