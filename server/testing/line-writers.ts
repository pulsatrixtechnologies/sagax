// Ada's Primary Bot and the bots beside it, on an organization server or on her own computer, for the tests of whose words
// a line is: every turn waits, and its tools are called here as their proxy sends them. Invented numbers and people.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

import { removeTempDir } from "./cleanup.ts";
import { startOrgServer, type ApiAnswer } from "./org-server-harness.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("./fake-claude-cli.ts", import.meta.url));
const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;
const WORK = [{ when: "Tidy the reports", command: "rm -rf reports" }];
const WAIT = { timeout: 90_000 };
export type Start = () => Promise<Pick<ApiAnswer, "status" | "body">>;
export interface Bot { id: string; threadId: string; name: string }

export async function lineWriters(kind: "organization" | "personal") {
  const dir = mkdtempSync(join(tmpdir(), "sagax-line-writers-"));
  const at = (name: string) => join(dir, name);
  const engine = (environment: Record<string, string>) => ({ driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true }, environment: { FAKE_CLAUDE_VERSION: "2.1.290", ...environment } });
  const org = kind === "organization";
  const s = await startOrgServer({
    user: ADA as never, ...(org ? { directory: [ADA] as never } : { personal: true as const }),
    env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme", SAGAX_TEST_SEAMS: "1" },
    instances: {
      claude: engine({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_DUMP: at("main.json"), FAKE_CLAUDE_RELEASE: at("release") }), relay: engine({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_DUMP: at("relay.json") }),
      worker: engine({ FAKE_CLAUDE_TOOL_RAN: at("ran.jsonl"), FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify(WORK.map(({ when, command }) => ({ tool_name: "mcp__sagax-environment__run_command", input: { command }, when }))) }),
    },
  });
  const close = async () => { await s.close(); await removeTempDir(dir); };
  try {
    const ada = org ? await s.signIn(ADA as never) : undefined;
    const api = (method: string, path: string, body?: unknown) => s.api(method, path, ada, body);
    const ok = async (method: string, path: string, body?: unknown) => {
      const answer = await api(method, path, body);
      expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)} ${s.log().slice(-1200)}`).toBeLessThan(300);
      return answer.body;
    };
    if (org) await expect.poll(async () => ((await api("GET", "/api/org/directory")).body.people ?? []).length, { timeout: 30_000 }).toBe(1);
    const make = async (name: string, instanceId: string): Promise<Bot> => {
      const { bot } = await ok("POST", "/api/bots", { name });
      await ok("PATCH", `/api/bots/${bot.id}`, { modelSelection: { instanceId, model: "fake-model" }, approvalMode: "ask" });
      return { id: bot.id, threadId: bot.threadId, name };
    };
    const main = await make("Nimbus", "claude");
    const rhea = await make("Rhea", "relay");
    const quill = await make("Quill", "worker");
    const ledger = await make("Ledger", "worker");
    await ok("POST", `/api/bots/${main.id}/primary`, {});
    await ok("PATCH", `/api/bots/${main.id}`, { approvalMode: "ask" });

    const bots = async () => (await ok("GET", "/api/bots")).bots as any[];
    const rows = async (threadId: string) => (await ok("GET", `/api/threads/${threadId}/messages`)).messages as any[];
    const isCard = (row: any) => row.kind === "options" && row.card?.requestId;
    const open = async (threadId: string) => (await rows(threadId)).filter((row) => isCard(row) && !row.card.answered && !row.card.dismissed && !row.card.expired);
    const level = async (one: Bot) => (await bots()).find((bot) => bot.id === one.id).approvalMode ?? "ask";
    const ran = () => (existsSync(at("ran.jsonl")) ? readFileSync(at("ran.jsonl"), "utf8").trim().split("\n").length : 0);
    /** Every card she was ever shown, in every conversation of her bots. */
    const cards = async () => {
      const threads = (await bots()).flatMap((bot) => (bot.tasks as any[]).map((task) => task.threadId as string));
      return (await Promise.all([...new Set(threads)].map(async (threadId) => ((await api("GET", `/api/threads/${threadId}/messages`)).body.messages ?? []).filter(isCard).length))).reduce((sum, count) => sum + count, 0);
    };
    /** Her answer to a card in the chat, which shows it whole and says so. */
    const answer = (threadId: string, card: any, body: Record<string, unknown>): Start => () => api("POST", `/api/threads/${threadId}/respond`, { requestId: card.requestId, ...(body.behavior === "allow" && card.wholeText !== undefined ? { shown: card.wholeText } : {}), ...body });
    const conversation = async (one: Bot) => (await ok("POST", `/api/bots/${one.id}/tasks`, { confidential: false })).task.threadId as string;
    const say = (one: Bot, text: string, extra: Record<string, unknown> = {}): Start => () => api("POST", `/api/bots/${one.id}/messages`, { text, threadId: one.threadId, ...extra });
    /** A text on her line, as the organization's phone service signs it; on her own computer, as its phone area sends it. */
    const text = (words: string): Start => async () => {
      if (!org) return api("POST", `/api/bots/${main.id}/messages`, { text: words, threadId: main.threadId, unproven: "sms", unprovenBy: "a".repeat(32) });
      const raw = JSON.stringify({
        contract: "perspicax-voice/1", event: "sms", eventId: `sms:SM${randomUUID().replaceAll("-", "")}`, receivedAt: new Date().toISOString(), sender: "owner_mobile", identifiedBy: "caller_id",
        line: { id: "line_1", number: "+15145550199" }, from: "+15145550101", authenticated: true, person: { id: ADA.sub, name: "Ada" },
        content: { trust: "caller", text: words }, botId: main.id, directives: { thirdPartyCall: "card", clientPhoneSource: "provided" },
      });
      const bearer = s.idp.consoleAssertion({ sub: ADA.sub, aud: s.base, claims: (claims) => ({ ...claims, act: { sub: "perspicax-voice" }, body_sha256: createHash("sha256").update(raw).digest("hex") }) });
      const response = await fetch(`${s.base}/api/org/telephony/inbound`, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: raw });
      return { status: response.status, body: await response.json().catch(() => null) };
    };
    /** What her AI client sends, by its own route. */
    const client = (path: string, body: Record<string, unknown>): Start => async () => {
      const bearer = s.idp.consoleAssertion({ sub: ADA.sub, aud: s.base, role: "admin", teams: [], claims: (claims) => ({ ...claims, act: { sub: "perspicax-mcp" } }) });
      const response = await fetch(`${s.base}/api/org/member/${path}`, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => null) };
    };
    /** The turn that `start` gives that bot, and its own tools. */
    const turn = async (what: string, start: Start, one: Bot = main) => {
      const file = at(one === rhea ? "relay.json" : "main.json");
      rmSync(file, { force: true });
      const sent = await start();
      expect(sent.status, `${what}: ${JSON.stringify(sent.body)} ${s.log().slice(-800)}`).toBeLessThan(300);
      let env: any;
      await expect.poll(() => { try { env = JSON.parse(readFileSync(file, "utf8")).mcpConfig.mcpServers.agents.env; return Boolean(env.SAGAX_COMMS_TOKEN); } catch { return false; } }, { ...WAIT, message: `no turn: ${what}: ${s.log().slice(-1500)}` }).toBe(true);
      const threadId = env.SAGAX_THREAD_ID as string;
      const idle = () => expect.poll(async () => ((await bots()).find((bot) => bot.id === one.id).tasks as any[]).find((task) => task.threadId === threadId)?.busy ?? false, WAIT).toBe(false);
      const tool = async (name: string, path: string, body: Record<string, unknown>) => {
        const response = await fetch(`${s.base}/api/internal/${path}`, { method: "POST", headers: { authorization: `Bearer ${env.SAGAX_COMMS_TOKEN}`, "content-type": "application/json", origin: s.base, "x-sagax-agent-tool": name, "x-sagax-agent-tool-call": randomUUID() }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json().catch(() => null) as any };
      };
      return {
        threadId, tool, own: { fromBotId: one.id, fromThreadId: threadId, depth: 0 },
        act: (body: Record<string, unknown>) => tool("act", "act", body),
        settings: (body: Record<string, unknown>) => tool("sagax_settings", "settings", { action: "set", ...body }),
        approvals: (body: Record<string, unknown>) => tool("sagax_approvals", "approvals", body),
        /** She stops it: the cards it waits on go too. */
        over: async () => { await api("POST", `/api/bots/${one.id}/interrupt`, { threadId }); await idle(); },
        /** It ends by itself, with nothing else of the Primary Bot at work; its cards wait on. */
        ends: async (words = "Done.") => {
          writeFileSync(at("release.new"), `say:${words}`);
          renameSync(at("release.new"), at("release"));
          await expect.poll(() => existsSync(at("release")), WAIT).toBe(false);
          await idle();
        },
      };
    };
    /** Quill works in the app and its command waits on a card. */
    const quillWaits = async () => {
      expect((await say(quill, "Tidy the reports.", { typed: true })()).status).toBeLessThan(300);
      await expect.poll(async () => (await open(quill.threadId)).length, { ...WAIT, message: s.log().slice(-1500) }).toBe(1);
      // longer than a card just raised is one she may not have seen
      await new Promise((resolve) => setTimeout(resolve, 3_500));
      return (await open(quill.threadId))[0].card;
    };
    return { s, api, ok, close, main, rhea, quill, ledger, rows, open, level, ran, cards, answer, conversation, say, text, client, turn, quillWaits };
  } catch (error) {
    await close();
    throw error;
  }
}
