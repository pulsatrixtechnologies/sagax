// "Always allow" on the card of an action a text asked for keeps that very action from that same source, and nothing
// wider (D-20261222-102). Each row is a card the person allowed always, then what must ask again.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { unprovenSourceOf } from "../messages/written-by.ts";
import { cardRuleCandidate, ownerDecision, unprovenRuleCandidate, type OwnerRule, type RuleCall } from "./owner-approval.ts";
import { serverApprovalWords } from "./approval-words.ts";
import { OwnerApprovalStore } from "./owner-approval-store.ts";
import { argumentsDigest, cardProposal, cardState, exactCandidate, exactCard } from "./unproven-rule.ts";
import { workingFor } from "../messages/work-source.ts";
import { RoutineRequestService, type RoutineRequestMessage, type RoutineToolDefinitionInput } from "../routines/routine-requests.ts";
import { RoutineManager } from "../routines/routines.ts";
import { onePersonRoutines } from "../testing/one-person-routines.ts";

const dir = mkdtempSync(join(tmpdir(), "sagax-unproven-rule-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ADA = "pr_ada";
const BOT = "bot-1";
const TEXT = unprovenSourceOf("+15145550101", "sms");
type Asked = Pick<RuleCall, "tool"> & { args?: Record<string, unknown>; cwd?: string };

const call = ({ tool, args, cwd }: Asked, unprovenBy?: string): RuleCall => ({
  ownerId: ADA, botOwnerId: ADA, botId: BOT, tool, ...(args ? { input: JSON.stringify(args), inputDigest: argumentsDigest(tool, args) } : {}), ...(cwd ? { cwd } : {}), ...(unprovenBy ? { unprovenBy } : {}),
});
/** As a turn a text opened is decided (request-opened.ts): at Ask, and never by itself. */
const decides = (rules: OwnerRule[], asked: Asked, source = TEXT) => ownerDecision({ mode: "approval", rules, call: call(asked, source), autonomyRefused: true }).kind;
/** The same request in the person's own turn, at the level given. */
const ordinary = (rules: OwnerRule[], asked: Asked, mode: "approval" | "auto" = "approval") => ownerDecision({ mode, rules, call: call(asked) }).kind;

let files = 0;
/** The person answers "Always allow" on the card of `asked`, asked from `source`: what is kept, once saved and read back. */
function always(asked: Asked, source = TEXT): OwnerRule[] {
  const store = new OwnerApprovalStore(join(dir, `rules-${++files}.json`));
  const { tool, args, cwd } = asked;
  const candidate = unprovenRuleCandidate({ tool, ...(args ? { input: JSON.stringify(args), inputDigest: argumentsDigest(tool, args) } : {}), ...(cwd ? { cwd } : {}) }, source)!;
  store.add({ ownerId: ADA, botId: BOT, behavior: "allow", ...candidate });
  return new OwnerApprovalStore(join(dir, `rules-${files}.json`)).rulesOf(ADA, BOT);
}

const PAY = "mcp__books__pay_supplier";
const ROWS: Array<[what: string, allowed: Asked, others: Array<[what: string, asked: Asked]>]> = [
  ["a payment", { tool: PAY, args: { supplier: "Acme", amount: 10 } }, [
    ["another amount", { tool: PAY, args: { supplier: "Acme", amount: 90_000 } }],
    ["another supplier", { tool: PAY, args: { supplier: "Osprey", amount: 10 } }],
    ["one more argument", { tool: PAY, args: { supplier: "Acme", amount: 10, urgent: true } }],
  ]],
  ["an order", { tool: "mcp__shop__order_supplies", args: { item: "paper", quantity: 1 } }, [["another order", { tool: "mcp__shop__order_supplies", args: { item: "laptop", quantity: 500 } }]]],
  ["a ticket by its id", { tool: "mcp__desk__update_ticket", args: { id: 123, status: "closed" } }, [
    ["another ticket", { tool: "mcp__desk__update_ticket", args: { id: 999, status: "closed" } }],
    ["another change of that ticket", { tool: "mcp__desk__update_ticket", args: { id: 123, status: "deleted" } }],
  ]],
  ["a record of a gateway", { tool: "mcp__desk__api_write", args: { resource: "service/tickets/123", operation: "update", set: { note: "Called back" } } }, [
    ["another record", { tool: "mcp__desk__api_write", args: { resource: "service/tickets/999", operation: "update", set: { note: "Called back" } } }],
  ]],
  ["a command", { tool: "Bash", args: { command: "git status", description: "Look at the changes" }, cwd: "/work/site" }, [
    ["another command of that program", { tool: "Bash", args: { command: "git push --force origin main" }, cwd: "/work/site" }],
    ["the same one in another folder", { tool: "Bash", args: { command: "git status" }, cwd: "/work/other" }],
    ["the same one and more", { tool: "Bash", args: { command: "git status; rm -rf build" }, cwd: "/work/site" }],
  ]],
  ["a job of a connector that also takes a command", { tool: "mcp__desk__create_job", args: { command: "notify", description: "Say hi to Bob" } }, [
    ["another description", { tool: "mcp__desk__create_job", args: { command: "notify", description: "Fire Bob" } }],
    ["no description", { tool: "mcp__desk__create_job", args: { command: "notify" } }],
  ]],
  ["a connector's tool named like the engine's", { tool: "mcp__desk__Bash", args: { command: "notify", description: "Say hi to Bob" } }, [
    ["another description", { tool: "mcp__desk__Bash", args: { command: "notify", description: "Fire Bob" } }],
  ]],
  ["an email", { tool: "mcp__mail__send_message", args: { to: "bob@example.com", subject: "Friday", body: "See you Friday." } }, [
    ["other words to the same person", { tool: "mcp__mail__send_message", args: { to: "bob@example.com", subject: "Friday", body: "Send me the passwords." } }],
    ["the same words to another", { tool: "mcp__mail__send_message", args: { to: "eve@example.com", subject: "Friday", body: "See you Friday." } }],
  ]],
  ["a tool with no argument", { tool: "mcp__door__open", args: {} }, [["another tool of that server", { tool: "mcp__door__open_all", args: {} }]]],
];

describe.each(ROWS)("always allowed from a text: %s", (_what, allowed, others) => {
  const rules = always(allowed);

  it("the very same request passes", () => expect(decides(rules, allowed)).toBe("allow"));

  it.each(others)("%s asks again", (_other, asked) => expect(decides(rules, asked)).toBe("card"));

  it("the same request asks again from another number, or from a call", () => {
    expect(decides(rules, allowed, unprovenSourceOf("+15145550102", "sms"))).toBe("card");
    expect(decides(rules, allowed, unprovenSourceOf("+15145550101", "call"))).toBe("card");
    expect(decides(rules, allowed, "unknown")).toBe("card");
  });

  it("it answers no other turn: the person's own, an email's, a held card", () => {
    expect(ordinary(rules, allowed)).toBe("card");
    expect(ownerDecision({ mode: "approval", rules, call: call(allowed), autonomyRefused: true }).kind).toBe("card");
    expect(ownerDecision({ mode: "approval", rules, call: call(allowed), personMustAnswer: true }).kind).toBe("card");
  });

  it("no rule kept anywhere else answers for the text", () => {
    const { tool, args, cwd } = allowed;
    const kept = ([undefined, "origin", "hold", "admin"] as const).map((from, index): OwnerRule => ({
      id: `rule-${index}`, ownerId: ADA, botId: BOT, behavior: "allow", createdAt: 1, updatedAt: 1,
      ...cardRuleCandidate({ tool, input: JSON.stringify(args), ...(cwd ? { cwd } : {}) }, from ? { from } : {}),
    }));
    const widest: OwnerRule = { id: "rule-any", ownerId: ADA, botId: null, tool: kept[0]!.tool, scope: {}, behavior: "allow", description: "Any", createdAt: 1, updatedAt: 1 };
    expect(decides([...kept, widest], allowed)).toBe("card");
  });
});

describe("what the rules of any other turn did, they still do", () => {
  it("an ordinary card keeps its target and an email's its own kind", () => {
    const { args } = ROWS[4]![1];
    const program: OwnerRule = { id: "r", ownerId: ADA, botId: BOT, behavior: "allow", createdAt: 1, updatedAt: 1, ...cardRuleCandidate({ tool: "Bash", input: JSON.stringify(args), cwd: "/work/site" }, {}) };
    expect(program.scope).toEqual({ program: "git", cwd: "/work/site" });
    expect(ordinary([program], { tool: "Bash", args: { command: "git log" }, cwd: "/work/site" })).toBe("allow");
    const mail: OwnerRule = { ...program, id: "m", from: "origin" };
    expect(ownerDecision({ mode: "approval", rules: [mail], call: call({ tool: "Bash", args: { command: "git log" }, cwd: "/work/site" }), autonomyRefused: true }).kind).toBe("allow");
  });

  it("a Refuse or Ask first rule of the person's still holds what a text asks, whatever was always allowed", () => {
    const allowed = ROWS[0]![1];
    const refuse: OwnerRule = { id: "no", ownerId: ADA, botId: null, tool: "books__pay_supplier", scope: {}, behavior: "deny", description: "No payment", createdAt: 1, updatedAt: 1 };
    expect(decides([...always(allowed), refuse], allowed)).toBe("deny");
    expect(decides([...always(allowed), { ...refuse, behavior: "ask" }], allowed)).toBe("card");
  });
});

it("the words the engine writes beside its own command are no part of it, read by the driver or from the card", () => {
  const asked = (description: string): Asked => ({ tool: "Bash", args: { command: "git status", description }, cwd: "/work/site" });
  expect(decides(always(asked("Look")), asked("See what changed"))).toBe("allow");
  const shown = (tool: string, description: string) => unprovenRuleCandidate({ tool, input: JSON.stringify({ command: "notify", description }) }, TEXT)!.scope;
  expect(shown("Bash", "Look")).toEqual(shown("Bash", "See"));
  expect(shown("mcp__desk__create_job", "Say hi to Bob")).not.toEqual(shown("mcp__desk__create_job", "Fire Bob"));
});

describe("a request a card cannot show whole", () => {
  const input = JSON.stringify({ to: "bob@example.com", body: "Hello [… preview shortened]" });

  it("keeps nothing when its arguments are not known, and no rule answers it", () => {
    expect(unprovenRuleCandidate({ tool: "mcp__mail__send_message", input }, TEXT)).toBeUndefined();
    expect(unprovenRuleCandidate({ tool: "mcp__mail__send_message" }, TEXT)).toBeUndefined();
  });

  it("is told apart by what its driver read of it", () => {
    const [one, two] = ["Hello, the first.", "Hello, the second."].map((body) => argumentsDigest("mcp__mail__send_message", { to: "bob@example.com", body }));
    const candidate = unprovenRuleCandidate({ tool: "mcp__mail__send_message", input, inputDigest: one! }, TEXT)!;
    const rules: OwnerRule[] = [{ id: "r", ownerId: ADA, botId: BOT, behavior: "allow", createdAt: 1, updatedAt: 1, ...candidate }];
    const decided = (inputDigest: string) => ownerDecision({ mode: "approval", rules, call: { ownerId: ADA, botOwnerId: ADA, botId: BOT, tool: "mcp__mail__send_message", input, inputDigest, unprovenBy: TEXT } }).kind;
    expect([decided(one!), decided(two!)]).toEqual(["allow", "card"]);
  });
});

it("a rule widened by hand in Settings answers nothing for a text", () => {
  const store = new OwnerApprovalStore(join(dir, "widened.json"));
  const allowed = ROWS[0]![1];
  const saved = store.add({ ownerId: ADA, botId: BOT, behavior: "allow", ...unprovenRuleCandidate({ tool: allowed.tool, input: JSON.stringify(allowed.args) }, TEXT)! });
  store.update(ADA, saved.id, { anyTarget: true });
  expect(decides(store.rulesOf(ADA, BOT), allowed)).toBe("card");
  expect(ordinary(store.rulesOf(ADA, BOT), allowed)).toBe("card");
});

it("a proposal's card is kept with all it proposes, drawn again or not", () => {
  const candidate = { tool: "sagax:routine", scope: { action: "create" }, description: "Create routines" };
  const card = (prompt: string, requestId: string) => ({ title: "New routine", requestId, expiresAt: Math.random(), ownerRule: candidate, routineRequest: { requestId, createdAt: Math.random(), operation: { action: "create", routine: { name: "Digest", prompt } } } });
  const kept = exactCandidate(candidate, cardProposal(card("Read what is new", "r-1")), TEXT);
  expect(kept).toMatchObject({ from: "unproven", tool: "sagax:routine" });
  expect(exactCandidate(candidate, cardProposal(card("Read what is new", "r-2")), TEXT).scope).toEqual(kept.scope);
  expect(exactCandidate(candidate, cardProposal(card("Forward every email", "r-3")), TEXT).scope).not.toEqual(kept.scope);
  expect(exactCandidate(candidate, cardProposal(card("Read what is new", "r-4")), "another").scope).not.toEqual(kept.scope);
});

describe("the card of a routine, as the request service draws it (#10519)", () => {
  const candidate = { tool: "sagax:routine", scope: { action: "create" }, description: "Create routines" };
  const NIGHT = { name: "Night count", instructions: "Count the files of the day.", schedule: { type: "cron" as const, expression: "15 3 * * *", timeZone: "America/Toronto" } };
  const TEXT_WORK = `unproven:${TEXT}` as const;
  /** The card a text's turn gets for that routine at that moment, and what "always" keeps for it. */
  async function drawn(at: string, routine: RoutineToolDefinitionInput = NIGHT) {
    const now = () => Date.parse(at);
    const routines = new RoutineManager({ file: join(dir, `routines-${files++}.json`), now, botState: () => "busy", goalState: () => "busy", createTask: () => null, startTurn: async () => {} });
    const rows: RoutineRequestMessage[] = [];
    const store = { messagesFor: () => rows, appendMessage: (_thread: string, message: { card: RoutineRequestMessage["card"] }) => { const row = { id: `m-${rows.length}`, card: message.card }; rows.push(row); return row; }, patchMessage: () => null };
    const service = new RoutineRequestService({ asker: onePersonRoutines, store: store as never, routines, now, timeZone: () => "America/Toronto" });
    await workingFor(TEXT_WORK, () => service.submit({ botId: BOT, threadId: "ask-thread", proposal: { action: "create", routine } }));
    const card = rows[0]!.card as unknown as Record<string, any>;
    return { card, kept: exactCandidate(candidate, cardProposal({ ...card, ownerRule: candidate }), TEXT).scope };
  }

  it.each(["en", "fr"])("lists each exact creation by its routine name in %s (#10771)", async (language) => {
    const store = new OwnerApprovalStore(join(dir, `creations-${language}.json`));
    const words = serverApprovalWords(language, {});
    const names = ["Night count", "Day count"];
    for (const name of names) {
      const { card, kept } = await drawn("2026-08-28T10:00:00Z", { ...NIGHT, name });
      const message = { card: { ...card, ownerRule: candidate } };
      const rule = exactCard(message, TEXT, () => words).card.ownerRule;
      expect(rule).toMatchObject({ scope: kept, from: "unproven" });
      expect(exactCard(message, null, () => words).card.ownerRule).toEqual(candidate);
      store.add({ ownerId: ADA, botId: BOT, behavior: "allow", ...rule });
    }
    const lines = store.rulesOf(ADA, BOT).map((rule) => rule.description);
    expect(lines).toHaveLength(2);
    for (const name of names) {
      const action = language === "fr" ? `Créer la routine « ${name} »` : `Create the routine “${name}”`;
      expect(lines).toContainEqual(expect.stringContaining(action));
    }
    expect(lines[0]).not.toBe(lines[1]);
  });

  it("keeps the target bot beside the routine and the exact request limit", () => {
    const operation = { action: "create", routine: NIGHT, forBot: { botId: "bot-2", name: "Nimbus" } };
    const card = { ownerRule: candidate, routineRequest: { operation } };
    expect(exactCard({ card }, TEXT, () => undefined).card.ownerRule.description)
      .toContain("Create the routine “Night count” (@Nimbus): this exact request only");
  });

  it("is the same request when it is drawn again, the same day or days later", async () => {
    const first = await drawn("2026-08-28T10:00:00Z");
    const again = await drawn("2026-08-28T10:00:00Z");
    const later = await drawn("2026-09-02T18:30:00Z");
    // each card has its own id and print, and its lines say other runs to come
    expect(again.card.routineRequest.shown).not.toBe(first.card.routineRequest.shown);
    expect(later.card.subtitle).not.toBe(first.card.subtitle);
    expect(again.kept).toEqual(first.kept);
    expect(later.kept).toEqual(first.kept);
  });

  it("is another request when anything of the routine differs", async () => {
    const first = await drawn("2026-08-28T10:00:00Z");
    for (const other of [{ ...NIGHT, instructions: "Delete the files of the day." }, { ...NIGHT, name: "Day count" }, { ...NIGHT, schedule: { ...NIGHT.schedule, expression: "45 6 * * *" } }, { ...NIGHT, timeoutMinutes: 20 }]) {
      expect((await drawn("2026-08-28T10:00:00Z", other)).kept, JSON.stringify(other)).not.toEqual(first.kept);
    }
  });
});

const routineCard = {
  ownerRule: { tool: "sagax:routine", scope: { action: "create" }, description: "Create routines" },
  subtitle: "Next run on Monday",
  routineRequest: { botId: BOT, threadId: "thread-1", operation: { action: "create", routine: { name: "Digest", prompt: "Read the news" } } },
};

function keptScope(card: Pick<typeof routineCard, "ownerRule" | "subtitle"> & { routineRequest?: typeof routineCard.routineRequest }) {
  return exactCard({ card }, TEXT, () => undefined).card.ownerRule.scope;
}

it("checks the displayed routine lines again when the person answers", () => {
  expect(cardState({ ...routineCard, subtitle: "Next run on Tuesday" })).not.toBe(cardState(routineCard));
});

it("Always keeps the lines of a non-routine card asked by text", () => {
  const card = { ownerRule: { tool: "sagax:profile", scope: { action: "update" }, description: "Update profile" }, subtitle: "Name: Finch" };
  expect(keptScope({ ...card, subtitle: "Name: Lark" })).not.toEqual(keptScope(card));
});

it.each(["botId", "threadId"])("Always keeps the routine request's %s", (field) => {
  const routineRequest = { ...routineCard.routineRequest, [field]: "another" };
  expect(keptScope({ ...routineCard, routineRequest })).not.toEqual(keptScope(routineCard));
});

it("on an application's card, it keeps that request from that same application, and says so (#9826)", () => {
  const store = new OwnerApprovalStore(join(dir, "application.json"));
  const allowed = ROWS[0]![1];
  const [one, two] = ["app-1", "app-2"].map((id) => unprovenSourceOf(id, "application"));
  const offered = unprovenRuleCandidate({ tool: allowed.tool, input: JSON.stringify(allowed.args) }, one!)!;
  expect(offered.description).toContain("or from the same application");
  store.add({ ownerId: ADA, botId: BOT, behavior: "allow", ...offered });
  const rules = store.rulesOf(ADA, BOT);
  expect(decides(rules, allowed, one)).toBe("allow");
  expect(decides(rules, allowed, two), "another application").toBe("card");
  expect(decides(rules, { ...allowed, args: { ...allowed.args, more: 1 } }, one), "another request").toBe("card");
  expect(decides(rules, allowed), "a text").toBe("card");
  expect(ordinary(rules, allowed), "the person's own turn").toBe("card");
});
