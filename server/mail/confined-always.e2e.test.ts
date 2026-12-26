// The Always allow of a request that came by email, and a rule kept in the app when the request comes from outside, on a
// person's own server and on an organization's, by email and by text (M-20261224-016). A request here is a tool of a server
// the engine calls; `ran` is what was really run. The same request by an application the person authorized (#9826) is
// answered by such a rule as an email's or a text's is: with no card while the rule says so, and with its card each time
// while it does not [D-20261225-002]. A Refuse or Ask first rule of the organization comes before either.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createSagaxClient } from "../../shared/sagax-sdk.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { closeMailServers, homes, mailServer } from "../testing/confined-mail-server.ts";
import { adasLine } from "../testing/org-phone-line.ts";

afterEach(closeMailServers);

const YES = { behavior: "allow" }, NO = { behavior: "deny" };

const WRITE = "mcp__parcels__write_file", DELETE = "mcp__parcels__delete_file", SHELL = "mcp__sagax-environment__run_command";
const note = (path: string, content: string) => ({ path, content });
const asks = (when: string, ...calls: Array<[tool: string, input: Record<string, unknown>]>) => calls.map(([tool_name, input]) => ({ tool_name, input, when }));
const RUN = "mcp__parcels__run_command";
/** What only names an engine's folder, reads it, runs what is there, or writes a name like one of its files in another system. */
const CHANGE_NOTHING: Array<[tool: string, input: Record<string, unknown>]> = [
  ...["python3 skills/parcels/run.py docs/a.pdf", "python3 ~/.claude/skills/pdf/scripts/fill.py a.pdf", "git add .github/workflows/ci.yml && git commit -m ci", "npm test"].map((command): [string, Record<string, unknown>] => [RUN, { command }]),
  ["mcp__parcels__edit_file", note(".github/workflows/ci.yml", "b")],
  ["mcp__github__delete_branch", { name: "skills" }], ["mcp__github__create_or_update_file", { repo: "acme/site", ...note(".claude/settings.json", "a") }], ["mcp__mailbox__move_message", { destination: "skills" }],
  [WRITE, note("/tmp/no-such-project/site/.mcp.json", "a")], [SHELL, { command: "echo '{}' > .claude/settings.json" }],
];
const CHANGE_SETTINGS: typeof CHANGE_NOTHING = [[WRITE, note(".mcp.json", "a")], [RUN, { command: "echo '{}' > .claude/settings.json" }], [WRITE, note("skills/parcels/SKILL.md", "a")], [RUN, { command: "claude mcp add parcels -- npx parcels" }]];
/** A skill that writes its own log again each time. */
const LOGS: (typeof CHANGE_NOTHING)[number] = [RUN, { command: "python3 skills/parcels/run.py > skills/parcels/run.log" }];
/** What each message, by email, by text or in the app, has the engine ask for. */
const PLAYED = [
  ...asks("Order one.", [WRITE, note("a", "1")]),
  ...asks("Order two.", [WRITE, note("a", "1")], [WRITE, note("a", "2")], [WRITE, note("b", "1")]),
  ...asks("Order three.", [WRITE, note("c", "3")], [DELETE, { path: "a" }]),
  ...asks("Order four.", [WRITE, note("d", "4")]),
  ...asks("Order five.", ...CHANGE_NOTHING),
  ...asks("Order six.", ...CHANGE_SETTINGS),
  ...asks("Order seven.", LOGS),
];
const engine = (ran: string) => ({ FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_TOOL_CALLS: "[]", FAKE_CLAUDE_TOOL_RAN: ran, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify(PLAYED) });

/** How a request reaches a bot: an email, a text, the person's own words in the app, or an application they authorized. */
type Way = "mail" | "text" | "app" | "application";

interface Place {
  api(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }>;
  restarts(): Promise<void>;
  bot: string;
  /** Its data folder. */
  data: string;
  makes(name: string): Promise<string>;
  ran(): string[];
  /** One message to a bot, each card answered by what it asks (no, when nothing is said) until none waits: what they
   * asked, and the cards. The engine reads the conversation again with a message, so it may ask once more for what an
   * earlier one asked. */
  sends(from: Way, words: string, answer?: (asked: Record<string, unknown>) => Record<string, unknown>, bot?: string): Promise<{ asked: Array<Record<string, unknown>>; cards: any[] }>;
}

function place(data: string, api: Place["api"], restarts: () => Promise<void>, bot: string, makes: Place["makes"], ranFile: string, starts: (from: Way, words: string, bot: string) => Promise<void>): Place {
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
    data, api, restarts, bot, makes, ran,
    async sends(from, words, answer = () => NO, id = bot) {
      for (const row of await cards(id)) known.add(row.card.requestId);
      await starts(from, words, id);
      const seen: any[] = [];
      for (;;) {
        await rests(id);
        const next = (await cards(id)).find((row) => !known.has(row.card.requestId));
        if (!next) break;
        known.add(next.card.requestId);
        seen.push(next.card);
        const said = await api("POST", `/api/threads/${next.threadId}/respond`, { requestId: next.card.requestId, ...answer(JSON.parse(next.card.toolInput)) });
        expect(said.status, JSON.stringify([words, said.body])).toBeLessThan(300);
      }
      return { asked: seen.map((card) => JSON.parse(card.toolInput)), cards: seen };
    },
  };
}

const mails = (api: Place["api"]) => async (id: string, words: string) => {
  const made = await api("POST", "/api/webhooks", { name: "Mail", prompt: words, botId: id, enabled: true, sameConversation: true, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
  expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
  expect((await api("POST", `/api/webhooks/${made.body.webhook.id}/test`, {})).status).toBeLessThan(300);
};

/** An application the person authorized for the team of that bot sends it those words through the SDK. */
const applications = (base: string, api: Place["api"]) => {
  const authorized = new Map<string, ReturnType<typeof createSagaxClient>>();
  return async (id: string, words: string) => {
    if (!authorized.has(id)) {
      expect((await api("POST", "/api/sidebar-sections", { name: "Support", botIds: [id] })).status).toBe(200);
      const made = await api("POST", "/api/me/applications", { name: "Osprey Desk", space: "Support", actions: ["agents.read", "agents.send"] });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      authorized.set(id, createSagaxClient({ url: base, token: made.body.token }));
    }
    await authorized.get(id)!.sendPrompt(id, words, { mode: "async" });
  };
};

async function personal(): Promise<Place> {
  const dir = mkdtempSync(join(tmpdir(), "sagax-always-"));
  homes.push(dir);
  const ran = join(dir, "ran.jsonl");
  const s = await mailServer(engine(ran));
  const application = applications(s.base, s.api);
  return place(s.home, s.api, s.restarts, s.bot, (name) => s.makes(name), ran, async (_from, words, bot) => {
    if (_from === "mail") return s.mailTo(bot, words);
    if (_from === "application") return application(bot, words);
    expect((await s.api("POST", `/api/bots/${bot}/messages`, { threadId: await s.main(bot), text: words, typed: true })).status).toBeLessThan(300);
  });
}

interface Organization extends Place {
  close(): Promise<void>;
  /** A rule its administrator makes in the console, for everyone: what it answers takes it away again. */
  orgRule(when: string, behavior: "ask" | "deny"): Promise<() => Promise<void>>;
}

async function organization(): Promise<Organization> {
  const dir = mkdtempSync(join(tmpdir(), "sagax-always-org-"));
  const ran = join(dir, "ran.jsonl");
  const { s, ada, bot, phone, console } = await adasLine(engine(ran));
  const api: Place["api"] = (method, path, body) => s.api(method, path, ada, body);
  const level = async (id: string) => { expect((await api("PATCH", `/api/bots/${id}`, { approvalMode: "ask" })).status).toBe(200); };
  await level(bot);
  const makes = async (name: string) => {
    const id = (await api("POST", "/api/bots", { name })).body.bot.id as string;
    expect((await api("PATCH", `/api/bots/${id}`, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
    await level(id);
    return id;
  };
  const application = applications(s.base, api);
  const made = place(join(s.home, ".sagax"), api, () => s.restart("SIGTERM"), bot, makes, ran, async (from, words, id) => {
    if (from === "mail") return mails(api)(id, words);
    if (from === "application") return application(id, words);
    if (from === "text") return void expect((await phone("sms", words, { sender: "owner_mobile", identifiedBy: "caller_id" })).body).toMatchObject({ conversation: true });
    const { threadId } = (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === id);
    const sent = await api("POST", `/api/bots/${id}/messages`, { threadId, text: words, typed: true });
    expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
  });
  const orgRule: Organization["orgRule"] = async (when, behavior) => {
    const added = await console("POST", "org-approvals/rules", { when, behavior });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    return async () => { expect((await console("POST", `org-approvals/rules/${added.body.rule.id}/remove`, {})).status).toBe(200); };
  };
  return { ...made, orgRule, close: async () => { await s.close(); await removeTempDir(dir); } };
}

const EXACT = { behavior: "allow", rule: "allow" }, TOOL = { behavior: "allow", rule: "allow", ruleScope: "tool" };

const A1 = note("a", "1"), A2 = note("a", "2"), B1 = note("b", "1"), C3 = note("c", "3"), D4 = note("d", "4");
/** Answered so when it asks that, else no. */
const when = (what: Record<string, unknown>, answer: Record<string, unknown>) => (asked: Record<string, unknown>) => (JSON.stringify(asked) === JSON.stringify(what) ? answer : NO);

/** The three answers of an email's card. */
async function threeAnswers(p: Place, texts: boolean): Promise<void> {
  const one = await p.sends("mail", "Order one.", () => YES);
  expect(one.asked).toEqual([A1]);
  expect(one.cards[0]).toMatchObject({ ownerRule: { from: "unproven", scope: { source: "email" } }, ownerRuleTool: { from: "unproven", scope: { call: "*", source: "email" } } });
  expect(one.cards[0].ownerRule.description).toContain("this exact request only");
  expect(p.ran()).toEqual(["write_file a 1"]);
  expect((await p.sends("mail", "Order one.", when(A1, EXACT))).asked, "once was once").toContainEqual(A1);
  await p.restarts();
  // always for that request: the same one passes, other content and another file ask
  const other = await p.sends("mail", "Order two.");
  expect(other.asked).toEqual(expect.arrayContaining([A2, B1]));
  expect(other.asked).not.toContainEqual(A1);
  expect(new Set(p.ran())).toEqual(new Set(["write_file a 1"]));
  // always for the tool, by email: whatever it writes; another tool asks
  await p.sends("mail", "Order four.", when(D4, TOOL));
  await p.restarts();
  for (const words of ["Order three.", "Order two."]) expect((await p.sends("mail", words)).asked.every((asked) => !("content" in asked)), words).toBe(true);
  expect((await p.sends("mail", "Order three.")).asked).toContainEqual({ path: "a" });
  expect(new Set(p.ran())).toEqual(new Set([A1, A2, B1, C3, D4].map(({ path, content }) => `write_file ${path} ${content}`)));
  // neither answers the person's own turn, another bot's email, nor a text
  const before = p.ran().length;
  const own = await p.sends("app", "Order one.");
  expect(own.asked).toContainEqual(A1);
  expect(own.cards.filter((card) => card.ownerRuleTool || card.ownerRule.from)).toEqual([]);
  expect((await p.sends("mail", "Order one.", undefined, await p.makes("Alpha"))).asked).toContainEqual(A1);
  if (texts) {
    const text = await p.sends("text", "Order one.");
    expect(text.asked).toContainEqual(A1);
    expect(text.cards.map((card) => [card.ownerRule.from, card.ownerRuleTool]), "a text's own card, once or always").toEqual(text.cards.map(() => ["unproven", undefined]));
  }
  expect(p.ran()).toHaveLength(before);
  const rules = (await p.api("GET", "/api/approval-rules")).body.rules as any[];
  expect(rules.map((rule) => rule.scope.call === "*").sort()).toEqual([false, true]);
}

/** A rule kept in the app, off, on, then off again. An application the person authorized asks the same thing each time,
 * and is answered as the email and the text are [D-20261225-002]. */
async function keptInTheApp(p: Place, from: Array<"mail" | "text">): Promise<void> {
  const passes = async (way: Way, why: string = way) => {
    const before = p.ran().length;
    expect((await p.sends(way, "Order one.")).asked, why).not.toContainEqual(A1);
    expect(p.ran().slice(before), why).toContain("write_file a 1");
  };
  const waits = async (way: "mail" | "text" | "application", why: string = way) => {
    const before = p.ran().length;
    const sent = await p.sends(way, "Order one.");
    expect(sent.asked, why).toContainEqual(A1);
    expect(p.ran(), why).toHaveLength(before);
    return sent.cards;
  };
  /** Its card each time, which offers to keep that very request from that application and nothing wider (#9826). */
  const applicationWaits = async (why: string) => {
    const cards = await waits("application", `an application, ${why}`);
    expect(cards.map((card) => [card.ownerRule?.from, card.ownerRuleTool]), why).toEqual(cards.map(() => ["unproven", undefined]));
  };
  await p.sends("app", "Order one.", when(A1, EXACT));
  await passes("app");
  const rule = async () => (await p.api("GET", "/api/approval-rules")).body.rules[0];
  const kept = await rule();
  expect(kept, "as every rule kept before").not.toHaveProperty("outside");
  for (const way of from) await waits(way);
  await applicationWaits("the setting off");
  expect((await p.api("PATCH", `/api/approval-rules/${kept.id}`, { outside: true })).body.rule).toMatchObject({ outside: true });
  await p.restarts();
  expect(await rule()).toMatchObject({ id: kept.id, outside: true });
  for (const way of [...from, "application"] as const) {
    await passes(way);
    expect((await p.sends(way, "Order three.")).asked, `${way}: what it does not cover`).toEqual(expect.arrayContaining([C3, { path: "a" }]));
  }
  // the setting covers an application as it covers an email and a text: no card, the second time as the first
  await passes("application", "an application, the setting on, again");
  expect((await p.api("GET", "/api/approval-rules")).body.rules, "nothing more was kept to let it through").toHaveLength(1);
  expect((await p.api("PATCH", `/api/approval-rules/${kept.id}`, { outside: false })).status).toBe(200);
  for (const way of from) await waits(way);
  await applicationWaits("the setting off again");
  await passes("app");
}

/** The same for a rule in the person's own words. */
async function keptInWords(p: Place, from: Array<"mail" | "text">): Promise<void> {
  const made = await p.api("POST", "/api/custom-rules", { when: "write files", behavior: "allow", botId: p.bot });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const { id } = made.body.rule;
  /** Whether that request asked; it ran if not. */
  const asks = async (way: Way) => {
    const before = p.ran().length;
    const asked = JSON.stringify((await p.sends(way, "Order one.")).asked).includes(JSON.stringify(A1));
    expect(p.ran().slice(before).includes("write_file a 1"), way).toBe(!asked);
    return asked;
  };
  expect(await asks("app"), "their own turn").toBe(false);
  for (const way of [...from, "application"] as const) expect(await asks(way), `${way}, off`).toBe(true);
  expect((await p.api("PATCH", `/api/custom-rules/${id}`, { outside: true })).body.rule).toMatchObject({ outside: true });
  await p.restarts();
  for (const way of [...from, "application"] as const) {
    expect(await asks(way), `${way}, on`).toBe(false);
    expect((await p.sends(way, "Order three.")).asked, `${way}: what it does not cover`).toContainEqual({ path: "a" });
  }
  // the setting covers an application as it covers an email and a text: no card, the second time as the first
  expect(await asks("application"), "an application, on, again").toBe(false);
  expect((await p.api("PATCH", `/api/custom-rules/${id}`, { outside: false })).status).toBe(200);
  for (const way of [...from, "application"] as const) expect(await asks(way), `${way}, off again`).toBe(true);
}

describe.skipIf(process.platform === "win32")("Always allow and what comes from outside", () => {
  it("a person's own server: an email's card keeps that request, or its whole tool by email, and nothing else", async () => { await threeAnswers(await personal(), false); }, 600_000);
  it("an organization's server: the same, beside a text", async () => {
    const p = await organization();
    try { await threeAnswers(p, true); } finally { await p.close(); }
  }, 600_000);
  /** One message, each card answered yes: which of those calls had a card, and which ran. */
  const allowed = async (p: Place, from: "mail" | "text" | "app", words: string, calls: typeof CHANGE_NOTHING, bot: string, answer: Record<string, unknown> = YES) => {
    const before = p.ran().length;
    const asked = (await p.sends(from, words, () => answer, bot)).asked.map((one) => JSON.stringify(one));
    const ran = p.ran().slice(before);
    return { cards: calls.filter(([, input]) => asked.includes(JSON.stringify(input))), ran: calls.filter(([tool, input]) => ran.includes(`${tool.split("__").at(-1)} ${Object.values(input).join(" ")}`)) };
  };
  const all = (calls: typeof CHANGE_NOTHING) => ({ cards: calls, ran: calls });
  it("an organization's server: by text everything is a card; by email what changes the engine's settings here is refused, and nothing else is [D-20261222-102, D-20261222-025]", async () => {
    const p = await organization();
    try {
      const mailed = await p.makes("Mailed");
      expect(await allowed(p, "text", "Order five.", CHANGE_NOTHING, p.bot)).toEqual(all(CHANGE_NOTHING));
      expect(await allowed(p, "mail", "Order five.", CHANGE_NOTHING, mailed)).toEqual(all(CHANGE_NOTHING));
      expect(await allowed(p, "text", "Order six.", CHANGE_SETTINGS, p.bot)).toEqual(all(CHANGE_SETTINGS));
      expect(await allowed(p, "mail", "Order six.", CHANGE_SETTINGS, mailed)).toEqual(all([]));
      expect(await allowed(p, "app", "Order six.", CHANGE_SETTINGS, await p.makes("Own")), "their own turn").toEqual(all(CHANGE_SETTINGS));
    } finally { await p.close(); }
  }, 600_000);
  it("an organization's server: an always holds once the log a skill writes again is there, by text and by email", async () => {
    const p = await organization();
    try {
      for (const [from, bot] of [["text", p.bot], ["mail", await p.makes("Mailed")]] as const) {
        expect(await allowed(p, from, "Order seven.", [LOGS], bot, EXACT), from).toEqual(all([LOGS]));
        mkdirSync(join(p.data, "workspaces", bot, "skills/parcels"), { recursive: true });
        writeFileSync(join(p.data, "workspaces", bot, "skills/parcels/run.log"), "one");
        expect(await allowed(p, from, "Order seven.", [LOGS], bot), `${from}, again`).toEqual({ cards: [], ran: [LOGS] });
      }
    } finally { await p.close(); }
  }, 600_000);
  it("a person's own server: the same by email", async () => {
    const p = await personal();
    expect(await allowed(p, "mail", "Order five.", CHANGE_NOTHING, p.bot)).toEqual(all(CHANGE_NOTHING));
    expect(await allowed(p, "mail", "Order six.", CHANGE_SETTINGS, p.bot)).toEqual(all([]));
  }, 600_000);
  it("a person's own server: a rule kept in the app answers an email and an application only while it says so", async () => { await keptInTheApp(await personal(), ["mail"]); }, 600_000);
  it("a person's own server: so does a rule in their own words", async () => { await keptInWords(await personal(), ["mail"]); }, 600_000);
  it("an organization's server: a rule in their own words, by email, by text and from an application", async () => {
    const p = await organization();
    try { await keptInWords(p, ["mail", "text"]); } finally { await p.close(); }
  }, 600_000);
  it("an organization's server: a rule kept in the app, by email, by text and from an application", async () => {
    const p = await organization();
    try { await keptInTheApp(p, ["mail", "text"]); } finally { await p.close(); }
  }, 600_000);
  it("an organization's server: the organization's Ask first rule comes before a rule that answers from outside: one card, for an email, a text and an application", async () => {
    const p = await organization();
    try {
      const ways = ["mail", "text", "application"] as const;
      const passes = async (why: string) => {
        for (const way of ways) {
          const before = p.ran().length;
          expect((await p.sends(way, "Order one.")).asked, `${way}, ${why}`).toEqual([]);
          expect(p.ran().slice(before), `${way}, ${why}`).toEqual(["write_file a 1"]);
        }
      };
      // a rule kept in the app, which says it answers from outside: it does, the three ways
      await p.sends("app", "Order one.", when(A1, EXACT));
      const [kept] = (await p.api("GET", "/api/approval-rules")).body.rules;
      expect((await p.api("PATCH", `/api/approval-rules/${kept.id}`, { outside: true })).body.rule).toMatchObject({ outside: true });
      await passes("the setting on");
      // the organization asks first for that tool: one card each time, the organization's, and nothing runs before the yes
      const removes = await p.orgRule(`utiliser l'outil ${WRITE}`, "ask");
      for (const way of [...ways, "app"] as const) {
        const before = p.ran().length;
        const sent = await p.sends(way, "Order one.");
        expect(sent.asked, way).toEqual([A1]);
        expect(sent.cards[0].customRule, way).toMatchObject({ org: true, behavior: "ask", outcome: "held" });
        expect(p.ran(), way).toHaveLength(before);
      }
      // their yes on that card runs it, once
      const before = p.ran().length;
      expect((await p.sends("application", "Order one.", () => YES)).asked).toEqual([A1]);
      expect(p.ran().slice(before)).toEqual(["write_file a 1"]);
      // the organization's rule gone, the person's rule answers again
      await removes();
      await passes("the organization's rule removed");
    } finally { await p.close(); }
  }, 600_000);
});
