// A use-only member's rules change on a shared bot, on a throwaway
// organization server ([M-20261224-016, J-49]): the owner and a manage
// member write through rules_update as before, with no card; the use-only
// member's request waits on the bot owner's card, and only the owner's own
// answer settles it; the request the member's bot sent answers the outcome.
//
//   #1  the owner's own change writes, no rules card opens
//   #2  a manage member's change writes, no rules card opens
//   #3  a use-only member's change opens one card in the owner's chat and
//       answers at once; a co-manager's answer is refused; the owner's
//       Confirm writes and the member's conversation says so; Cancel drops it
//   #4  the member's turn is interrupted before the owner answers: the
//       member still reads the answer, yes and no alike
//   #5  an answer from the approvals inbox settles the card the same way; a
//       Stop in the owner's own chat leaves it open, and a skip closes it
//   #6  a member writes the rules of their own bot with no card
//   #7  three hours later the same request still has one card; past the
//       card's age it closes, nothing is written, and the member is told
//       (the server's clock is moved, and it restarts, in this test)
//   #8  the bot's own session is told the outcome: the member's next turn
//       is sent the line it was not handed (#10632)
//   #9  the same addition asked by two members: a card each, and accepting
//       both writes the rule once (#10632)
//   #9b an addition whose words are only in a comment of the rules (an
//       example of the editor's starting text) is written and loads (#10632)
//   #10 the owner deletes the conversation that holds the open card, after
//       a restart: the member reads that it closed without an answer (#10632)
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { effectiveRulesText } from "./rules/rule-sets.ts";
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
const DANA: FakeOidcUser = { sub: "01J9MRULEUSE00000000D", email: "dana@example.test", name: "Dana", preferred_username: "dana", role: "employee" };

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
let log = "";
let idp: FakeOidcProvider;
/** The server's Date.now is this far ahead of the real one (preloaded). */
let clockFile = "";
const DAY_MS = 86_400_000;
// The in-process identity provider must issue tokens on the same clock as
// the server, including when it refreshes sessions during the boot sweep.
const realNow = Date.now;
const setClock = (aheadMs: number) => {
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + aheadMs);
  writeFileSync(clockFile, String(aheadMs));
};
let startServer: () => Promise<void>;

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
  let dana: Auth;
  let botId = "";
  let ownerChat = "";
  const holdDump = () => join(home, "hold-dump.json");
  /** Written by a test: the held turn that takes it ends by itself, with these words. */
  const release = () => join(home, "release");
  /** The held turns of a test, stopped after it even when it fails. */
  const held: Array<[Auth, string, string]> = [];
  afterEach(async () => {
    for (const [auth, bot, threadId] of held.splice(0)) await api("POST", `/api/bots/${bot}/interrupt`, auth, { threadId }).catch(() => {});
  });

  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: OWEN });
    idp.directoryPeople = [OWEN, VERA, CARL, DANA].map((user) => idp.personOf(user));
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
        hold: { driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_DUMP: join(home, "hold-dump.json"), FAKE_CLAUDE_RELEASE: join(home, "release") }, config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true } },
      },
    }));
    clockFile = join(home, "clock-ahead-ms");
    setClock(0);
    const clockPreload = join(home, "clock.mjs");
    writeFileSync(clockPreload, `import { readFileSync } from "node:fs";
const real = Date.now.bind(Date);
Date.now = () => { let ahead = 0; try { ahead = Number(readFileSync(${JSON.stringify(clockFile)}, "utf8")) || 0; } catch {} return real() + ahead; };
`);
    startServer = async () => {
    child = spawn(process.execPath, ["--import", pathToFileURL(clockPreload).href, join(SERVER_DIR, "index.ts")], {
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
    };
    await startServer();
    owen = await signIn(OWEN);
    vera = await signIn(VERA);
    carl = await signIn(CARL);
    dana = await signIn(DANA);
    await waitFor(async () => {
      const got = (await api("GET", "/api/org/directory", owen)).body.people as unknown[] | undefined;
      return got && got.length === 4;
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
    for (const [login, level] of [["vera", "manage"], ["carl", "use"], ["dana", "use"]] as const) {
      const granted = await api("PUT", `/api/bots/${botId}/grants`, owen, { target: `user:${idOf(login)}`, level });
      expect(granted.status, granted.text).toBe(200);
    }
  }, 120_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    vi.restoreAllMocks();
    await idp?.close();
    if (home) removeTempDir(home);
  });

  /** The rules-change cards in the owner's chat with the bot. */
  const ownerRulesCards = async () => {
    const response = await api("GET", `/api/threads/${ownerChat}/messages`, owen);
    expect(response.status, response.body.code).toBe(200);
    return (response.body.messages as Array<{ card?: any }>).filter((m) => m.card?.rulesChangeRequest);
  };

  /** A held turn of `auth` with the shared bot, and the internal token it
   * carries. The caller's own thread: omitting threadId opens theirs. */
  async function heldTurn(auth: Auth, text: string) {
    rmSync(holdDump(), { force: true });
    const sent = await api("POST", `/api/bots/${botId}/messages`, auth, { text });
    expect(sent.status, sent.text).toBe(202);
    const threadId = String(sent.body.threadId ?? "");
    expect(threadId, sent.text).not.toBe("");
    held.push([auth, botId, threadId]);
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

  /** The bot's lines in a conversation that speak of a rules change. */
  const outcomeLines = async (auth: Auth, threadId: string) => ((await api("GET", `/api/threads/${threadId}/messages`, auth)).body.messages as Array<{ role: string; kind: string; text?: string }>)
    .filter((m) => m.role === "bot" && m.kind === "text" && /rules change/.test(m.text ?? "")).map((m) => m.text!);
  /** A member's request, not awaited here: its answer is read where it matters. */
  const ask = (turn: Awaited<ReturnType<typeof heldTurn>>, text: string) =>
    turn.rules({ action: "append", text }).catch((error) => ({ status: 0, body: { error: String(error) } as Record<string, unknown> }));
  const openCard = (text: string) => waitFor(async () =>
    (await ownerRulesCards()).find((m: any) => !m.card.answered && !m.card.dismissed && !m.card.expired && m.card.rulesChangeRequest.text === text) ?? null);
  const cardsFor = async (text: string) => (await ownerRulesCards()).filter((m: any) => m.card.rulesChangeRequest.text === text);
  const answer = (requestId: string, behavior: "allow" | "deny", auth: Auth = owen) =>
    api("POST", `/api/threads/${ownerChat}/respond`, auth, { requestId, behavior });
  const interrupt = (auth: Auth, threadId: string) => api("POST", `/api/bots/${botId}/interrupt`, auth, { threadId });
  const told = (auth: Auth, threadId: string, pattern: RegExp) => waitFor(async () => (await outcomeLines(auth, threadId)).find((line) => pattern.test(line)) ?? null, 10_000);

  it("#3 a use-only member's change waits on the owner's card; only the owner answers; the member is told the outcome", async () => {
    const turn = await heldTurn(carl, "add a rule");
    const before = await rulesText();
    const call = ask(turn, "Member rule three.");
    const card = await openCard("Member rule three.");
    expect(card.card.rulesChangeRequest).toMatchObject({ botId, action: "append", text: "Member rule three." });
    expect(card.card.options).toEqual(["Confirm", "Cancel"]);
    // the tool call does not hold the turn: it answers that the card waits
    const answered = await call;
    expect(answered.status).toBe(200);
    expect(answered.body).toMatchObject({ ok: true, waiting: true });
    expect(await rulesText()).toBe(before); // nothing written while it waits
    // A co-manager never settles it: the owner's conversation is not hers
    // (404), and even a settled card refuses a non-owner's answer (403,
    // member-rules-change.test.ts).
    const stranger = await answer(card.card.requestId, "allow", vera);
    expect([403, 404]).toContain(stranger.status);
    expect((await cardsFor("Member rule three."))[0]!.card.answered).toBeUndefined();
    const allowed = await answer(card.card.requestId, "allow");
    expect(allowed.status, allowed.text).toBe(200);
    expect(await rulesText()).toContain("Member rule three.");
    expect(await told(carl, turn.threadId, /accepted your rules change/)).toContain("Member rule three.");
    await interrupt(carl, turn.threadId);
  }, 240_000);

  it("#4 the member's turn is interrupted: the owner's yes and no still reach the member", async () => {
    for (const [behavior, text, pattern] of [
      ["allow", "Member rule four.", /accepted your rules change/],
      ["deny", "Member rule five.", /declined your rules change/],
    ] as const) {
      const turn = await heldTurn(carl, "add a rule");
      void ask(turn, text);
      const card = await openCard(text);
      expect((await interrupt(carl, turn.threadId)).status).toBeLessThan(300);
      const settled = await answer(card.card.requestId, behavior);
      expect(settled.status, settled.text).toBe(200);
      expect(await told(carl, turn.threadId, new RegExp(`${pattern.source}[\\s\\S]*${text.replace(".", "\\.")}`))).toBeTruthy();
      expect((await rulesText()).includes(text)).toBe(behavior === "allow");
      // one line for one answer
      await sleep(500);
      expect((await outcomeLines(carl, turn.threadId)).filter((line) => line.includes(text))).toHaveLength(1);
    }
  }, 240_000);

  it("#5 the inbox answer applies it; a Stop in the owner's chat leaves it open; a skip closes it and the member is told", async () => {
    const turn = await heldTurn(carl, "add a rule");
    void ask(turn, "Member rule six.");
    const card = await openCard("Member rule six.");
    const bulk = await api("POST", "/api/approvals/bulk", owen, { decision: "allow", items: [{ threadId: ownerChat, requestId: card.card.requestId }] });
    expect(bulk.status, bulk.text).toBe(200);
    expect(bulk.body.answered, bulk.text).toBe(1);
    expect(await rulesText()).toContain("Member rule six.");
    expect(await told(carl, turn.threadId, /accepted your rules change[\s\S]*Member rule six/)).toBeTruthy();

    void ask(turn, "Member rule seven.");
    const second = await openCard("Member rule seven.");
    // the owner's own turn in that chat, then Stop: not this card's turn
    const own = await api("POST", `/api/bots/${botId}/messages`, owen, { threadId: ownerChat, text: "hello" });
    expect(own.status, own.text).toBe(202);
    await sleep(1_000);
    await interrupt(owen, ownerChat);
    await sleep(1_000);
    expect((await cardsFor("Member rule seven."))[0]!.card.dismissed).toBeFalsy();
    const skipped = await api("POST", `/api/threads/${ownerChat}/respond`, owen, { requestId: second.card.requestId, behavior: "deny", skip: true });
    expect(skipped.status, skipped.text).toBe(200);
    expect(await told(carl, turn.threadId, /closed without an answer[\s\S]*Member rule seven/)).toBeTruthy();
    expect(await rulesText()).not.toContain("Member rule seven.");
    await interrupt(carl, turn.threadId);
  }, 240_000);

  it("#6 a member writes the rules of their own bot with no card", async () => {
    const created = await api("POST", "/api/bots", carl, { name: "Carls" });
    expect(created.status, created.text).toBe(201);
    const shared = botId;
    botId = created.body.bot.id as string;
    try {
      const patched = await api("PATCH", `/api/bots/${botId}`, carl, { modelSelection: { instanceId: "hold", model: "fake-model" } });
      expect(patched.status, patched.text).toBe(200);
      const turn = await heldTurn(carl, "add a rule");
      const result = await turn.rules({ action: "append", text: "My own rule." });
      expect(result.status).toBe(200);
      expect(result.body.ok).toBe(true);
      expect(result.body.waiting).toBeUndefined();
      const rules = await api("GET", `/api/bots/${botId}/rules`, carl);
      expect(JSON.stringify(rules.body)).toContain("My own rule.");
      const messages = (await api("GET", `/api/threads/${created.body.bot.threadId}/messages`, carl)).body.messages as Array<{ card?: any }>;
      expect(messages.filter((m) => m.card?.rulesChangeRequest)).toHaveLength(0);
      await interrupt(carl, turn.threadId);
    } finally {
      botId = shared;
    }
  }, 120_000);

  it("#7 one card however long it waits, then it expires: nothing written, the member is told", async () => {
    const turn = await heldTurn(carl, "add a rule");
    void ask(turn, "Member rule eight.");
    await openCard("Member rule eight.");
    setClock(3 * 60 * 60_000);
    // the same request again, three hours later
    void ask(turn, "Member rule eight.");
    await sleep(2_000);
    expect(await cardsFor("Member rule eight.")).toHaveLength(1);
    await interrupt(carl, turn.threadId);
    // past the card's age (7 days by default): the sweep at start closes it
    child.kill("SIGTERM");
    await waitForExit(child);
    setClock(8 * DAY_MS);
    await startServer();
    // Keep both clocks moving forward for the remaining shared sessions.
    const closed = await waitFor(async () => (await cardsFor("Member rule eight."))[0]?.card.expired ? (await cardsFor("Member rule eight.")) : null, 10_000);
    expect(closed).toHaveLength(1);
    expect(await told(carl, turn.threadId, /closed without an answer[\s\S]*Member rule eight/)).toBeTruthy();
    expect((await outcomeLines(carl, turn.threadId)).filter((line) => line.includes("Member rule eight."))).toHaveLength(1);
    expect(await rulesText()).not.toContain("Member rule eight.");
  }, 240_000);

  /** What the bot said in a conversation, as its person reads it. */
  const botSaid = async (auth: Auth, threadId: string) => ((await api("GET", `/api/threads/${threadId}/messages`, auth)).body.messages as Array<{ role: string; kind: string; text?: string }>)
    .filter((m) => m.role === "bot" && m.kind === "text").map((m) => m.text ?? "");

  it("#8 the bot's own session is told the outcome: the member's next turn is sent the line", async () => {
    const turn = await heldTurn(carl, "add a rule");
    void ask(turn, "Member rule nine.");
    const card = await openCard("Member rule nine.");
    // the member's turn ends by itself, as a turn that said "it waits" does: its session is kept
    writeFileSync(release(), "say:It waits on the owner of this bot.");
    await waitFor(async () => (await botSaid(carl, turn.threadId)).includes("It waits on the owner of this bot."));
    const settled = await answer(card.card.requestId, "deny");
    expect(settled.status, settled.text).toBe(200);
    expect(await told(carl, turn.threadId, /declined your rules change[\s\S]*Member rule nine/)).toBeTruthy();
    // the member writes again: what the bot's session is handed for this turn
    const next = await heldTurn(carl, "So, is my rule saved?");
    expect(next.threadId).toBe(turn.threadId);
    const handed = JSON.stringify((JSON.parse(readFileSync(holdDump(), "utf8")) as { prompt: unknown }).prompt);
    expect(handed).toContain("So, is my rule saved?");
    expect(handed, "the bot is told the owner declined").toContain("declined your rules change");
    expect(handed).toContain("Member rule nine.");
    await interrupt(carl, next.threadId);
  }, 240_000);

  it("#9 the same addition asked by two members: a card each, and accepting both writes the rule once", async () => {
    const one = await heldTurn(carl, "add a rule");
    void ask(one, "Member rule ten.");
    await openCard("Member rule ten.");
    const two = await heldTurn(dana, "add a rule");
    expect(two.threadId).not.toBe(one.threadId);
    void ask(two, "Member rule ten.");
    const cards = await waitFor(async () => {
      const open = await cardsFor("Member rule ten.");
      return open.length === 2 ? open : null;
    });
    expect(cards.map((m: any) => m.card.rulesChangeRequest.threadId).sort()).toEqual([one.threadId, two.threadId].sort());
    for (const card of cards as any[]) {
      const allowed = await answer(card.card.requestId, "allow");
      expect(allowed.status, allowed.text).toBe(200);
    }
    expect(await told(carl, one.threadId, /accepted your rules change[\s\S]*Member rule ten/)).toBeTruthy();
    expect(await told(dana, two.threadId, /accepted your rules change[\s\S]*Member rule ten/)).toBeTruthy();
    // written once: as many times as a rule that one card wrote (#3)
    const count = (rules: string, rule: string) => rules.split(rule).length - 1;
    const rules = await rulesText();
    expect(count(rules, "Member rule three.")).toBeGreaterThan(0);
    expect(count(rules, "Member rule ten."), "the rule is written once").toBe(count(rules, "Member rule three."));
    await interrupt(carl, one.threadId);
    await interrupt(dana, two.threadId);
  }, 240_000);

  it("#9b an addition that is only an example in a comment of the rules is written once and loads", async () => {
    const firstSet = async () => (await api("GET", `/api/bots/${botId}/rules`, owen)).body.sets[0] as { id: string; text: string };
    const template = (await api("GET", `/api/bots/${botId}/rules`, owen)).body.template as string;
    const example = "Always answer in the language the person writes in.";
    expect(template).toContain(`- ${example}`);
    const saved = await api("PUT", `/api/bots/${botId}/rules/sets/${(await firstSet()).id}/text`, owen, { text: template });
    expect(saved.status, saved.text).toBe(200);
    const loaded = async () => effectiveRulesText((await firstSet()).text).split("\n").filter((line) => line === `- ${example}`).length;
    expect(await loaded()).toBe(0);
    const turn = await heldTurn(carl, "add a rule");
    void ask(turn, example);
    const allowed = await answer((await openCard(example)).card.requestId, "allow");
    expect(allowed.status, allowed.text).toBe(200);
    expect(await told(carl, turn.threadId, /accepted your rules change[\s\S]*Always answer in the language/)).toBeTruthy();
    expect(await loaded(), "a rule said saved is a rule the bot loads").toBe(1);
    await interrupt(carl, turn.threadId);
  }, 240_000);
  it("#10 the owner deletes the conversation that holds the open card: the member reads that it closed without an answer", async () => {
    const turn = await heldTurn(carl, "add a rule");
    void ask(turn, "Member rule eleven.");
    await openCard("Member rule eleven.");
    await interrupt(carl, turn.threadId);
    // a new process knows the card only from its stored row
    child.kill("SIGTERM");
    await waitForExit(child);
    await startServer();
    const deleted = await api("DELETE", `/api/bots/${botId}/tasks/${ownerChat}`, owen);
    expect(deleted.status, deleted.text).toBe(200);
    expect(await told(carl, turn.threadId, /closed without an answer[\s\S]*Member rule eleven/)).toBeTruthy();
    await sleep(500);
    expect((await outcomeLines(carl, turn.threadId)).filter((line) => line.includes("Member rule eleven."))).toHaveLength(1);
    expect(await rulesText()).not.toContain("Member rule eleven.");
    // asking again opens a new card, in the owner's conversation of now
    const deletedChat = ownerChat;
    ownerChat = String(((await api("GET", "/api/bots", owen)).body.bots as Array<{ id: string; threadId: string }>).find((bot) => bot.id === botId)!.threadId);
    const again = await heldTurn(carl, "add a rule");
    void ask(again, "Member rule eleven.");
    expect(ownerChat).not.toBe(deletedChat);
    const { card } = await openCard("Member rule eleven.");
    expect(card.rulesChangeRequest.threadId).toBe(again.threadId);
    expect((await api("GET", `/api/threads/${ownerChat}/messages`, owen)).status).toBe(200);
    const memberChat = await api("GET", `/api/threads/${again.threadId}/messages`, carl);
    expect(memberChat.status).toBe(200);
    expect(memberChat.body.messages.some((row: { card?: { requestId?: string } }) => row.card?.requestId === card.requestId)).toBe(false);
    for (const other of [carl, dana, vera]) {
      expect((await api("GET", `/api/threads/${ownerChat}/messages`, other)).status).toBe(404);
      expect((await answer(card.requestId, "allow", other)).status).toBe(404);
    }
    const allowed = await answer(card.requestId, "allow");
    expect(allowed.status, allowed.text).toBe(200);
    expect(await told(carl, again.threadId, /accepted your rules change[\s\S]*Member rule eleven/)).toBeTruthy();
    expect(await rulesText()).toContain("Member rule eleven.");
    expect((await api("GET", `/api/threads/${deletedChat}/messages`, owen)).status).toBe(404);
    await interrupt(carl, again.threadId);
  }, 240_000);

});
