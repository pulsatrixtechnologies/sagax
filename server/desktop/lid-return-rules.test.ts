// The rules at a return (#8850, docs/plans/lid-close.md): a file that comes
// back to a computer after its sleep meets the organization's and the
// person's Refuse and Ask first rules, read for the very path it is written
// at, as a write of an awake computer does. The rules are the server's own
// stores and review (createLidReturnHost over CustomRuleStore and
// OwnerApprovalStore); the computer answers with the desktop app's own file
// code (server/testing/lid-handoff-desk.ts).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { afterEach, expect, it } from "vitest";

import { folderRuleCandidate } from "../approvals/owner-approval.ts";
import { OwnerApprovalStore } from "../approvals/owner-approval-store.ts";
import { CustomRuleStore } from "../rules/custom-rules-store.ts";
import { ADA, BOB, BOT, Desk, THREAD, bundlesOnServer, lidWorld, serverText } from "../testing/lid-handoff-desk.ts";
import { captureSleepWork } from "./lid-capture.ts";
import { createLidReturnHost } from "./lid-return-host.ts";

const WRITE = "mcp__sagax-desktop__write_file";
const PLAN = "the plan of the week\n";
const cleanup: Array<() => void> = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

type Card = { threadId: string; botId: string; tool: string; summary: string; toolInput: string; once: true };

/** The bridges with the server's own conversation side: real rule stores,
 * and what the conversation, the cards and the decision journal received. */
function world(botOwner = ADA) {
  const home = mkdtempSync(join(tmpdir(), "lid-rules-"));
  const customRules = new CustomRuleStore(join(home, "custom-approval-rules.json"));
  const ownerApprovals = new OwnerApprovalStore(join(home, "owner-approvals.json"));
  const rows: Array<{ text: string; ok: boolean }> = [];
  const cards: Card[] = [];
  const decisions: Array<Record<string, unknown>> = [];
  const answers: Array<"allow" | "deny" | "timeout"> = [];
  const leaf = {
    store: {
      bot: (id: string) => (id === BOT ? { id: BOT, name: "Scribe", modelSelection: { instanceId: "claude" } } : undefined),
      taskByThread: () => ({}),
      groupByThread: () => undefined,
      appendMessage: (_threadId: string, message: { tool: { name: string; ok: boolean } }) => { rows.push({ text: message.tool.name, ok: message.tool.ok }); },
    },
    languageOfPerson: () => "en",
    botThreadReadable: () => true,
    groupVisible: () => true,
    customRules,
    ownerApprovals,
    ruleProductsOf: () => ({}),
    effectiveBotOwner: () => botOwner,
    confirmHeldCard: async (request: Card) => { cards.push(request); return answers.shift() ?? "timeout"; },
    appendDecision: (_dataDir: string, row: Record<string, unknown>) => { decisions.push(row); },
    DATA_DIR: home,
    // Nothing is sealed in these tests: files are read as they are.
    readAtRestSync: (path: string) => readFileSync(path),
    noteAtRestWrite: () => {},
    registerAtRestRoot: () => {},
  };
  const made = lidWorld(undefined, createLidReturnHost(() => leaf));
  cleanup.push(() => { made.close(); rmSync(home, { recursive: true, force: true }); });
  return { made, leaf, customRules, ownerApprovals, rows, cards, decisions, answers };
}

function desk(made: ReturnType<typeof world>["made"], person = ADA, session = "ada-1", name = "Maple"): Desk {
  const computer = new Desk(made, person, session, name);
  cleanup.push(() => computer.remove());
  return computer;
}

/** Maple asleep with one write open in its `guarded` folder. */
function asleep(made: ReturnType<typeof world>["made"], names: string[] = ["guarded/plan.txt"]): Desk {
  const maple = desk(made);
  maple.connect();
  for (const name of names) void maple.write(maple.path(name), PLAN);
  expect(maple.sleep(1).sleepSequence).toBe(1);
  return maple;
}

/** The person's own rule on the tool, for a folder: what "Always deny" on a write's card keeps. */
function folderRule(store: OwnerApprovalStore, person: string, path: string, behavior: "deny" | "ask" | "allow") {
  const candidate = folderRuleCandidate({ tool: WRITE, input: JSON.stringify({ path, content: "x" }) }, {})!;
  return store.add({ ownerId: person, botId: null, tool: candidate.tool, scope: candidate.scope, behavior, description: `changes in ${candidate.scope.path_in}` });
}

it("stops before the next file when the person loses access to an existing conversation", async () => {
  const { made, leaf, rows } = world();
  const maple = asleep(made, ["one.txt", "two.txt"]);
  maple.connect();
  await maple.work((operation) => {
    if (operation.action === "write_file") leaf.botThreadReadable = () => false;
  });
  expect(maple.files()).toEqual(["one.txt"]);
  expect(rows).toEqual([]);
});

it("uses the computer user's rules when a shared bot belongs to someone else", async () => {
  const { made, ownerApprovals, customRules, decisions } = world(BOB);
  const maple = asleep(made, ["guarded/plan.txt", "private/plan.txt", "shared/plan.txt"]);
  const tool = folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), "deny");
  const words = customRules.add({ ownerId: ADA, botId: null, when: `writing files in ${maple.path("private")}`, behavior: "deny" });
  folderRule(ownerApprovals, BOB, maple.path("shared/plan.txt"), "deny");
  maple.connect();
  await maple.work();
  // Custom rules fail closed on drive paths, before the tool rule.
  if (process.platform === "win32") {
    expect(maple.files()).toEqual([]);
    expect(decisions.map(row => row.rule)).toEqual([words.id, words.id, words.id]);
  } else {
    expect(maple.files()).toEqual(["shared/plan.txt"]);
    expect(decisions.map(row => row.rule)).toEqual([tool.id, words.id]);
  }
});

it("a Refuse rule of the person, set during the sleep, writes nothing, says so once and keeps the file on the server", async () => {
  const { made, ownerApprovals, rows, cards, decisions } = world();
  const maple = asleep(made);
  const rule = folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), "deny");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(cards).toEqual([]);
  expect(rows).toEqual([{ ok: false, text: `Not returned to Maple, kept on the server: ${maple.path("guarded/plan.txt")} (your rule "${rule.description}" refuses it).` }]);
  expect(decisions).toEqual([expect.objectContaining({ threadId: THREAD, botId: BOT, tool: WRITE, decision: "auto-denied", source: "owner-rule-deny", rule: rule.id })]);
  expect(bundlesOnServer(made)).toHaveLength(1);
  expect(serverText(made)).toContain(PLAN);

  // Nothing is sent, said or journaled again while the rule stands.
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(rows).toHaveLength(1);
  expect(decisions).toHaveLength(1);

  // The person removes the rule: the file comes back at the next connection.
  expect(ownerApprovals.remove(ADA, rule.id)).toBe(true);
  maple.connect();
  await maple.work();
  expect(maple.text("guarded/plan.txt")).toBe(PLAN);
  expect(rows[1]).toEqual({ ok: true, text: `Back on Maple after its sleep: ${maple.path("guarded/plan.txt")}.` });
  expect(bundlesOnServer(made)).toEqual([]);
});

it.each(["native", "windows"])("an organization refusal applies to %s destinations as it does when awake", async (style) => {
  const { made, customRules, rows, cards, decisions } = world();
  const maple = desk(made);
  const path = (name: string) => style === "windows" ? win32.join("C:\\work", name) : maple.path(name);
  const guarded = path("guarded/plan.txt");
  const free = path("free/notes.txt");
  maple.connect();
  void maple.write(guarded, PLAN);
  void maple.write(free, PLAN);
  maple.sleep(1);
  const rule = customRules.addOrgRule({ when: `writing files in ${path("guarded")}`, behavior: "deny" });
  maple.connect();
  const windows = style === "windows" || process.platform === "win32";
  if (windows) {
    // As in custom-rules.security.test.ts, a drive path is unknown to
    // a folder rule. Both writes must stay on the server.
    expect(await maple.work(() => "drop")).toEqual([]);
    expect(maple.files()).toEqual([]);
    expect(rows).toEqual([
      { ok: false, text: `Not returned to Maple, kept on the server: your organization's rule "${rule.when}" refuses it: ${guarded}, ${free}.` },
    ]);
  } else {
    await maple.work();
    expect(maple.files()).toEqual(["free/notes.txt"]);
    expect(rows).toEqual([
      { ok: true, text: `Back on Maple after its sleep: ${free}.` },
      { ok: false, text: `Not returned to Maple, kept on the server: ${guarded} (your organization's rule "${rule.when}" refuses it).` },
    ]);
  }
  expect(cards).toEqual([]);
  const denied = expect.objectContaining({ decision: "auto-denied", source: "custom-rule-deny", rule: rule.id });
  expect(decisions).toEqual(windows ? [denied, denied] : [denied]);
  expect(bundlesOnServer(made)).toHaveLength(1);
});

it("the person's Refuse rule in their own words holds too", async () => {
  const { made, customRules, rows } = world();
  const maple = asleep(made);
  const rule = customRules.add({ ownerId: ADA, botId: null, when: `writing files in ${maple.path("guarded")}`, behavior: "deny" });
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(rows).toEqual([{ ok: false, text: `Not returned to Maple, kept on the server: ${maple.path("guarded/plan.txt")} (your rule "${rule.when}" refuses it).` }]);
});

it("an Ask first rule raises the card in the conversation, and nothing is sent before the answer", async () => {
  const { made, customRules, rows, cards } = world();
  const maple = asleep(made);
  const rule = customRules.addOrgRule({ when: `writing files in ${maple.path("guarded")}`, behavior: "ask" });
  // Nobody answers: the card waits, the computer receives nothing, nothing is said.
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(cards).toEqual([{
    threadId: THREAD, botId: BOT, tool: WRITE, once: true, lidReturn: true, destinationAnswerer: ADA, toolInput: JSON.stringify({ path: maple.path("guarded/plan.txt") }),
    summary: `Write ${maple.path("guarded/plan.txt")} on Maple, a file that returns after its sleep. Your organization's rule "${rule.when}" asks first.`,
  }]);
  expect(maple.files()).toEqual([]);
  expect(maple.seen).toEqual([]);
  expect(rows).toEqual([]);
  expect(bundlesOnServer(made)).toHaveLength(1);
});

it("a yes to the Ask first card writes the file", async () => {
  const { made, customRules, rows, cards, answers } = world();
  const maple = asleep(made);
  customRules.add({ ownerId: ADA, botId: null, when: `writing files in ${maple.path("guarded")}`, behavior: "ask" });
  answers.push("allow");
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(1);
  expect(maple.text("guarded/plan.txt")).toBe(PLAN);
  expect(rows).toEqual([{ ok: true, text: `Back on Maple after its sleep: ${maple.path("guarded/plan.txt")}.` }]);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("a no to the Ask first card keeps the file on the server, says so once, and is not asked again at each connection", async () => {
  const { made, ownerApprovals, rows, cards, answers, decisions } = world();
  const maple = asleep(made);
  const rule = folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), "ask");
  answers.push("deny");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(cards).toHaveLength(1);
  expect(rows).toEqual([{ ok: false, text: `Not returned to Maple, kept on the server: ${maple.path("guarded/plan.txt")} (you answered no to the card of your rule "${rule.description}").` }]);
  expect(decisions).toEqual([]);
  expect(serverText(made)).toContain(PLAN);

  answers.push("allow");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(cards).toHaveLength(1);
  expect(rows).toHaveLength(1);
  expect(maple.files()).toEqual([]);

  // The rule goes: nothing asks any more, the file comes back.
  ownerApprovals.remove(ADA, rule.id);
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(1);
  expect(maple.text("guarded/plan.txt")).toBe(PLAN);
});

it("an Ask first card nobody answered is raised again at the next connection", async () => {
  const { made, customRules, rows, cards, answers } = world();
  const maple = asleep(made, ["guarded/plan.txt", "guarded/second.txt"]);
  customRules.addOrgRule({ when: `writing files in ${maple.path("guarded")}`, behavior: "ask" });
  maple.connect();
  expect(await maple.work()).toEqual([]);
  // One card, not one per file, while nobody answers.
  expect(cards).toHaveLength(1);
  answers.push("allow");
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(2);
  expect(maple.files()).toEqual(["guarded/plan.txt", "guarded/second.txt"]);
  expect(rows).toHaveLength(1);
});

it("the rules judge the final path: the name beside a file that is there", async () => {
  const { made, ownerApprovals, rows } = world();
  const maple = asleep(made);
  // The person made a file at that name during the sleep, and refuses writes of the name beside it.
  mkdirSync(maple.path("guarded"));
  writeFileSync(maple.path("guarded/plan.txt"), "her own plan\n");
  const beside = maple.path("guarded/plan-2.txt");
  ownerApprovals.add({ ownerId: ADA, botId: null, tool: "sagax-desktop__write_file", scope: { path: beside }, behavior: "deny", description: "never plan-2" });
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["guarded/plan.txt"]);
  expect(maple.text("guarded/plan.txt")).toBe("her own plan\n");
  expect(rows).toEqual([{ ok: false, text: `Not returned to Maple, kept on the server: ${beside} (your rule "never plan-2" refuses it).` }]);
  expect(bundlesOnServer(made)).toHaveLength(1);
});

it("Refuse wins over Ask first, and no card is raised for a file a rule refuses", async () => {
  const { made, customRules, ownerApprovals, cards, rows } = world();
  const maple = asleep(made);
  customRules.addOrgRule({ when: `writing files in ${maple.path("guarded")}`, behavior: "ask" });
  folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), "deny");
  // The computer asks every time too: its own card is not raised for a write that will not go.
  made.bridges.setAccess(ADA, "Maple", "ask");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(cards).toEqual([]);
  expect(made.asked).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(rows).toHaveLength(1);
});

it("an allow rule and another person's rules change nothing", async () => {
  const { made, customRules, ownerApprovals, cards, rows } = world();
  const maple = asleep(made);
  folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), "allow");
  folderRule(ownerApprovals, BOB, maple.path("guarded/plan.txt"), "deny");
  customRules.add({ ownerId: BOB, botId: null, when: `writing files in ${maple.path("guarded")}`, behavior: "deny" });
  maple.connect();
  await maple.work();
  expect(cards).toEqual([]);
  expect(maple.text("guarded/plan.txt")).toBe(PLAN);
  expect(rows).toEqual([{ ok: true, text: `Back on Maple after its sleep: ${maple.path("guarded/plan.txt")}.` }]);
});

it("the computer's own setting still applies after a rule's card: Ask every time raises its card too", async () => {
  const { made, customRules, cards, answers } = world();
  const maple = asleep(made);
  customRules.addOrgRule({ when: `writing files in ${maple.path("guarded")}`, behavior: "ask" });
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = false;
  answers.push("allow");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(cards).toHaveLength(1);
  expect(made.asked).toHaveLength(1);
  expect(maple.files()).toEqual([]);
  expect(bundlesOnServer(made)).toHaveLength(1);
});

it("Never allow raises no card of a rule: nothing can be written there", async () => {
  const { made, customRules, cards, rows } = world();
  const maple = asleep(made);
  customRules.addOrgRule({ when: `writing files in ${maple.path("guarded")}`, behavior: "ask" });
  made.bridges.setAccess(ADA, "Maple", "never");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(cards).toEqual([]);
  expect(rows).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(bundlesOnServer(made)).toHaveLength(1);
});

it("another rule that holds the file later is news: it is said, once", async () => {
  const { made, customRules, ownerApprovals, rows } = world();
  const maple = asleep(made);
  const own = folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), "deny");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(rows).toHaveLength(1);
  // The person drops their rule; the organization sets one of its own.
  ownerApprovals.remove(ADA, own.id);
  const org = customRules.addOrgRule({ when: `writing files in ${maple.path("guarded")}`, behavior: "deny" });
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(rows[1]).toEqual({ ok: false, text: `Not returned to Maple, kept on the server: ${maple.path("guarded/plan.txt")} (your organization's rule "${org.when}" refuses it).` });
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(rows).toHaveLength(2);
  expect(maple.files()).toEqual([]);
});

it("a file a rule holds is no yes to the computer's own card: an earlier no still stands", async () => {
  const { made, ownerApprovals, rows } = world();
  const maple = asleep(made);
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = false;
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(made.asked).toHaveLength(1);
  // The computer is allowed for a while, but a rule holds the file: nothing is sent.
  const rule = folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), "deny");
  made.bridges.setAccess(ADA, "Maple", "always");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(rows.at(-1)!.text).toContain("refuses it");
  // Back to Ask every time, the rule gone: no write went through meanwhile, so their no was never answered over.
  ownerApprovals.remove(ADA, rule.id);
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = true;
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(made.asked).toHaveLength(1);
  expect(maple.files()).toEqual([]);
  made.bridges.setAccess(ADA, "Maple", "always");
  maple.connect();
  await maple.work();
  expect(maple.text("guarded/plan.txt")).toBe(PLAN);
});

function capture(maple: Desk, names: string[], threadId = THREAD, sequence = 1) {
  captureSleepWork({
    handoffRoot: maple.world.root, person: ADA, computerId: maple.tag, sequence,
    jobs: names.map((name, i) => ({
      id: String(i), botId: BOT, threadId, sent: false,
      operation: { action: "write_file", path: maple.path(name), content: PLAN },
    })),
  });
}

it.each(["allow", "deny"] as const)("one %s covers all twenty listed files and no bytes are in the card", async (answer) => {
  const { made, cards, answers, ownerApprovals } = world();
  const maple = desk(made);
  maple.connect();
  const files = Array.from({ length: 20 }, (_, i) => `reports/${i}.txt`);
  capture(maple, files);
  folderRule(ownerApprovals, ADA, maple.path(files[0]!), "ask");
  answers.push(answer);
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(1);
  expect(JSON.parse(cards[0]!.toolInput)).toEqual({ returnPaths: files.map(name => maple.path(name)) });
  expect(cards[0]!.summary).toContain("20");
  expect(maple.files()).toEqual(answer === "allow" ? files.sort() : []);
  expect(bundlesOnServer(made)).toHaveLength(answer === "allow" ? 0 : 1);
});

it("another conversation waits for both rule groups on the same computer", async () => {
  const { made, leaf, cards, ownerApprovals } = world();
  const maple = desk(made);
  maple.connect();
  for (const folder of ["one", "two"]) folderRule(ownerApprovals, ADA, maple.path(folder, "a.txt"), "ask");
  const files = ["one/a.txt", "one/b.txt", "two/a.txt", "two/b.txt"];
  capture(maple, files, "a");
  capture(maple, ["one/c.txt", "one/d.txt"], "b");
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  leaf.confirmHeldCard = async card => {
    cards.push(card);
    if (card.threadId === "a") await waiting;
    return JSON.parse(card.toolInput).returnPaths.includes(maple.path("two/a.txt")) ? "deny" : "allow";
  };
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual([]);
  expect(cards).toHaveLength(2);
  release();
  await maple.work();
  expect(maple.files()).toEqual(["one/a.txt", "one/b.txt", "one/c.txt", "one/d.txt"]);
  expect(cards).toHaveLength(3);
});

it("a later sleep gets its own decision even while the first card waits", async () => {
  const { made, leaf, cards, ownerApprovals } = world();
  const maple = asleep(made, ["one/a.txt", "one/b.txt"]);
  folderRule(ownerApprovals, ADA, maple.path("one/a.txt"), "ask");
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  leaf.confirmHeldCard = async card => {
    cards.push(card);
    if (card.toolInput.includes("later.txt")) return "deny";
    await waiting;
    return "allow";
  };
  maple.connect();
  await maple.work();
  capture(maple, ["one/later.txt"], THREAD, 2);
  release();
  await maple.work();
  expect(maple.files()).toEqual(["one/a.txt", "one/b.txt"]);
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(2);
  expect(maple.has("one/later.txt")).toBe(false);
});

it("a rule that becomes Refuse during the wait stops the group", async () => {
  const { made, leaf, ownerApprovals } = world();
  const maple = asleep(made, ["one/a.txt", "one/b.txt"]);
  const rule = folderRule(ownerApprovals, ADA, maple.path("one/a.txt"), "ask");
  leaf.confirmHeldCard = async () => {
    ownerApprovals.remove(ADA, rule.id);
    folderRule(ownerApprovals, ADA, maple.path("one/a.txt"), "deny");
    return "allow";
  };
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual([]);
});

it("a group denial survives a lost connection on an earlier write", async () => {
  const { made, ownerApprovals, cards, answers } = world();
  const maple = asleep(made, ["first.txt", "reports/a.txt", "reports/b.txt"]);
  folderRule(ownerApprovals, ADA, maple.path("reports/a.txt"), "ask");
  answers.push("deny");
  maple.connect();
  await maple.work(() => "drop");
  maple.quit();
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(1);
  expect(maple.files()).toEqual(["first.txt"]);
});

it("one yes covers twenty taken names under the same rule", async () => {
  const { made, cards, answers, ownerApprovals } = world();
  const maple = desk(made);
  maple.connect();
  const files = Array.from({ length: 20 }, (_, i) => `reports/${i}.txt`);
  capture(maple, files);
  mkdirSync(maple.path("reports"));
  for (const file of files) writeFileSync(maple.path(file), "original");
  folderRule(ownerApprovals, ADA, maple.path(files[0]!), "ask");
  answers.push(...files.map(() => "allow" as const), "allow");
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(1);
  for (const file of files) {
    expect(maple.text(file)).toBe("original");
    expect(maple.text(file.replace(".txt", "-2.txt"))).toBe(PLAN);
  }
});

it.each(["allow", "deny", "reconnect"] as const)("two bots share one card per rule in the same conversation and sleep (%s)", async answer => {
  const { made, leaf, cards, answers, ownerApprovals } = world();
  const maple = desk(made);
  maple.connect();
  leaf.store.bot = id => ({ id, name: id === BOT ? "Scribe" : "Scout", modelSelection: { instanceId: "local" } });
  const files = ["reports/a.txt", "reports/b.txt"];
  captureSleepWork({
    handoffRoot: made.root, person: ADA, computerId: maple.tag, sequence: 1,
    jobs: files.map((name, i) => ({
      id: String(i), botId: i ? "other" : BOT, threadId: THREAD, sent: false,
      operation: { action: "write_file", path: maple.path(name), content: PLAN },
    })),
  });
  folderRule(ownerApprovals, ADA, maple.path(files[0]!), "ask");
  if (answer === "reconnect") {
    let expire!: () => void;
    const pending = new Promise<"timeout">(resolve => { expire = () => resolve("timeout"); });
    const confirm = leaf.confirmHeldCard;
    leaf.confirmHeldCard = async request => { cards.push(request); return pending; };
    maple.connect();
    await maple.work();
    expect(cards).toHaveLength(1);
    cards.length = 0;
    leaf.confirmHeldCard = confirm;
    maple.connect();
    expire();
  } else {
    answers.push(answer, answer);
    maple.connect();
  }
  await maple.work();
  expect(cards).toHaveLength(1);
  expect(cards[0]!.summary).toContain("Scribe");
  expect(cards[0]!.summary).toContain("Scout");
  expect(JSON.parse(cards[0]!.toolInput).returnPaths.sort()).toEqual(files.map(name => maple.path(name)));
  expect(maple.files()).toEqual(answer === "allow" ? files : []);
});

it.each(["ask", "deny"] as const)("a different %s rule still guards the sibling after a yes", async behavior => {
  const { made, ownerApprovals, cards, answers } = world();
  const maple = asleep(made);
  mkdirSync(maple.path("guarded"));
  writeFileSync(maple.path("guarded/plan.txt"), "original");
  const beside = maple.path("guarded/plan-2.txt");
  ownerApprovals.add({ ownerId: ADA, botId: BOT, tool: "sagax-desktop__write_file", scope: { path: beside }, behavior, description: "check the copy" });
  folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), "ask");
  answers.push("allow", "deny");
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(behavior === "ask" ? 2 : 1);
  if (behavior === "ask") expect(JSON.parse(cards[1]!.toolInput)).toEqual({ path: beside });
  expect(maple.files()).toEqual(["guarded/plan.txt"]);
});

it("two sleeps targeting the same path never open concurrent rule cards", async () => {
  const { made, customRules, leaf, cards } = world();
  const maple = asleep(made);
  captureSleepWork({
    handoffRoot: made.root, person: ADA, computerId: maple.tag, sequence: 2,
    jobs: [{ id: "second", botId: BOT, threadId: THREAD, sent: false,
      operation: { action: "write_file", path: maple.path("guarded/plan.txt"), content: "updated", encoding: "utf8" } }],
  });
  expect(bundlesOnServer(made)).toHaveLength(2);
  customRules.addOrgRule({ when: `writing files in ${maple.path("guarded")}`, behavior: "ask" });
  let decline!: () => void;
  const pending = new Promise<"deny">(resolve => { decline = () => resolve("deny"); });
  leaf.confirmHeldCard = async request => { cards.push(request); return pending; };
  maple.connect();
  await maple.work();
  const simultaneous = cards.length;
  decline();
  await maple.work();
  expect(simultaneous).toBe(1);
  expect(cards).toHaveLength(2);
  expect(maple.files()).toEqual([]);
});

it("applies the original turn's rule even after the conversation moves on", async () => {
  const { made, leaf, customRules, rows } = world();
  let start = "routine";
  Object.assign(leaf, { turnStartFor: () => start });
  const maple = asleep(made);
  start = "person";
  customRules.add({ ownerId: ADA, botId: null, startedBy: "routine", when: `writing files in ${maple.path("guarded")}`, behavior: "deny" });
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(rows[0]?.ok).toBe(false);
});

it("recognizes a completed write before reporting a new write refusal", async () => {
  const { made, customRules, rows } = world();
  const maple = desk(made);
  maple.connect();
  void maple.write(maple.path("guarded/plan.txt"), PLAN);
  await maple.run((await maple.take())!.operation);
  maple.sleep(1);
  customRules.add({ ownerId: ADA, botId: null, when: `writing files in ${maple.path("guarded")}`, behavior: "deny" });
  maple.connect();
  expect((await maple.work()).some(job => job.action === "write_file")).toBe(false);
  expect(rows[0]?.ok).toBe(true);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("does not repeat the first card after declining a different rule on the sibling", async () => {
  const { made, cards, answers, ownerApprovals } = world();
  const maple = asleep(made);
  mkdirSync(maple.path("guarded"));
  writeFileSync(maple.path("guarded/plan.txt"), "original");
  for (const name of ["plan.txt", "plan-2.txt"]) {
    ownerApprovals.add({ ownerId: ADA, botId: null, tool: "sagax-desktop__write_file", scope: { path: maple.path("guarded/" + name) }, behavior: "ask", description: name });
  }
  answers.push("allow", "deny");
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(2);
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(cards).toHaveLength(2);
  expect(maple.files()).toEqual(["guarded/plan.txt"]);
});

it("does not send a pending write to an older app that connects during rule review", async () => {
  const { made, leaf, customRules, cards } = world();
  const maple = asleep(made);
  customRules.addOrgRule({ when: `writing files in ${maple.path("guarded")}`, behavior: "ask" });
  let approve!: () => void;
  const answer = new Promise<"allow">(resolve => { approve = () => resolve("allow"); });
  leaf.confirmHeldCard = async request => { cards.push(request); return answer; };
  const notices: string[] = [];
  Object.assign(leaf.store, { appendMessage: (_: string, message: { text: string }) => notices.push(message.text) });
  maple.connect();
  await maple.work();
  expect(cards).toHaveLength(1);
  maple.older = true;
  maple.connect();
  approve();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(notices).toEqual([expect.stringContaining("Update the app")]);
  expect(bundlesOnServer(made)).toHaveLength(1);
});

it.each(["deny", "ask"] as const)("resumes the sibling after a %s rule and a lost write reply", async behavior => {
  const { made, ownerApprovals, answers } = world();
  const maple = asleep(made);
  mkdirSync(maple.path("guarded"));
  writeFileSync(maple.path("guarded/plan.txt"), "original");
  const rule = folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), behavior);
  if (behavior === "ask") answers.push("deny", "allow", "allow");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  const [file] = made.bridges.keptFiles(ADA, THREAD);
  if (behavior === "deny") {
    ownerApprovals.remove(ADA, rule.id);
    maple.connect();
  } else {
    expect(made.bridges.changeKept(ADA, THREAD, [file!.id], "retry")).toBe(true);
  }
  await maple.work(async operation => {
    if (operation.action === "write_file" && operation.path === maple.path("guarded/plan-2.txt")) {
      await maple.run(operation);
      return "drop";
    }
  });
  expect(maple.text("guarded/plan-2.txt")).toBe(PLAN);
  maple.quit();
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["guarded/plan-2.txt", "guarded/plan.txt"]);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("records Refuse without asking for computer access to check a sent file", async () => {
  const { made, ownerApprovals, rows, decisions } = world();
  const maple = desk(made);
  maple.connect();
  void maple.write(maple.path("guarded/plan.txt"), PLAN);
  expect(await maple.take()).toBeTruthy();
  maple.sleep(1);
  const rule = folderRule(ownerApprovals, ADA, maple.path("guarded/plan.txt"), "deny");
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = false;
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(made.asked).toHaveLength(0);
  expect(rows[0]?.text).toContain(rule.description);
  expect(decisions).toMatchObject([{ decision: "auto-denied", rule: rule.id }]);
});
