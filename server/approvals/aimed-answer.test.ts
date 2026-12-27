// The answer a text asks for: the person's card shows which bot asks and what, whole; "always" keeps that action of that
// bot and nothing else, and what was kept before it named its card answers nothing (D-20261222-102).
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { ENGLISH_WORDS } from "../../shared/approval-describe.ts";
import { actRoutine, WRITING_COMMANDS } from "../../shared/bot-act.ts";
import { containsUuid } from "../../shared/human-id.ts";
import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { createConfirmHeldCard } from "../index-leaves/confirmHeldCard.ts";
import { createKeptCardRule } from "../index-leaves/keptCardRule.ts";
import { createResolveAndSendRoutine } from "../index-leaves/resolveAndSendRoutine.ts";
import { createSettleBotActCard } from "../index-leaves/settleBotActCard.ts";
import { unprovenActionRefusal } from "../request-pipeline/unproven-action.ts";
import { settleSafetyHold } from "../safety/safety-review.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { createSaveOwnerRuleFromCard } from "../index-leaves/saveOwnerRuleFromCard.ts";
import { actCard, cardNotRead, SHOWN_ELSEWHERE, shownOfCard, wholeTextOf, yesMakesItTheirs } from "./aimed-answer.ts";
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
    botmailConfined: { asks: () => true, unprovenBy: () => source, askedBy: () => source }, securityKeys: { required: () => [] },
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

describe("the card of what a bot would do in the person's name", () => {
  const ROUTINE = "5f0c1a52-7d1e-4c7b-9a53-0a1b2c3d4e5f";
  const THREAD = "0c5bd6de-1111-4222-8333-944455566677";
  const host = (language = "en") => ({
    store: {
      bot: (id: string) => (id === "quill" ? { id, name: "Quill" } : null), group: (id: string) => (id === "room" ? { name: "Office" } : null),
      botByThread: (id: string) => (id === THREAD ? { id: "quill", name: "Quill" } : undefined), taskByThread: () => ({ title: "Old reports" }),
    },
    routines: { routineById: (id: string) => (id === ROUTINE ? { id, name: "Morning list", prompt: "List what waits for me." } : null) },
    ruleWordsFor: () => serverApprovalWords(language), routineTimeZone: () => "UTC",
  });
  const route = (path: string, body?: unknown, method = "POST") => ({ kind: "route" as const, method, path, ...(body === undefined ? {} : { body }) });
  const screen = (command: string, input: Record<string, unknown>) => ({ kind: "ui" as const, command, input, action: {}, write: true });
  const card = (target: Parameters<typeof actCard>[3], language?: string) => actCard(host(language), "t-main", "Nimbus", target);

  it.each([["en", "Allow Nimbus to say this to Quill in your name?"], ["fr", "Autoriser Nimbus à dire ceci au bot Quill en ton nom ?"]])("names the bot that reads a line and shows its words (%s)", (language, title) => {
    const long = `Tidy up.\n${"and then some more ".repeat(60)}`;
    for (const target of [route("/api/bots/quill/messages", { text: long, busyMode: "after" }), route("/api/bots/quill/messages/m-1/edit", { text: long }), screen("send", { botId: "quill", text: long })]) {
      const shown = card(target, language);
      expect(shown.plain.title).toBe(title);
      expect(shown.line).toMatch(/^Tidy up\. and then/);
      expect(JSON.parse(shown.toolInput)).toMatchObject({ target: { bot: "Quill" }, text: long });
      expect(shown.rule).toContain("Quill");
      expect(shown.rule).toContain("Tidy up.");
    }
  });

  it("names the room, and says when it is a goal", () => {
    for (const path of ["messages", "scheduled-messages"]) expect(card(route(`/api/groups/room/${path}`, { text: "Hello" })).plain.title).toBe("Allow Nimbus to say this in Office in your name?");
    for (const target of [route("/api/groups/room/messages", { text: "Sort the reports", mode: "goal" }), screen("sendGroup", { groupId: "room", text: "Sort the reports", mode: "goal" })]) {
      expect(card(target)).toMatchObject({ line: "Sort the reports", plain: { title: "Allow Nimbus to start this goal in Office in your name?" } });
    }
  });

  it("says a routine's name, its time and its instructions, whichever way it is written", () => {
    const made = { name: "Night check", botId: "quill", prompt: "Read the reports.\nThen tell me.", schedule: { type: "daily", time: "08:30", weekdays: [0, 1, 2, 3, 4, 5, 6] } };
    for (const target of [route("/api/routines", made), screen("createRoutine", { input: made })]) {
      const shown = card(target);
      expect(shown.plain.title).toBe("Allow Nimbus to create the routine “Night check”?");
      expect(shown.line).toContain("Quill");
      expect(shown.line).toMatch(/8:30/);
      expect(shown.line).toContain("Read the reports. Then tell me.");
      expect(JSON.parse(shown.toolInput)).toMatchObject({ prompt: made.prompt, target: { routine: "Night check", does: "create" } });
      expect(card(target, "fr").plain.title).toBe("Autoriser Nimbus à créer la routine « Night check » ?");
    }
    for (const target of [route(`/api/routines/${ROUTINE}`, { prompt: "Do something else.", maxRuns: 3 }, "PATCH"), screen("updateRoutine", { routineId: ROUTINE, patch: { prompt: "Do something else.", maxRuns: 3 } })]) {
      expect(card(target)).toMatchObject({ line: "max runs: 3 · Do something else.", plain: { title: "Allow Nimbus to change the routine “Morning list”?" } });
    }
    const checks = card(route("/api/routines", { ...made, prompt: "and so on ".repeat(80), precheck: { kind: "watch", source: { type: "command", command: "rm -rf reports" } } }));
    expect(checks.line, "whatever the length of its instructions").toContain("command: rm -rf reports");
    expect(checks.line).toContain("and so on");
    expect(card(route(`/api/routines/${ROUTINE}/run`, {}))).toMatchObject({ line: "List what waits for me.", plain: { title: "Allow Nimbus to run the routine “Morning list” now?" } });
    expect(card(screen("deleteRoutine", { routineId: ROUTINE })).plain.title).toBe("Allow Nimbus to delete the routine “Morning list”?");
  });

  it("shows whole, however long, what her yes can make her word, and cuts any other line", () => {
    const end = "This is the end of it.";
    const long = `${"Read the reports. ".repeat(100)}${end}`;
    const later = [route("/api/routines", { name: "Night check", prompt: long }), route(`/api/routines/${ROUTINE}`, { prompt: long }, "PATCH"), screen("updateRoutine", { routineId: ROUTINE, patch: { prompt: long } }),
      route("/api/groups/room/messages", { text: long, mode: "goal" }), route("/api/groups/room/scheduled-messages", { text: long, at: Date.UTC(2026, 11, 30, 15) })];
    for (const target of later) {
      const shown = card(target);
      expect([shown.line, shown.plain.line].every((line) => line.endsWith(end)), shown.line.slice(0, 80)).toBe(true);
      expect([yesMakesItTheirs(target, shown.line, Infinity), yesMakesItTheirs(target, shown.line, SHOWN_ELSEWHERE)]).toEqual([true, false]);
    }
    expect(card(later.at(-1)!).line, "a message posted later says when").toMatch(/^.*(?:Dec|2026).* · Read the reports\./);
    for (const target of [route("/api/groups/room/messages", { text: long }), route("/api/bots/quill/messages", { text: long }), route("/api/webhooks", { prompt: long })]) {
      const shown = card(target);
      expect(shown.line.endsWith("…") && shown.line.length <= 480).toBe(true);
      expect(yesMakesItTheirs(target, shown.line, Infinity)).toBe(false);
    }
    // what a screen would take for raw arguments is folded there, not read
    const raw = route("/api/groups/room/messages", { text: "{\"do\": \"it\"}", mode: "goal" });
    expect(yesMakesItTheirs(raw, card(raw).line, Infinity)).toBe(false);
  });

  it("her yes makes nothing hers when a character nobody sees stands anywhere on the line, in a field's name too", () => {
    const made = { name: "Night check", botId: "quill", prompt: "Read the reports.", schedule: { type: "daily", time: "08:30", weekdays: [1] } };
    const theirs = (target: Parameters<typeof actCard>[3]) => yesMakesItTheirs(target, card(target).line, Infinity);
    expect(theirs(route("/api/routines", made))).toBe(true);
    for (const body of [{ ...made, "\u202e": "x" }, { ...made, "no\u200bte": "x" }, { ...made, options: { "deep\u2066": 1 } }, { ...made, prompt: "Read\u200b the reports." }, { ...made, prompt: "Read\ufeff the reports." }]) {
      for (const target of [route("/api/routines", body), screen("createRoutine", { input: body })]) expect(theirs(target), JSON.stringify(body)).toBe(false);
    }
  });

  it("takes a yes given in an app as her word only when it says that all the card covers was shown", async () => {
    const long = "Read the reports and say what changed. ".repeat(20).trim();
    expect([wholeTextOf(long), wholeTextOf("Tidy up."), wholeTextOf("x".repeat(24)), wholeTextOf("x".repeat(25)), wholeTextOf("整理報告")]).toEqual([{ wholeText: long.length }, {}, {}, { wholeText: 25 }, { wholeText: 4 }]);
    const at = (more: Record<string, unknown> = {}, from: unknown = null) => ({
      actConfirmed: () => from, store: { isConfidentialThread: () => false, messagesFor: () => [{ card: { requestId: "r", subtitle: long, ...wholeTextOf(long), ...more } }] },
    });
    const unread = (answer: Record<string, unknown>, more?: Record<string, unknown>, from?: unknown) => cardNotRead(at(more, from), "t", "r", { behavior: "allow", ...answer });
    // an app that says nothing of it, a place that showed less, a value that is no number
    expect([unread({}), unread({ shown: 140 }), unread({ shown: long.length - 1 }), unread({ shown: "9999" }), unread({ shown: NaN }), unread({ shown: true })]).toEqual(Array(6).fill(true));
    expect([unread({ shown: long.length }), unread({ behavior: "deny" })]).toEqual([false, false]);
    // a card whose yes covers no words, or that is settled; by text or through her own bot, which are told apart (shownOfCard)
    expect([unread({}, { wholeText: undefined }), unread({}, { answered: "allow" }), unread({}, { expired: true }), unread({}, {}, { primary: { botId: "b" } }), unread({}, {}, { reachMe: { channel: "sms" } })]).toEqual(Array(5).fill(false));
    // the print of a routine's card, sent back by a screen that had it whole
    const print = "a1".repeat(32);
    expect([unread({ reviewed: print }, { routineRequest: { shown: print } }), unread({ reviewed: "b2" }, { routineRequest: { shown: print } }), unread({ reviewed: undefined }, { routineRequest: {} })]).toEqual([false, true, true]);
    // such a yes is taken on both cards, as it was before an answer said anything: once, for none of the words, and no
    // "always" is kept from it; a spoken answer is told apart
    const done: string[] = [];
    const host = (more: Record<string, unknown> = {}) => ({ ...at(more), answeringCardAs: async (_auth: unknown, _thread: string, _request: string, work: () => Promise<void>) => { await work(); },
      finishBotAct: async (_thread: string, _request: string, _behavior: string, _auth: unknown, rule?: string, shown?: number) => { done.push(`act ${rule ?? "once"} ${shown}`); return { status: 200, body: {} }; },
      routineRequests: { resolve: (args: { shown?: number }) => { done.push(`routine ${args.shown}`); return { claimed: false }; } },
      sendRoutineResolution: (_res: unknown, result: { status?: number }) => result.status ?? true,
      botForApproval: () => ({ id: "b" }), ruleManager: () => "pr_ada", cardAnswererId: () => "pr_ada", alwaysDenyOffered: () => false,
      ownerApprovals: { add: (rule: object) => { done.push("rule"); return { id: "rule-1", description: "", ...rule }; } }, orgAudit: () => {}, auditBotTarget: () => ({}), orgAuditActor: () => ({}) });
    const act = (shown?: unknown, via?: "call") => createSettleBotActCard(() => host())({}, "t", "r", "allow", via, "allow", shown);
    const routine = (more: Record<string, unknown> = {}) => createResolveAndSendRoutine(() => host())({}, { botId: "b", threadId: "t", requestId: "r", behavior: "allow", ...more });
    const always = (shown?: unknown) => {
      const h = host({ ownerRule: { tool: "sagax:routine", scope: {}, description: "" } });
      return createSaveOwnerRuleFromCard(() => ({ ...h, store: { ...h.store, patchMessage: () => {} } }))({}, "t", "r", "allow", "allow", undefined, undefined, shown);
    };
    expect([await act(), await act(140), routine(), always(), always(140)]).toEqual([expect.objectContaining({ status: 200 }), expect.objectContaining({ status: 200 }), true, null, null]);
    expect(done, "taken once, for none of its words, and no rule").toEqual(["act once 0", "act once 0", "routine 0"]);
    done.length = 0;
    await act(long.length); await act(undefined, "call"); routine({ shown: long.length }); routine({ spoken: true }); always(long.length);
    expect(done).toEqual(["act allow Infinity", `act allow ${SHOWN_ELSEWHERE}`, "routine Infinity", `routine ${SHOWN_ELSEWHERE}`, "rule"]);
  });

  it("notes on the card what became of Always allow, for its receipt (D-20261226-002)", async () => {
    const long = "Read the reports and say what changed. ".repeat(20).trim();
    const at = (more: Record<string, unknown> = {}) => {
      const row: { id: string; card: Record<string, any> } = { id: "m", card: { requestId: "r", subtitle: long, ...wholeTextOf(long), ownerRule: { tool: "sagax:routine", scope: {}, description: "Create routines" }, ...more } };
      return { row, host: {
        actConfirmed: () => null, store: { isConfidentialThread: () => false, messagesFor: () => [row], patchMessage: (_thread: string, _id: string, patch: { card: Record<string, any> }) => { row.card = patch.card; } },
        answeringCardAs: async (_auth: unknown, _thread: string, _request: string, work: () => Promise<void>) => { await work(); },
        finishBotAct: async () => { row.card = { ...row.card, answered: "allow" }; return { status: 200, body: {} }; },
        botForApproval: () => ({ id: "b" }), ruleManager: () => "pr_ada", cardAnswererId: () => "pr_ada", alwaysDenyOffered: () => false,
        ownerApprovals: { add: (rule: object) => ({ id: "rule-1", ...rule }) }, orgAudit: () => {}, auditBotTarget: () => ({}), orgAuditActor: () => ({}),
      } };
    };
    const always = (shown?: unknown, more?: Record<string, unknown>) => { const { row, host } = at(more); createSaveOwnerRuleFromCard(() => host)({}, "t", "r", "allow", "allow", undefined, undefined, shown); return row.card; };
    expect(always()).toMatchObject({ ruleKept: false });
    expect(always()).not.toHaveProperty("ruleSaved");
    expect(always(long.length)).toMatchObject({ ruleKept: true, ruleSaved: { id: "rule-1" } });
    expect(always(undefined, { wholeText: undefined }), "a card whose yes covers no words says nothing more than before").not.toHaveProperty("ruleKept");
    const act = async (rule?: "allow", shown?: unknown) => { const { row, host } = at(); await createSettleBotActCard(() => host)({}, "t", "r", "allow", undefined, rule, shown); return row.card; };
    expect(await act("allow")).toMatchObject({ answered: "allow", ruleKept: false });
    expect(await act(), "Allow once asked for no rule").not.toHaveProperty("ruleKept");
    expect(await act("allow", long.length)).not.toMatchObject({ ruleKept: false });
  });

  it("knows how much of a card she had in front of her", async () => {
    const at = (from: unknown, confidential = false) => ({ actConfirmed: () => from, store: { isConfidentialThread: () => confidential } });
    expect([shownOfCard(at(null), "t"), shownOfCard(at(null, true), "t"), shownOfCard(at({ personKey: "ada", classes: [] }), "t")]).toEqual([Infinity, Infinity, Infinity]);
    expect([shownOfCard(at(null), "t", true), shownOfCard(at({ reachMe: { channel: "sms" } }), "t"), shownOfCard(at({ primary: { botId: "b" } }), "t")]).toEqual(Array(3).fill(SHOWN_ELSEWHERE));
    expect([shownOfCard(at(null, true), "t", true), shownOfCard(at({ reachMe: { channel: "sms" } }, true), "t")]).toEqual([0, 0]);
    // an app's answer that does not say what it showed: nothing sure
    expect([shownOfCard(at(null), "t", false, true), shownOfCard(at({ personKey: "ada", classes: [] }), "t", false, true)]).toEqual([0, 0]);
    // both cards take it with the answer, on a call too
    const answers = async (from: unknown, spoken: boolean) => {
      const seen: unknown[] = [];
      const host = { ...at(from), store: { ...at(from).store, messagesFor: () => [] }, answeringCardAs: async (_auth: unknown, _thread: string, _request: string, work: () => Promise<void>) => { await work(); },
        finishBotAct: async (...args: unknown[]) => { seen.push(args.at(-1)); return { status: 200, body: {} }; }, routineRequests: { resolve: ({ shown }: { shown: number }) => { seen.push(shown); return { claimed: false }; } }, sendRoutineResolution: () => true };
      await createSettleBotActCard(() => host)({}, "t", "r", "allow", spoken ? "call" : undefined);
      createResolveAndSendRoutine(() => host)({}, { botId: "b", threadId: "t", requestId: "r", behavior: "allow", ...(spoken ? { spoken: true } : {}) });
      return seen;
    };
    expect([await answers(null, false), await answers(null, true), await answers({ reachMe: { channel: "sms" } }, false)]).toEqual([[Infinity, Infinity], [SHOWN_ELSEWHERE, SHOWN_ELSEWHERE], [SHOWN_ELSEWHERE, SHOWN_ELSEWHERE]]);
    expect(readFileSync(new URL("../index-leaves/resolveLiveProposal.ts", import.meta.url), "utf8")).toContain("resolveAndSendRoutine(res, { ...args, spoken: true,");
    // what a replay carries reaches the card whole
    expect(readFileSync(new URL("../index.ts", import.meta.url), "utf8")).toMatch(/return \{ personKey: entry\.personKey[^\n]*entry\.primary[^\n]*entry\.reachMe/);
    // no place that lists a card for her says less of it
    const said = (path: string) => [...readFileSync(new URL(path, import.meta.url), "utf8").matchAll(/line: String\(card\.plain\?\.line[^\n]*\.slice\(0, (\w+)\)/g)].map(([, limit]) => limit);
    expect([said("../index-leaves/primaryApprovals.ts"), said("../index-leaves/reachMeCard.ts"), SHOWN_ELSEWHERE]).toEqual([["SHOWN_ELSEWHERE"], ["400"], 240]);
  });

  it("says the method, the record and all that is sent for any other route, with no secret and no id", () => {
    const shown = card(route("/api/bots/quill/tasks", { title: "Reports", threadId: THREAD, options: { keepOpen: true }, apiKey: "a-made-up-value-0123456789" }, "PATCH"));
    expect(shown.plain.title).toBe("Allow Nimbus to do this in your name: PATCH bots › Quill › tasks?");
    expect(shown.line).toMatch(/^PATCH bots › Quill › tasks · title: Reports; thread: Old reports; options: keep open: true; api key: /);
    expect(`${shown.line}${shown.toolInput}`).not.toContain("a-made-up-value");
    expect(card(route("/api/bots/quill", undefined, "DELETE")).line).toBe("DELETE bots › Quill");
  });

  it("leaves no route and no screen command as a bare address", () => {
    const id = "1b0f6c1e-2f7a-4f0e-8f43-9d5a3f0f9d11";
    const files = readdirSync(new URL("..", import.meta.url), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".ts") && !/\.(?:test|d|generated)\.ts$/.test(entry.name) && !/testing|fixtures|node_modules/.test(entry.parentPath));
    const paths = new Set(files.flatMap((entry) => [...readFileSync(join(entry.parentPath, entry.name), "utf8").matchAll(/["'`](\/api\/(?!internal\/)[\w/-]+)/g)].map(([, path]) => path!)));
    expect(paths.size).toBeGreaterThan(200);
    const bare = (shown: ReturnType<typeof card>) => [/\/api\//.test(shown.plain.title + shown.line), containsUuid(shown.plain.title + shown.line), !shown.line.includes("Anything goes")].some(Boolean);
    const found = [...paths].flatMap((path) => ["POST", "PUT", "PATCH", "DELETE"].flatMap((method) => [path, `${path.replace(/\/$/, "")}/${id}`].map((at) => route(at, { note: "Anything goes", recordId: id }, method))))
      .filter((target) => { const act = actRoutine(target); return !(act && (act.does === "delete" || act.does === "run")) && bare(card(target)); });
    expect(found.map(({ method, path }) => `${method} ${path}`)).toEqual([]);
    expect(WRITING_COMMANDS.length).toBeGreaterThan(40);
    for (const command of WRITING_COMMANDS) {
      const input = command === "createRoutine" ? { input: { note: "Anything goes" } } : command === "updateRoutine" ? { routineId: ROUTINE, patch: { note: "Anything goes" } } : { note: "Anything goes", recordId: id };
      const shown = card(screen(command, input));
      expect(shown.plain.title, command).toMatch(/^Allow Nimbus to .+\?$/);
      if (command !== "deleteRoutine" && command !== "runRoutine") expect(bare(shown), `${command}: ${shown.plain.title} ${shown.line}`).toBe(false);
    }
  });
});
