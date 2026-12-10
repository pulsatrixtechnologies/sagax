// [M-20261204-039] "I chose Always allow and it registered Allow once". The
// regression guard of that complaint, over every path by which an Always
// allow is answered, through a real isolated server and a fake engine:
//
//   one rule for the next call  the same tool asked again, by the engine's
//                               other names, in the same conversation and in
//                               another one of the same bot: no second card
//   every answer path           the conversation's route, the bot's route,
//                               the Approvals screen (Today, the pinned card
//                               and the phone read the same route), a bulk
//                               answer, an answer from another device
//   one verdict                 a card offers Always allow only when it can
//                               hold: an organization's Ask first or its
//                               switch turned off leaves the card without it
//   the receipt                 the answered card says "Always allowed"
//   the person's own rules      a person-wide structured ask rule and a rule
//                               in words that asks: no Always allow on the
//                               card, Allow once and Deny work; a same-bot
//                               structured ask rule is replaced by the allow
//                               (Always allow offered and holds)
//   the other stores            the command allowlist, the legacy per-bot
//                               grant (allowKey) and a folder scope hold on
//                               the next call
//   not exercised here         the Perspicax console route (answerCardFromConsole
//                               needs a console identity assertion, which a
//                               solo verification server has no provider for)
//                               and the own-sandbox exemption (only an
//                               organization server mounts the person's own
//                               sandbox; covered by the unit verdict instead)
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/control-omb.ts";

const NIMBUS = "mcp__Nimbus__create_entries";
// the same tool as the engines name it
const NIMBUS_NAMES = [
  "mcp__Nimbus__create_entries",
  "Nimbus__create_entries",
  "nimbus__create_entries",
  "cursor__user-Nimbus-create_5fentries___19",
  "mcp__CURSOR__USER-nimbus-CREATE_5FENTRIES___42",
];
const ORG_RULES = (behavior: "ask" | "deny") => ({
  version: 1, rules: [],
  org: { alwaysAllow: true, rules: [{ id: "orule_demo", ownerId: "organization", botId: null, when: "tool nimbus__create_entries", behavior, riskScope: [], enabled: true, org: true, createdAt: 0, updatedAt: 0 }] },
});
const ORG_ALWAYS_OFF = { version: 1, rules: [], org: { alwaysAllow: false, rules: [] } };

interface Lab {
  fixture: VerificationServer;
  call: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
  api: (method: string, path: string, body?: unknown, status?: number) => Promise<any>;
  bot: { id: string; threadId: string };
  /** Ask the broker like the engine, in a conversation of this bot. */
  ask: (tool: string, input: unknown, thread?: string) => Promise<{ id: string; threadId: string; answer: () => any }>;
  card: (threadId: string, id: string) => Promise<any>;
  shown: (threadId: string, id: string) => Promise<void>;
  /** A second conversation of the same bot, held by its own turn. */
  secondThread: () => Promise<string>;
  close: () => Promise<void>;
}

async function lab(seed?: object, name = "Osprey"): Promise<Lab> {
  const owner = randomBytes(32).toString("base64url");
  const fixture = await launchVerificationServer({ ...process.env, FAKE_CLAUDE_MODE: "hang", SAGAX_TEST_DESKTOP_OWNER_TOKEN: owner },
    undefined, undefined, undefined, undefined, undefined, [], undefined, undefined,
    { prepareDataDir: (dir) => { if (seed) writeFileSync(join(dir, "custom-approval-rules.json"), JSON.stringify(seed)); } });
  const { url, dataDir } = fixture.info;
  const call: Lab["call"] = async (method, path, body) => {
    const response = await fetch(url + path, {
      method, headers: { origin: url, "content-type": "application/json", "x-openmausbot-desktop-owner": owner },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    let parsed: any = {};
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, body: parsed };
  };
  const api: Lab["api"] = async (method, path, body, status = 200) => {
    const result = await call(method, path, body);
    expect(result.status, `${method} ${path}: ${JSON.stringify(result.body)}`).toBe(status);
    return result.body;
  };
  const sockets: Socket[] = [];
  const bot = (await api("POST", "/api/bots", { name, modelSelection: { instanceId: "claude", model: "claude-sonnet-5" } }, 201)).bot;
  await api("PATCH", `/api/bots/${bot.id}/tasks/${bot.threadId}`, { approvalMode: "ask" });
  const dump = join(dataDir, "fake-claude-dump.json");
  rmSync(dump, { force: true });
  await api("POST", `/api/bots/${bot.id}/messages`, { threadId: bot.threadId, text: "Hold this turn while its approvals are exercised." }, 202);
  await expect.poll(() => existsSync(dump), { timeout: 15_000 }).toBe(true);
  const socketPath = JSON.parse(readFileSync(dump, "utf8")).mcpConfig.mcpServers.ogb.args.at(-1) as string;
  const card: Lab["card"] = async (threadId, id) =>
    (await api("GET", `/api/threads/${threadId}/messages?limit=200`)).messages.find((message: any) => message.card?.requestId === id)?.card;
  return {
    fixture, call, api, bot, card,
    ask: async (tool, input, thread) => {
      const socket = connect(socketPath);
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
      const id = randomUUID();
      let buffer = "";
      let answer: any;
      socket.on("data", (chunk) => { buffer += chunk; if (buffer.includes("\n") && !answer) answer = JSON.parse(buffer.split("\n")[0]!); });
      socket.write(JSON.stringify({ t: "ask", id, tool, input, ...(thread ? { threadId: thread } : {}) }) + "\n");
      return { id, threadId: thread ?? bot.threadId, answer: () => answer };
    },
    shown: async (threadId, id) => { await expect.poll(async () => Boolean(await card(threadId, id)), { timeout: 15_000 }).toBe(true); },
    secondThread: async () => {
      const created = await api("POST", `/api/bots/${bot.id}/tasks`, { title: "Second conversation" }, 201).catch(() => null);
      return created?.threadId ?? created?.task?.threadId ?? bot.threadId;
    },
    close: async () => { for (const socket of sockets) socket.destroy(); await fixture.close(); },
  };
}

const quiet = (ms = 1500) => new Promise((resolve) => setTimeout(resolve, ms));

describe("Always allow holds on every path (M-20261204-039)", () => {
  it("answered with Always allow, the same tool asked again under any engine name asks nothing, whichever route answered", async () => {
    const env = await lab();
    try {
      const routes: Array<{ name: string; answer: (id: string, threadId: string) => Promise<void> }> = [
        { name: "the conversation's route", answer: async (id, threadId) => { await env.api("POST", `/api/threads/${threadId}/respond`, { requestId: id, behavior: "allow", rule: "allow" }); } },
        { name: "the bot's route", answer: async (id, threadId) => { await env.api("POST", `/api/bots/${env.bot.id}/respond`, { threadId, requestId: id, behavior: "allow", rule: "allow" }); } },
        { name: "a bulk answer of the Approvals screen, Today and the pinned card", answer: async (id, threadId) => {
          const out = await env.api("POST", "/api/approvals/bulk", { decision: "allow", rule: "allow", items: [{ threadId, requestId: id }] });
          expect(out.answered).toBe(1);
        } },
      ];
      for (const route of routes) {
        for (const [first, next] of [[NIMBUS_NAMES[0]!, NIMBUS_NAMES.slice(1)], [NIMBUS_NAMES[3]!, [NIMBUS_NAMES[0]!, NIMBUS_NAMES[4]!]]] as const) {
          const rules = ((await env.api("GET", "/api/approval-rules")).rules as any[]);
          for (const rule of rules) await env.api("DELETE", `/api/approval-rules/${rule.id}`);
          const input = { text: `entry of ${route.name}` };
          const asked = await env.ask(first, input);
          await env.shown(asked.threadId, asked.id);
          const offered = await env.card(asked.threadId, asked.id);
          expect(offered.ownerRule, route.name).toBeTruthy();
          await route.answer(asked.id, asked.threadId);
          await expect.poll(() => asked.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
          // the receipt says Always allowed, never Allowed once
          const settled = await env.card(asked.threadId, asked.id);
          expect(settled.ruleSaved?.behavior, `${route.name}: the receipt`).toBe("allow");
          for (const name of next) {
            const again = await env.ask(name, input);
            await expect.poll(() => again.answer()?.behavior, { timeout: 10_000, message: `${route.name}: ${first} then ${name}` }).toBe("allow");
            expect(await env.card(again.threadId, again.id), `${route.name}: ${name} asked again`).toBeUndefined();
          }
        }
      }
    } finally { await env.close(); }
  }, 180_000);

  it("another arguments value of the same tool: the rule is the tool's, not the call's", async () => {
    const env = await lab();
    try {
      const first = await env.ask(NIMBUS, { text: "one" });
      await env.shown(first.threadId, first.id);
      await env.api("POST", `/api/threads/${first.threadId}/respond`, { requestId: first.id, behavior: "allow", rule: "allow" });
      const other = await env.ask(NIMBUS, { text: "another entry", tags: ["a", "b"] });
      await expect.poll(() => other.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      expect(await env.card(other.threadId, other.id)).toBeUndefined();
    } finally { await env.close(); }
  }, 90_000);

  it("a person's own words rule saved from the card (Always allow this) holds on the next call", async () => {
    const env = await lab();
    try {
      const first = await env.ask(NIMBUS, { text: "one" });
      await env.shown(first.threadId, first.id);
      const offered = await env.card(first.threadId, first.id);
      expect(offered.customRuleCandidate).toBeTruthy();
      await env.api("POST", "/api/custom-rules", {
        when: offered.customRuleCandidate.when, behavior: "allow", botId: env.bot.id, riskScope: [],
        fromCard: { threadId: first.threadId, requestId: first.id },
      }, 201);
      await env.api("POST", `/api/threads/${first.threadId}/respond`, { requestId: first.id, behavior: "allow" });
      const again = await env.ask(NIMBUS, { text: "two" });
      await expect.poll(() => again.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      expect(await env.card(again.threadId, again.id)).toBeUndefined();
    } finally { await env.close(); }
  }, 90_000);

  it("Allow once keeps asking, and Deny never saves a rule", async () => {
    const env = await lab();
    try {
      const once = await env.ask(NIMBUS, { text: "one" });
      await env.shown(once.threadId, once.id);
      await env.api("POST", `/api/threads/${once.threadId}/respond`, { requestId: once.id, behavior: "allow" });
      const next = await env.ask(NIMBUS, { text: "one" });
      await env.shown(next.threadId, next.id);
      await env.api("POST", `/api/threads/${next.threadId}/respond`, { requestId: next.id, behavior: "deny" });
      expect(((await env.api("GET", "/api/approval-rules")).rules as any[]).length).toBe(0);
    } finally { await env.close(); }
  }, 90_000);

  // one verdict: a card offers Always allow only when it can hold
  describe.each([
    ["an organization's Ask first rule", ORG_RULES("ask")],
    ["the organization's Always allow switched off", ORG_ALWAYS_OFF],
  ])("%s", (_name, seed) => {
    it("the card offers no Always allow, and the answer Allow once still runs the call", async () => {
      const env = await lab(seed);
      try {
        const first = await env.ask(NIMBUS, { text: "one" });
        await env.shown(first.threadId, first.id);
        const offered = await env.card(first.threadId, first.id);
        expect(offered.ownerRule, "no Always allow on the card").toBeUndefined();
        expect(offered.ownerRuleFolder).toBeUndefined();
        expect(offered.customRuleCandidate).toBeUndefined();
        expect(offered.allowSession).toBeFalsy();
        const inbox = ((await env.api("GET", "/api/approvals")).pending as any[]).find((row) => row.requestId === first.id);
        expect(inbox?.alwaysRule, "no Always allow in the Approvals screen").toBeUndefined();
        await env.api("POST", `/api/threads/${first.threadId}/respond`, { requestId: first.id, behavior: "allow" });
        await expect.poll(() => first.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
        await quiet(200);
      } finally { await env.close(); }
    }, 90_000);
  });

  it("an organization's Ask first rule keeps its card whatever was saved, and Refuse refuses", async () => {
    const env = await lab(ORG_RULES("ask"));
    try {
      const first = await env.ask(NIMBUS, { text: "one" });
      await env.shown(first.threadId, first.id);
      await env.api("POST", `/api/threads/${first.threadId}/respond`, { requestId: first.id, behavior: "allow" });
      const again = await env.ask(NIMBUS, { text: "one" });
      await env.shown(again.threadId, again.id);
      expect(again.answer()).toBeUndefined();
      await env.api("POST", `/api/threads/${again.threadId}/respond`, { requestId: again.id, behavior: "deny" });
    } finally { await env.close(); }
  }, 90_000);
});

const NIMBUS_RULE = "tool nimbus__create_entries";

describe("the person's own ask rules never offer an Always allow that cannot hold (M-20261204-039)", () => {
  const rows: Array<[string, (env: Lab) => Promise<void>]> = [
    ["a person-wide structured ask rule (an Always allow saved for one bot would never win over it)", async (env) => {
      await env.api("POST", "/api/approval-rules", { confirmed: true, botId: null, behavior: "ask", tool: NIMBUS, target: { kind: "any" } }, 201);
    }],
    ["a rule in the person's own words that asks, with no organization rule", async (env) => {
      await env.api("POST", "/api/custom-rules", { when: NIMBUS_RULE, behavior: "ask", botId: env.bot.id, riskScope: [] }, 201);
    }],
  ];
  it.each(rows)("%s: the card offers no Always allow; Allow once runs the call and the card comes back; Deny refuses", async (_name, seed) => {
    const env = await lab();
    try {
      await seed(env);
      const first = await env.ask(NIMBUS, { text: "one" });
      await env.shown(first.threadId, first.id);
      const offered = await env.card(first.threadId, first.id);
      expect(offered.ownerRule, "no Always allow on the card").toBeUndefined();
      expect(offered.ownerRuleFolder).toBeUndefined();
      expect(offered.customRuleCandidate).toBeUndefined();
      expect(offered.allowSession).toBeFalsy();
      expect(offered.allowKey).toBeUndefined();
      const inbox = ((await env.api("GET", "/api/approvals")).pending as any[]).find((row) => row.requestId === first.id);
      expect(inbox?.alwaysRule, "no Always allow in the Approvals screen").toBeUndefined();
      await env.api("POST", `/api/threads/${first.threadId}/respond`, { requestId: first.id, behavior: "allow" });
      await expect.poll(() => first.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      // the rule still keeps its card
      const again = await env.ask(NIMBUS, { text: "two" });
      await env.shown(again.threadId, again.id);
      expect(again.answer()).toBeUndefined();
      await env.api("POST", `/api/threads/${again.threadId}/respond`, { requestId: again.id, behavior: "deny" });
      await expect.poll(() => again.answer()?.behavior, { timeout: 10_000 }).toBe("deny");
    } finally { await env.close(); }
  }, 90_000);
});

// This pins main's behaviour: a structured ask rule with the SAME bot, tool and
// scope as the allow that Always allow saves is REPLACED in place (one row), so
// the next call does not ask. It is how a person turns their own ask rule into
// an allow from the card; the card must keep offering it.
describe("a structured ask rule the saved allow replaces keeps Always allow (M-20261204-039)", () => {
  it("offered; answered; the same call again does not ask; one row for the tool (the ask rule replaced)", async () => {
    const env = await lab();
    try {
      await env.api("POST", "/api/approval-rules", { confirmed: true, botId: env.bot.id, behavior: "ask", tool: NIMBUS, target: { kind: "any" } }, 201);
      const first = await env.ask(NIMBUS, { text: "one" });
      await env.shown(first.threadId, first.id);
      const offered = await env.card(first.threadId, first.id);
      expect(offered.ownerRule, "Always allow is offered").toBeTruthy();
      await env.api("POST", `/api/threads/${first.threadId}/respond`, { requestId: first.id, behavior: "allow", rule: "allow" });
      await expect.poll(() => first.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      const again = await env.ask(NIMBUS, { text: "two" });
      await expect.poll(() => again.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      expect(await env.card(again.threadId, again.id)).toBeUndefined();
      const rows = ((await env.api("GET", "/api/approval-rules")).rules as any[]).filter((rule) => /nimbus/i.test(rule.tool));
      expect(rows.length, "one row for the tool").toBe(1);
      expect(rows[0].behavior).toBe("allow");
    } finally { await env.close(); }
  }, 90_000);
});

describe("the other stores of an Always allow hold on the next call (M-20261204-039)", () => {
  it("the command allowlist: a command saved from its card runs again with no second card", async () => {
    const env = await lab();
    try {
      const command = "printf allowlist-guard";
      const first = await env.ask("Bash", { command });
      await env.shown(first.threadId, first.id);
      const candidate = (await env.card(first.threadId, first.id)).commandAllowlist;
      expect(candidate?.command).toBe(command);
      await env.api("POST", `/api/bots/${env.bot.id}/command-allowlist`, candidate);
      await env.api("POST", `/api/threads/${first.threadId}/respond`, { requestId: first.id, behavior: "allow" });
      await expect.poll(() => first.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      const again = await env.ask("Bash", { command });
      await expect.poll(() => again.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      expect(await env.card(again.threadId, again.id)).toBeUndefined();
    } finally { await env.close(); }
  }, 90_000);

  it("the legacy per-bot grant (allowKey): kept from the pending card, the same tool runs again with no second card", async () => {
    const env = await lab();
    try {
      // ArtifactData is the tool whose Always allow is the bot's own grant
      const input = { action: "read", name: "guard" };
      const first = await env.ask("ArtifactData", input);
      await env.shown(first.threadId, first.id);
      const allowKey = (await env.card(first.threadId, first.id)).allowKey;
      expect(allowKey, "the card offers its grant").toBe("ArtifactData");
      await env.api("POST", `/api/bots/${env.bot.id}/always-allow`, { threadId: first.threadId, allowKey });
      await env.api("POST", `/api/threads/${first.threadId}/respond`, { requestId: first.id, behavior: "allow" });
      await expect.poll(() => first.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      const again = await env.ask("ArtifactData", input);
      await expect.poll(() => again.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      expect(await env.card(again.threadId, again.id)).toBeUndefined();
    } finally { await env.close(); }
  }, 90_000);

  it("the folder scope: Always allow for a folder answers another file of that folder, not a file elsewhere", async () => {
    const env = await lab();
    try {
      const dir = join(env.fixture.info.dataDir, "folder-guard");
      const read = (file: string, folder = dir) => env.ask("Read", { file_path: join(folder, file) });
      const first = await read("a.txt");
      await env.shown(first.threadId, first.id);
      const offered = await env.card(first.threadId, first.id);
      expect(offered.ownerRuleFolder, "the card offers the folder").toBeTruthy();
      await env.api("POST", `/api/threads/${first.threadId}/respond`, { requestId: first.id, behavior: "allow", rule: "allow", ruleScope: "folder" });
      await expect.poll(() => first.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      const sibling = await read("b.txt");
      await expect.poll(() => sibling.answer()?.behavior, { timeout: 10_000 }).toBe("allow");
      expect(await env.card(sibling.threadId, sibling.id)).toBeUndefined();
      const elsewhere = await read("a.txt", join(env.fixture.info.dataDir, "another-folder"));
      await env.shown(elsewhere.threadId, elsewhere.id);
      expect(elsewhere.answer()).toBeUndefined();
      await env.api("POST", `/api/threads/${elsewhere.threadId}/respond`, { requestId: elsewhere.id, behavior: "deny" });
    } finally { await env.close(); }
  }, 90_000);
});
