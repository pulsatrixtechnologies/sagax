// An organization server with accounts, a routine its bot's owner created on
// their own sign-in, woken by a relayed email on its mail tag. The three uses
// wired in server/index.ts are reached through the real routes with the
// calling turn's own bearer. Then every other way a routine is written in
// the owner's name (the organization console, an AI client that acts for
// them): no creator, no secret. Fake values.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";
import { BOTMAIL_CONFINED_SECRET_REFUSED } from "./bot-inbound-mail.ts";
import { routineWithoutSecretsLine } from "../routines/routine-origin.ts";

const owner = { sub: "wiring-owner", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "wiring-other", email: "cy@example.test", name: "Cy", preferred_username: "cy", role: "admin" } as const;
const KEY_VALUE = "fake-owner-routine-key";
const KEY_VAR = "FAKE_ROUTINE_KEY";
const PAGE = "https://shop.example.test/pay";
const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));

function stubEngine(dir: string): string {
  const stub = join(dir, "agent-browser-stub.js");
  writeFileSync(stub, [
    "#!/usr/bin/env node",
    `const PAGE = ${JSON.stringify(PAGE)};`,
    "const args = process.argv.slice(2);",
    "if (args[0] !== 'mcp') { if (args[0] === 'session') process.stdout.write(JSON.stringify({ success: true, data: { sessions: [] } })); process.exit(0); }",
    "const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');",
    "const respond = (msg) => {",
    "  const id = msg.id, method = msg.method, params = msg.params;",
    "  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '0' } } });",
    "  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: [ { name: 'agent_browser_get_url', inputSchema: { type: 'object', properties: {} } }, { name: 'agent_browser_eval', inputSchema: { type: 'object', properties: { script: { type: 'string' } } } } ] } });",
    "  if (method === 'tools/call') {",
    "    const name = params && params.name;",
    "    if (name === 'agent_browser_get_url') return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: PAGE }] } });",
    "    if (name === 'agent_browser_eval') {",
    "      const script = String((params && params.arguments && params.arguments.script) ?? '');",
    "      const text = script.includes('data-sagax-fill') ? JSON.stringify({ top: true, problem: null, targets: [PAGE], methods: ['post'] }) : 'ok';",
    "      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });",
    "    }",
    "    return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'stub: unknown tool' }], isError: true } });",
    "  }",
    "  if (id !== undefined) return send({ jsonrpc: '2.0', id, result: {} });",
    "};",
    "require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => { if (!line.trim()) return; try { respond(JSON.parse(line)); } catch {} });",
  ].join("\n"), { mode: 0o755 });
  return stub;
}

it.skipIf(process.platform === "win32")("an owner's routine woken by its mail tag reaches the three wired uses through the real server; a standalone trigger, a routine the console wrote and one an AI client wrote or changed do not", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "sagax-owner-routine-wiring-"));
  const dump = join(scratch, "dump.json");
  const release = join(scratch, "release");
  let org: Awaited<ReturnType<typeof startOrgServer>> | undefined;
  const report: Record<string, unknown> = {};
  // A stand-in environment provisioner: every command it is asked to run is kept, with its variables.
  const execs: Array<{ argv: string[]; env?: Record<string, string> }> = [];
  const seen: string[] = [];
  const status = (key: string) => ({ key, state: "running", lastUsedAt: Date.now(), workspaceBytes: 0, overQuota: false, busy: 0, limits: { memoryMb: 1024, cpus: 1, pids: 256, diskMb: 1024, tmpMb: 64 } });
  const sandboxd = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = req.url ?? "";
      seen.push(`${req.method} ${path.replace(/sandboxes\/[^/]+/, "sandboxes/K")}`);
      const key = /sandboxes\/([^/?]+)/.exec(path)?.[1] ?? "";
      let answer: unknown = status(key);
      if (path.startsWith("/v1/info")) answer = { instance: "default", egress: "not-required", maxRunning: 3, idleMinutes: 15 };
      else if (path.includes("/exec")) {
        try { execs.push(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { /* not JSON */ }
        answer = { exitCode: 0, stdout: "ok\n", stderr: "", truncated: false, timedOut: false };
      } else if (path.includes("/stats")) answer = { key, cpuPercent: 0, memoryBytes: 0, memoryLimitBytes: 1, pids: 1 };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => sandboxd.listen(0, "127.0.0.1", resolve));
  const keyFile = join(scratch, "sandboxd-key");
  writeFileSync(keyFile, `${"ab".repeat(32)}\n`, { mode: 0o600 });
  try {
    org = await startOrgServer({
      user: owner,
      directory: [owner, other],
      prefix: "sagax-owner-routine-wiring-org-",
      env: {
        SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-fake-key-000000", SAGAX_TEST_SEAMS: "1", SAGAX_TEST_FIXED_WORKSPACE: "1",
        SAGAX_AGENT_BROWSER_PATH: stubEngine(scratch), SAGAX_CREDENTIAL_VAULT_LOOPBACK: "1",
        SAGAX_SANDBOXD_URL: `http://127.0.0.1:${(sandboxd.address() as { port: number }).port}`, SAGAX_SANDBOXD_KEY_FILE: keyFile,
      },
      instances: {
        mail: { driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dump, FAKE_CLAUDE_VERSION: "2.1.290" }, config: { cli: FAKE_CLAUDE, fullAuto: false, requireApiKey: true } },
      },
    });
    // the browser feature, then a restart so the server reads it
    const configFile = join(org.home, ".sagax", "config.json");
    const config = JSON.parse(readFileSync(configFile, "utf8"));
    writeFileSync(configFile, JSON.stringify({ ...config, features: { ...config.features, browser: true } }));
    await org.restart("SIGTERM");
    const { api, signIn, base, idp } = org;
    const a = await signIn(owner);
    await signIn(other);
    await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 15_000 }).toBe(2);
    const ok = async (method: string, path: string, auth: Auth, body?: unknown) => {
      const answer = await api(method, path, auth, body);
      expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBeLessThan(300);
      return answer.body;
    };
    const internal = async (path: string, bearer: string, body: unknown) => {
      const response = await fetch(base + path, { method: "POST", headers: { origin: base, authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };

    const item = (await ok("POST", "/api/me/credentials", a, { kind: "apiKey", name: "Shop key", apiKey: KEY_VALUE, domains: ["api.example.test"], commandVariable: KEY_VAR })).item;
    const cardMade = await api("POST", "/api/me/credentials", a, { kind: "card", name: "Shop card", card: { pan: "4242424242424242", cvv: "123", expMonth: 12, expYear: 2030, holder: "Ada Lovelace" } });
    Object.assign(report, { cardMade: cardMade.status, cardError: cardMade.body?.error });
    const cardHandle = cardMade.body?.item?.id ? `cred_${cardMade.body.item.id}` : "";
    const makeBot = async (name: string, browser: boolean) => {
      const made = (await ok("POST", "/api/bots", a, { name })).bot;
      await ok("PATCH", `/api/bots/${made.id}`, a, { modelSelection: { instanceId: "mail", model: "fake-model" } });
      await ok("PATCH", `/api/bots/${made.id}`, a, { approvalMode: "ask" });
      if (browser) await ok("PATCH", `/api/bots/${made.id}`, a, { computer: "browser", browser: true });
      await ok("POST", `/api/me/credentials/${item.id}/grants`, a, { botId: made.id, mode: "always" });
      return made as { id: string; name: string };
    };
    const bot = await makeBot("Owner routine wiring", true);
    const bot2 = await makeBot("Owner routine shell", false);
    const routine = (await ok("POST", "/api/routines", a, { name: "Invoices", prompt: "File the invoice.", botId: bot.id, enabled: true, schedule: { type: "event", source: "email" }, mailAlias: "invoices" })).routine;
    expect(routine.createdBy, "never on the wire").toBeUndefined();
    await ok("POST", "/api/routines", a, { name: "Ops", prompt: "Run the check.", botId: bot2.id, enabled: true, schedule: { type: "event", source: "email" }, mailAlias: "ops" });

    let n = 0;
    const deliver = async (botId: string, to: string) => {
      const mail = {
        version: 1, botId, messageId: `<m${++n}@example.test>`, dedupeKey: createHash("sha256").update(`wiring-${n}-${Date.now()}`).digest("hex"),
        receivedAt: new Date().toISOString(), from: { address: "stranger@example.test" }, to, subject: "facture", text: "Please read this.", truncated: false,
        auth: { spf: "pass", dkim: "pass", verified: true },
      };
      const raw = JSON.stringify(mail);
      const bearer = idp.consoleAssertion({ sub: owner.sub, aud: base, claims: (claims) => ({ ...claims, act: { sub: "perspicax-mail" }, body_sha256: createHash("sha256").update(raw).digest("hex") }) });
      const response = await fetch(`${base}/api/org/inbound-mail`, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: raw });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    const waitDump = async (): Promise<any> => {
      const deadline = Date.now() + 40_000;
      for (;;) {
        const read = existsSync(dump) ? JSON.parse(readFileSync(dump, "utf8")) : null;
        if (read) return read;
        if (Date.now() > deadline) throw new Error(`no run dump; log tail:\n${org!.log().slice(-4000)}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const arm = () => { rmSync(dump, { force: true }); rmSync(release, { force: true }); };
    const fire = async (botId: string, to: string): Promise<any> => {
      arm();
      const answer = await deliver(botId, to);
      expect(answer, JSON.stringify(answer)).toMatchObject({ status: 202, body: { delivered: 1 } });
      return waitDump();
    };
    let ownThread: string | undefined;
    const say = async (botId: string): Promise<any> => {
      arm();
      const sent = await api("POST", `/api/bots/${botId}/messages`, a, { text: "Buy it.", ...(ownThread ? { threadId: ownThread } : {}) });
      expect(sent.status, JSON.stringify(sent.body)).toBe(202);
      ownThread ??= sent.body?.message?.threadId ?? sent.body?.threadId ?? sent.body?.thread?.id;
      report.ownThreadKnown = Boolean(ownThread);
      return waitDump();
    };
    /** End the hanging turn (and any follow-up a card answer steered into it) until the turn's own bearer is dead. */
    let lastComms: string | undefined;
    const released = async () => {
      const deadline = Date.now() + 45_000;
      for (;;) {
        writeFileSync(release, "");
        await new Promise((r) => setTimeout(r, 700));
        const alive = lastComms ? (await internal("/api/internal/ask-bot", lastComms, {})).status !== 401 : existsSync(release);
        if (!alive) break;
        if (Date.now() > deadline) throw new Error("the turn never ended");
      }
      rmSync(release, { force: true });
    };
    const tokens = (read: any) => {
      const servers = read.mcpConfig?.mcpServers ?? {};
      let environment: string | undefined;
      try { environment = JSON.parse(String(servers["sagax-environment"]?.env?.SAGAX_GATE_UPSTREAM ?? "{}")).env?.SAGAX_SANDBOX_TOKEN; } catch { /* none */ }
      lastComms = servers.agents?.env?.SAGAX_COMMS_TOKEN as string | undefined;
      return {
        comms: lastComms,
        browser: (servers.browser?.headers?.Authorization as string | undefined)?.replace(/^Bearer /, ""),
        environment,
      };
    };
    const browserCall = async (bearer: string, name: string, args: Record<string, unknown>) => {
      const called = await internal("/api/internal/browser/mcp", bearer, { method: "tools/call", params: { name, arguments: args } });
      const content = called.body?.result?.content;
      return Array.isArray(content) ? String(content.find((part: any) => typeof part?.text === "string")?.text ?? "") : `HTTP ${called.status} ${JSON.stringify(called.body)}`;
    };
    const buy = (bearer: string, amount = "4") => browserCall(bearer, "request_purchase", { credential: cardHandle, amount, currency: "USD" });
    const pending = async () => {
      const read = await api("POST", "/api/me/credentials/purchases", a, {});
      report.pendingRead = { status: read.status, keys: Object.keys(read.body ?? {}), error: read.body?.error };
      return (read.body.purchases ?? []) as Array<{ id: string }>;
    };
    const answerAll = async (decision: string) => {
      const out: number[] = [];
      for (const row of await pending()) out.push((await api("POST", `/api/me/credentials/purchases/${row.id}/answer`, a, { decision })).status);
      return out;
    };
    const runCommand = async (bearer: string) => {
      const before = execs.length;
      const called = await internal("/api/internal/sandbox/mcp", bearer, { method: "tools/call", params: { name: "run_command", arguments: { command: "echo check" } } });
      const mine = execs.slice(before);
      return { status: called.status, ran: mine.length, withValue: mine.filter((entry) => Object.values(entry.env ?? {}).includes(KEY_VALUE) || JSON.stringify(entry).includes(KEY_VALUE)).length };
    };
    const addServer = (bearer: string, ref: string, name: string) => internal("/api/internal/mcp-servers", bearer, { name, type: "http", url: "https://mcp.example.com/", headers: { Authorization: `Bearer ${ref}` } });
    const norm = (text: string) => text.replace(/pay_[a-f0-9]{16}/g, "pay_X").replace(/cred_[a-z0-9]+/g, "cred_X");

    // A. The person's own turn, bot in Ask, no standing rule for the site: what the existing rules do.
    const own1 = tokens(await say(bot.id));
    const ownAsk = await buy(own1.browser!);
    report.ownAsk = { text: norm(ownAsk), pending: (await pending()).length, denied: await answerAll("deny") };
    await released();

    // B. The owner's routine, woken by its mail tag: the three uses, through the real routes.
    const first = await fire(bot.id, "owner-routine-wiring+invoices@mail.example.test");
    const t1 = tokens(first);
    expect(first.argv, "a confined run").toContain("--restricted");
    const given = await internal("/api/internal/credentials/secret", t1.comms!, { name: "Shop key", delivery: "ref" });
    expect(given.status, JSON.stringify(given.body)).toBe(200);
    const ref = given.body.secretRef as string;
    const added = await addServer(t1.comms!, ref, "billing");
    report.routineAdd = added.body;
    expect(added.body?.error).not.toBe(BOTMAIL_CONFINED_SECRET_REFUSED);
    expect(added.body?.code, "past the verdict: only the fake host name stops it").toBe("unresolved");
    const fill = await browserCall(t1.browser!, "fill_credential", { credential: `cred_${item.id}`, field: "password" });
    report.routineFill = norm(fill);
    expect(fill).not.toContain(BOTMAIL_CONFINED_SECRET_REFUSED);
    const routineAsk = await buy(t1.browser!);
    report.routineAsk = { text: norm(routineAsk), pending: (await pending()).length };
    expect(norm(routineAsk), "same answer as the person's own turn, no standing rule").toBe(norm(ownAsk));
    expect((await pending()).length, "a card waits; nothing approved").toBe(1);
    // the person answers Always for this site
    report.always = await answerAll("always");
    const routineAlways = await buy(t1.browser!, "5");
    report.routineAlways = { text: norm(routineAlways), pending: (await pending()).length };
    expect((await pending()).length, "approved by the person's Always rule: no card waits").toBe(0);
    await released();
    // the earlier turn's bearer, once that turn is over
    const stale = await addServer(t1.comms!, ref, "billing2");
    report.staleBearer = stale;
    expect(stale.status).toBe(401);

    // C. The person's own turn again, with the same Always rule: the same answer as the routine's turn.
    const own2 = tokens(await say(bot.id));
    const ownAlways = await buy(own2.browser!, "5");
    report.ownAlways = { text: norm(ownAlways), pending: (await pending()).length };
    expect(norm(ownAlways), "the same answer as the routine's turn under the same Always rule").toBe(norm(routineAlways));
    await answerAll("deny");
    await released();

    // D. Command variables: a command the owner's routine turn runs in the owner's environment.
    const shell = tokens(await fire(bot2.id, "owner-routine-shell+ops@mail.example.test"));
    report.routineCommand = await runCommand(shell.environment!);
    expect(report.routineCommand).toMatchObject({ status: 200, withValue: 1 });
    await released();

    // E. A standalone mail trigger on the same bots (an email with no tag): none of the three.
    for (const target of [bot, bot2]) {
      const hook = await api("POST", "/api/webhooks", a, { name: `Plain ${target.name}`, prompt: "Read the mail.", botId: target.id, enabled: true, source: { type: "botmail", events: [], filters: {} } });
      expect(hook.status, JSON.stringify(hook.body)).toBeLessThan(300);
    }
    const plain = tokens(await fire(bot.id, "owner-routine-wiring@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", plain.comms!, { name: "Shop key", delivery: "ref" })).status).toBe(403);
    // refused before the host name is even looked at (the reference is the routine conversation's, and the run is confined)
    const plainAdd = await addServer(plain.comms!, ref, "billing3");
    report.plainAdd = { status: plainAdd.status, error: String(plainAdd.body?.error).replace(/secret-ref:[0-9a-f]+/, "secret-ref:X") };
    expect(plainAdd.status).toBe(400);
    expect(plainAdd.body?.code).toBeUndefined();
    expect(await buy(plain.browser!, "5")).toContain(BOTMAIL_CONFINED_SECRET_REFUSED);
    expect(await browserCall(plain.browser!, "fill_credential", { credential: `cred_${item.id}`, field: "password" })).toContain(BOTMAIL_CONFINED_SECRET_REFUSED);
    await released();
    const plainShell = tokens(await fire(bot2.id, "owner-routine-shell@mail.example.test"));
    report.plainCommand = await runCommand(plainShell.environment!);
    expect(report.plainCommand).toMatchObject({ status: 200, ran: 2, withValue: 0 });
    await released();

    // F. A routine made from the organization console by another administrator, on the owner's bot:
    // the console writes it in the owner's name, so it runs as them, and nobody created it.
    const stored = () => {
      const file = JSON.parse(readFileSync(join(org!.home, ".sagax", "routines.json"), "utf8"));
      return (file.routines ?? file) as Array<Record<string, any>>;
    };
    const record = (name: string) => stored().find((row) => row.name === name);
    const ownerId = record("Ops")!.createdBy as string;
    expect(ownerId, "the owner's own routine names them").toBeTruthy();
    expect(record("Ops")!.runAs).toBe(ownerId);
    const consoleMade = await fetch(`${base}/api/org/admin/routines`, {
      method: "POST", headers: { authorization: `Bearer ${idp.consoleAssertion({ sub: other.sub, aud: base, role: "admin", teams: [] })}`, "content-type": "application/json" },
      body: JSON.stringify({ botId: bot2.id, name: "Console made", prompt: "Written by another administrator.", schedule: "0 9 * * *", timeZone: "America/Toronto" }),
    });
    expect(consoleMade.status, JSON.stringify(await consoleMade.clone().json().catch(() => null))).toBeLessThan(300);
    const made = record("Console made")!;
    expect({ runAs: made.runAs, createdBy: made.createdBy ?? null, registered: made.registered ?? null }).toEqual({ runAs: ownerId, createdBy: null, registered: null });
    // the owner adds a mail tag in the editor, then saves its instructions: neither adopts it
    await ok("PATCH", `/api/routines/${made.id}`, a, { mailAlias: "adm", schedule: { type: "event", source: "email" } });
    await ok("PATCH", `/api/routines/${made.id}`, a, { prompt: "Written by another administrator." });
    expect(record("Console made")!.createdBy ?? null).toBeNull();
    const woke = tokens(await fire(bot2.id, "owner-routine-shell+adm@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", woke.comms!, { name: "Shop key", delivery: "ref" })).status, "no secret for a routine the console wrote").toBe(403);
    expect(await runCommand(woke.environment!)).toMatchObject({ status: 200, withValue: 0 });
    await released();
    // the adoption route is closed until its screen exists
    expect((await api("GET", `/api/routines/${made.id}/adoption`, a)).status).toBe(404);
    expect((await api("POST", `/api/routines/${made.id}/adoption`, a, { seen: "0".repeat(64) })).status).toBe(404);

    // G. The owner's AI client, which acts for them: a routine it creates has no creator either,
    // and a change it makes to the owner's own routine ends that routine's access.
    const client = async (tool: string, body: Record<string, unknown>) => {
      const raw = JSON.stringify(body);
      const bearer = idp.consoleAssertion({ sub: owner.sub, aud: base, role: "admin", teams: [], claims: (claims) => ({ ...claims, act: { sub: "perspicax-mcp" }, client_name: "Test client", body_sha256: createHash("sha256").update(raw).digest("hex") }) });
      const response = await fetch(`${base}/api/org/member/agents/${tool}`, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: raw });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    const clientMade = await client("create_routine", { agent_id: bot2.id, name: "Client made", instructions: "Written by an AI client.", schedule: { type: "daily", time: "08:00" }, enabled: true });
    expect(clientMade.status, JSON.stringify(clientMade.body)).toBe(200);
    const byClient = record("Client made")!;
    expect({ runAs: byClient.runAs, createdBy: byClient.createdBy ?? null, registered: byClient.registered ?? null }).toEqual({ runAs: ownerId, createdBy: null, registered: null });
    await ok("PATCH", `/api/routines/${byClient.id}`, a, { mailAlias: "bot", schedule: { type: "event", source: "email" } });
    const wokeClient = tokens(await fire(bot2.id, "owner-routine-shell+bot@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", wokeClient.comms!, { name: "Shop key", delivery: "ref" })).status, "no secret for a routine an AI client wrote").toBe(403);
    expect(await runCommand(wokeClient.environment!)).toMatchObject({ status: 200, withValue: 0 });
    await released();
    // the owner's own routine (section D gave its turn the command variable), renamed by the AI client
    const renamed = await client("update_routine", { routine_id: record("Ops")!.id, expected_version: String(record("Ops")!.updatedAt), name: "Ops, renamed" });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(record("Ops, renamed")).toMatchObject({ createdBy: ownerId, changedBy: "through:client" });
    const wokeRenamed = tokens(await fire(bot2.id, "owner-routine-shell+ops@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", wokeRenamed.comms!, { name: "Shop key", delivery: "ref" })).status, "no secret once an AI client changed it").toBe(403);
    expect(await runCommand(wokeRenamed.environment!)).toMatchObject({ status: 200, withValue: 0 });
    await released();
    // the owner's save of its instructions, on their own sign-in, gives nothing back
    await ok("PATCH", `/api/routines/${record("Ops, renamed")!.id}`, a, { name: "Ops", prompt: "Run the check." });
    expect(record("Ops")!.changedBy).toBe("through:client");
    const wokeSaved = tokens(await fire(bot2.id, "owner-routine-shell+ops@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", wokeSaved.comms!, { name: "Shop key", delivery: "ref" })).status).toBe(403);
    await released();
    // and the routine the owner created on the other bot, untouched by anyone else, still has it
    const still = tokens(await fire(bot.id, "owner-routine-wiring+invoices@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", still.comms!, { name: "Shop key", delivery: "ref" })).status).toBe(200);
    await released();

    // H. The bot's own routine tool, in a turn the owner started on their own sign-in.
    const ownTurn = tokens(await say(bot.id));
    const propose = (body: Record<string, unknown>) => internal("/api/internal/routine-requests", ownTurn.comms!, { fromBotId: bot.id, fromThreadId: ownThread, ...body });
    // applied by the bot on its own, with no card: it runs as the owner, and nobody created it
    const alone = await propose({ action: "create", routine: { name: "Bot made", instructions: "Written by the bot.", trigger: { type: "email" } } });
    expect(alone.status, JSON.stringify(alone.body)).toBe(201);
    const byBot = record("Bot made")!;
    expect(byBot, "applied without a card").toBeTruthy();
    expect({ runAs: byBot.runAs, createdBy: byBot.createdBy ?? null, registered: byBot.registered ?? null }).toEqual({ runAs: ownerId, createdBy: null, registered: null });
    // the bot asks for its owner's confirmation: a card, and nothing written until the owner answers it
    const asked = await propose({ action: "create", routine: { name: "Bot asked", instructions: "Asked for by the owner.", trigger: { type: "email" } }, ownerConfirms: true });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(record("Bot asked")).toBeUndefined();
    // the owner confirms it by hand, on their own sign-in: they created it, as the card showed it
    // only from a screen that had the whole request in view: it sends the card's print back
    const early = await api("POST", `/api/threads/${ownThread}/respond`, a, { requestId: asked.body.requestId, behavior: "allow" });
    expect(early.status, "confirmed before it was read").toBe(409);
    expect(record("Bot asked")).toBeUndefined();
    const page = await ok("GET", `/api/threads/${ownThread}/messages?limit=60`, a);
    const card = page.messages.find((message: { card?: { requestId?: string } }) => message.card?.requestId === asked.body.requestId).card;
    expect(card.routineRequest).toMatchObject({ reviewFirst: true, shown: expect.stringMatching(/^[0-9a-f]{64}$/) });
    await ok("POST", `/api/threads/${ownThread}/respond`, a, { requestId: asked.body.requestId, behavior: "allow", reviewedSha256: card.routineRequest.shown });
    const confirmed = record("Bot asked")!;
    expect(confirmed).toMatchObject({ createdBy: ownerId, runAs: ownerId, prompt: "Asked for by the owner." });
    expect(confirmed.registered).toMatch(/^[0-9a-f]{64}$/);
    expect(confirmed.changedBy).toBeUndefined();
    await released();
    // woken by a mail tag its creator gives it in the editor, its turn reads the owner's secret
    await ok("PATCH", `/api/routines/${confirmed.id}`, a, { mailAlias: "asked", schedule: { type: "event", source: "email" } });
    const wokeAsked = tokens(await fire(bot.id, "owner-routine-wiring+asked@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", wokeAsked.comms!, { name: "Shop key", delivery: "ref" })).status, "the routine its owner confirmed on a card").toBe(200);
    await released();
    // the routine the bot applied on its own, once the owner gives it a mail tag: no secret
    await ok("PATCH", `/api/routines/${byBot.id}`, a, { mailAlias: "made", schedule: { type: "event", source: "email" } });
    const wokeBotMade = tokens(await fire(bot.id, "owner-routine-wiring+made@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", wokeBotMade.comms!, { name: "Shop key", delivery: "ref" })).status, "no secret for a routine the bot applied on its own").toBe(403);
    await released();
    // a resume of that routine: the mail tag its owner gave it was not on the card they approved, so it is read again first
    const pauseIt = () => ok("PATCH", `/api/routines/${confirmed.id}`, a, { enabled: false });
    const resumeTurn = tokens(await say(bot.id));
    const askResume = async () => {
      const drawn = await internal("/api/internal/routine-requests", resumeTurn.comms!, { fromBotId: bot.id, fromThreadId: ownThread, action: "resume", routineId: confirmed.id, ownerConfirms: true });
      expect(drawn.status, JSON.stringify(drawn.body)).toBe(201);
      const rows = await ok("GET", `/api/threads/${ownThread}/messages?limit=60`, a);
      return { requestId: drawn.body.requestId as string, request: rows.messages.find((message: { card?: { requestId?: string } }) => message.card?.requestId === drawn.body.requestId).card.routineRequest };
    };
    const answerCard = (requestId: string, reviewedSha256?: string) => api("POST", `/api/threads/${ownThread}/respond`, a, { requestId, behavior: "allow", ...(reviewedSha256 ? { reviewedSha256 } : {}) });
    await pauseIt();
    const changedSince = await askResume();
    expect(changedSince.request).toMatchObject({ reviewFirst: true });
    expect((await answerCard(changedSince.requestId)).status).toBe(409);
    expect(record("Bot asked")!.enabled).toBe(false);
    expect((await answerCard(changedSince.requestId, changedSince.request.shown)).status).toBe(200);
    expect(record("Bot asked")!.enabled).toBe(true);
    // paused again, nothing changed since: it resumes on the card as drawn
    await pauseIt();
    const sameRequest = await askResume();
    expect(sameRequest.request.reviewFirst).toBeUndefined();
    expect((await answerCard(sameRequest.requestId)).status).toBe(200);
    expect(record("Bot asked")).toMatchObject({ enabled: true, createdBy: ownerId });
    expect(record("Bot asked")!.changedBy).toBeUndefined();
    // on no list the app reads
    expect(JSON.stringify((await ok("GET", "/api/routines", a)))).not.toContain(record("Bot asked")!.approved);
    // a new routine confirmed from the owner's AI client: created without the access, and the answer says what to do
    const outside = await internal("/api/internal/routine-requests", resumeTurn.comms!, { fromBotId: bot.id, fromThreadId: ownThread, action: "create", routine: { name: "Confirmed outside", instructions: "Asked for, then confirmed outside the app.", trigger: { type: "email" } }, ownerConfirms: true });
    expect(outside.status, JSON.stringify(outside.body)).toBe(201);
    const outsideRaw = JSON.stringify({ threadId: ownThread, decision: "allow" });
    const outsideBearer = idp.consoleAssertion({ sub: owner.sub, aud: base, role: "admin", teams: [], claims: (claims) => ({ ...claims, act: { sub: "perspicax-mcp" }, client_name: "Test client", body_sha256: createHash("sha256").update(outsideRaw).digest("hex") }) });
    const outsideAnswer = await fetch(`${base}/api/org/member/approvals/${outside.body.requestId}`, { method: "POST", headers: { authorization: `Bearer ${outsideBearer}`, "content-type": "application/json" }, body: outsideRaw });
    const outsideBody = await outsideAnswer.json() as any;
    expect(outsideAnswer.status, JSON.stringify(outsideBody)).toBe(200);
    expect(outsideBody).toMatchObject({ answered: true, state: "allowed" });
    expect([routineWithoutSecretsLine("en"), routineWithoutSecretsLine("fr")]).toContain(outsideBody.message);
    expect(record("Confirmed outside")!.createdBy ?? null).toBeNull();
    await released();
    const wokeResumed = tokens(await fire(bot.id, "owner-routine-wiring+asked@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", wokeResumed.comms!, { name: "Shop key", delivery: "ref" })).status, "the resumed routine keeps the access").toBe(200);
    await released();
    // a change the bot then applies on its own, in the owner's own turn, ends the confirmed routine's access
    const laterTurn = tokens(await say(bot.id));
    const changed = await internal("/api/internal/routine-requests", laterTurn.comms!, { fromBotId: bot.id, fromThreadId: ownThread, action: "update", routineId: confirmed.id, changes: { name: "Bot asked, renamed" } });
    expect(changed.status, JSON.stringify(changed.body)).toBe(201);
    expect(record("Bot asked, renamed")).toMatchObject({ createdBy: ownerId, changedBy: "through:bot" });
    await released();
    const wokeChanged = tokens(await fire(bot.id, "owner-routine-wiring+asked@mail.example.test"));
    expect((await internal("/api/internal/credentials/secret", wokeChanged.comms!, { name: "Shop key", delivery: "ref" })).status, "no secret once the bot changed it on its own").toBe(403);
    await released();
  } finally {
    if (process.env.OWNER_ROUTINE_WIRING_REPORT) writeFileSync(process.env.OWNER_ROUTINE_WIRING_REPORT, JSON.stringify(report, null, 1));
    await org?.close();
    await new Promise((resolve) => sandboxd.close(() => resolve(null)));
    await removeTempDir(scratch);
  }
}, 300_000);
