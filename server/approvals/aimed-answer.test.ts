// The answer a text asks for: the person's card shows which bot asks and what, whole; "always" keeps that action of that
// bot and nothing else, and what was kept before it named its card answers nothing (D-20261222-102).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { ENGLISH_WORDS } from "../../shared/approval-describe.ts";
import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { createConfirmHeldCard } from "../index-leaves/confirmHeldCard.ts";
import { createKeptCardRule } from "../index-leaves/keptCardRule.ts";
import { unprovenActionRefusal } from "../request-pipeline/unproven-action.ts";
import { settleSafetyHold } from "../safety/safety-review.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { sentLine } from "./aimed-answer.ts";
import { serverApprovalWords } from "./approval-words.ts";
import { OwnerApprovalStore } from "./owner-approval-store.ts";
import { wholeCallDigest } from "./owner-approval.ts";
import { cardRef, createPrimaryApprovals, type PrimaryCard } from "./primary-approvals.ts";
import { exactCandidate, keepWaitingCall } from "./unproven-rule.ts";

const dir = mkdtempSync(join(tmpdir(), "sagax-aimed-answer-"));
afterAll(() => removeTempDir(dir));
const BOTS: Record<string, string> = { main: "Nimbus", quill: "Quill", ledger: "Ledger", namesake: "Quill" };
let calls = 0;

interface Waiting { bot?: string; threadId?: string; command?: string; cwd?: string; card?: Record<string, unknown>; at?: number; confidential?: true; answers?: true; input?: string; tool?: string }
/** Ada's Primary Bot in a text's turn, with the cards that wait on her. */
function setting(says: string, language = "en") {
  const store = new OwnerApprovalStore(join(dir, `${++calls}.json`));
  const messages = new Map<string, any[]>([["t-main", [{ id: "m-1", role: "user", kind: "text", text: says, at: 100_000, unproven: true }]]]);
  const pending: PrimaryCard[] = [];
  let source = "number-a";
  const wait = (requestId: string, { bot = "quill", card, threadId = card ? `t-${bot}-${++calls}` : `t-${bot}`, command = "rm -rf reports", cwd, at = 1_000, confidential, answers, tool = "mcp__box__run_command", input = JSON.stringify({ command }) }: Waiting = {}) => {
    const whole = card ?? { title: "Approval needed", subtitle: command, tool, toolInput: input };
    messages.set(threadId, [...messages.get(threadId) ?? [], { id: `row-${requestId}`, role: "bot", kind: "options", card: { ...whole, requestId } }]);
    if (!card) keepWaitingCall(threadId, requestId, { tool, input, ...(cwd ? { cwd } : {}) });
    pending.push({ threadId, requestId, botId: bot, botName: BOTS[bot]!, at, title: `Allow ${BOTS[bot]} to run a command?`, line: "…", kind: "permission", needsKey: false, options: ["allow", "deny", "always_allow", "answer"], ...(confidential ? { confidential } : {}), ...(answers ? { answers } : {}) });
    return cardRef(threadId, requestId);
  };
  const settle = (requestId: string) => { pending.splice(pending.findIndex((card) => card.requestId === requestId), 1); };
  const turn = () => ({ botId: "main", botName: "Nimbus", person: "pr_ada", message: { id: "m-1", text: says, at: 100_000 } });
  const service = createPrimaryApprovals({ turn: () => ({ status: 403, code: "unproven_line", error: "" }), aims: turn, pending: () => [...pending], respond: async () => ({ status: 200, body: {} }), customRule: async () => ({ status: 200, body: {} }), dropCustomRule: async () => {}, cancel: async () => ({ status: 200, body: {} }), audit: () => {} });
  const host: Record<string, any> = {
    DATA_DIR: dir, appendDecision: () => {}, deliverableNotification: () => ({}), notify: () => {}, autoAnswerStepUp: () => [],
    store: {
      bot: (id: string) => ({ id, name: BOTS[id] }), botByThread: () => ({ id: "main", name: "Nimbus" }), messagesFor: (threadId: string) => messages.get(threadId) ?? [], taskByThread: () => undefined,
      appendMessage: (threadId: string, row: any) => { const message = { id: `row-${messages.get(threadId)!.length}`, ...row }; messages.get(threadId)!.push(message); return message; },
      patchMessage: () => {},
    },
    approvalOwnerId: () => "pr_ada", languageOfPerson: () => language, serverApprovalWords, ownerApprovals: store,
    botmailConfined: { asks: () => true, unprovenBy: () => source }, securityKeys: { required: () => [] },
    directRequestOwners: new Map([["t-main", { messageId: "m-1" }]]), primaryApprovals: () => service,
  };
  Object.assign(host, createKeptCardRule(() => host), { confirmHeldCard: undefined });
  host.confirmHeldCard = createConfirmHeldCard(() => host);
  const rows = () => messages.get("t-main")!;
  const cards = () => rows().filter((row) => row.kind === "options");
  /** That request, up to its card or its answer. */
  const asks = async (args: Record<string, unknown>, id = `call-${++calls}`) => {
    const known = cards().length;
    const body: Record<string, unknown> = { ...args };
    const answer = unprovenActionRefusal(host, { capability: { kind: "agents", botId: "main", threadId: "t-main", generation: "g-1" }, headers: { [AGENT_TOOL_HEADER]: "sagax_approvals", [AGENT_TOOL_CALL_HEADER]: id }, path: "/api/internal/approvals", method: "POST", body });
    let done = false;
    void answer.then(() => { done = true; });
    await expect.poll(() => done || cards().length > known).toBe(true);
    const card = cards()[known]?.card;
    return { body, answer, card, yes: () => settleSafetyHold(card.requestId, "allow"), always: () => { store.add({ ownerId: "pr_ada", botId: "main", behavior: "allow", ...card.ownerRule }); return settleSafetyHold(card.requestId, "allow"); }, no: () => settleSafetyHold(card.requestId, "deny") };
  };
  return { wait, settle, asks, rows, store, messages, from: (number: string) => { source = number; } };
}
const SAYS = "Approve what Quill asks.";
/** A write held by the server, with all it is asked with. */
const HELD = { title: "Approval needed", subtitle: "Create a ticket", tool: "tickets_write", toolInput: JSON.stringify({ body: "Printer" }), ownerRule: { tool: "safety:tickets_write", scope: { action: "go:create" }, description: "", from: "hold" } };
const ALLOW = { action: "answer", decision: "allow", quote: SAYS };

describe("an answer that a text asks for", () => {
  it.each([["en", "Allow Nimbus to approve a request from Quill?"], ["fr", "Autoriser Nimbus à approuver une demande du bot Quill ?"]])("shows the bot and the whole of what it asks (%s), and goes to that card only", async (language, title) => {
    const h = setting(SAYS, language);
    const ref = h.wait("r-1");
    const asked = await h.asks(ALLOW);
    expect(asked.card).toMatchObject({ tool: "agents__sagax_approvals", plain: { title }, ownerRule: { from: "unproven" } });
    for (const said of [asked.card.subtitle, asked.card.plain.line, asked.card.ownerRule.description]) expect(said).toContain("rm -rf reports");
    expect(JSON.parse(asked.card.toolInput)).toMatchObject({ quote: SAYS, target: { bot: "Quill", arguments: { command: "rm -rf reports" } } });
    // a newer card of that bot meanwhile is not the one she allowed
    h.wait("r-2", { command: "rm -rf archives", at: 150_000 });
    asked.yes();
    expect(await asked.answer).toBe("allowed");
    expect(asked.body.card).toBe(ref);
  });

  it("says what each answer does", async () => {
    const h = setting("Always approve what Quill asks. No, deny it, cancel it. Answer Tuesday.");
    h.wait("r-1");
    const phrase = async (args: Record<string, unknown>) => { const asked = await h.asks(args); asked.no(); await asked.answer; return asked.card.plain; };
    expect((await phrase({ action: "answer", decision: "always_allow", quote: "Always approve what Quill asks" })).action).toBe("approve a request from Quill and always allow it from now on");
    expect((await phrase({ action: "answer", decision: "deny", quote: "deny it" })).action).toBe("deny a request from Quill");
    expect((await phrase({ action: "cancel", quote: "cancel it" })).action).toBe("stop what Quill is doing");
    const replied = await phrase({ action: "answer", decision: "answer", quote: "Answer Tuesday", text: "Tuesday" });
    expect(replied.action).toBe("answer a question from Quill");
    expect(replied.line).toContain("Tuesday");
  });

  it("answers nothing once the card was answered or says something else", async () => {
    for (const change of ["answered", "rewritten"]) {
      const h = setting(SAYS);
      h.wait("r-1");
      const asked = await h.asks(ALLOW);
      if (change === "answered") h.settle("r-1");
      else h.messages.get("t-quill")![0].card.subtitle = "rm -rf archives";
      asked.yes();
      expect(await asked.answer, change).toMatchObject({ status: 409 });
      expect(h.rows().some((row) => row.attention), change).toBe(false);
    }
  });

  it("always is that action of that bot, from that number, and that answer", async () => {
    const h = setting("Approve what Quill asks. Deny what Quill asks. Approve what Ledger asks.");
    h.wait("r-1");
    const first = await h.asks(ALLOW);
    first.always();
    expect(await first.answer).toBe("allowed");
    h.settle("r-1");
    /** Whether that request, for that card, is answered with none for her. */
    const kept = async (waiting: Waiting, args: Record<string, unknown> = ALLOW) => {
      const id = `r-${++calls}`;
      const card = h.wait(id, waiting);
      const asked = await h.asks({ ...args, card });
      if (asked.card) asked.no();
      await asked.answer;
      h.settle(id);
      return !asked.card;
    };
    expect(await kept({}), "the same").toBe(true);
    expect(await kept({ threadId: "t-quill-2" }), "the same, in another conversation of that bot").toBe(true);
    expect(await kept({ command: "rm -rf archives" }), "another command").toBe(false);
    expect(await kept({ tool: "mcp__box__run_elsewhere" }), "another tool").toBe(false);
    expect(await kept({ cwd: "/work/other" }), "another folder").toBe(false);
    expect(await kept({ bot: "ledger" }, { ...ALLOW, quote: "Approve what Ledger asks" }), "another bot").toBe(false);
    expect(await kept({ bot: "namesake" }), "another bot of that name").toBe(false);
    expect(await kept({}, { ...ALLOW, decision: "deny", quote: "Deny what Quill asks" }), "another answer").toBe(false);
    h.from("number-b");
    expect(await kept({}), "another number").toBe(false);
    h.from("number-a");
    expect(await kept({}), "still the same").toBe(true);
  });

  it("always is that reply to the letter, though two of them read the same on the card", async () => {
    const start = "the order goes out as planned with every item of the list and nothing else ".repeat(5).trim();
    expect(start.length).toBeGreaterThan(300);
    const h = setting(`Answer: ${start} today. Answer: ${start} tomorrow.`);
    const reply = async (day: string) => {
      const id = `r-${++calls}`;
      h.wait(id);
      const asked = await h.asks({ action: "answer", decision: "answer", quote: "Answer", text: `${start} ${day}` });
      h.settle(id);
      return asked;
    };
    const first = await reply("today");
    first.always();
    await first.answer;
    expect((await reply("today")).card, "the same reply").toBeUndefined();
    const other = await reply("tomorrow");
    expect(other.card, "another end").toBeTruthy();
    expect(other.card.plain.line).toBe(first.card.plain.line);
    expect(JSON.parse(other.card.toolInput).text).toMatch(/tomorrow$/);
    other.no();
  });

  it("the engine's own shell with no folder said is kept for its conversation", async () => {
    const h = setting(SAYS);
    h.wait("r-1", { tool: "Bash" });
    const first = await h.asks(ALLOW);
    first.always();
    await first.answer;
    h.settle("r-1");
    h.wait("r-2", { tool: "Bash" });
    expect((await h.asks(ALLOW)).card).toBeUndefined();
    h.settle("r-2");
    h.wait("r-3", { tool: "Bash", threadId: "t-quill-2" });
    const elsewhere = await h.asks(ALLOW);
    expect(elsewhere.card).toBeTruthy();
    elsewhere.no();
  });

  it("offers once only when what the card asks is not known whole, and no rule answers it", async () => {
    const asks: Waiting[] = [{ input: JSON.stringify({ command: "curl", token: "«redacted 24 chars»" }) }, { card: { title: "Approval needed", subtitle: "Something held" } }, { card: { ...HELD, toolInput: JSON.stringify({ body: "«redacted 24 chars»" }) } }, { confidential: true }];
    for (const waiting of asks) {
      const h = setting(SAYS);
      h.wait("r-1", waiting);
      const asked = await h.asks(ALLOW);
      expect(asked.card, JSON.stringify(waiting)).toBeTruthy();
      expect(asked.card.ownerRule, JSON.stringify(waiting)).toBeUndefined();
      if (waiting.confidential) expect(JSON.stringify(asked.card)).not.toContain("reports");
      asked.no();
    }
    // a proposal, a question and a card that a text drew are read whole
    for (const card of [HELD, { title: "Approval needed", subtitle: "Open a conversation", ownerRule: { tool: "act", scope: { call: "abc", source: "number-a" }, description: "", from: "unproven" } }, { title: "Routine", routineRequest: { operation: { action: "create", name: "Digest" } } }, { title: "Question", questionRequest: { questions: [{ question: "Which day?" }] } }]) {
      const h = setting(SAYS);
      h.wait("r-1", { card });
      const asked = await h.asks(ALLOW);
      expect(asked.card.ownerRule).toMatchObject({ from: "unproven" });
      asked.no();
    }
  });

  it("a rule kept before the card named what it answers has no effect", async () => {
    const h = setting(SAYS);
    h.wait("r-1");
    const summary = "Uses Agents.";
    h.store.add({ ownerId: "pr_ada", botId: "main", behavior: "allow", ...exactCandidate({ tool: "safety:agents__sagax_approvals", scope: { action: wholeCallDigest(summary) }, description: summary }, { tool: "agents__sagax_approvals", input: ALLOW }, "number-a", ENGLISH_WORDS) });
    expect(h.store.rulesOf("pr_ada", "main")).toHaveLength(1);
    const asked = await h.asks(ALLOW);
    expect(asked.card).toBeTruthy();
    asked.no();
    expect(await asked.answer).toMatchObject({ status: 403 });
  });

  it("answers nothing when the card is not clear, and says so once", async () => {
    const cases: Array<[string, (h: ReturnType<typeof setting>) => string | undefined]> = [
      ["none waits", () => undefined],
      ["a card that does not exist", (h) => { h.wait("r-1"); return "c0000000"; }],
      ["another bot's is the latest", (h) => { h.wait("r-1"); h.wait("r-2", { bot: "ledger", at: 5_000 }); return undefined; }],
      ["another bot's is named", (h) => { h.wait("r-1"); return h.wait("r-2", { bot: "ledger", at: 5_000 }); }],
      ["the card of such an answer itself", (h) => h.wait("r-1", { answers: true })],
      ["raised after the line", (h) => h.wait("r-1", { at: 200_000 })],
    ];
    for (const [what, wait] of cases) {
      const h = setting(SAYS);
      const card = wait(h);
      for (let time = 0; time < 2; time += 1) {
        const asked = await h.asks({ ...ALLOW, ...(card ? { card } : {}) });
        expect(asked.card, what).toBeUndefined();
        expect(await asked.answer, what).toMatchObject({ status: 409, body: { code: "unproven_not_clear" } });
      }
      const told = h.rows().filter((row) => row.attention);
      expect(told, what).toHaveLength(1);
      expect(told[0].text, what).toContain("not clear which one");
    }
  });

  it("a request its words do not ask for is refused with no card", async () => {
    const h = setting(`${SAYS} Always approve what Quill asks.`);
    h.wait("r-1");
    for (const [args, code] of [[{ action: "answer", decision: "allow" }, "no_quote"], [{ ...ALLOW, decision: "always_allow" }, "not_asked"], [{ ...ALLOW, decision: "cancel" }, "decision"], [{ ...ALLOW, decision: "always_deny" }, "not_asked"], [{ action: "answer", decision: "always_allow_this", quote: "Always approve what Quill asks" }, "option_unknown"]] as const) {
      const asked = await h.asks(args);
      expect(asked.card).toBeUndefined();
      expect(await asked.answer).toMatchObject({ body: { code } });
    }
    expect(h.rows().some((row) => row.attention)).toBe(false);
  });
});

describe("the card of a line a bot would write in the person's name", () => {
  const host = (language: string) => ({
    store: { bot: (id: string) => (id === "quill" ? { name: "Quill" } : null), group: (id: string) => (id === "room" ? { name: "Office" } : null) },
    ruleWordsFor: () => serverApprovalWords(language),
  });
  const route = (path: string, body: unknown) => ({ kind: "route" as const, method: "POST", path, body });

  it.each([["en", "Allow Nimbus to say this to Quill in your name?"], ["fr", "Autoriser Nimbus à dire ceci au bot Quill en ton nom ?"]])("names the bot and shows the words (%s)", (language, title) => {
    const long = `Tidy up.\n${"and then some more ".repeat(60)}`;
    for (const target of [route("/api/bots/quill/messages", { text: long, busyMode: "after" }), route("/api/bots/quill/messages/m-1/edit", { text: long }), { kind: "ui" as const, command: "send", input: { botId: "quill", text: long }, action: {}, write: true }]) {
      const card = sentLine(host(language), "t-main", "Nimbus", target)!;
      expect(card.plain.title).toBe(title);
      expect(card.line).toMatch(/^Tidy up\. and then/);
      expect(JSON.parse(card.toolInput)).toMatchObject({ target: { bot: "Quill" }, text: long });
      expect(card.rule).toContain("Quill");
      expect(card.rule).toContain("Tidy up.");
    }
  });

  it("names the room, and is no card of its own for an act that writes no words, or to nobody known", () => {
    const h = host("en");
    for (const path of ["messages", "scheduled-messages"]) expect(sentLine(h, "t-main", "Nimbus", route(`/api/groups/room/${path}`, { text: "Hello" }))!.plain.title).toBe("Allow Nimbus to say this in Office in your name?");
    expect(sentLine(h, "t-main", "Nimbus", route("/api/bots/quill/messages", { widgetAction: { ref: "ok" } }))).toBeNull();
    expect(sentLine(h, "t-main", "Nimbus", route("/api/bots/nobody/messages", { text: "Hello" }))).toBeNull();
    expect(sentLine(h, "t-main", "Nimbus", route("/api/bots", { text: "Hello" }))).toBeNull();
  });
});
