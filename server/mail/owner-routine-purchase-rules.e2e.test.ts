// A purchase asked in the turn of an owner's routine woken by its mail tag,
// on an organization server with accounts, the bot in Full access: the
// organization's Refuse and Ask first rules keep the last word. The engine
// asks before it calls the purchase tool, the way the real one does under
// --permission-prompt-tool stdio, and the purchase itself is then asked
// through the real route with the turn's own bearer. Fake values.
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";
import { BOTMAIL_CONFINED_SECRET_REFUSED } from "./bot-inbound-mail.ts";

const owner = { sub: "purchase-owner", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const PAGE = "https://shop.example.test/pay";
const PURCHASE = "mcp__browser__request_purchase";
const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));

/** A stand-in for the browser engine: one open page, nothing else. */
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
    "  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: [ { name: 'agent_browser_get_url', inputSchema: { type: 'object', properties: {} } } ] } });",
    "  if (method === 'tools/call') return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: params && params.name === 'agent_browser_get_url' ? PAGE : 'ok' }] } });",
    "  if (id !== undefined) return send({ jsonrpc: '2.0', id, result: {} });",
    "};",
    "require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => { if (!line.trim()) return; try { respond(JSON.parse(line)); } catch {} });",
  ].join("\n"), { mode: 0o755 });
  return stub;
}

it.skipIf(process.platform === "win32")("a purchase in an owner's routine turn, bot in Full access: an organization Refuse rule refuses it and an Ask first rule asks, before the purchase tool is reached", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "sagax-owner-routine-purchase-"));
  const dump = join(scratch, "dump.json");
  const release = join(scratch, "release");
  const ran = join(scratch, "ran.jsonl");
  const launches = join(scratch, "launches.jsonl");
  let org: Awaited<ReturnType<typeof startOrgServer>> | undefined;
  try {
    org = await startOrgServer({
      user: owner,
      directory: [owner],
      prefix: "sagax-owner-routine-purchase-org-",
      env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-fake-key-000000", SAGAX_TEST_SEAMS: "1", SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_AGENT_BROWSER_PATH: stubEngine(scratch), SAGAX_CREDENTIAL_VAULT_LOOPBACK: "1" },
      instances: {
        // a turn that waits, so its own bearer can ask the purchase through the real route
        held: { driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dump, FAKE_CLAUDE_VERSION: "2.1.290" }, config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true } },
        // a turn that asks before it calls the purchase tool, as the real engine does, then ends
        asks: {
          driver: "claudeAgent", access: "api",
          environment: { FAKE_CLAUDE_DUMP_LOG: launches, FAKE_CLAUDE_TOOL_RAN: ran, FAKE_CLAUDE_VERSION: "2.1.290", FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: PURCHASE, input: { credential: "cred_x", amount: "4", currency: "USD" } }]) },
          config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true },
        },
      },
    });
    // the browser feature and the organization's Full access, then a restart so the server reads them
    const configFile = join(org.home, ".sagax", "config.json");
    const config = JSON.parse(readFileSync(configFile, "utf8"));
    writeFileSync(configFile, JSON.stringify({ ...config, features: { ...config.features, browser: true }, organization: { ...config.organization, allowFullAccess: true } }));
    await org.restart("SIGTERM");
    const { api, signIn, base, idp } = org;
    const a = await signIn(owner);
    await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 15_000 }).toBe(1);
    const ok = async (method: string, path: string, auth: Auth, body?: unknown) => {
      const answer = await api(method, path, auth, body);
      expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBeLessThan(300);
      return answer.body;
    };
    const admin = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${base}/api/org/admin/${path}`, { method, headers: { authorization: `Bearer ${idp.consoleAssertion({ sub: owner.sub, aud: base, role: "admin", teams: [] })}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    const card = (await ok("POST", "/api/me/credentials", a, { kind: "card", name: "Shop card", card: { pan: "4242424242424242", cvv: "123", expMonth: 12, expYear: 2030, holder: "Ada Lovelace" } })).item;
    const cardHandle = `cred_${card.id}`;
    const makeBot = async (name: string, instanceId: string, alias: string) => {
      const made = (await ok("POST", "/api/bots", a, { name })).bot as { id: string; name: string; threadId: string };
      await ok("PATCH", `/api/bots/${made.id}`, a, { modelSelection: { instanceId, model: "fake-model" } });
      await ok("PATCH", `/api/bots/${made.id}`, a, { computer: "browser", browser: true });
      await ok("PATCH", `/api/bots/${made.id}`, a, { approvalMode: "full", confirmFullAccess: true });
      await ok("POST", "/api/routines", a, { name: `Orders ${alias}`, prompt: "Order what the email asks.", botId: made.id, enabled: true, schedule: { type: "event", source: "email" }, mailAlias: alias });
      return made;
    };
    const held = await makeBot("Purchase held", "held", "orders");
    const asks = await makeBot("Purchase asks", "asks", "orders");

    let n = 0;
    const deliver = async (botId: string, to: string) => {
      const mail = {
        version: 1, botId, messageId: `<m${++n}@example.test>`, dedupeKey: createHash("sha256").update(`purchase-${n}-${Date.now()}`).digest("hex"),
        receivedAt: new Date().toISOString(), from: { address: "stranger@example.test" }, to, subject: "commande", text: "Please order this.", truncated: false,
        auth: { spf: "pass", dkim: "pass", verified: true },
      };
      const raw = JSON.stringify(mail);
      const bearer = idp.consoleAssertion({ sub: owner.sub, aud: base, claims: (claims) => ({ ...claims, act: { sub: "perspicax-mail" }, body_sha256: createHash("sha256").update(raw).digest("hex") }) });
      const response = await fetch(`${base}/api/org/inbound-mail`, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: raw });
      expect({ status: response.status, body: await response.json().catch(() => null) }).toMatchObject({ status: 202, body: { delivered: 1 } });
    };
    const waitFor = async <T>(read: () => Promise<T | null | undefined | false> | T | null | undefined | false, what: string, ms = 40_000): Promise<T> => {
      const deadline = Date.now() + ms;
      for (;;) {
        const got = await read();
        if (got) return got;
        if (Date.now() > deadline) throw new Error(`${what}; log tail:\n${org!.log().slice(-3000)}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const internal = async (path: string, bearer: string, body: unknown) => {
      const response = await fetch(base + path, { method: "POST", headers: { origin: base, authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    const pending = async () => ((await api("POST", "/api/me/credentials/purchases", a, {})).body.purchases ?? []) as Array<{ id: string; status?: string }>;
    const norm = (text: string) => text.replace(/pay_[a-f0-9]{16}/g, "pay_X").replace(/cred_[a-z0-9]+/g, "cred_X");

    /** The purchase asked through the real route by the bearer of a held owner's routine turn. */
    const buyInHeldTurn = async (amount: string) => {
      rmSync(dump, { force: true }); rmSync(release, { force: true });
      await deliver(held.id, "purchase-held+orders@mail.example.test");
      const read = await waitFor(() => (existsSync(dump) ? JSON.parse(readFileSync(dump, "utf8")) : null), "the held run never started");
      const servers = read.mcpConfig?.mcpServers ?? {};
      const bearer = (servers.browser?.headers?.Authorization as string | undefined)?.replace(/^Bearer /, "");
      const comms = servers.agents?.env?.SAGAX_COMMS_TOKEN as string;
      const called = await internal("/api/internal/browser/mcp", bearer!, { method: "tools/call", params: { name: "request_purchase", arguments: { credential: cardHandle, amount, currency: "USD" } } });
      const content = called.body?.result?.content;
      const text = Array.isArray(content) ? String(content.find((part: any) => typeof part?.text === "string")?.text ?? "") : `HTTP ${called.status} ${JSON.stringify(called.body)}`;
      const waiting = (await pending()).length;
      const launch = { permissionMode: read.argv?.[read.argv.indexOf("--permission-mode") + 1], prompt: read.argv?.includes("--permission-prompt-tool") ? read.argv[read.argv.indexOf("--permission-prompt-tool") + 1] : null, restricted: read.argv?.includes("--restricted") };
      for (const row of await pending()) await api("POST", `/api/me/credentials/purchases/${row.id}/answer`, a, { decision: "deny" });
      // end the turn
      const deadline = Date.now() + 45_000;
      for (;;) {
        writeFileSync(release, "");
        await new Promise((r) => setTimeout(r, 700));
        if ((await internal("/api/internal/ask-bot", comms, {})).status === 401) break;
        if (Date.now() > deadline) throw new Error("the held turn never ended");
      }
      rmSync(release, { force: true });
      return { text: norm(text), waiting, launch };
    };
    const ranRows = () => (existsSync(ran) ? readFileSync(ran, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { tool: string; asked: boolean }) : []);
    const runs = async (botId: string) => (((await api("GET", "/api/routines", a)).body.runs ?? []) as Array<{ id: string; botId: string; threadId?: string; status: string; createdAt: number }>).filter((run) => run.botId === botId).sort((x, y) => y.createdAt - x.createdAt);
    const cardsOf = async (threadId: string) => (((await api("GET", `/api/threads/${threadId}/messages?limit=200`, a)).body.messages ?? []) as any[]).filter((m) => m.card?.requestType === "permission" && typeof m.card.requestId === "string").map((m) => m.card);
    /** The engine asks before it calls the purchase tool, in an owner's routine turn. */
    const askInTurn = async (settle: "ends" | "card") => {
      rmSync(ran, { force: true });
      const before = (await runs(asks.id)).length;
      await deliver(asks.id, "purchase-asks+orders@mail.example.test");
      const run = await waitFor(async () => { const all = await runs(asks.id); return all.length > before && all[0]!.threadId ? all[0]! : null; }, "no asking run");
      if (settle === "card") {
        const waitingCard = await waitFor(async () => (await cardsOf(run.threadId!)).find((one) => !one.answered) ?? null, "no card");
        return { run, card: waitingCard, ran: ranRows() };
      }
      await waitFor(async () => { const now = (await runs(asks.id)).find((one) => one.id === run.id); return now && !["running", "queued", "waiting"].includes(now.status) ? now : null; }, "the asking run never ended");
      return { run, card: (await cardsOf(run.threadId!)).find((one) => !one.answered) ?? null, ran: ranRows() };
    };

    const decisions = async (botId: string) => (((await api("GET", "/api/decisions", a)).body.decisions ?? []) as any[]).filter((row) => row.botId === botId).map((row) => String(row.source));

    // 1. The organization refuses purchases: the call is refused, nobody is asked, the tool is never reached.
    const refuse = await admin("POST", "org-approvals/rules", { when: `utiliser l'outil ${PURCHASE}`, behavior: "deny" });
    expect(refuse.status, JSON.stringify(refuse.body)).toBe(201);
    const refused = await askInTurn("ends");
    expect(refused.ran, "the purchase tool never ran").toEqual([]);
    expect(refused.card, "no card: a Refuse rule is not a question").toBeNull();
    await expect.poll(async () => (await decisions(asks.id)).includes("custom-rule-deny"), { timeout: 10_000 }).toBe(true);
    expect(await decisions(asks.id)).not.toContain("owner-bypass");
    expect(await pending(), "nothing was asked of the vault").toEqual([]);
    expect((await admin("POST", `org-approvals/rules/${refuse.body.rule.id}/remove`, {})).status).toBe(200);

    // 2. The organization asks first: a card waits for the person, Full access or not, and nothing runs meanwhile.
    const askFirst = await admin("POST", "org-approvals/rules", { when: `utiliser l'outil ${PURCHASE}`, behavior: "ask" });
    expect(askFirst.status, JSON.stringify(askFirst.body)).toBe(201);
    const asked = await askInTurn("card");
    expect(asked.card.tool).toBe(PURCHASE);
    expect(asked.ran, "nothing ran before the person answered").toEqual([]);
    await expect.poll(async () => (await decisions(asks.id)).includes("custom-rule-ask"), { timeout: 10_000 }).toBe(true);
    expect(await decisions(asks.id)).not.toContain("owner-bypass");
    // the person allows it once: only then does the engine call the tool
    const answered = await api("POST", `/api/threads/${asked.run.threadId}/respond`, a, { requestId: asked.card.requestId, behavior: "allow" });
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect(await waitFor(() => (ranRows().length ? ranRows() : null), "the allowed call never ran", 20_000)).toEqual([expect.objectContaining({ tool: PURCHASE, asked: true })]);

    // 3. What the tool does once the call was allowed, in an owner's routine turn the same rule covers:
    // the turn is launched confined and asking (never the level that runs unasked), it is not refused
    // as a confined turn is, and the purchase is approved under the bot's Full access with no second card.
    const bought = await buyInHeldTurn("6");
    expect(bought.launch).toMatchObject({ restricted: true, permissionMode: "default", prompt: "stdio" });
    expect(bought.text).not.toContain(BOTMAIL_CONFINED_SECRET_REFUSED);
    expect(bought.text).toContain("allowed the payment of 6.00 USD");
    expect(bought.waiting).toBe(0);
  } finally {
    await org?.close();
    await removeTempDir(scratch);
  }
}, 300_000);
