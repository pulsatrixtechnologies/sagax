import { savedRoster } from "../testing/saved-roster.ts";
let registryRoot: string;
// The desktop bridge through the real organization server: a fake desktop
// app (server/testing/fake-desktop.ts) signs in as Alice, answers the bridge's
// operations and serves the network tunnel; the fake Claude CLI really calls
// the turn's stdio tool servers and fetches through HTTP_PROXY; a fake
// provisioner (FakeDocker) plays the server environments.
//
//   desktop    Alice's desktop connected: her bot reads the file she
//              attached ON HER COMPUTER (copied there, path rewritten), the
//              engine's HTTP leaves through her PC to a host only it knows,
//              and nothing is created on the server
//   teammate   Bob talking to Alice's bot never reaches Alice's computer
//   preference "Environnement serveur": the server environment, with the
//              attachment copied to /workspace/attachments
//   fallback   desktop disconnected: the server environment, and the bot is
//              told why; the person's status says not connected
//   authz      Bob's session cannot poll or tunnel for Alice's desktop
import { createHash } from "node:crypto";
import { startSessionChannel } from "../../electron/agent-sessions/channel.mjs";
import { runSessionHook } from "../../electron/agent-sessions/hook-cli.mjs";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { localVmDesktopSpec } from "../computer/container-computer.ts";
import { SandboxdVerifier } from "../sandbox/sandboxd-auth.ts";
import { SandboxService } from "../sandbox/sandboxd-core.ts";
import { createSandboxdHandler } from "../sandboxd.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { FakeDocker } from "../testing/fake-docker.ts";
import { zipArchive } from "../testing/archive-fixtures.mjs";
import { connectFakeDesktop, openFakeTunnel, type FakeDesktop } from "../testing/fake-desktop.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { freePortBlock } from "../testing/ports.ts";
import { sandboxdConfigFromEnv } from "../sandbox/user-sandbox-spec.ts";

// The echo is plain text, never HTML: the request path it repeats cannot
// become markup in whatever reads it.
const PLAIN_TEXT = { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } as const;

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = join(SERVER_DIR, "..", "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ORG_KEY = "sk-ant-test-org-key-000000";
const SANDBOXD_KEY = "d".repeat(64);
const INSTANCE = "e2e-bridge";
const ALICE: FakeOidcUser = { sub: "01J9S5ALICE00000000000000A", email: "alice@example.test", name: "Alice", preferred_username: "alice", role: "admin" };
const BOB: FakeOidcUser = { sub: "01J9S5BOB000000000000000B", email: "bob@example.test", name: "Bob", preferred_username: "bob", role: "employee" };
const SESSION_COMPUTER = "Nimbus Studio";
const SESSION_NAME = "nimbus-coding";
const sessionHandle = createHash("sha256").update(JSON.stringify(["claude", SESSION_NAME])).digest("hex").slice(0, 32);
const sessionComputerId = createHash("sha256").update(SESSION_COMPUTER.toLowerCase()).digest("hex").slice(0, 32);
const README = "# Sagax\nthe nimbus system prompt lives here\n";

let PORT = 0;
let BASE = "";
let child: ChildProcess;
let home: string;
let mcpDump = "";
let browserStub = "";
let prompts = "";
let log = "";
let idp: FakeOidcProvider;
let provisioner: Server;
let intranet: Server;
let intranetPort = 0;
const docker = new FakeDocker();
// read_file resolves its path in the environment first (user-sandbox-tools.ts
// resolveInSandbox): answer as an environment without links would.
docker.execResult = (exec) => {
  const at = exec.Cmd.indexOf("python3");
  const path = at >= 0 && exec.Cmd[at + 3]?.includes("sagaxResolved") ? exec.Cmd[at + 4] : undefined;
  const stdout = path === undefined ? "ok" : JSON.stringify({ sagaxResolved: 1, real: path.startsWith("/") ? path : `/workspace/${path}`, links: [] });
  return { exitCode: 0, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0), truncated: false };
};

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

type Message = { card?: { requestId?: string; title?: string }; id: string; role: string; kind: string; text?: string; tool?: { name: string } };
const threadMessages = async (auth: Auth, threadId: string) => ((await api("GET", `/api/threads/${threadId}/messages`, auth)).body.messages ?? []) as Message[];

async function turn(auth: Auth, bot: { id: string; threadId: string }, text: string): Promise<string> {
  // The newest reply's id, not a count: the thread read is a window of the
  // latest messages, so a count stops growing once a thread is long.
  const before = (await threadMessages(auth, bot.threadId)).filter((m) => m.role === "bot" && m.kind === "text" && m.text).at(-1)?.id;
  if (existsSync(mcpDump)) rmSync(mcpDump);
  const sent = await api("POST", `/api/bots/${bot.id}/messages`, auth, { text, threadId: bot.threadId });
  expect(sent.status, sent.text).toBe(202);
  const reply = await waitFor(async () => {
    const replies = (await threadMessages(auth, bot.threadId)).filter((m) => m.role === "bot" && m.kind === "text" && m.text);
    const last = replies.at(-1);
    return last && last.id !== before ? last : null;
  }, 40_000);
  await waitFor(async () => !((await api("GET", "/api/bots", auth)).body.bots as Array<{ id: string; busy?: boolean }>).find((b) => b.id === bot.id)?.busy);
  return reply.text ?? "";
}

async function createBot(auth: Auth, name: string): Promise<{ id: string; threadId: string }> {
  const created = await api("POST", "/api/bots", auth, { name });
  expect(created.status, created.text).toBe(201);
  const bot = { id: created.body.bot.id as string, threadId: created.body.bot.threadId as string };
  expect((await api("PATCH", `/api/bots/${bot.id}`, auth, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
  return bot;
}

async function upload(auth: Auth, name: string, body: string): Promise<{ path: string; name: string }> {
  const res = await fetch(`${BASE}/api/files?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "content-type": "text/markdown", cookie: auth.cookie! }, body });
  expect(res.status).toBe(201);
  return await res.json() as { path: string; name: string };
}

async function uploadZip(auth: Auth, name: string, body: Buffer): Promise<{ path: string; name: string; archive: { files: number; status: string } }> {
  const res = await fetch(`${BASE}/api/files?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "content-type": "application/zip", cookie: auth.cookie! }, body });
  expect(res.status).toBe(201);
  return await res.json() as { path: string; name: string; archive: { files: number; status: string } };
}

/** An open /api/events stream (as the browser opens it): what it received. */
async function openStream(auth: Auth): Promise<{ frames: () => Array<Record<string, any>>; close: () => void }> {
  const { body } = await api("POST", "/api/auth/stream-ticket", auth);
  expect(body.ticket).toMatch(/^sgx_tick_/);
  return new Promise((resolve, reject) => {
    let received = "";
    const req = request(`${BASE}/api/events?ticket=${encodeURIComponent(body.ticket)}`, { headers: { accept: "text/event-stream" } }, (res) => {
      expect(res.statusCode).toBe(200);
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { received += chunk; });
      res.on("error", () => {});
      resolve({
        frames: () => received.split("\n").filter((line) => line.startsWith("data: ")).map((line) => { try { return JSON.parse(line.slice(6)) as Record<string, any>; } catch { return {}; } }),
        close: () => req.destroy(),
      });
    });
    req.on("error", reject);
    req.end();
  });
}

const lastPrompt = () => readFileSync(prompts, "utf8").trimEnd().split("\n").at(-1) ?? "";
const dump = () => JSON.parse(readFileSync(mcpDump, "utf8")) as { servers: string[]; calls: { server: string; tool: string; ok: boolean; text: string }[] };

posixOnly("organization server: the desktop bridge", () => {
  let alice: Auth;
  let bob: Auth;
  let desktop: FakeDesktop;
  let aliceBot: { id: string; threadId: string };
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    intranet = createServer((req, res) => res.writeHead(200, PLAIN_TEXT).end(`intranet says hi to ${req.url}`));
    await new Promise<void>((resolve) => intranet.listen(0, "127.0.0.1", resolve));
    intranetPort = (intranet.address() as AddressInfo).port;
    const service = new SandboxService(docker, sandboxdConfigFromEnv({ SAGAX_SANDBOX_IMAGE: "sagax-sandbox:test", SAGAX_SANDBOX_INSTANCE: INSTANCE }));
    await service.installEgressPolicy();
    provisioner = createServer(createSandboxdHandler(service, new SandboxdVerifier(SANDBOXD_KEY)));
    await new Promise<void>((resolve) => provisioner.listen(0, "127.0.0.1", resolve));
    idp = await startFakeOidcProvider({ user: ALICE });
    idp.directoryPeople = [ALICE, BOB].map((user) => idp.personOf(user));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-desktop-bridge-"));
    const data = join(home, ".openmausbot");
    registryRoot = data;
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(home, "sandboxd-key"), `${SANDBOXD_KEY}\n`, { mode: 0o400 });
    mcpDump = join(home, "mcp-dump.json");
    prompts = join(home, "prompts.jsonl");
    // The built-in browser is on, as on a real organization server: an Auto
    // turn mounts it beside the computers. The stub must answer MCP over
    // stdio and --version with the pinned release; a shell that only
    // answers `session` exits on mcp and stalls the turn (host-screen-web
    // uses the same shape).
    browserStub = join(home, "agent-browser");
    writeFileSync(browserStub, [
      "#!/usr/bin/env node",
      'import { createInterface } from "node:readline";',
      "const args = process.argv.slice(2);",
      'if (args[0] === "mcp") {',
      '  createInterface({ input: process.stdin }).on("line", line => {',
      "    const message = JSON.parse(line); if (message.id === undefined) return;",
      '    const result = message.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "headless-browser", version: "0.38.2" } }',
      '      : message.method === "tools/list" ? { tools: [{ name: "agent_browser_open", inputSchema: { type: "object" } }] }',
      '      : { content: [{ type: "text", text: "opened out of sight" }] };',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");',
      "  });",
      '} else if (args[0] === "session") process.stdout.write(JSON.stringify({ success: true, data: { sessions: [] } }));',
      'else if (args[0] === "--version") process.stdout.write("0.38.2\\n");',
      'else process.stdout.write("0.38.2\\n");',
    ].join("\n"), { mode: 0o700 });
    writeFileSync(join(data, "config.json"), JSON.stringify({
      features: { browser: true },
      organization: { memberBotsUseOrgKey: true },
      instances: {
        claude: {
          // fcce56775: this fixture uses the organization's API key.
          driver: "claudeAgent", access: "api",
          environment: {
            // 95e8f39e4 continues a tool-only ending. The scripted MCP
            // calls already do the work; answer after them without the
            // fake's unrelated trailing Bash, which starts another turn
            // and overwrites these shared prompt/MCP inspection files.
            FAKE_CLAUDE_TOOL_CALLS: "[]",
            FAKE_CLAUDE_MCP_CALLS: JSON.stringify([
              { server: "sagax-desktop", tool: "read_file", arguments: { path: "$ATTACHED_FILE" }, when: "read the attachment" },
              { server: "sagax-environment", tool: "read_file", arguments: { path: "$ATTACHED_FILE" }, when: "read the attachment" },
              { server: "sagax-desktop", tool: "run_command", arguments: { command: "hostname" }, when: "run it" },
              { server: "sagax-environment", tool: "run_command", arguments: { command: "hostname" }, when: "run it" },
              { server: "sagax-desktop", tool: "local_vm", arguments: { action: "create" }, when: "create the local vm" },
              // Auto: the bot moves to her computer, then back to the cloud.
              { server: "sagax-computer", tool: "computer_select", arguments: { target: "this_computer", reason: "her files are on her Mac" }, when: "sur mon mac" },
              { server: "sagax-environment", tool: "run_command", arguments: { command: "hostname" }, when: "sur mon mac" },
              { server: "sagax-desktop", tool: "run_command", arguments: { command: "hostname" }, when: "sur mon mac" },
              { server: "sagax-computer", tool: "computer_select", arguments: { target: "cloud", reason: "scraping" }, when: "sur mon mac" },
              { server: "sagax-desktop", tool: "list_files", arguments: {}, when: "sur mon mac" },
              { server: "sagax-environment", tool: "list_files", arguments: {}, when: "sur mon mac" },
              // M-20261119-034: a Cloud bot reads a file and runs a command
              // on the person's Mac (Always allow) for a step that needs it.
              { server: "sagax-computer", tool: "computer_select", arguments: { target: "this_computer", reason: "ses notes sont sur son Mac" }, when: "lis mes notes sur le Mac" },
              { server: "sagax-desktop", tool: "read_file", arguments: { path: "~/notes.md" }, when: "lis mes notes sur le Mac" },
              { server: "sagax-desktop", tool: "run_command", arguments: { command: "ls ~" }, when: "lis mes notes sur le Mac" },
              // Auto: a sub-agent sent to the cloud (start_thread workspace).
              { server: "agents", tool: "list_coding_sessions", arguments: {}, when: "coding session check" },
              { server: "agents", tool: "send_to_coding_session", arguments: {
                computerId: sessionComputerId, sessionId: sessionHandle, message: "What is the test status?",
              }, when: "coding session check" },
              { server: "agents", tool: "read_coding_session_reply", arguments: {
                computerId: sessionComputerId, messageId: "$PROMPT_ID",
              }, when: "coding session reply" },
              { server: "agents", tool: "start_thread", arguments: { title: "Cloud job", message: "run it", workspace: "cloud" }, when: "ouvre un fil infonuagique" },
            ]),
            FAKE_CLAUDE_MCP_DUMP: mcpDump,
            ...(process.env.SAGAX_CODING_SESSIONS_CAPTURE ? { FAKE_CLAUDE_MCP_ROWS: "1" } : {}),
            FAKE_CLAUDE_PROMPTS: prompts,
            FAKE_CLAUDE_PROXY_FETCH: "http://intranet.test/hello",
          },
          config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true },
        },
      },
    }));
    child = spawn(process.execPath, [join(SERVER_DIR, "..", "index.ts")], {
      cwd: join(SERVER_DIR, "..", ".."),
      env: { SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_TEST_SEAMS: "1",
        ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
        HOME: home, USERPROFILE: home, SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "", SAGAX_PORT: String(PORT), SAGAX_WEBHOOK_PORT: String(PORT + 1),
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
        SAGAX_AGENT_BROWSER_PATH: browserStub,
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
    const people = await waitFor(async () => {
      const got = (await api("GET", "/api/org/directory", alice)).body.people as Array<{ principalId: string; login: string }> | undefined;
      return got && got.length === 2 ? got : null;
    });
    for (const person of people) ids[person.login] = person.principalId;
    // Alice's desktop app: only it knows intranet.test (her LAN).
    desktop = await connectFakeDesktop({
      base: BASE, cookie: alice.cookie!, name: "Alice's Mac", attachmentsDir: "/Users/alice/Library/Caches/Sagax/attachments",
      resolve: (host, port) => host === "intranet.test" ? { host: "127.0.0.1", port: intranetPort } : { host, port },
      handle: async (operation, progress) => {
        if (operation.action !== "vm_create") return { content: [{ type: "text", text: `desktop:${operation.action}` }] };
        await progress("Downloading the Local VM desktop image");
        await progress("Creating the Local VM");
        return { content: [{ type: "text", text: "desktop:vm created" }] };
      },
    });
    await desktop.tunnelOpen;
    aliceBot = await createBot(alice, "Xavier");
    await turn(alice, aliceBot, "ping fixture turn");
  }, 90_000);

  afterAll(async () => {
    await desktop?.close();
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    await new Promise<void>((resolve) => provisioner?.close(() => resolve()));
    await new Promise<void>((resolve) => intranet?.close(() => resolve()));
    if (home) removeTempDir(home);
  });

  it("shows the person their own connected desktop", async () => {
    const status = (await api("GET", "/api/me/desktop-bridge", alice)).body;
    expect(status).toMatchObject({ connected: true, tunnel: true, workplace: { place: "computer", network: "all" } });
    expect(status.desktops.map((entry: { name: string }) => entry.name)).toEqual(["Alice's Mac"]);
    expect((await api("GET", "/api/me/desktop-bridge", bob)).body).toMatchObject({ connected: false, desktops: [] });
  });

  it("reads the attached file on the speaker's own computer, and the engine's HTTP leaves through it", async () => {
    // The bot's Works on decides: Local VM is the person's own computer.
    expect((await api("PATCH", `/api/bots/${aliceBot.id}`, alice, { computer: "vm" })).status).toBe(200);
    const file = await upload(alice, "README.md", README);
    const reply = await turn(alice, aliceBot, `read the attachment\n\n<attached-file path="${file.path}" name="README.md" />`);
    expect(reply).toContain("mcp:read_file:ok");
    // the engine's own HTTP call reached a host only Alice's network knows
    expect(reply).toContain("proxy:200:intranet says hi to /hello");
    const calls = dump();
    expect(calls.servers).toContain("sagax-desktop");
    expect(calls.servers).not.toContain("sagax-environment");
    expect(calls.calls.find((call) => call.server === "sagax-desktop")?.text).toBe(`desktop:${README}`);
    // the bot was told the desktop's path, and got the text inline too
    const prompt = lastPrompt();
    const staged = [...desktop.staged.keys()][0]!;
    expect(staged).toMatch(/^[0-9a-f]{8}-README\.md$/);
    expect(prompt).toContain(`/Users/alice/Library/Caches/Sagax/attachments/${staged}`);
    expect(prompt).not.toContain(file.path);
    expect(prompt).toContain("the nimbus system prompt lives here");
    expect(desktop.staged.get(staged)?.toString("utf8")).toBe(README);
    expect(desktop.opened).toContain("intranet.test:80");
    // nothing on the server
    expect(docker.containers.size).toBe(0);
    const activity = (await api("GET", "/api/me/desktop-bridge", alice)).body.activity as Array<{ kind: string; detail: string; target: string }>;
    expect(activity.some((entry) => entry.kind === "network" && entry.detail === "intranet.test:80" && entry.target === "user-desktop")).toBe(true);
    expect(activity.some((entry) => entry.kind === "tool" && entry.detail === "read_file")).toBe(true);
  }, 120_000);

  it("an attached zip is unpacked on the speaker's own computer, never on the server, with its manifest in the message", async () => {
    const file = await uploadZip(alice, "project.zip", zipArchive([{ name: "project/README.md", data: README }, { name: "project/src/main.ts", data: "export {}" }]));
    expect(file.archive).toMatchObject({ status: "ok", files: 2 });
    // listed, not unpacked, on the server host
    expect(existsSync(file.path.replace(/\.zip$/, ""))).toBe(false);
    const manifest = await api("GET", `/api/attachments/${file.path.split("/").at(-1)}/manifest`, alice);
    expect(manifest.status).toBe(200);
    expect(manifest.body.entries.map((entry: { path: string }) => entry.path)).toEqual(["project/README.md", "project/src/main.ts"]);
    const before = desktop.operations.length;
    await turn(alice, aliceBot, `read the attachment\n\n<attached-file path="${file.path}" name="project.zip" />`);
    const staged = [...desktop.staged.keys()].find((name) => name.endsWith("-project.zip"))!;
    expect(staged).toMatch(/^[0-9a-f]{8}-project\.zip$/);
    const operations = desktop.operations.slice(before);
    expect(operations.find((operation) => operation.action === "extract_archive")).toMatchObject({ name: staged });
    const prompt = lastPrompt();
    expect(prompt).toContain("<attached-archive name=\\\"project.zip\\\"");
    expect(prompt).toContain(`extracted-path=\\"/Users/alice/Library/Caches/Sagax/attachments/${staged.replace(/\.zip$/, "")}\\"`);
    expect(prompt).toContain("project/src/main.ts (9 B)");
    // Bob cannot read the manifest of an archive in Alice's private thread
    expect([403, 404]).toContain((await api("GET", `/api/attachments/${file.path.split("/").at(-1)}/manifest`, bob)).status);
  }, 120_000);

  it("creates the Local VM on the speaker's own computer, its progress taken for the turn", async () => {
    // Alice sees her bot's computer being set up, then ready; Bob, who
    // cannot see her bot, receives neither.
    const aliceStream = await openStream(alice);
    const bobStream = await openStream(bob);
    const computerFrames = (stream: { frames: () => Array<Record<string, any>> }) => stream.frames().filter((frame) => frame.kind === "computer" && frame.botId === aliceBot.id).map((frame) => frame.state);
    const reply = await turn(alice, aliceBot, "create the local vm");
    await waitFor(async () => computerFrames(aliceStream).includes("ready"));
    expect(computerFrames(aliceStream)).toEqual(["provisioning", "ready"]);
    expect(computerFrames(bobStream)).toEqual([]);
    expect(bobStream.frames().some((frame) => frame.botId === aliceBot.id)).toBe(false);
    aliceStream.close();
    bobStream.close();
    expect(reply).toContain("mcp:local_vm:ok");
    expect(dump().calls.find((call) => call.tool === "local_vm")?.text).toBe("desktop:vm created");
    expect(desktop.operations.at(-1)).toEqual({ action: "vm_create", arguments: { spec: localVmDesktopSpec() }, timeout_seconds: 600 });
    expect(desktop.progress).toEqual([
      { message: "Downloading the Local VM desktop image", ok: true },
      { message: "Creating the Local VM", ok: true },
    ]);
    expect(docker.containers.size).toBe(0);
  }, 120_000);

  it("never reaches Alice's computer for a teammate talking to her bot", async () => {
    expect((await api("PATCH", `/api/bots/${aliceBot.id}`, alice, { computer: null })).status).toBe(200);
    expect((await api("PUT", `/api/bots/${aliceBot.id}/grants`, alice, { target: `user:${ids.bob}`, level: "use" })).status).toBe(200);
    const bobView = ((await api("GET", "/api/bots", bob)).body.bots as Array<{ id: string; threadId: string }>).find((bot) => bot.id === aliceBot.id)!;
    const before = desktop.operations.length;
    const reply = await turn(bob, { id: aliceBot.id, threadId: bobView.threadId }, "run it");
    expect(reply).toContain("mcp:run_command:ok");
    expect(reply).toContain("proxy:none");
    expect(dump().servers).toContain("sagax-environment");
    expect(dump().servers).not.toContain("sagax-desktop");
    expect(desktop.operations.length).toBe(before);
  }, 120_000);

  it("Auto starts on her computer when the Sagax app is connected, the cloud one switch away, with one line in the thread (M-20261207-063)", async () => {
    // M-20261207-063 (replaces #2670's server environment first): her own
    // computer comes first; her server environment is one computer_select
    // away, and is not started for this turn.
    // 7f57263ac8 says the place once, then only when it changes. The
    // shared bot's setup ping already announced her computer, so exercise
    // the first notice and the following dedupe on a fresh conversation.
    const autoBot = await createBot(alice, "Auto desktop notice");
    expect((await api("PATCH", `/api/bots/${autoBot.id}`, alice, { computer: null })).status).toBe(200);
    expect((await api("GET", "/api/me/desktop-bridge", alice)).body.connected).toBe(true);
    const lines = async () => (await threadMessages(alice, autoBot.threadId)).filter((m) => m.kind === "activity" && m.tool?.name?.startsWith("notice: Workspace:")).map((m) => m.tool!.name);
    expect(await lines()).toEqual([]);
    const already = (await lines()).length;
    const file = await upload(alice, "auto.md", "auto side notes\n");
    const before = desktop.operations.length;
    const execsBefore = docker.execs.length;
    const reply = await turn(alice, autoBot, `read the attachment\n\n<attached-file path="${file.path}" name="auto.md" />`);
    expect(reply).toContain("mcp:read_file:ok");
    // Auto may leave her computer mid-turn: the engine's traffic stays here
    expect(reply).toContain("proxy:none");
    expect(dump().servers).toEqual(expect.arrayContaining(["sagax-desktop", "sagax-environment", "sagax-computer"]));
    expect(dump().calls.find((call) => call.tool === "read_file" && call.server === "sagax-desktop")).toMatchObject({ ok: true });
    expect(dump().calls.find((call) => call.tool === "read_file" && call.server === "sagax-environment")).toMatchObject({ ok: false });
    expect(desktop.operations.slice(before).map((operation) => operation.action)).toContain("read_file");
    // nothing ran in her server environment
    expect(docker.execs.length).toBe(execsBefore);
    expect(lastPrompt()).toContain("This turn starts on their own computer");
    // one discreet line, said once while the place stays the same
    expect((await lines()).slice(already)).toEqual(["notice: Workspace: On your computer"]);
    await turn(alice, autoBot, "run it");
    expect((await lines()).length).toBe(already + 1);
  }, 120_000);

  it("Auto stays Auto: a turn that had the built-in browser pins nothing, and the next one still has her computer", async () => {
    // Owner 2026-10-16: he chose Auto, the composer came back on Browser, and
    // the bot lost sagax-desktop for the rest of the conversation.
    expect((await api("PATCH", `/api/bots/${aliceBot.id}`, alice, { computer: null })).status).toBe(200);
    expect((await api("PATCH", `/api/bots/${aliceBot.id}/tasks/${aliceBot.threadId}`, alice, { surface: null })).status).toBe(200);
    await turn(alice, aliceBot, "run it");
    expect(dump().servers).toEqual(expect.arrayContaining(["browser", "sagax-desktop", "sagax-environment", "sagax-computer"]));
    const task = (JSON.parse(savedRoster(registryRoot)) as any[])
      .find((bot: any) => bot.id === aliceBot.id)?.tasks.find((entry: any) => entry.threadId === aliceBot.threadId);
    expect(task?.surface).toBeUndefined();
    expect(task?.surfaceSource).toBeUndefined();
    await turn(alice, aliceBot, "run it");
    expect(dump().servers).toEqual(expect.arrayContaining(["sagax-desktop", "sagax-environment", "sagax-computer"]));
    expect(lastPrompt()).toContain("This bot's Workspace is Auto");
  }, 120_000);

  it("Auto: a sub-agent opened with its own workspace works in the cloud while the conversation stays on her computer", async () => {
    expect((await api("PATCH", `/api/bots/${aliceBot.id}`, alice, { computer: null })).status).toBe(200);
    const beforeOps = desktop.operations.length;
    const beforeExecs = docker.execs.length;
    const reply = await turn(alice, aliceBot, "ouvre un fil infonuagique pour la suite");
    expect(reply).toContain("mcp:start_thread:ok");
    const bots = (await api("GET", "/api/bots", alice)).body.bots as Array<{ id: string; tasks?: Array<{ threadId: string; title: string }> }>;
    const child = bots.find((bot) => bot.id === aliceBot.id)!.tasks!.find((task) => task.title === "Cloud job")!;
    expect(child).toBeTruthy();
    const childLines = await waitFor(async () => {
      const found = (await threadMessages(alice, child.threadId)).filter((m) => m.kind === "activity" && m.tool?.name?.startsWith("notice: Workspace:"));
      const replied = (await threadMessages(alice, child.threadId)).some((m) => m.role === "bot" && m.kind === "text" && m.text);
      return found.length && replied ? found.map((m) => m.tool!.name) : null;
    }, 60_000);
    expect(childLines).toEqual(["notice: Workspace: In the cloud"]);
    await waitFor(async () => !((await api("GET", "/api/bots", alice)).body.bots as Array<{ id: string; busy?: boolean }>).find((b) => b.id === aliceBot.id)?.busy);
    // the child's "run it" ran in her server environment, never on her computer
    expect(docker.execs.length).toBeGreaterThan(beforeExecs);
    expect(desktop.operations.slice(beforeOps).map((operation) => operation.action)).not.toContain("run_command");
  }, 120_000);

  it("Cloud: the attachment is copied to /workspace/attachments in the server environment", async () => {
    // The old per-person switch says "my computer"; a Cloud bot starts there,
    // her computer one computer_select away (M-20261119-034).
    expect((await api("PUT", "/api/me/preferences", alice, { preferences: { "sagax.botWorkplace.v1": JSON.stringify({ place: "computer", network: "all" }) } })).status).toBe(200);
    expect((await api("PATCH", `/api/bots/${aliceBot.id}`, alice, { computer: "cloud" })).status).toBe(200);
    expect((await api("GET", "/api/me/desktop-bridge", alice)).body.connected).toBe(true);
    const file = await upload(alice, "notes.md", "server side notes\n");
    const before = desktop.operations.length;
    const reply = await turn(alice, aliceBot, `read the attachment\n\n<attached-file path="${file.path}" name="notes.md" />`);
    expect(reply).toContain("mcp:read_file:ok");
    expect(reply).toContain("proxy:none");
    expect(dump().servers).toEqual(expect.arrayContaining(["sagax-environment", "sagax-desktop", "sagax-computer"]));
    expect(dump().calls.find((call) => call.tool === "read_file" && call.server === "sagax-environment")).toMatchObject({ ok: true });
    // not selected: the desktop tool is refused before anything reaches her computer
    expect(dump().calls.find((call) => call.tool === "read_file" && call.server === "sagax-desktop")).toMatchObject({ ok: false });
    expect(lastPrompt()).toMatch(/\/workspace\/attachments\/[0-9a-f]{8}-notes\.md/);
    const copies = docker.execs.filter((entry) => entry.exec.Env.some((value) => /^SAGAX_PATH=\/workspace\/attachments\/[0-9a-f]{8}-notes\.md$/.test(value)));
    expect(copies.length).toBeGreaterThan(0);
    expect(desktop.operations.length).toBe(before);

    // An archive is copied there too and unpacked there, by python3 in the
    // environment, into the folder the bot was told about.
    const zip = await uploadZip(alice, "data.zip", zipArchive([{ name: "rows.csv", data: "a,b\n1,2\n" }]));
    await turn(alice, aliceBot, `read the attachment\n\n<attached-file path="${zip.path}" name="data.zip" />`);
    const unpack = docker.execs.find((entry) => entry.exec.Cmd.includes("python3") && entry.exec.Cmd.some((arg) => /^\/workspace\/attachments\/[0-9a-f]{8}-data$/.test(arg)));
    expect(unpack).toBeTruthy();
    expect(unpack!.exec.Cmd.some((arg) => /^\/workspace\/attachments\/[0-9a-f]{8}-data\.zip$/.test(arg))).toBe(true);
    expect(lastPrompt()).toContain("a,b\\n1,2\\n");
    expect(lastPrompt()).toContain("Do not download it, do not open a browser, and do not sign in");
    expect(desktop.operations.length).toBe(before);
    expect((await api("PATCH", `/api/bots/${aliceBot.id}`, alice, { computer: null })).status).toBe(200);
  }, 120_000);

  it("Auto: the turn starts on her connected computer and the bot moves to the cloud mid-turn, the switch audited (M-20261207-063)", async () => {
    expect((await api("PATCH", `/api/bots/${aliceBot.id}`, alice, { computer: null })).status).toBe(200);
    const before = desktop.operations.length;
    await turn(alice, aliceBot, "liste mes fichiers sur mon mac puis continue dans le cloud");
    const { servers, calls } = dump();
    expect(servers).toEqual(expect.arrayContaining(["sagax-computer", "sagax-environment", "sagax-desktop"]));
    const [toMac, envWhileMac, desktopRun, toCloud, desktopWhileCloud, envList] = calls;
    // M-20261207-063: Auto starts on her connected Mac; the cloud is one switch away
    expect(toMac).toMatchObject({ server: "sagax-computer", tool: "computer_select", ok: true });
    expect(toMac!.text).toContain("You already work on their own computer");
    expect(envWhileMac).toMatchObject({ server: "sagax-environment", ok: false });
    expect(envWhileMac!.text).toContain("computer_select with target cloud");
    expect(desktopRun).toMatchObject({ server: "sagax-desktop", ok: true, text: "desktop:run_command" });
    expect(toCloud).toMatchObject({ tool: "computer_select", ok: true });
    expect(desktopWhileCloud).toMatchObject({ server: "sagax-desktop", ok: false });
    expect(envList).toMatchObject({ server: "sagax-environment", ok: true });
    // only the one call made while she was selected reached her computer
    expect(desktop.operations.slice(before).map((operation) => operation.action)).toEqual(["run_command"]);
    expect(lastPrompt()).toContain("This bot's Workspace is Auto");
    const activity = (await api("GET", "/api/admin-activity?what=computer", alice)).body.entries as Array<{ action: string; after: Record<string, unknown>; before: Record<string, unknown>; who: string; target: { id: string } }>;
    const switches = activity.filter((entry) => entry.action === "computer.switch" && entry.target.id === aliceBot.id).reverse();
    expect(switches.map((entry) => [entry.before.computer, entry.after.computer, entry.after.reason])).toEqual([
      ["this_computer", "cloud", "scraping"],
    ]);
    expect(switches[0]!.who).toBe("Alice");
  }, 120_000);

  it("M-20261119-034: two Macs paired in Always allow, her Cloud bot reads a file and runs a command on the Mac online, without a card; another person's bot never reaches it", async () => {
    // Her old Mac: its own session, connected after this one, then gone (seen hours ago).
    const aliceOld = await signIn(ALICE);
    const oldMac = await connectFakeDesktop({ base: BASE, cookie: aliceOld.cookie!, name: "Alice-Old-MBP.localdomain", platform: "darwin", tunnel: false });
    await oldMac.close();
    for (const computer of ["Alice's Mac", "Alice-Old-MBP.localdomain"]) {
      expect((await api("POST", "/api/me/desktop-bridge/computers/access", alice, { computer, access: "always" })).status).toBe(200);
    }
    const devices = (await api("GET", "/api/me/desktop-bridge", alice)).body.devices as Array<{ name: string; online: boolean; access: string }>;
    expect(devices.map((device) => [device.name, device.online, device.access])).toEqual(expect.arrayContaining([
      ["Alice's Mac", true, "always"], ["Alice-Old-MBP.localdomain", false, "always"],
    ]));
    const cloudBot = await createBot(alice, "Cloud helper");
    expect((await api("PATCH", `/api/bots/${cloudBot.id}`, alice, { computer: "cloud" })).status).toBe(200);
    const before = desktop.operations.length;
    const reply = await turn(alice, cloudBot, "lis mes notes sur le Mac puis liste le dossier");
    const { servers, calls } = dump();
    expect(servers).toEqual(expect.arrayContaining(["sagax-environment", "sagax-desktop", "sagax-computer"]));
    expect(calls.map((call) => [call.server, call.tool, call.ok])).toEqual([
      ["sagax-computer", "computer_select", true],
      ["sagax-desktop", "read_file", true],
      ["sagax-desktop", "run_command", true],
    ]);
    expect(reply).not.toContain("mcp:absent");
    // the Mac online, never the old one, and no card asked her
    expect(desktop.operations.slice(before).map((operation) => operation.action)).toEqual(["read_file", "run_command"]);
    expect(oldMac.operations).toEqual([]);
    expect((await threadMessages(alice, cloudBot.threadId)).some((message) => JSON.stringify(message).includes("use_computer"))).toBe(false);

    // Bob's own bot, and Bob talking to her bot: his place, never her Mac.
    const bobBot = await createBot(bob, "Bob cloud");
    expect((await api("PATCH", `/api/bots/${bobBot.id}`, bob, { computer: "cloud" })).status).toBe(200);
    expect((await api("PUT", `/api/bots/${cloudBot.id}/grants`, alice, { target: `user:${ids.bob}`, level: "use" })).status).toBe(200);
    const bobView = ((await api("GET", "/api/bots", bob)).body.bots as Array<{ id: string; threadId: string }>).find((bot) => bot.id === cloudBot.id)!;
    for (const [bot, label] of [[bobBot, "his bot"], [{ id: cloudBot.id, threadId: bobView.threadId }, "her bot"]] as const) {
      const bobReply = await turn(bob, bot, "lis mes notes sur le Mac puis liste le dossier");
      const bobCalls = dump();
      expect(bobCalls.servers, label).not.toContain("sagax-desktop");
      expect(bobCalls.calls[0], label).toMatchObject({ tool: "computer_select", ok: false });
      expect(bobReply, label).toContain("mcp:absent");
    }
    expect(desktop.operations.length).toBe(before + 2);
  }, 180_000);

  it("M-20261119-034: a routine of her Cloud bot reaches her Mac too, without a card (#4858)", async () => {
    const routineBot = await createBot(alice, "Cloud routine");
    expect((await api("PATCH", `/api/bots/${routineBot.id}`, alice, { computer: "cloud" })).status).toBe(200);
    await waitFor(async () => (await api("GET", "/api/org/routine-delegation", alice)).body.state === "active");
    const created = await api("POST", "/api/routines", alice, {
      name: "Mac notes", botId: routineBot.id, prompt: "lis mes notes sur le Mac puis liste le dossier", enabled: false,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 86_400_000 },
    });
    expect(created.status, created.text).toBe(201);
    const routineId = created.body.routine.id as string;
    const before = desktop.operations.length;
    const started = await api("POST", `/api/routines/${routineId}/run`, alice, {});
    expect(started.status, started.text).toBe(201);
    const runId = started.body.run.id as string;
    const run = await waitFor(async () => (((await api("GET", "/api/routines", alice)).body.runs ?? []) as Array<{ id: string; status: string; error?: string }>)
      .find((entry) => entry.id === runId && ["completed", "failed", "cancelled"].includes(entry.status)), 60_000);
    expect(run.status, run.error ?? "").toBe("completed");
    expect(dump().calls.map((call) => [call.server, call.tool, call.ok])).toEqual([
      ["sagax-computer", "computer_select", true],
      ["sagax-desktop", "read_file", true],
      ["sagax-desktop", "run_command", true],
    ]);
    expect(desktop.operations.slice(before).map((operation) => operation.action)).toEqual(["read_file", "run_command"]);
  }, 120_000);

  it("a bot forced to the cloud (cloud-only) stays fixed: computer_select reports it", async () => {
    const forced = await createBot(alice, "Cloud only");
    expect((await api("PATCH", `/api/bots/${forced.id}`, alice, { computer: "cloud" })).status).toBe(200);
    writeFileSync(join(home, ".openmausbot", "cloud-only-bots.json"), JSON.stringify({ bots: [forced.id] }));
    try {
      const before = desktop.operations.length;
      await turn(alice, forced, "liste mes fichiers sur mon mac");
      const { servers, calls } = dump();
      expect(servers).not.toContain("sagax-desktop");
      expect(calls[0]).toMatchObject({ tool: "computer_select", ok: false });
      expect(calls[0]!.text).toContain("fixed to Cloud (server environment)");
      expect(calls.find((call) => call.server === "sagax-environment" && call.tool === "run_command")).toMatchObject({ ok: true });
      expect(desktop.operations.length).toBe(before);
      expect(lastPrompt()).not.toContain("Workspace is Auto");
    } finally {
      rmSync(join(home, ".openmausbot", "cloud-only-bots.json"), { force: true });
    }
  }, 120_000);

  it("refuses another person's session on Alice's desktop (poll, tunnel)", async () => {
    const poll = await fetch(`${BASE}/api/desktop-bridge/${desktop.id}/poll`, {
      method: "POST", headers: { "content-type": "application/json", cookie: bob.cookie!, "x-sagax-bridge-secret": desktop.secret }, body: "{}",
    });
    expect(poll.status).toBe(403);
    const tunnel = openFakeTunnel({ url: `${BASE.replace("http", "ws")}/api/desktop-bridge/${desktop.id}/tunnel`, headers: { cookie: bob.cookie!, "x-sagax-bridge-secret": desktop.secret } });
    await expect(tunnel.ready).rejects.toThrow();
  });

  it("routes coding sessions from an actual bot turn to the person's desktop hook", async () => {
    const channel = await startSessionChannel();
    const hook = (event: string, text?: string) => runSessionHook("claude", {
      hook_event_name: event, session_id: SESSION_NAME, cwd: "/work/nimbus", last_assistant_message: text,
    }, channel.hook);
    const computer = await connectFakeDesktop({
      base: BASE, cookie: alice.cookie!, name: SESSION_COMPUTER, tunnel: false, agentSessions: true,
      handle: (operation) => channel.operate(operation.arguments, "fixture"),
    });
    try {
      await hook("SessionStart");
      const bot = await createBot(alice, "Nimbus Planner");
      const running = turn(alice, bot, "Run the coding session check.");
      const approval = await waitFor(async () => (await threadMessages(alice, bot.threadId))
        .find(message => message.card?.requestId?.startsWith("held-"))?.card?.requestId);
      expect((await api("POST", `/api/threads/${bot.threadId}/respond`, alice, {
        requestId: approval, behavior: "allow",
      })).status).toBe(200);
      const response = await running;
      expect(response, JSON.stringify(dump())).toContain("mcp:list_coding_sessions:ok");
      expect(response).toContain("mcp:send_to_coding_session:ok");
      const calls = dump().calls;
      const list = calls.find(call => call.tool === "list_coding_sessions");
      expect(list?.text).toContain("nimbus");
      const output = await hook("UserPromptSubmit");
      expect(output.hookSpecificOutput?.additionalContext).toContain("What is the test status?");
      const sent = calls.find(call => call.tool === "send_to_coding_session");
      const { messageId } = JSON.parse(sent?.text ?? "{}");
      await hook("Stop", `SAGAX_REPLY ${messageId} The Nimbus tests passed.`);
      const operation = computer.operations.find(row => (row.arguments as { kind?: string })?.kind === "send");
      const actor = (operation?.arguments as { actor?: string } | undefined)?.actor;
      expect(actor).toBeTypeOf("string");
      expect(channel.operate({ kind: "read", actor, messageId }, "fixture")).toEqual({
        status: "replied", reply: "The Nimbus tests passed.",
      });
      expect((await api("PATCH", `/api/bots/${bot.id}/tasks/${bot.threadId}`, alice, {
        approvalMode: "full", confirmFullAccess: true,
      })).status).toBe(200);
      const readPrompt = `Check the coding session reply. PROMPT_ID=${messageId}`;
      expect(await turn(alice, bot, readPrompt)).toContain("mcp:read_coding_session_reply:ok");
      expect(dump().calls.find(call => call.tool === "read_coding_session_reply")?.text).toContain("The Nimbus tests passed.");
      const otherBot = await createBot(alice, "Nimbus Reviewer");
      expect(await turn(alice, otherBot, readPrompt)).toContain("mcp:read_coding_session_reply:error");
      const sendsBeforeGuest = computer.operations.filter(row => (row.arguments as { kind?: string })?.kind === "send").length;
      const guest = await createBot(bob, "Harbor Reviewer");
      const guestReply = await turn(bob, guest, "Run the coding session check.");
      expect(guestReply).toContain("mcp:send_to_coding_session:error");
      expect(computer.operations.filter(row => (row.arguments as { kind?: string })?.kind === "send")).toHaveLength(sendsBeforeGuest);
      const capture = process.env.SAGAX_CODING_SESSIONS_CAPTURE;
      if (capture) writeFileSync(capture, JSON.stringify(await threadMessages(alice, bot.threadId)));
    } finally {
      await computer.close();
      channel.close();
    }
  }, 120_000);

  /** Other computers already online would sit in the order ahead of the cloud. */
  const neverOtherComputers = async (keep: string[]): Promise<string[]> => {
    const devices = ((await api("GET", "/api/me/desktop-bridge", alice)).body.devices ?? []) as Array<{ name: string; kind?: string; online: boolean }>;
    const closed: string[] = [];
    for (const device of devices) {
      if (device.kind === "phone" || !device.online || keep.includes(device.name)) continue;
      const answer = await api("POST", "/api/me/desktop-bridge/computers/access", alice, { computer: device.name, access: "never" });
      expect(answer.status, answer.text).toBe(200);
      closed.push(device.name);
    }
    return closed;
  };

  it("an ordered computer that never takes the call moves once, and a named computer does not", async () => {
    // A second connect on the same session is an app restart: it replaces the
    // computer already on that session. Laptop and Tower are other computers.
    const laptopSession = await signIn(ALICE);
    const towerSession = await signIn(ALICE);
    const laptop = await connectFakeDesktop({ base: BASE, cookie: laptopSession.cookie!, name: "Laptop", tunnel: false });
    const tower = await connectFakeDesktop({ base: BASE, cookie: towerSession.cookie!, name: "Tower", tunnel: false });
    const bot = await createBot(alice, "Order move");
    let closed: string[] = [];
    try {
      expect((await api("PATCH", `/api/bots/${bot.id}`, alice, { computer: null })).status).toBe(200);
      await waitFor(async () => {
        const names = ((await api("GET", "/api/me/desktop-bridge", alice)).body.devices as Array<{ name: string }> | undefined)?.map((device) => device.name) ?? [];
        return names.includes("Laptop") && names.includes("Tower") ? names : null;
      });
      expect((await api("POST", "/api/me/desktop-bridge/computers/order", alice, { order: ["computer:laptop", "computer:tower", "cloud"] })).status).toBe(200);
      closed = await neverOtherComputers(["Laptop", "Tower"]);
      const lines = async () => (await threadMessages(alice, bot.threadId)).filter((message) => message.kind === "activity" && message.tool?.name?.startsWith("notice: Workspace:")).map((message) => message.tool!.name);
      laptop.pause();
      const towerBefore = tower.operations.length;
      const macBefore = desktop.operations.length;
      const moved = await turn(alice, bot, "run it");
      expect(moved).toContain("mcp:run_command:ok");
      expect(laptop.operations).toEqual([]);
      expect(desktop.operations.length).toBe(macBefore);
      expect(tower.operations.slice(towerBefore).map((operation) => operation.action)).toContain("run_command");
      expect(await lines()).toEqual([
        "notice: Workspace: On your computer",
        "notice: Workspace: moved to your computer: your computer is offline",
      ]);
      // The person named Laptop: that machine never moves, even when it stays silent.
      laptop.pause();
      const towerNamed = tower.operations.length;
      const namedBot = await createBot(alice, "Named Laptop");
      expect((await api("PATCH", `/api/bots/${namedBot.id}`, alice, { computer: null })).status).toBe(200);
      const namedLines = async () => (await threadMessages(alice, namedBot.threadId)).filter((message) => message.kind === "activity" && message.tool?.name?.includes("moved to")).map((message) => message.tool!.name);
      await turn(alice, namedBot, "run it on Laptop");
      expect(tower.operations.length).toBe(towerNamed);
      expect(await namedLines()).toEqual([]);
    } finally {
      laptop.resume();
      tower.resume();
      await laptop.close();
      await tower.close();
      for (const name of closed) await api("POST", "/api/me/desktop-bridge/computers/access", alice, { computer: name, access: "always" });
      await api("POST", "/api/me/desktop-bridge/computers/order", alice, { order: [] });
    }
  }, 120_000);

  it("an ordered computer that never takes the call moves once to the cloud", async () => {
    const laptopSession = await signIn(ALICE);
    const laptop = await connectFakeDesktop({ base: BASE, cookie: laptopSession.cookie!, name: "Laptop", tunnel: false });
    const bot = await createBot(alice, "Order cloud");
    let closed: string[] = [];
    try {
      expect((await api("PATCH", `/api/bots/${bot.id}`, alice, { computer: null })).status).toBe(200);
      await waitFor(async () => {
        const names = ((await api("GET", "/api/me/desktop-bridge", alice)).body.devices as Array<{ name: string }> | undefined)?.map((device) => device.name) ?? [];
        return names.includes("Laptop") ? names : null;
      });
      expect((await api("POST", "/api/me/desktop-bridge/computers/order", alice, { order: ["computer:laptop", "cloud"] })).status).toBe(200);
      closed = await neverOtherComputers(["Laptop"]);
      laptop.pause();
      const macBefore = desktop.operations.length;
      const reply = await turn(alice, bot, "run it");
      expect(reply).toContain("mcp:run_command:ok");
      expect(laptop.operations).toEqual([]);
      expect(desktop.operations.length).toBe(macBefore);
      const lines = (await threadMessages(alice, bot.threadId)).filter((message) => message.kind === "activity" && message.tool?.name?.startsWith("notice: Workspace:")).map((message) => message.tool!.name);
      expect(lines).toEqual([
        "notice: Workspace: On your computer",
        "notice: Workspace: moved to the cloud: your computer is offline",
      ]);
    } finally {
      laptop.resume();
      await laptop.close();
      for (const name of closed) await api("POST", "/api/me/desktop-bridge/computers/access", alice, { computer: name, access: "always" });
      await api("POST", "/api/me/desktop-bridge/computers/order", alice, { order: [] });
    }
  }, 90_000);

  it("says the person's computer is not connected when the bot works there, and never falls back silently", async () => {
    expect((await api("PATCH", `/api/bots/${aliceBot.id}`, alice, { computer: "vm" })).status).toBe(200);
    await desktop.close();
    await waitFor(async () => (await api("GET", "/api/me/desktop-bridge", alice)).body.connected === false);
    await turn(alice, aliceBot, "run it");
    expect(dump().servers).not.toContain("sagax-desktop");
    expect(dump().servers).not.toContain("sagax-environment");
    expect(lastPrompt()).toContain("Sagax desktop app is not connected");
    // Cloud: the server environment.
    expect((await api("PATCH", `/api/bots/${aliceBot.id}`, alice, { computer: "cloud" })).status).toBe(200);
    const reply = await turn(alice, aliceBot, "run it");
    expect(reply).toContain("mcp:run_command:ok");
    expect(dump().servers).toContain("sagax-environment");
  }, 120_000);
});
