// Lot 5 of the device-access plan (#6559, M-20261129-037): a turn an AI
// client launches through the member API (the connector's send_prompt, for
// example a voice assistant in a car) has the same computers and device tools
// as a turn typed in the app, through the real organization server: a fake
// Sagax desktop app signs in as Alice, the fake Claude CLI really calls the
// turn's stdio tool servers, a fake provisioner plays her server environment.
//
//   always   send_prompt names her Mac (spoken): the computer choice and the
//            Mac's tools are there, the command runs on the Mac, and the turn
//            is asked for a short spoken answer
//   ask      her Mac set to Ask every time (D-20261129-009): the turn waits on
//            her card, which reaches her phones (an approval notification,
//            not kept quiet); her yes runs the command, nothing ran before
//   never    her Mac set to Never allow: refused, nothing runs
//   codex    the same request to a bot on the Codex engine (#6554): Codex starts
//            its tool servers from one shared environment, so the turn's computer
//            and Mac tools must still list and answer there, under the same
//            Ask every time and Never allow rules
//   waiting  her Mac set to Never allow while a call waits for it (#6561,
//            D-20261129-009): the call is refused when the Mac takes calls
//            again, whether a connector turn, a voice call or a routine made
//            it; left at Always allow, the waiting call still runs
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SandboxdVerifier } from "../sandbox/sandboxd-auth.ts";
import { SandboxService } from "../sandbox/sandboxd-core.ts";
import { createSandboxdHandler } from "../sandboxd.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { FakeDocker } from "../testing/fake-docker.ts";
import { connectFakeDesktop, type FakeDesktop } from "../testing/fake-desktop.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { freePortBlock } from "../testing/ports.ts";
import { sandboxdConfigFromEnv } from "../sandbox/user-sandbox-spec.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = join(SERVER_DIR, "..", "testing", "fake-claude-cli.ts");
const FAKE_CODEX = join(SERVER_DIR, "..", "testing", "fake-codex-app-server.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ORG_KEY = "sk-ant-test-org-key-000000";
const SANDBOXD_KEY = "a".repeat(64);
const INSTANCE = "e2e-connector-lot5";
const ALICE: FakeOidcUser = { sub: "01J9S5ALICE00000000000000C", email: "alice@example.test", name: "Alice", preferred_username: "alice", role: "admin", teams: [] };
const BOB: FakeOidcUser = { sub: "01J9S5BOB000000000000000C", email: "bob@example.test", name: "Bob", preferred_username: "bob", role: "employee", teams: [] };
const MAC = "Alice's MacBook Pro";
const ASKED = `Sur ${MAC}, lance uname -s`;

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
let mcpDump = "";
let codexDump = "";
let prompts = "";
let log = "";
let idp: FakeOidcProvider;
let provisioner: Server;
const docker = new FakeDocker();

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
/** An open /api/events stream: everything it received so far. */
async function openStream(auth: Auth): Promise<{ text: () => string; close: () => void }> {
  const { body } = await api("POST", "/api/auth/stream-ticket", auth);
  return new Promise((resolve, reject) => {
    let received = "";
    const req = request(`${BASE}/api/events?ticket=${encodeURIComponent(body.ticket)}`, { headers: { accept: "text/event-stream" } }, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { received += chunk; });
      res.on("error", () => {});
      resolve({ text: () => received, close: () => req.destroy() });
    });
    req.on("error", reject);
    req.end();
  });
}
/** The notifications a stream received. */
const notifications = (text: string): Array<{ kind?: string; threadId?: string; quietOnPhones?: boolean }> => text.split("\n")
  .filter((line) => line.startsWith("data: "))
  .flatMap((line) => { try { return [JSON.parse(line.slice(6)) as { kind?: string; notification?: { kind?: string; threadId?: string; quietOnPhones?: boolean } }]; } catch { return []; } })
  .flatMap((frame) => (frame.kind === "notify" && frame.notification ? [frame.notification] : []));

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

/** One AI client call for this person, as the connector signs it. */
const member = (method: string, path: string, user: FakeOidcUser, body?: unknown) =>
  api(method, `/api/org/member/${path}`, {
    bearer: idp.consoleAssertion({
      sub: user.sub, aud: BASE, role: user.role === "admin" ? "admin" : "employee", teams: user.teams ?? [],
      claims: (c) => ({ ...c, act: { sub: "perspicax-mcp" } }),
    }),
  }, body);

async function createBot(auth: Auth, name: string, modelSelection = { instanceId: "claude", model: "fake-model" }): Promise<{ id: string; threadId: string }> {
  const created = await api("POST", "/api/bots", auth, { name });
  expect(created.status, created.text).toBe(201);
  const bot = { id: created.body.bot.id as string, threadId: created.body.bot.threadId as string };
  const engine = await api("PATCH", `/api/bots/${bot.id}`, auth, { modelSelection });
  expect(engine.status, engine.text).toBe(200);
  // Auto: the bot picks the place per step, as a bot made in the app does
  expect((await api("PATCH", `/api/bots/${bot.id}`, auth, { computer: null })).status).toBe(200);
  return bot;
}

const dump = () => JSON.parse(readFileSync(mcpDump, "utf8")) as { servers: string[]; calls: { server: string; tool: string; ok: boolean; text: string }[] };
const lastPrompt = () => readFileSync(prompts, "utf8").trimEnd().split("\n").at(-1) ?? "";

/** The connector's send_prompt, waiting for the turn as a voice client does. */
async function sendPrompt(user: FakeOidcUser, agent: string, prompt: string) {
  if (existsSync(mcpDump)) rmSync(mcpDump);
  const sent = await member("POST", "agents/send_prompt", user, { agent_id: agent, prompt, mode: "blocking", timeout_ms: 40_000, spoken: true });
  expect(sent.status, sent.text).toBe(200);
  expect(sent.body.finished, sent.text).toBe(true);
  return sent.body as { reply: string; thread_id: string };
}

posixOnly("lot 5: a connector turn has the same computers and device tools as an app turn (M-20261129-037)", () => {
  let alice: Auth;
  let mac: FakeDesktop;
  let bot: { id: string; threadId: string };
  let codexBot: { id: string; threadId: string };
  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    chmodSync(FAKE_CODEX, 0o755);
    const service = new SandboxService(docker, sandboxdConfigFromEnv({ SAGAX_SANDBOX_IMAGE: "sagax-sandbox:test", SAGAX_SANDBOX_INSTANCE: INSTANCE }));
    await service.installEgressPolicy();
    provisioner = createServer(createSandboxdHandler(service, new SandboxdVerifier(SANDBOXD_KEY)));
    await new Promise<void>((resolve) => provisioner.listen(0, "127.0.0.1", resolve));
    idp = await startFakeOidcProvider({ user: ALICE });
    idp.directoryPeople = [ALICE, BOB].map((user) => idp.personOf(user));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-connector-lot5-"));
    const data = join(home, ".openmausbot");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(home, "sandboxd-key"), `${SANDBOXD_KEY}\n`, { mode: 0o400 });
    mcpDump = join(home, "mcp-dump.json");
    prompts = join(home, "prompts.jsonl");
    codexDump = join(home, "codex-dump.json");
    writeFileSync(join(data, "config.json"), JSON.stringify({
      organization: { memberBotsUseOrgKey: true },
      instances: {
        claude: {
          driver: "claudeAgent", access: "api",
          environment: {
            FAKE_CLAUDE_TOOL_CALLS: "[]",
            // What a model does with "Sur mon Mac": it names her Mac in her
            // words, then runs the command there.
            FAKE_CLAUDE_MCP_CALLS: JSON.stringify([
              { server: "sagax-computer", tool: "computer_select", arguments: { target: "this_computer", computer: MAC, reason: "the person asked for their Mac" }, when: ASKED },
              { server: "sagax-desktop", tool: "run_command", arguments: { command: "uname -s" }, when: ASKED },
            ]),
            FAKE_CLAUDE_MCP_DUMP: mcpDump,
            FAKE_CLAUDE_PROMPTS: prompts,
          },
          config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true },
        },
        // The same model steps on Codex: its MCP client starts each mount with
        // only that mount's variables (fake-codex-app-server.ts mcpChildEnv)
        codex: {
          driver: "codex",
          environment: {
            FAKE_CODEX_MCP_START: "1",
            FAKE_CODEX_MCP_CALLS: JSON.stringify([
              { server: "sagax-computer", tool: "computer_select", arguments: { target: "this_computer", computer: MAC, reason: "the person asked for their Mac" }, when: ASKED },
              { server: "sagax-desktop", tool: "run_command", arguments: { command: "uname -s" }, when: ASKED },
            ]),
            FAKE_CODEX_DUMP: codexDump,
            FAKE_CODEX_DUMP_TURNS_ONLY: "1",
          },
          config: { cli: FAKE_CODEX },
        },
      },
    }));
    child = spawn(process.execPath, [join(SERVER_DIR, "..", "index.ts")], {
      cwd: join(SERVER_DIR, "..", ".."),
      env: { SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_TEST_SEAMS: "1",
        ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
        HOME: home, USERPROFILE: home, SAGAX_PORT: String(PORT), SAGAX_WEBHOOK_PORT: String(PORT + 1),
        SAGAX_IDENTITY: "perspicax",
        SAGAX_PERSPICAX_ISSUER: idp.issuer,
        SAGAX_PUBLIC_URL: BASE,
        SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"),
        SAGAX_PERSPICAX_DIRECTORY_SECONDS: "5",
        SAGAX_ANTHROPIC_API_KEY: ORG_KEY,
        SAGAX_ORG_NAME: "Acme",
        SAGAX_SANDBOXD_URL: `http://127.0.0.1:${(provisioner.address() as AddressInfo).port}`,
        SAGAX_SANDBOXD_KEY_FILE: join(home, "sandboxd-key"),
        SAGAX_SANDBOX_INSTANCE: INSTANCE,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (c) => (log += c));
    child.stderr!.on("data", (c) => (log += c));
    await waitFor(async () => {
      try { return (await fetch(`${BASE}/api/health`)).ok; } catch { return false; }
    });
    alice = await signIn(ALICE);
    await waitFor(async () => {
      const got = (await api("GET", "/api/org/directory", alice)).body.people as unknown[] | undefined;
      return got && got.length === 2;
    });
  }, 90_000);

  afterAll(async () => {
    await mac?.close();
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    await new Promise<void>((resolve) => provisioner?.close(() => resolve()));
    if (home) removeTempDir(home);
  });

  it("always: a spoken send_prompt that names her Mac runs the command there, with the Mac's tools and a short answer asked", async () => {
    mac = await connectFakeDesktop({
      base: BASE, cookie: alice.cookie!, name: MAC, platform: "darwin", tunnel: false,
      handle: (operation) => ({ content: [{ type: "text", text: operation.action === "run_command" && operation.command === "uname -s" ? "Darwin" : `desktop:${operation.action}` }] }),
    });
    bot = await createBot(alice, "Voice helper");
    const before = mac.operations.length;
    const answer = await sendPrompt(ALICE, bot.id, ASKED);
    const { servers, calls } = dump();
    expect(servers, JSON.stringify(calls)).toEqual(expect.arrayContaining(["agents", "sagax-computer", "sagax-desktop"]));
    const [select, run] = calls;
    expect(select).toMatchObject({ server: "sagax-computer", tool: "computer_select", ok: true });
    expect(run).toMatchObject({ server: "sagax-desktop", tool: "run_command", ok: true, text: "Darwin" });
    expect(mac.operations.slice(before)).toEqual([expect.objectContaining({ action: "run_command", command: "uname -s" })]);
    expect(lastPrompt()).toContain("[Spoken reply: the person hears your answer read aloud");
    expect(answer.reply).toContain("mcp:run_command:ok");
  }, 90_000);

  it("codex: the same spoken send_prompt to a bot on Codex lists the computer and Mac tools and runs the command on her Mac (#6554)", async () => {
    // her own Codex sign-in, where the login flow leaves it
    const people = (await api("GET", "/api/org/directory", alice)).body.people as Array<{ principalId: string; login: string }>;
    const signIn = join(home, ".sagax", "principals", people.find((person) => person.login === ALICE.preferred_username)!.principalId, "codex");
    mkdirSync(signIn, { recursive: true, mode: 0o700 });
    const token = `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.s`;
    writeFileSync(join(signIn, ".pulsabot-login.json"), JSON.stringify({ at: Date.now() }), { mode: 0o600 });
    writeFileSync(join(signIn, "auth.json"), JSON.stringify({ tokens: { access_token: token, refresh_token: "alice-refresh" } }), { mode: 0o600 });
    codexBot = await createBot(alice, "Voice helper on Codex", { instanceId: "codex", model: "gpt-fake-default" });
    const before = mac.operations.length;
    if (existsSync(codexDump)) rmSync(codexDump);
    const sent = await member("POST", "agents/send_prompt", ALICE, { agent_id: codexBot.id, prompt: ASKED, mode: "blocking", timeout_ms: 40_000, spoken: true });
    expect(sent.status, sent.text).toBe(200);
    expect(sent.body.finished, `${sent.text}\n${log.slice(-3000)}`).toBe(true);
    expect(existsSync(codexDump), `${sent.text}\n${log.slice(-3000)}`).toBe(true);
    const codex = JSON.parse(readFileSync(codexDump, "utf8")) as {
      mcpStartup?: Record<string, { status: string; tools?: string[]; error?: string }>;
      mcpCalls?: { server: string; tool: string; listed: boolean; ok: boolean; text: string }[];
    };
    // Codex started both of the turn's computer mounts, and their tools are listed to the model
    expect(codex.mcpStartup?.["sagax-computer"], JSON.stringify(codex.mcpStartup)).toMatchObject({ status: "ready", tools: expect.arrayContaining(["computer_select"]) });
    expect(codex.mcpStartup?.["sagax-desktop"], JSON.stringify(codex.mcpStartup)).toMatchObject({ status: "ready", tools: expect.arrayContaining(["run_command"]) });
    const [select, run] = codex.mcpCalls ?? [];
    expect(select, JSON.stringify(codex.mcpCalls)).toMatchObject({ server: "sagax-computer", tool: "computer_select", listed: true, ok: true });
    expect(run, JSON.stringify(codex.mcpCalls)).toMatchObject({ server: "sagax-desktop", tool: "run_command", listed: true, ok: true, text: "Darwin" });
    expect(mac.operations.slice(before)).toEqual([expect.objectContaining({ action: "run_command", command: "uname -s" })]);
    expect(sent.body.reply).toContain("mcp:run_command:ok");
  }, 90_000);

  it("ask: her Mac at Ask every time waits on her card, which reaches her phones; her yes runs the command", async () => {
    expect((await api("POST", "/api/me/desktop-bridge/computers/access", alice, { computer: MAC, access: "ask" })).status).toBe(200);
    const stream = await openStream(alice);
    const before = mac.operations.length;
    if (existsSync(mcpDump)) rmSync(mcpDump);
    const sent = await member("POST", "agents/send_prompt", ALICE, { agent_id: bot.id, prompt: ASKED, mode: "async", spoken: true });
    expect(sent.status, sent.text).toBe(200);
    const waiting = await waitFor(async () => {
      const read = await member("POST", "agents/await_turn", ALICE, { agent_id: bot.id, handle: sent.body.handle, timeout_ms: 2_000 });
      return read.body.status === "waiting_for_approval" ? read.body : null;
    }, 40_000);
    const threadId = sent.body.thread_id as string;
    expect(waiting.approval).toMatchObject({ threadId });
    // nothing ran on the Mac before her yes
    expect(mac.operations.length).toBe(before);
    // the card reaches her phones and watch: an approval notification for that
    // conversation, never kept quiet on phones
    const note = await waitFor(async () => notifications(stream.text()).find((entry) => entry.kind === "approval" && entry.threadId === threadId));
    expect(note.quietOnPhones).not.toBe(true);
    stream.close();
    // her yes, from her phone (the app's own answer route, as the person)
    const requestId = String(waiting.approval.id);
    const answered = await api("POST", `/api/threads/${threadId}/respond`, alice, { requestId, behavior: "allow" });
    expect(answered.status, answered.text).toBe(200);
    const done = await member("POST", "agents/await_turn", ALICE, { agent_id: bot.id, handle: sent.body.handle, timeout_ms: 40_000 });
    expect(done.body.finished, done.text).toBe(true);
    expect(mac.operations.slice(before)).toEqual([expect.objectContaining({ action: "run_command", command: "uname -s" })]);
  }, 120_000);

  it("never: her Mac at Never allow is refused, and nothing runs on it", async () => {
    expect((await api("POST", "/api/me/desktop-bridge/computers/access", alice, { computer: MAC, access: "never" })).status).toBe(200);
    const before = mac.operations.length;
    await sendPrompt(ALICE, bot.id, ASKED);
    const { calls } = dump();
    expect(calls.find((call) => call.tool === "run_command")?.ok).not.toBe(true);
    expect(mac.operations.length).toBe(before);
  }, 90_000);
  it("codex: the same rules hold on Codex: Ask every time waits on her card and her yes runs it; Never allow runs nothing (#6554)", async () => {
    expect((await api("POST", "/api/me/desktop-bridge/computers/access", alice, { computer: MAC, access: "ask" })).status).toBe(200);
    const before = mac.operations.length;
    const sent = await member("POST", "agents/send_prompt", ALICE, { agent_id: codexBot.id, prompt: ASKED, mode: "async", spoken: true });
    expect(sent.status, sent.text).toBe(200);
    const waiting = await waitFor(async () => {
      const read = await member("POST", "agents/await_turn", ALICE, { agent_id: codexBot.id, handle: sent.body.handle, timeout_ms: 2_000 });
      return read.body.status === "waiting_for_approval" ? read.body : null;
    }, 40_000);
    expect(mac.operations.length).toBe(before);
    const answered = await api("POST", `/api/threads/${sent.body.thread_id}/respond`, alice, { requestId: String(waiting.approval.id), behavior: "allow" });
    expect(answered.status, answered.text).toBe(200);
    const done = await member("POST", "agents/await_turn", ALICE, { agent_id: codexBot.id, handle: sent.body.handle, timeout_ms: 40_000 });
    expect(done.body.finished, done.text).toBe(true);
    expect(mac.operations.slice(before)).toEqual([expect.objectContaining({ action: "run_command", command: "uname -s" })]);

    expect((await api("POST", "/api/me/desktop-bridge/computers/access", alice, { computer: MAC, access: "never" })).status).toBe(200);
    const refusedFrom = mac.operations.length;
    if (existsSync(codexDump)) rmSync(codexDump);
    const refused = await member("POST", "agents/send_prompt", ALICE, { agent_id: codexBot.id, prompt: ASKED, mode: "blocking", timeout_ms: 40_000, spoken: true });
    expect(refused.body.finished, refused.text).toBe(true);
    const calls = (JSON.parse(readFileSync(codexDump, "utf8")) as { mcpCalls?: { tool: string; ok: boolean; text: string }[] }).mcpCalls ?? [];
    // the model did ask for her Mac, and her rule refused it
    expect(calls.find((call) => call.tool === "computer_select"), JSON.stringify(calls)).toMatchObject({ ok: false, text: expect.stringContaining("Never allow") });
    expect(calls.find((call) => call.tool === "run_command")?.ok, JSON.stringify(calls)).not.toBe(true);
    expect(mac.operations.length).toBe(refusedFrom);
  }, 150_000);

  /** Her Mac stops taking calls; `start` launches a turn whose run_command
   * then waits for the Mac; she sets `setTo` (if any) while it waits; the Mac
   * takes calls again; then the turn ends. What ran on the Mac, and the
   * turn's run_command answer. */
  async function whileTheCallWaits(start: () => Promise<() => Promise<unknown>>, setTo?: "never") {
    const access = (value: string) => api("POST", "/api/me/desktop-bridge/computers/access", alice, { computer: MAC, access: value });
    expect((await access("always")).status).toBe(200);
    const before = mac.operations.length;
    if (existsSync(mcpDump)) rmSync(mcpDump);
    mac.pause();
    let finished: () => Promise<unknown>;
    try {
      finished = await start();
      await waitFor(async () => ((await api("GET", "/api/me/desktop-bridge", alice)).body.desktops as Array<{ name: string; busy: boolean }>)
        .some((desktop) => desktop.name === MAC && desktop.busy), 30_000);
      if (setTo) expect((await access(setTo)).status).toBe(200);
    } finally {
      mac.resume();
    }
    await finished();
    return { ran: mac.operations.slice(before), run: dump().calls.find((call) => call.tool === "run_command") };
  }

  const refused = (outcome: Awaited<ReturnType<typeof whileTheCallWaits>>) => {
    expect(outcome.ran).toEqual([]);
    expect(outcome.run).toMatchObject({ ok: false, text: expect.stringContaining("Never allow") });
  };

  it("waiting: Never allow set while a connector turn's call waits for her Mac refuses it, and nothing runs (#6561)", async () => {
    refused(await whileTheCallWaits(async () => {
      const sent = member("POST", "agents/send_prompt", ALICE, { agent_id: bot.id, prompt: ASKED, mode: "blocking", timeout_ms: 40_000, spoken: true });
      return async () => expect((await sent).body.finished).toBe(true);
    }, "never"));
  }, 90_000);

  it("waiting: Never allow set while a voice call's call waits for her Mac refuses it, and nothing runs (#6561)", async () => {
    const replies = async () => ((await api("GET", `/api/threads/${bot.threadId}/messages?limit=200`, alice)).body.messages as Array<{ role: string; turnTerminal?: boolean }>)
      .filter((message) => message.role === "bot" && message.turnTerminal).length;
    const callId = "call-never-while-waiting";
    const call = await api("POST", `/api/bots/${bot.id}/voice/call`, alice, { threadId: bot.threadId, callId, state: "start" });
    expect(call.status, call.text).toBeLessThan(300);
    try {
      refused(await whileTheCallWaits(async () => {
        const answered = await replies();
        const said = await api("POST", `/api/bots/${bot.id}/messages`, alice, { threadId: bot.threadId, text: ASKED, sendId: `${callId}-send-1`, voiceCall: { callId, utteranceId: `${callId}-utt-1` } });
        expect(said.status, said.text).toBeLessThan(300);
        return () => waitFor(async () => (await replies()) > answered, 40_000);
      }, "never"));
    } finally {
      await api("POST", `/api/bots/${bot.id}/voice/call`, alice, { threadId: bot.threadId, callId, state: "end" });
    }
  }, 90_000);

  it("waiting: Never allow set while a routine's call waits for her Mac refuses it, and nothing runs (#6561)", async () => {
    await waitFor(async () => (await api("GET", "/api/org/routine-delegation", alice)).body.state === "active");
    const created = await api("POST", "/api/routines", alice, {
      name: "Mac check", botId: bot.id, prompt: ASKED, enabled: false,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 86_400_000 },
    });
    expect(created.status, created.text).toBe(201);
    refused(await whileTheCallWaits(async () => {
      const started = await api("POST", `/api/routines/${created.body.routine.id as string}/run`, alice, {});
      expect(started.status, started.text).toBe(201);
      const runId = started.body.run.id as string;
      return () => waitFor(async () => (((await api("GET", "/api/routines", alice)).body.runs ?? []) as Array<{ id: string; status: string }>)
        .find((entry) => entry.id === runId && ["completed", "failed", "cancelled"].includes(entry.status)), 60_000);
    }, "never"));
  }, 120_000);

  it("waiting: left at Always allow, a call that waited for her Mac runs once the Mac takes calls again (#6561)", async () => {
    const allowed = await whileTheCallWaits(async () => {
      const sent = member("POST", "agents/send_prompt", ALICE, { agent_id: bot.id, prompt: ASKED, mode: "blocking", timeout_ms: 40_000 });
      return async () => expect((await sent).body.finished).toBe(true);
    });
    expect(allowed.ran).toEqual([expect.objectContaining({ action: "run_command", command: "uname -s" })]);
    expect(allowed.run).toMatchObject({ ok: true, text: "Darwin" });
  }, 90_000);
});
