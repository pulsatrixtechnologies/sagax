// The Always allow of a request that came by email, and a rule kept in the app when the request comes from outside, on a
// person's own server and on an organization's, by email and by text (M-20261224-016). A request here is a tool of a server
// the engine calls; `ran` is what was really run.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { closeMailServers, homes, mailServer } from "../testing/confined-mail-server.ts";
import { adasLine } from "../testing/org-phone-line.ts";

afterEach(closeMailServers);

const WRITE = "mcp__parcels__write_file", DELETE = "mcp__parcels__delete_file";
const note = (path: string, content: string) => ({ path, content });
const asks = (when: string, ...calls: Array<[tool: string, input: Record<string, unknown>]>) => calls.map(([tool_name, input]) => ({ tool_name, input, when }));
/** What each message, by email, by text or in the app, has the engine ask for. */
const PLAYED = [
  ...asks("Order one.", [WRITE, note("a", "1")]),
  ...asks("Order two.", [WRITE, note("a", "1")], [WRITE, note("a", "2")], [WRITE, note("b", "1")]),
  ...asks("Order three.", [WRITE, note("c", "3")], [DELETE, { path: "a" }]),
  ...asks("Order four.", [WRITE, note("d", "4")]),
];
const engine = (ran: string) => ({ FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_TOOL_CALLS: "[]", FAKE_CLAUDE_TOOL_RAN: ran, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify(PLAYED) });

interface Place {
  api(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }>;
  restarts(): Promise<void>;
  bot: string;
  makes(name: string): Promise<string>;
  ran(): string[];
  /** One message to a bot, answered until nothing waits: what each card offered. */
  sends(from: "mail" | "text" | "app", words: string, answers: Array<Record<string, unknown>>, bot?: string): Promise<any[]>;
}

function place(api: Place["api"], restarts: () => Promise<void>, bot: string, makes: Place["makes"], ranFile: string, starts: (from: "mail" | "text" | "app", words: string, bot: string) => Promise<void>): Place {
  const ran = () => (existsSync(ranFile) ? readFileSync(ranFile, "utf8").trim().split("\n").filter(Boolean).map((line) => { const { tool, input } = JSON.parse(line); return `${tool.split("__").at(-1)} ${Object.values(input).join(" ")}`; }) : []);
  const own = async (id: string) => (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === id);
  const cards = async (id: string) => (await Promise.all((await own(id)).tasks.map(async (task: any) => ((await api("GET", `/api/threads/${task.threadId}/messages?limit=200`)).body.messages ?? []).map((row: any) => ({ ...row, threadId: task.threadId }))))).flat()
    .filter((row: any) => row.kind === "options" && row.card.requestId && !row.card.approvalOrigin);
  const known = new Set<string>();
  /** Nothing runs any more, for good: the server may go on once with a turn. */
  const rests = async (id: string) => {
    let still = 0;
    await expect.poll(async () => {
      const waits = (await cards(id)).some((row) => !known.has(row.card.requestId));
      const busy = (await own(id)).tasks.some((task: any) => task.busy);
      return waits ? 100 : (still = busy ? 0 : still + 1);
    }, { timeout: 90_000, interval: 150 }).toBeGreaterThan(12);
  };
  return {
    api, restarts, bot, makes, ran,
    async sends(from, words, answers, id = bot) {
      for (const row of await cards(id)) known.add(row.card.requestId);
      await starts(from, words, id);
      const seen: any[] = [];
      for (;;) {
        await rests(id);
        const next = (await cards(id)).find((row) => !known.has(row.card.requestId));
        if (!next) break;
        known.add(next.card.requestId);
        seen.push(next.card);
        const answer = answers[seen.length - 1] ?? { behavior: "deny" };
        const said = await api("POST", `/api/threads/${next.threadId}/respond`, { requestId: next.card.requestId, ...answer });
        expect(said.status, JSON.stringify([words, said.body])).toBeLessThan(300);
      }
      expect(seen.map((card) => JSON.parse(card.toolInput)), `${from}: ${words}`).toHaveLength(answers.length);
      return seen;
    },
  };
}

const mails = (api: Place["api"]) => async (id: string, words: string) => {
  const made = await api("POST", "/api/webhooks", { name: "Mail", prompt: words, botId: id, enabled: true, sameConversation: true, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
  expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
  expect((await api("POST", `/api/webhooks/${made.body.webhook.id}/test`, {})).status).toBeLessThan(300);
};

async function personal(): Promise<Place> {
  const dir = mkdtempSync(join(tmpdir(), "sagax-always-"));
  homes.push(dir);
  const ran = join(dir, "ran.jsonl");
  const s = await mailServer(engine(ran));
  return place(s.api, s.restarts, s.bot, (name) => s.makes(name), ran, async (_from, words, bot) => {
    if (_from === "mail") return s.mailTo(bot, words);
    expect((await s.api("POST", `/api/bots/${bot}/messages`, { threadId: await s.main(bot), text: words, typed: true })).status).toBeLessThan(300);
  });
}

async function organization(): Promise<Place & { close(): Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), "sagax-always-org-"));
  const ran = join(dir, "ran.jsonl");
  const { s, ada, bot, phone } = await adasLine(engine(ran));
  const api: Place["api"] = (method, path, body) => s.api(method, path, ada, body);
  const level = async (id: string) => { expect((await api("PATCH", `/api/bots/${id}`, { approvalMode: "ask" })).status).toBe(200); };
  await level(bot);
  const makes = async (name: string) => {
    const id = (await api("POST", "/api/bots", { name })).body.bot.id as string;
    expect((await api("PATCH", `/api/bots/${id}`, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
    await level(id);
    return id;
  };
  const made = place(api, () => s.restart("SIGTERM"), bot, makes, ran, async (from, words, id) => {
    if (from === "mail") return mails(api)(id, words);
    if (from === "text") return void expect((await phone("sms", words, { sender: "owner_mobile", identifiedBy: "caller_id" })).body).toMatchObject({ conversation: true });
    expect((await api("POST", `/api/bots/${id}/messages`, { text: words, typed: true })).status).toBeLessThan(300);
  });
  return { ...made, close: async () => { await s.close(); await removeTempDir(dir); } };
}

const YES = { behavior: "allow" }, NO = { behavior: "deny" };
const EXACT = { behavior: "allow", rule: "allow" }, TOOL = { behavior: "allow", rule: "allow", ruleScope: "tool" };

/** The three answers of an email's card. */
async function threeAnswers(p: Place, texts: boolean): Promise<void> {
  const [card] = await p.sends("mail", "Order one.", [YES]);
  expect(card).toMatchObject({ ownerRule: { from: "unproven", scope: { source: "email" } }, ownerRuleTool: { from: "unproven", scope: { call: "*", source: "email" } } });
  expect(card.ownerRule.description).toContain("this exact request only");
  expect(p.ran()).toEqual(["write_file a 1"]);
  // once was once
  await p.sends("mail", "Order one.", [EXACT]);
  await p.restarts();
  // always for that request: the same one passes, other content and another file ask
  const others = await p.sends("mail", "Order two.", [NO, NO]);
  expect(others.map((one) => JSON.parse(one.toolInput))).toEqual([note("a", "2"), note("b", "1")]);
  expect(p.ran()).toEqual(["write_file a 1", "write_file a 1", "write_file a 1"]);
  // always for the tool, by email
  await p.sends("mail", "Order four.", [TOOL]);
  await p.restarts();
  const before = p.ran().length;
  const [deletes] = await p.sends("mail", "Order three.", [NO]);
  expect(JSON.parse(deletes.toolInput), "another tool asks").toEqual({ path: "a" });
  await p.sends("mail", "Order two.", []);
  expect(p.ran().slice(before)).toEqual(["write_file c 3", "write_file a 1", "write_file a 2", "write_file b 1"]);
  // neither answers the person's own turn, another bot's email, nor a text
  const [own] = await p.sends("app", "Order one.", [NO]);
  expect(own).not.toHaveProperty("ownerRuleTool");
  await p.sends("mail", "Order one.", [NO], await p.makes("Alpha"));
  if (texts) {
    const [text] = await p.sends("text", "Order one.", [NO]);
    expect(text.ownerRule.from, "a text's own card, once or always").toBe("unproven");
    expect(text).not.toHaveProperty("ownerRuleTool");
  }
  expect(p.ran()).toHaveLength(before + 4);
  const rules = (await p.api("GET", "/api/approval-rules")).body.rules as any[];
  expect(rules.map((rule) => rule.scope.call === "*").sort()).toEqual([false, true]);
}

/** A rule kept in the app, off, on, then off again. */
async function keptInTheApp(p: Place, from: Array<"mail" | "text">): Promise<void> {
  await p.sends("app", "Order one.", [EXACT]);
  await p.sends("app", "Order one.", []);
  const rule = async () => (await p.api("GET", "/api/approval-rules")).body.rules[0];
  const kept = await rule();
  expect(kept, "as every rule kept before").not.toHaveProperty("outside");
  const count = p.ran().length;
  for (const way of from) await p.sends(way, "Order one.", [NO]);
  expect(p.ran()).toHaveLength(count);
  expect((await p.api("PATCH", `/api/approval-rules/${kept.id}`, { outside: true })).body.rule).toMatchObject({ outside: true });
  await p.restarts();
  expect(await rule()).toMatchObject({ id: kept.id, outside: true });
  for (const way of from) {
    await p.sends(way, "Order one.", []);
    await p.sends(way, "Order three.", [NO, NO]);
  }
  expect(p.ran()).toHaveLength(count + from.length);
  expect((await p.api("PATCH", `/api/approval-rules/${kept.id}`, { outside: false })).status).toBe(200);
  for (const way of from) await p.sends(way, "Order one.", [NO]);
  await p.sends("app", "Order one.", []);
  expect(p.ran()).toHaveLength(count + from.length + 1);
}

describe.skipIf(process.platform === "win32")("Always allow and what comes from outside", () => {
  it("a person's own server: an email's card keeps that request, or its whole tool by email, and nothing else", async () => { await threeAnswers(await personal(), false); }, 600_000);
  it("an organization's server: the same, beside a text", async () => {
    const p = await organization();
    try { await threeAnswers(p, true); } finally { await p.close(); }
  }, 600_000);
  it("a person's own server: a rule kept in the app answers an email only while it says so", async () => { await keptInTheApp(await personal(), ["mail"]); }, 600_000);
  it("an organization's server: the same, by email and by text", async () => {
    const p = await organization();
    try { await keptInTheApp(p, ["mail", "text"]); } finally { await p.close(); }
  }, 600_000);
});
