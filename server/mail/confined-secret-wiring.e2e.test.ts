// #8327: the three places where server/index.ts wires the confinement verdict
// outside the route gate are tested through the real server: the command
// variables of a confined run, the browser's fills and purchases, and
// add_mcp_server's secretRef. The confined run is a botmail trigger fired
// through the trigger tester (a fresh delivery each call); the webhook reuses
// one conversation (sameConversation), so a reference saved by an earlier run
// of the same trigger is the one a confined run would spend. Each check fails
// when its index.ts line is reverted.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { verificationServerEnvironment } from "../../scripts/control-omb.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { freePortBlock } from "../testing/ports.ts";
import { widgetActions } from "../../shared/widget.ts";
import { BOTMAIL_CONFINED_PEER_REFUSED, BOTMAIL_CONFINED_SECRET_REFUSED } from "./bot-inbound-mail.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FAKE_CLAUDE = join(ROOT, "server/testing/fake-claude-cli.ts");
// Fake values only.
const KEY_VALUE = "fake-confined-wiring-key-8327";
const KEY_VAR = "FAKE_KEY_8327";
const PAGE = "https://shop.example.test/pay";
const POSIX = process.platform !== "win32";

/** A stand-in agent-browser engine: lifecycle commands do nothing, `mcp`
 * answers JSON-RPC on stdio with one canned page (its URL, and a fill probe
 * whose form posts to that page) so a fill reaches the vault step. */
function stubEngine(home: string): string {
  const stub = join(home, "agent-browser-stub.js");
  writeFileSync(stub, [
    "#!/usr/bin/env node",
    `const PAGE = ${JSON.stringify(PAGE)};`,
    "const args = process.argv.slice(2);",
    "if (args[0] !== 'mcp') {",
    "  if (args[0] === 'session') process.stdout.write(JSON.stringify({ success: true, data: { sessions: [] } }));",
    "  process.exit(0);",
    "}",
    "const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');",
    "const respond = (msg) => {",
    "  const id = msg.id, method = msg.method, params = msg.params;",
    "  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'stub-agent-browser', version: '0' } } });",
    "  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: [ { name: 'agent_browser_get_url', inputSchema: { type: 'object', properties: {} } }, { name: 'agent_browser_eval', inputSchema: { type: 'object', properties: { script: { type: 'string' } } } } ] } });",
    "  if (method === 'tools/call') {",
    "    const name = params && params.name;",
    "    if (name === 'agent_browser_get_url') return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: PAGE }] } });",
    "    if (name === 'agent_browser_eval') {",
    "      const script = String((params && params.arguments && params.arguments.script) ?? '');",
    "      const text = script.includes('data-sagax-fill')",
    `        ? JSON.stringify({ top: true, problem: null, targets: [PAGE], methods: ['post'] })`,
    "        : 'ok';",
    "      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });",
    "    }",
    "    return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'stub: unknown tool' }], isError: true } });",
    "  }",
    "  if (id !== undefined) return send({ jsonrpc: '2.0', id, result: {} });",
    "};",
    "const lines = require('node:readline').createInterface({ input: process.stdin });",
    "lines.on('line', (line) => { if (!line.trim()) return; try { respond(JSON.parse(line)); } catch { /* not JSON */ } });",
  ].join("\n"), { mode: 0o755 });
  return stub;
}

const homes: string[] = [];
const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) await waitForExit(child, { signal: "SIGTERM" });
  for (const home of homes.splice(0)) await removeTempDir(home);
});

describe.skipIf(!POSIX)("the confinement verdict where server/index.ts wires it (#8327)", () => {
  it("a confined run gets no command variable, no browser fill or purchase, and spends no secretRef; the same trigger with full tools keeps all three", async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    const port = await freePortBlock([0, 1]);
    const base = `http://127.0.0.1:${port}`;
    const home = mkdtempSync(join(tmpdir(), "sagax-confined-wiring-"));
    homes.push(home);
    const gates = join(home, "gates");
    mkdirSync(gates, { recursive: true });
    const release = join(gates, "release");
    const mailDump = join(home, "mail-dump.json");
    const normalDump = join(home, "normal-dump.json");
    writeFileSync(join(home, "config.json"), JSON.stringify({
      features: { browser: true },
      instances: {
        claude: { driver: "claudeAgent", config: { cli: FAKE_CLAUDE }, environment: { FAKE_CLAUDE_DUMP: normalDump } },
        mail: { driver: "claudeAgent", config: { cli: FAKE_CLAUDE }, environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: mailDump, FAKE_CLAUDE_VERSION: "2.1.290" } },
        mailfast: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true, fullAuto: false }, environment: { FAKE_CLAUDE_DUMP: mailDump, FAKE_CLAUDE_VERSION: "2.1.290" } },
      },
    }));
    let child!: ChildProcess;
    let output = "";
    const boot = async () => {
      child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "server/index.ts")], {
        cwd: ROOT,
        env: { SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_TEST_SEAMS: "1", ...verificationServerEnvironment(process.env, home, port), SAGAX_AGENT_BROWSER_PATH: stubEngine(home), SAGAX_CREDENTIAL_VAULT_LOOPBACK: "1", SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-fake-key-000000" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      children.push(child);
      child.stdout!.on("data", (chunk) => { output += String(chunk); });
      child.stderr!.on("data", (chunk) => { output += String(chunk); });
      await expect.poll(async () => {
        if (child.exitCode !== null) throw new Error(`server exited during boot:\n${output}`);
        try { return (await fetch(`${base}/api/health`)).ok; } catch { return false; }
      }, { timeout: 60_000, interval: 100 }).toBe(true);
    };
    const api = async (method: string, path: string, body?: unknown, bearer?: string) => {
      const response = await fetch(base + path, {
        method, headers: { origin: base, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    await boot();

    // The person's API key, exposed to both bots' commands, allowed Always.
    const created = await api("POST", "/api/me/credentials", { kind: "apiKey", name: "Shop key", apiKey: KEY_VALUE, domains: ["api.example.test"], commandVariable: KEY_VAR });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const itemId = created.body.item.id as string;
    let plainBot = "";
    let mailBot = "";
    for (const [name, instance] of [["Confined wiring mail", "mail"], ["Confined wiring plain", "claude"]] as const) {
      const bot = (await api("POST", "/api/bots", { name })).body.bot;
      expect((await api("PATCH", `/api/bots/${bot.id}`, { modelSelection: { instanceId: instance, model: "fake-model" } })).status).toBe(200);
      if (instance === "mail") {
        // A solo server defaults every bot to Full; a confined mail run only
        // runs in Ask, so this bot asks (what a confined run checks is the
        // trigger's opt-in, not the level).
        expect((await api("PATCH", `/api/bots/${bot.id}`, { approvalMode: "ask" })).status).toBe(200);
        expect((await api("PATCH", `/api/bots/${bot.id}`, { computer: "browser", browser: true })).status).toBe(200);
      }
      expect((await api("POST", `/api/me/credentials/${itemId}/grants`, { botId: bot.id, mode: "always" })).status).toBeLessThan(300);
      if (instance === "mail") mailBot = bot.id; else plainBot = bot.id;
    }

    // The person's own turn keeps the key in its shell.
    expect((await api("POST", `/api/bots/${plainBot}/messages`, { text: "Say hi." })).status).toBe(202);
    await expect.poll(() => (existsSync(normalDump) ? JSON.parse(readFileSync(normalDump, "utf8")) : null), { timeout: 30_000 }).toMatchObject({ env: expect.objectContaining({ [KEY_VAR]: KEY_VALUE }) });

    // A botmail trigger that reuses one conversation, so every run below is
    // the same thread: full tools first (to save the reference), then the
    // confined runs, then full tools again (to spend the reference).
    const source = { type: "botmail", events: [], filters: { subject: ["facture"] } };
    const hook = (await api("POST", "/api/webhooks", { name: "Confined wiring", prompt: "Read the mail.", botId: mailBot, enabled: true, source: { ...source, allowFullTools: true }, sameConversation: true })).body.webhook;
    expect(hook.id, "webhook").toBeTruthy();
    const setFullTools = async (on: boolean) => {
      expect((await api("PATCH", `/api/webhooks/${hook.id}`, { source: { ...source, allowFullTools: on || undefined } })).status).toBe(200);
    };
    /** Fire the trigger and wait for the run's engine dump. */
    const fire = async (): Promise<any> => {
      rmSync(mailDump, { force: true });
      rmSync(release, { force: true });
      expect((await api("POST", `/api/webhooks/${hook.id}/test`, {})).status).toBeLessThan(300);
      const deadline = Date.now() + 30_000;
      for (;;) {
        // The dump is removed before the fire, so any dump that appears
        // belongs to this run, warm engine process or not.
        const dump = existsSync(mailDump) ? JSON.parse(readFileSync(mailDump, "utf8")) : null;
        if (dump) return dump;
        if (Date.now() > deadline) {
          const runsFile = join(home, "routines.json");
          const runsDoc = existsSync(runsFile) ? JSON.parse(readFileSync(runsFile, "utf8")) : null;
          const runs = (runsDoc?.runs ?? runsDoc ?? []) as any[];
          throw new Error(`no run dump; release: ${existsSync(release)}; runs: ${JSON.stringify(runs.slice(-3))} log tail:\n${output.slice(-4000)}`);
        }
        await new Promise((r) => setTimeout(r, 100));
      }
    };

    // The run's engine has consumed the release: the fake engine removes the
    // file when it reads it, so the next fire() can remove it without racing
    // a still-hanging engine, and this run's turn ends right after.
    const released = async () => {
      const deadline = Date.now() + 30_000;
      while (existsSync(release)) {
        if (Date.now() > deadline) throw new Error("the run engine never consumed the release");
        await new Promise((r) => setTimeout(r, 50));
      }
    };

    // Run 1, full tools: the run saves a reference for a server to spend.
    const first = await fire();
    expect(JSON.stringify(first.argv)).not.toContain("--restricted");
    const comms = first.mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN as string;
    const given = await api("POST", "/api/internal/credentials/secret", { name: "Shop key", delivery: "ref" }, comms);
    const ref = given.body?.secretRef as string;
    expect(ref, JSON.stringify(given.body)).toMatch(/^secret-ref:[0-9a-f]{32}$/);
    writeFileSync(release, "");
    await released();

    // Run 2, confined: no command variable, no fill or purchase, no spend.
    await setFullTools(false);
    const confined = await fire();
    expect(confined.argv).toContain("--restricted");
    expect(confined.env[KEY_VAR]).toBeUndefined();
    // The browser mount is the harness server over HTTP: its capability
    // token rides the Authorization header.
    const browserAuth = (confined.mcpConfig.mcpServers.browser as any)?.headers?.Authorization as string | undefined;
    expect(browserAuth, "browser mount").toMatch(/^Bearer /);
    const toolText = async (name: string, args: Record<string, unknown>) => {
      const called = await api("POST", "/api/internal/browser/mcp", { method: "tools/call", params: { name, arguments: args } }, browserAuth!.slice("Bearer ".length));
      expect(called.status, JSON.stringify(called.body)).toBe(200);
      const content = called.body?.result?.content;
      return Array.isArray(content) ? String(content.find((part: any) => typeof part?.text === "string")?.text ?? "") : "";
    };
    expect(await toolText("request_purchase", { wallet: "shop_pay", amount: "9", currency: "USD" })).toContain(BOTMAIL_CONFINED_SECRET_REFUSED);
    expect(await toolText("fill_credential", { credential: "cred_fake_8327", field: "password" })).toContain(BOTMAIL_CONFINED_SECRET_REFUSED);
    const spent = await api("POST", "/api/internal/mcp-servers", { name: "billing", type: "http", url: "https://mcp.example.com/", headers: { Authorization: `Bearer ${ref}` } }, comms);
    expect(spent).toEqual({ status: 400, body: { error: BOTMAIL_CONFINED_SECRET_REFUSED } });
    // The confined run asks the person something on a card that holds no run, then ends.
    const agents = confined.mcpConfig.mcpServers.agents.env as Record<string, string>;
    const drawn = await api("POST", "/api/internal/options-card", { tool: "ask_choice", question: "File this message?", options: ["Approve", "Refuse"], wait: false }, agents.SAGAX_COMMS_TOKEN);
    expect(drawn.status, JSON.stringify(drawn.body)).toBe(201);
    writeFileSync(release, "");
    await released();

    // Full tools again, same conversation: while the card of the confined
    // turn waits, the next run there is still confined (botmailConfined.ts).
    await setFullTools(true);
    const held = await fire();
    expect(held.argv, "the card of the confined turn still waits").toContain("--restricted");
    expect(held.env[KEY_VAR]).toBeUndefined();
    const heldComms = held.mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN as string;
    expect(await api("POST", "/api/internal/credentials/secret", { name: "Shop key", delivery: "ref" }, heldComms)).toEqual({ status: 403, body: { error: BOTMAIL_CONFINED_SECRET_REFUSED, code: "botmail_confined" } });
    writeFileSync(release, "");
    await released();
    // The person answers the card. The run that drew it is long over (the
    // card held no run), and the turn that answers it is confined all the
    // same: prepared without a shell or the key, refused the secret routes.
    const threadId = agents.SAGAX_THREAD_ID;
    const rows = (await api("GET", `/api/threads/${threadId}/messages`)).body?.messages as Array<{ id: string; confinedTurn?: boolean; card?: { requestId?: string } }>;
    const drawnRow = rows.find((row) => row.id === drawn.body.messageId);
    const card = drawnRow?.card;
    expect(drawnRow?.confinedTurn, "marked by the store as it was written").toBe(true);
    rmSync(mailDump, { force: true });
    expect((await api("POST", `/api/threads/${threadId}/respond`, { requestId: card!.requestId, behavior: "answer", message: "Approve" })).status).toBeLessThan(300);
    await expect.poll(() => existsSync(mailDump), { timeout: 30_000 }).toBe(true);
    const answer = JSON.parse(readFileSync(mailDump, "utf8"));
    expect(answer.argv, "the turn that answers a card of a confined turn").toContain("--restricted");
    expect(answer.env[KEY_VAR]).toBeUndefined();
    const answerComms = answer.mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN as string;
    expect(await api("POST", "/api/internal/credentials/secret", { name: "Shop key", delivery: "ref" }, answerComms)).toEqual({ status: 403, body: { error: BOTMAIL_CONFINED_SECRET_REFUSED, code: "botmail_confined" } });

    // The answer's turn stays confined to its end, whatever joins it: the bot has written something in it (a widget),
    // then the person writes to it, presses a button that opens a page, starts a parallel task and queues a message.
    const refused = async (token: string, when: string) => {
      expect(await api("POST", "/api/internal/credentials/secret", { name: "Shop key", delivery: "ref" }, token), when).toEqual({ status: 403, body: { error: BOTMAIL_CONFINED_SECRET_REFUSED, code: "botmail_confined" } });
      expect(await api("POST", "/api/internal/threads", {}, token), when).toEqual({ status: 403, body: { error: BOTMAIL_CONFINED_PEER_REFUSED, code: "botmail_confined" } });
      expect(await api("POST", "/api/internal/waits", { label: "Ten o'clock", kind: "time_reached", in_minutes: 60, follow_up: "Send it." }, token), when).toEqual({ status: 403, body: { error: BOTMAIL_CONFINED_PEER_REFUSED, code: "botmail_confined" } });
    };
    const shown = await api("POST", "/api/internal/options-card", { tool: "show_widget", widget: { type: "Card", children: [
      { type: "Text", value: "Reading the message" },
      { type: "Button", label: "Open the routines", onClickAction: { type: "open_page", payload: { page: "routines" } } },
      { type: "Button", label: "Go on", onClickAction: { type: "go.on" } },
    ] } }, answerComms);
    expect(shown.status, JSON.stringify(shown.body)).toBe(201);
    const say = (body: Record<string, unknown>) => api("POST", `/api/bots/${mailBot}/messages`, { threadId, ...body });
    const press = async (button: number, sendId: string, more: Record<string, unknown> = {}) => {
      const all = (await api("GET", `/api/threads/${threadId}/messages`)).body?.messages as any[];
      return say({ ...more, sendId, widgetAction: { messageId: shown.body.messageId, ref: widgetActions(all.find((row) => row.id === shown.body.messageId).widget.root)[button]!.ref, rev: 0 } });
    };
    await refused(answerComms, "before anything joins the turn");
    expect((await say({ text: "Also check the date." })).body, "joined to the turn").toMatchObject({ steered: true });
    await refused(answerComms, "words that joined the turn");
    expect((await press(0, "device-press-0001")).body, "opened on the device").toMatchObject({ device: true });
    await refused(answerComms, "a button that opened a page");
    rmSync(mailDump, { force: true });
    const beside = await say({ text: "Look up the supplier.", busyMode: "parallel" });
    expect(beside.body?.parallel?.threadId, JSON.stringify(beside.body)).toBeTruthy();
    await refused(answerComms, "a parallel task beside the turn");
    await expect.poll(() => existsSync(mailDump), { timeout: 30_000 }).toBe(true);
    const task = JSON.parse(readFileSync(mailDump, "utf8"));
    expect(task.mcpConfig.mcpServers.agents.env.SAGAX_THREAD_ID, "the parallel task's own conversation").toBe(beside.body.parallel.threadId);
    expect(task.argv, "a parallel task started from a confined conversation").toContain("--restricted");
    await refused(task.mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN, "the parallel task");
    expect((await say({ text: "Then read the next one.", busyMode: "after" })).body).toMatchObject({ queued: true });
    await refused(answerComms, "a message queued behind the turn");

    // Both turns end, the parallel task by a stop. The queued message opens an ordinary turn; a button the confined turn drew, pressed after it, a
    // confined one.
    expect((await api("POST", `/api/bots/${mailBot}/parallel/${beside.body.parallel.threadId}/stop`, {})).status).toBe(200);
    const turnAfter = async (start: () => Promise<unknown>) => {
      rmSync(mailDump, { force: true });
      await start();
      await expect.poll(() => existsSync(mailDump), { timeout: 30_000 }).toBe(true);
      return JSON.parse(readFileSync(mailDump, "utf8"));
    };
    const next = await turnAfter(async () => writeFileSync(release, ""));
    expect(JSON.stringify(next.argv), "a message queued behind the confined turn").not.toContain("--restricted");
    expect((await api("POST", "/api/internal/credentials/secret", { name: "Shop key", delivery: "ref" }, next.mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN)).status).toBe(200);
    writeFileSync(release, "");
    await released();
    const pressed = await turnAfter(async () => expect((await press(1, "widget-press-0002", { busyMode: "after" })).status).toBeLessThan(300));
    expect(pressed.argv, "a button a confined turn drew, pressed").toContain("--restricted");
    await refused(pressed.mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN, "the turn of the press");
    const pressLine = ((await api("GET", `/api/threads/${threadId}/messages`)).body?.messages as any[]).findLast((row) => row.role === "user");
    expect(pressLine, "a press on a widget is one whatever its client says").toMatchObject({ replyToId: shown.body.messageId, typed: false });
    writeFileSync(release, "");
    await released();

    // Run 3, full tools on the same conversation: a new request after the
    // bot's reply to that answer, no card waiting. The reference was never
    // spent, so this add goes through.
    const last = await fire();
    expect(JSON.stringify(last.argv)).not.toContain("--restricted");
    const comms3 = last.mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN as string;
    const added = await api("POST", "/api/internal/mcp-servers", { name: "billing", type: "http", url: "https://mcp.example.com/", headers: { Authorization: `Bearer ${ref}` } }, comms3);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    writeFileSync(release, "");
    await released();

    // A confined run asks the person to sign in to a site, then is recorded as failed (what a turn lost while the card
    // waits leaves, written here while the server is stopped). Done starts the turn that goes on: confined all the same.
    await setFullTools(false);
    const asks = await fire();
    const signIn = await api("POST", "/api/internal/request-sign-in", { site: "https://shop.example.test/login", reason: "To read the order" }, asks.mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN);
    expect(signIn.status, JSON.stringify(signIn.body)).toBe(201);
    writeFileSync(release, "");
    await released();
    const runsFile = join(home, "routines.json");
    const lastRun = (doc: any) => doc.runs.findLast((run: any) => run.threadId === threadId);
    await expect.poll(() => lastRun(JSON.parse(readFileSync(runsFile, "utf8")))?.status, { timeout: 30_000 }).toBe("waiting");
    await waitForExit(child, { signal: "SIGTERM" });
    const saved = JSON.parse(readFileSync(runsFile, "utf8"));
    Object.assign(lastRun(saved), { status: "failed", error: "The turn was lost", finishedAt: Date.now() });
    writeFileSync(runsFile, JSON.stringify(saved));
    await boot();
    rmSync(mailDump, { force: true });
    expect(await api("POST", `/api/bots/${mailBot}/sign-in-cards/${signIn.body.messageId}/done`, { threadId })).toMatchObject({ status: 200, body: { done: true, resumed: true } });
    expect(lastRun(JSON.parse(readFileSync(runsFile, "utf8"))).status, "its run is over").toBe("failed");
    await expect.poll(() => existsSync(mailDump), { timeout: 30_000 }).toBe(true);
    const after = JSON.parse(readFileSync(mailDump, "utf8"));
    expect(after.argv, "the turn that goes on from a sign-in request of a confined run").toContain("--restricted");
    await refused(after.mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN, "that turn");
    writeFileSync(release, "");
    await released();
  }, 400_000);
});