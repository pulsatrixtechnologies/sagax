// A turn an AI client launches through the member API (the connector's
// send_prompt, M-20261129-037) reaches the person's own Mac, through the real
// organization server: a fake Sagax desktop app signs in as Alice, the fake
// Claude CLI really calls the turn's stdio tool servers, a fake provisioner
// plays her server environment.
//
// 2026-12-06 (M-20261206-069): macOS names a computer after the network it is
// on, and the app registered under that name. Alice's Mac had two rows, one
// per network ("ADA-MBP.localdomain" and "Alice-MacBook.local"), the second
// asleep; her words "mon Mac" pointed at the one asleep, so a turn from a
// voice assistant in her car never reached the Mac she had open. A current app
// registers under the name she gave the Mac and says its network names: the
// server folds the rows into one, and the connector's turn picks that Mac and
// runs the command there.
//
//   fold       the rows of its network names fold into one: by the app install
//              that left them, and by the names a current app says it had
//   connector  send_prompt "Sur mon Mac, lance uname -s": computer_select
//              picks her Mac, run_command runs on it, its output comes back
//   isolation  Bob's connector turn asking for "mon Mac" never reaches hers
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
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
const posixOnly = describe.skipIf(process.platform === "win32");
const ORG_KEY = "sk-ant-test-org-key-000000";
const SANDBOXD_KEY = "f".repeat(64);
const INSTANCE = "e2e-connector-mac";
const ALICE: FakeOidcUser = { sub: "01J9S5ALICE00000000000000C", email: "alice@example.test", name: "Alice", preferred_username: "alice", role: "admin", teams: [] };
const BOB: FakeOidcUser = { sub: "01J9S5BOB000000000000000C", email: "bob@example.test", name: "Bob", preferred_username: "bob", role: "employee", teams: [] };
const ASKED = "Sur mon Mac, lance uname -s";

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
let mcpDump = "";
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

async function createBot(auth: Auth, name: string): Promise<{ id: string; threadId: string }> {
  const created = await api("POST", "/api/bots", auth, { name });
  expect(created.status, created.text).toBe(201);
  const bot = { id: created.body.bot.id as string, threadId: created.body.bot.threadId as string };
  expect((await api("PATCH", `/api/bots/${bot.id}`, auth, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
  // Auto: the bot picks the place per step, as a bot made in the app does
  expect((await api("PATCH", `/api/bots/${bot.id}`, auth, { computer: null })).status).toBe(200);
  return bot;
}

type Device = { key: string; name: string; kind: string; online: boolean; access: string };
const computers = async (auth: Auth) => ((await api("GET", "/api/me/desktop-bridge", auth)).body.devices as Device[]).filter((device) => device.kind === "computer");
const dump = () => JSON.parse(readFileSync(mcpDump, "utf8")) as { servers: string[]; calls: { server: string; tool: string; ok: boolean; text: string }[] };
const lastPrompt = () => readFileSync(prompts, "utf8").trimEnd().split("\n").at(-1) ?? "";

/** The connector's send_prompt, waiting for the turn as a voice client does. */
async function sendPrompt(user: FakeOidcUser, agent: string, prompt: string) {
  if (existsSync(mcpDump)) rmSync(mcpDump);
  const sent = await member("POST", "agents/send_prompt", user, { agent_id: agent, prompt, mode: "blocking", timeout_ms: 40_000 });
  expect(sent.status, sent.text).toBe(200);
  expect(sent.body.finished, sent.text).toBe(true);
  return sent.body as { reply: string; thread_id: string };
}

posixOnly("a connector turn reaches the person's own Mac (M-20261129-037, M-20261206-069)", () => {
  let alice: Auth;
  let bob: Auth;
  let mac: FakeDesktop;
  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    const service = new SandboxService(docker, sandboxdConfigFromEnv({ SAGAX_SANDBOX_IMAGE: "sagax-sandbox:test", SAGAX_SANDBOX_INSTANCE: INSTANCE }));
    await service.installEgressPolicy();
    provisioner = createServer(createSandboxdHandler(service, new SandboxdVerifier(SANDBOXD_KEY)));
    await new Promise<void>((resolve) => provisioner.listen(0, "127.0.0.1", resolve));
    idp = await startFakeOidcProvider({ user: ALICE });
    idp.directoryPeople = [ALICE, BOB].map((user) => idp.personOf(user));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-connector-mac-"));
    const data = join(home, ".openmausbot");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(home, "sandboxd-key"), `${SANDBOXD_KEY}\n`, { mode: 0o400 });
    mcpDump = join(home, "mcp-dump.json");
    prompts = join(home, "prompts.jsonl");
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
              { server: "sagax-computer", tool: "computer_select", arguments: { target: "this_computer", computer: "mon Mac", reason: "the person asked for their Mac" }, when: ASKED },
              { server: "sagax-desktop", tool: "run_command", arguments: { command: "uname -s" }, when: ASKED },
            ]),
            FAKE_CLAUDE_MCP_DUMP: mcpDump,
            FAKE_CLAUDE_PROMPTS: prompts,
          },
          config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true },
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
    bob = await signIn(BOB);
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

  it("folds the rows of her Mac's network names into one row under the name she gave it", async () => {
    // The older app on two networks: the server folds the second name into the
    // first, since the same app install left both.
    const onHome = await connectFakeDesktop({ base: BASE, cookie: alice.cookie!, name: "ADA-MBP.localdomain", platform: "darwin", tunnel: false });
    await onHome.close();
    const onTheRoad = await connectFakeDesktop({ base: BASE, cookie: alice.cookie!, name: "Alice-MacBook.local", platform: "darwin", tunnel: false });
    await onTheRoad.close();
    expect((await computers(alice)).map((row) => row.key)).toEqual(["alice-macbook.local"]);
    // She signed in again (another app session): its own row under the home name.
    const again = await signIn(ALICE);
    const signedInAgain = await connectFakeDesktop({ base: BASE, cookie: again.cookie!, name: "ADA-MBP.localdomain", platform: "darwin", tunnel: false });
    await signedInAgain.close();
    expect((await computers(alice)).map((row) => row.key).sort()).toEqual(["ada-mbp.localdomain", "alice-macbook.local"]);
    // The current app: the Mac's own name, and the network names it had.
    mac = await connectFakeDesktop({
      base: BASE, cookie: again.cookie!, name: "Alice's MacBook Pro", platform: "darwin", tunnel: false,
      aliases: ["ADA-MBP.localdomain", "Alice-MacBook.local"],
      handle: (operation) => ({ content: [{ type: "text", text: operation.action === "run_command" && operation.command === "uname -s" ? "Darwin" : `desktop:${operation.action}` }] }),
    });
    expect((await computers(alice)).map((row) => [row.name, row.online, row.access])).toEqual([["Alice's MacBook Pro", true, "always"]]);
  }, 60_000);

  it("a send_prompt turn that says \"mon Mac\" picks her Mac and runs the command there", async () => {
    const bot = await createBot(alice, "Voice helper");
    const before = mac.operations.length;
    const answer = await sendPrompt(ALICE, bot.id, ASKED);
    const { servers, calls } = dump();
    expect(servers, JSON.stringify(calls)).toEqual(expect.arrayContaining(["sagax-computer", "sagax-desktop"]));
    const [select, run] = calls;
    expect(select).toMatchObject({ server: "sagax-computer", tool: "computer_select", ok: true });
    // M-20261207-063: the turn already starts on her connected Mac; the select names it
    expect(select!.text).toContain("You already work on their own computer");
    expect(select!.text).toContain("Alice's MacBook Pro");
    expect(select!.text).not.toContain("not connected");
    expect(run).toMatchObject({ server: "sagax-desktop", tool: "run_command", ok: true, text: "Darwin" });
    const ran = mac.operations.slice(before);
    expect(ran).toEqual([expect.objectContaining({ action: "run_command", command: "uname -s" })]);
    // the turn's own line names her one Mac
    expect(lastPrompt()).toContain("this_computer");
    expect(answer.reply).toContain("mcp:run_command:ok");
  }, 90_000);

  it("Bob's connector turn asking for \"mon Mac\" never reaches Alice's Mac", async () => {
    const bot = await createBot(bob, "Bob helper");
    const before = mac.operations.length;
    await sendPrompt(BOB, bot.id, ASKED);
    const { calls } = dump();
    expect(calls.find((call) => call.tool === "run_command")?.ok).not.toBe(true);
    expect(mac.operations.length).toBe(before);
  }, 90_000);
});
