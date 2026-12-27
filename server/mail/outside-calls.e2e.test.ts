// A phone call asked for in an email's run on a bot at Full access, on a real organization server with its phone features on
// and a phone service of the test [D-20261226-003]: one card whichever tool asks, this app's own or the connector's, before
// anything is dialed, and her answer holds for both. The gate is `callAnswer` in server/request-pipeline/unproven-action.ts,
// asked where every call is placed (business/server/outbound/outbound-calls.ts). Invented people and numbers.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";

const [FAKE_ACP, FAKE_CODEX] = ["fake-acp-cli.ts", "fake-codex-login-cli.ts"].map((name) => fileURLToPath(new URL(`../testing/${name}`, import.meta.url)));
const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));
const KEY = "outside-calls-test-key-0123456789abcdef";
const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;
const [CLINIC, SHOP, GARAGE, BAKERY, DEPOT] = ["+15145550142", "+15145550143", "+15145550144", "+15145550145", "+15145550146"];

interface Mount { command: string; args: string[]; env: Record<string, string> }
/** One tool call through a server as the engine mounted it: its own process, its own turn's token. */
async function mounted(mount: Mount, params: { name: string; arguments: Record<string, unknown> }): Promise<any> {
  const child = spawn(mount.command, mount.args, { env: { PATH: process.env.PATH ?? "", ...mount.env }, stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout });
  const answers = new Map<number, (frame: any) => void>();
  lines.on("line", (line) => { try { const frame = JSON.parse(line); answers.get(frame.id)?.(frame); } catch { /* not a frame */ } });
  const send = (frame: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
  const asks = (id: number, method: string, given: unknown) => new Promise<any>((resolve) => { answers.set(id, resolve); send({ id, method, params: given }); });
  try {
    await asks(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    send({ method: "notifications/initialized" });
    return await asks(2, "tools/call", params);
  } finally {
    child.kill();
  }
}

/** The organization's server, its phone on, and every call its phone service was really asked to dial. */
async function phoneServer(instances: Record<string, unknown>) {
  const s = await startOrgServer({
    user: ADA as never, directory: [ADA] as never, env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme", SAGAX_TEST_SEAMS: "1", SAGAX_TEST_INTERNAL_CAPABILITY_KEY: KEY }, instances, startMs: 120_000,
  });
  const dialed: string[] = [];
  s.idp.mcpTools = [{ name: "voice_call", description: "Place a call", inputSchema: { type: "object" } }];
  s.idp.mcpAnswer = (tool, args) => {
    if (tool !== "voice_call") return undefined;
    if (args.dry_run === true) return { dry_run: true };
    dialed.push(String(args.to));
    return { placed: true, sid: `CA${String(dialed.length).padStart(32, "0")}` };
  };
  const ada = await s.signIn(ADA as never);
  const settings = await s.api("PUT", "/api/org/phone-calls", ada, { enabled: true, callbackNumber: "+14385550199" });
  expect(settings.status, JSON.stringify(settings.body)).toBe(200);
  const makes = async (name: string, instanceId: string) => {
    const bot = (await s.api("POST", "/api/bots", ada, { name })).body.bot.id as string;
    expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { modelSelection: { instanceId, model: "fake-model" } })).status).toBe(200);
    expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { approvalMode: "full", confirmFullAccess: true })).status).toBe(200);
    return bot;
  };
  const mailTo = async (bot: string, more = {}) => {
    const made = await s.api("POST", "/api/webhooks", ada, { name: "Mail", prompt: "Read the mail.", botId: bot, enabled: true, sameConversation: false, source: { type: "botmail", events: [], filters: { subject: ["invoice"] }, ...more } });
    expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
    return () => s.api("POST", `/api/webhooks/${made.body.webhook.id}/test`, ada, {});
  };
  const rows = async (threadId: string) => (await s.api("GET", `/api/threads/${threadId}/messages?limit=200`, ada)).body.messages as any[];
  const threads = async (bot: string) => (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).tasks.map((task: any) => task.threadId) as string[];
  /** Everything that waits for her there: a card to answer, or a call's own card. */
  const waits = async (threadId: string) => (await rows(threadId)).filter((row) => (row.kind === "options" && row.card?.requestId && !row.card.answered && !row.card.dismissed && !row.card.expired) || row.outbound?.status === "pending");
  const waitsOf = async (bot: string) => (await Promise.all((await threads(bot)).map(async (threadId) => (await waits(threadId)).filter((row) => !row.card?.approvalOrigin).map((row) => ({ ...row, threadId }))))).flat();
  const answers = async (threadId: string, row: any, answer: Record<string, unknown>) => {
    const settled = await s.api("POST", `/api/threads/${threadId}/respond`, ada, { requestId: row.card.requestId, shown: row.card.wholeText, ...answer });
    expect(settled.status, JSON.stringify(settled.body)).toBeLessThan(300);
  };
  /** She accepted the rules of phone calls, on the card a first call shows her. */
  const accepts = async () => {
    const { id: botId, threadId } = (await s.api("POST", "/api/bots", ada, { name: "First" })).body.bot;
    await expect.poll(async () => ((await s.api("GET", "/api/org/directory", ada)).body.people ?? []).length, { timeout: 30_000 }).toBe(1);
    const speakerPrincipalId = (await s.api("GET", "/api/org/directory", ada)).body.people[0].principalId;
    const { token } = (await s.api("POST", "/api/testing/internal-capability", undefined, { botId, threadId, speakerPrincipalId }, { "x-sagax-test-capability": KEY })).body;
    await s.api("POST", "/api/internal/phone-call", undefined, { to: DEPOT, objective: "Say hello." }, { authorization: `Bearer ${token}` });
    const [rules] = await waits(threadId);
    expect(rules.card.phoneCallConsent, "the rules of phone calls, once").toBeTruthy();
    await answers(threadId, rules, { behavior: "allow" });
  };
  return { ...s, ada, dialed, makes, mailTo, rows, threads, waits, waitsOf, answers, accepts };
}

describe.skipIf(process.platform === "win32")("a call asked for in an email's run at Full access", () => {
  const placed = (call: { placed: boolean; said: string }) => expect(call.placed, call.said).toBe(true);
  it("asks on one card, by this app's tool or the connector's: no, once, always this request, always this tool", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-outside-calls-"));
    const [dumpFile, release] = [join(dir, "dump.json"), join(dir, "release")];
    const s = await phoneServer({ claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true },
      environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_VERSION: "2.1.290" } } });
    try {
      const bot = await s.makes("Nimbus", "claude");
      const turn = async (what: string, start: () => Promise<{ status: number; body: any }>) => {
        rmSync(dumpFile, { force: true });
        const sent = await start();
        expect(sent.status, `${what}: ${JSON.stringify(sent.body)}`).toBeLessThan(300);
        let dump: any;
        await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 60_000, message: `no turn for ${what}: ${s.log().slice(-1500)}` }).toBe(true);
        const servers = dump.mcpConfig.mcpServers;
        const threadId = servers.agents.env.SAGAX_THREAD_ID as string;
        const connector = Object.entries<any>(servers).find(([name]) => name.startsWith("perspicax"))![1] as Mount;
        const post = async (path: string, token: string, body: unknown) => {
          for (;;) {
            const response = await fetch(`${s.base}/api/internal/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: s.base }, body: JSON.stringify(body) });
            const answer = { status: response.status, body: await response.json().catch(() => null) as any };
            if (answer.status !== 425) return answer;
          }
        };
        /** The same call, as each tool asks for it: true, it was placed. */
        const tool = async (args: Record<string, unknown>) => {
          const answer = await post("phone-call", servers.agents.env.SAGAX_COMMS_TOKEN, args);
          return { placed: /call placed/.test(answer.body?.text ?? ""), said: JSON.stringify(answer) };
        };
        const viaConnector = async ({ objective, ...args }: Record<string, unknown>) => {
          const answer = await mounted(connector, { name: "voice_call", arguments: { ...args, purpose: objective } });
          return { placed: /call placed/.test(answer.result?.content?.[0]?.text ?? ""), said: JSON.stringify(answer) };
        };
        return { threadId, tool, connector: viaConnector };
      };
      const lets = async () => {
        writeFileSync(`${release}.new`, "say:Done.");
        renameSync(`${release}.new`, release);
        await expect.poll(() => existsSync(release), { timeout: 60_000 }).toBe(false);
      };
      const one = async (threadId: string, answer: Record<string, unknown>) => {
        await expect.poll(async () => (await s.waits(threadId)).length, { timeout: 30_000, message: `no card: ${s.log().slice(-1500)}` }).toBe(1);
        const [row] = await s.waits(threadId);
        expect(row.card?.tool, JSON.stringify(row)).toBe("place_phone_call");
        await s.answers(threadId, row, answer);
        return row;
      };
      const says = (to: string, objective = "Say it is filed.") => ({ to, objective, instructions: "Be brief." });

      await s.accepts();
      // her own words: at once, by either tool
      const chat = (await s.api("GET", "/api/bots", s.ada)).body.bots.find((each: any) => each.id === bot).threadId as string;
      const own = await turn("her own words", () => s.api("POST", `/api/bots/${bot}/messages`, s.ada, { threadId: chat, text: "Call them.", typed: true }));
      placed(await own.tool(says(DEPOT)));
      placed(await own.connector(says(DEPOT, "Say it again.")));
      expect(await s.waits(own.threadId), "no card in her own turn").toEqual([]);
      expect(s.dialed.splice(0)).toEqual([DEPOT, DEPOT]);
      await lets();

      const mail = await s.mailTo(bot);
      const paths = ["tool", "connector"] as const;
      for (const [at, path] of paths.entries()) {
        const other = paths[1 - at];
        const run = await turn(`an email, by the ${path}`, mail);
        // no: nothing is dialed, and the same call by the other tool is that same no
        const refused = run[path](says(CLINIC));
        const card = await one(run.threadId, { behavior: "deny" });
        expect.soft(card, "her card").toMatchObject({ confinedTurn: true, card: { heldCode: "approval.held.confined", subtitle: `${CLINIC}: Say it is filed.`, ownerRule: { from: "unproven" }, ownerRuleTool: {} } });
        expect(await refused).toMatchObject({ placed: false, said: expect.stringContaining("The person said no") });
        expect(await run[other](says(CLINIC)), "by the other tool").toMatchObject({ placed: false, said: expect.stringContaining("The person said no") });
        expect(await s.waits(run.threadId)).toEqual([]);
        expect(s.dialed, "nothing was dialed").toEqual([]);
        // once: that call, once; asked by both tools at once, still one card
        const first = run.connector(says(SHOP));
        await expect.poll(async () => (await s.waits(run.threadId)).length, { timeout: 30_000 }).toBe(1);
        const second = run.tool(says(SHOP));
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        await one(run.threadId, { behavior: "allow" });
        expect([await first, await second].filter((call) => call.placed), "one yes is one call").toHaveLength(1);
        expect(s.dialed.splice(0)).toEqual([SHOP]);
        const again = run[path](says(SHOP));
        await one(run.threadId, { behavior: "deny" });
        expect(await again, "asked again the next time").toMatchObject({ placed: false });
        // always this request, given on one tool: it holds for the other, in the next email's run too
        const number = [GARAGE, BAKERY][at];
        const always = run[path](says(number));
        await one(run.threadId, { behavior: "allow", rule: "allow" });
        expect(await always).toMatchObject({ placed: true });
        await lets();
        const next = await turn("the next email", mail);
        expect(await next[other](says(number)), "the same request").toMatchObject({ placed: true });
        expect(await s.waits(next.threadId)).toEqual([]);
        const differs = next[path](says(number, "Say something else."));
        await one(next.threadId, { behavior: "deny" });
        expect(await differs, "and no other").toMatchObject({ placed: false });
        expect(s.dialed.splice(0)).toEqual([number, number]);
        await lets();
      }
      // always this tool, by email: any call, by either
      const run = await turn("an email", mail);
      const any = run.connector(says(DEPOT, "Say one thing."));
      await one(run.threadId, { behavior: "allow", rule: "allow", ruleScope: "tool" });
      expect(await any).toMatchObject({ placed: true });
      placed(await run.tool(says(DEPOT, "Say another.")));
      placed(await run.connector(says(DEPOT, "Say a third.")));
      expect(await s.waits(run.threadId)).toEqual([]);
      await lets();
    } finally {
      await s.close();
      await removeTempDir(dir);
    }
  }, 400_000);

  it("draws that one card on Claude Code when the engine asks about the connector's tool, and on Codex; an engine that can run no such turn is refused as before", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-outside-calls-engines-"));
    const ran = join(dir, "ran.jsonl");
    const call = { to: CLINIC, purpose: "Say it is filed." };
    const claude = (environment: Record<string, string>) => ({ driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true }, environment: { FAKE_CLAUDE_VERSION: "2.1.290", FAKE_CLAUDE_TOOL_CALLS: "[]", ...environment } });
    const s = await phoneServer({
      asks: claude({ FAKE_CLAUDE_TOOL_RAN: ran, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: "mcp__perspicax__voice_call", input: call, when: "Read the mail." }]) }),
      claude: claude({ FAKE_CLAUDE_MCP_CALLS: JSON.stringify([{ server: "perspicax", tool: "voice_call", arguments: call, when: "Read the mail." }]) }),
      codex: { driver: "codex", config: { cli: FAKE_CODEX }, environment: { SAGAX_DEVICE_AUTH_FIXTURE: "1", FAKE_CODEX_MCP_CALLS: JSON.stringify([
        { server: "perspicax", tool: "voice_call", arguments: call, when: "Read the mail." }, { server: "agents", tool: "place_phone_call", arguments: { to: CLINIC, objective: call.purpose }, when: "Read the mail." }]) } },
      cannot: { driver: "customAcp", config: { cli: FAKE_ACP } },
    });
    try {
      await s.accepts();
      const completed = (bot: string) => expect.poll(async () => { const runs = (await s.api("GET", "/api/routines", s.ada)).body.runs.filter((run: any) => run.botId === bot); return runs.length > 0 && runs.every((run: any) => run.status === "completed"); }, { timeout: 60_000 }).toBe(true);
      // Claude Code's own ask of that tool goes on with no card: the call asks where it is placed, below
      const asks = await s.makes("Asks", "asks");
      expect((await (await s.mailTo(asks))()).status).toBeLessThan(300);
      await completed(asks);
      expect(JSON.parse(readFileSync(ran, "utf8").trim()), "it asked, and was told to go on").toMatchObject({ asked: true });
      expect((await Promise.all((await s.threads(asks)).map(s.rows))).flat().filter((row) => row.card?.requestId)).toEqual([]);
      // her own Codex subscription
      const { flowId } = (await s.api("POST", "/api/me/engines/codex/login/start", s.ada, {})).body.auth;
      writeFileSync(join(s.home, ".omb-fake-codex-login-approved"), "yes");
      await expect.poll(async () => (await s.api("GET", `/api/me/engines/codex/login/status?flowId=${encodeURIComponent(flowId)}`, s.ada)).body.auth?.phase, { timeout: 60_000 }).toBe("succeeded");
      for (const engine of ["claude", "codex"]) {
        const bot = await s.makes(engine, engine);
        const mail = await s.mailTo(bot);
        const one = async (answer: Record<string, unknown>) => {
          expect((await mail()).status).toBeLessThan(300);
          await expect.poll(async () => (await s.waitsOf(bot)).map((row) => row.card?.tool), { timeout: 60_000, message: `no card on ${engine}: ${s.log().slice(-1500)}` }).toEqual(["place_phone_call"]);
          const [row] = await s.waitsOf(bot);
          expect(s.dialed, "nothing before her answer").toEqual([]);
          await s.answers(row.threadId, row, answer);
          await completed(bot);
          expect(await s.waitsOf(bot), "one card, whatever else asked for that call").toEqual([]);
        };
        await one({ behavior: "deny" });
        expect(s.dialed, engine).toEqual([]);
        await one({ behavior: "allow", rule: "allow" });
        // Codex asks again by the other tool: her no answered both, and her always does
        expect(s.dialed.splice(0), engine).toEqual(engine === "codex" ? [CLINIC, CLINIC] : [CLINIC]);
      }
      const cannot = await s.makes("Cannot", "cannot");
      expect((await (await s.mailTo(cannot))()).status).toBeLessThan(300);
      await expect.poll(async () => JSON.stringify((await s.api("GET", "/api/routines", s.ada)).body.runs.filter((run: any) => run.botId === cannot)), { timeout: 60_000 }).toMatch(/without a shell/);
      expect(s.dialed).toEqual([]);
    } finally {
      await s.close();
      await removeTempDir(dir);
    }
  }, 400_000);

  it("asks the same way in a run that an Outlook email or a GitHub event started, and an always there is that kind's alone [D-20261226-006]", async () => {
    const call = { to: CLINIC, purpose: "Say it is filed." };
    const s = await phoneServer({ claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true }, environment: {
      FAKE_CLAUDE_VERSION: "2.1.290", FAKE_CLAUDE_TOOL_CALLS: "[]", FAKE_CLAUDE_MCP_CALLS: JSON.stringify([{ server: "perspicax", tool: "voice_call", arguments: call, when: "Read the mail." }]) } } });
    try {
      await s.accepts();
      const bot = await s.makes("Nimbus", "claude");
      const runs = async (type: string, answer?: Record<string, unknown>) => {
        expect((await (await s.mailTo(bot, { type, filters: {} }))()).status, type).toBeLessThan(300);
        if (answer) {
          await expect.poll(async () => (await s.waitsOf(bot)).map((row) => row.card?.tool), { timeout: 60_000, message: `no card for ${type}: ${s.log().slice(-1500)}` }).toEqual(["place_phone_call"]);
          const [row] = await s.waitsOf(bot);
          await s.answers(row.threadId, row, answer);
          expect(row.card.ownerRule, type).toMatchObject({ from: "unproven", scope: { source: type === "botmail" ? "email" : `event:${type}` } });
          expect(Boolean(row.card.ownerRuleTool), `${type}: the whole tool is an email's choice`).toBe(type === "botmail");
        }
        await expect.poll(async () => (await s.api("GET", "/api/routines", s.ada)).body.runs.filter((run: any) => run.botId === bot).every((run: any) => run.status === "completed"), { timeout: 60_000 }).toBe(true);
        expect(await s.waitsOf(bot), type).toEqual([]);
        return s.dialed.splice(0).length;
      };
      // always this tool by email: an email's runs, and no event's
      expect(await runs("botmail", { behavior: "allow", rule: "allow", ruleScope: "tool" })).toBe(1);
      expect(await runs("botmail")).toBe(1);
      expect(await runs("email", { behavior: "deny" }), "Outlook").toBe(0);
      expect(await runs("email", { behavior: "allow", rule: "allow" })).toBe(1);
      expect(await runs("email")).toBe(1);
      expect(await runs("github", { behavior: "deny" })).toBe(0);
    } finally {
      await s.close();
    }
  }, 400_000);
});
