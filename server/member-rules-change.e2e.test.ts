// A use-only member's rules change on a shared bot, on a throwaway
// organization server ([M-20261224-016, J-49]): the owner and a manage
// member write through rules_update as before, with no card; the use-only
// member's request waits on the bot owner's card, and only the owner's own
// answer settles it; the request the member's bot sent answers the outcome.
//
//   #1  the owner's own change writes, no rules card opens
//   #2  a manage member's change writes, no rules card opens
//   #3  a use-only member's change opens one card in the owner's chat; a
//       co-manager's answer is refused; the owner's Confirm writes and the
//       waiting request answers the result; Cancel drops it
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "./testing/fake-oidc-provider.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ORG_KEY = "sk-ant-test-org-key-000000";
const OWEN: FakeOidcUser = { sub: "01J9MRULEOWN00000000O", email: "owen@example.test", name: "Owen", preferred_username: "owen", role: "employee" };
const VERA: FakeOidcUser = { sub: "01J9MRULEMGR000000000V", email: "vera@example.test", name: "Vera", preferred_username: "vera", role: "employee" };
const CARL: FakeOidcUser = { sub: "01J9MRULEUSE00000000C", email: "carl@example.test", name: "Carl", preferred_username: "carl", role: "employee" };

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
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(auth?.cookie ? { cookie: auth.cookie } : {}), origin: BASE },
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

async function waitFor<T>(read: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out. server log:\n${log.slice(-4000)}`);
    await sleep(200);
  }
}

posixOnly("organization server: a shared bot's rules change waits on the owner's card (#10461)", () => {
  let owen: Auth;
  let vera: Auth;
  let carl: Auth;
  let botId = "";
  let ownerChat = "";
  const holdDump = () => join(home, "hold-dump.json");

  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: OWEN });
    idp.directoryPeople = [OWEN, VERA, CARL].map((user) => idp.personOf(user));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "sagax-rules-card-"));
    const data = join(home, ".sagax");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(data, "config.json"), JSON.stringify({
      organization: { memberBotsUseOrgKey: true },
      instances: {
        // A turn that waits, so the test can reach the internal route like an engine.
        hold: { driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_DUMP: join(home, "hold-dump.json") }, config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true } },
      },
    }));
    child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
      cwd: join(SERVER_DIR, ".."),
      env: { SAGAX_TEST_FIXED_WORKSPACE: "1",
        ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
        HOME: home, USERPROFILE: home, SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "", SAGAX_PORT: String(PORT), SAGAX_WEBHOOK_PORT: String(PORT + 1),
        SAGAX_IDENTITY: "perspicax",
        SAGAX_PERSPICAX_ISSUER: idp.issuer,
        SAGAX_PUBLIC_URL: BASE,
        SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"),
        SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
        SAGAX_ANTHROPIC_API_KEY: ORG_KEY,
        SAGAX_ORG_NAME: "Acme",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (c) => (log += c));
    child.stderr!.on("data", (c) => (log += c));
    await waitFor(async () => {
      try { return (await fetch(`${BASE}/api/health`)).ok; } catch { return false; }
    });
    owen = await signIn(OWEN);
    vera = await signIn(VERA);
    carl = await signIn(CARL);
    await waitFor(async () => {
      const got = (await api("GET", "/api/org/directory", owen)).body.people as unknown[] | undefined;
      return got && got.length === 3;
    });
    // Owen's shared bot, on the held engine; Vera administers it (manage),
    // Carl only uses it.
    const created = await api("POST", "/api/bots", owen, { name: "Shared" });
    expect(created.status, created.text).toBe(201);
    botId = created.body.bot.id as string;
    ownerChat = created.body.bot.threadId as string;
    const patched = await api("PATCH", `/api/bots/${botId}`, owen, { modelSelection: { instanceId: "hold", model: "fake-model" } });
    expect(patched.status, patched.text).toBe(200);
    const ids = (await api("GET", "/api/org/directory", owen)).body.people as Array<{ login: string; principalId: string }>;
    const idOf = (login: string) => ids.find((p) => p.login === login)!.principalId;
    for (const [login, level] of [["vera", "manage"], ["carl", "use"]] as const) {
      const granted = await api("PUT", `/api/bots/${botId}/grants`, owen, { target: `user:${idOf(login)}`, level });
      expect(granted.status, granted.text).toBe(200);
    }
  }, 120_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  /** The rules-change cards in the owner's chat with the bot. */
  const ownerRulesCards = async () => ((await api("GET", `/api/threads/${ownerChat}/messages`, owen)).body.messages as Array<{ card?: any }>)
    .filter((m) => m.card?.rulesChangeRequest);

  /** A held turn of `auth` with the shared bot, and the internal token it
   * carries. The caller's own thread: omitting threadId opens theirs. */
  async function heldTurn(auth: Auth, text: string) {
    rmSync(holdDump(), { force: true });
    const sent = await api("POST", `/api/bots/${botId}/messages`, auth, { text });
    expect(sent.status, sent.text).toBe(202);
    const threadId = String(sent.body.threadId ?? "");
    expect(threadId, sent.text).not.toBe("");
    await waitFor(async () => existsSync(holdDump()), 30_000);
    const mcp = (JSON.parse(readFileSync(holdDump(), "utf8")) as { mcpConfig: any }).mcpConfig.mcpServers;
    const token = String(mcp.agents.env.SAGAX_COMMS_TOKEN);
    // The same headers the tool's proxy puts on the call: the unproven
    // gate asks the person's own yes for the internal request first.
    let calls = 0;
    const rules = async (body: Record<string, unknown>) => {
      // One id per request, kept across its retries: the proxy of a tool
      // call sends the same request again while it waits (425 approval_waiting).
      const callId = `rules-${botId.slice(0, 6)}-${threadId.slice(0, 6)}-${++calls}`;
      for (;;) {
        const res = await fetch(`${BASE}/api/internal/workspace/rules`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
            "x-sagax-agent-tool": "rules_update",
            "x-sagax-agent-tool-call": callId,
          },
          body: JSON.stringify({ fromBotId: botId, fromThreadId: threadId, ...body }),
        });
        const parsed = await res.json().catch(() => ({})) as Record<string, unknown>;
        if (res.status !== 425 || parsed.code !== "approval_waiting") return { status: res.status, body: parsed };
        await sleep(300);
      }
    };
    return { threadId, rules };
  }

  const rulesText = async () => JSON.stringify((await api("GET", `/api/bots/${botId}/rules`, owen)).body);

  it("#1 the owner's change writes, no rules card opens", async () => {
    const turn = await heldTurn(owen, "add a rule");
    const call = turn.rules({ action: "append", text: "Owner rule one." });
    const result = await call;
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(await rulesText()).toContain("Owner rule one.");
    expect((await ownerRulesCards()).length).toBe(0);
    await api("POST", `/api/bots/${botId}/interrupt`, owen, { threadId: turn.threadId });
  }, 120_000);

  it("#2 a manage member's change writes, no rules card opens", async () => {
    const turn = await heldTurn(vera, "add a rule");
    const call = turn.rules({ action: "append", text: "Manager rule two." });
    const result = await call;
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(await rulesText()).toContain("Manager rule two.");
    expect((await ownerRulesCards()).length).toBe(0);
    await api("POST", `/api/bots/${botId}/interrupt`, vera, { threadId: turn.threadId });
  }, 120_000);

  it("#3 a use-only member's change waits on the owner's card; only the owner answers; the request hears the outcome", async () => {
    const turn = await heldTurn(carl, "add a rule");
    const before = await rulesText();
    const call = turn.rules({ action: "append", text: "Member rule three." }).catch((error) => ({ status: 0, body: { error: String(error) } as Record<string, unknown> }));
    const card = await waitFor(async () => (await ownerRulesCards()).find((m: any) => !m.card.answered) ?? null);
    expect(card.card.rulesChangeRequest).toMatchObject({ botId, action: "append", text: "Member rule three." });
    expect(card.card.options).toEqual(["Confirm", "Cancel"]);
    expect(await rulesText()).toBe(before); // nothing written while it waits
    // A co-manager never settles it: the owner's conversation is not hers
    // (404), and even a settled card refuses a non-owner's answer (403,
    // member-rules-change.test.ts).
    const stranger = await api("POST", `/api/threads/${ownerChat}/respond`, vera, { requestId: card.card.requestId, behavior: "allow" });
    expect([403, 404]).toContain(stranger.status);
    expect((await ownerRulesCards()).find((m: any) => m.card.requestId === card.card.requestId)?.card.answered).toBeUndefined();
    // The owner confirms: the waiting request answers the result, the rule is written.
    const allowed = await api("POST", `/api/threads/${ownerChat}/respond`, owen, { requestId: card.card.requestId, behavior: "allow" });
    expect(allowed.status, allowed.text).toBe(200);
    const result = await call;
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(await rulesText()).toContain("Member rule three.");
    // Cancel drops another request, and the waiting request hears the decline.
    const dropped = turn.rules({ action: "append", text: "Member rule four." }).catch((error) => ({ status: 0, body: { error: String(error) } as Record<string, unknown> }));
    const second = await waitFor(async () => (await ownerRulesCards()).find((m: any) => !m.card.answered && m.card.rulesChangeRequest.text === "Member rule four.") ?? null);
    const denied = await api("POST", `/api/threads/${ownerChat}/respond`, owen, { requestId: second.card.requestId, behavior: "deny" });
    expect(denied.status, denied.text).toBe(200);
    const refusal = await dropped;
    expect(refusal.status).toBe(200);
    expect(refusal.body.ok).toBe(false);
    expect(String(refusal.body.error)).toContain("declined");
    expect(await rulesText()).not.toContain("Member rule four.");
    await api("POST", `/api/bots/${botId}/interrupt`, carl, { threadId: turn.threadId });
  }, 240_000);
});