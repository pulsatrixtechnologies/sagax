import { describe, expect, it } from "vitest";
import { attentionSettled, settlePersonRequestCard, todayRows, type TodayDeps, type TodayMessage } from "./today-rows.ts";
import type { PersonAttentionCard } from "../../shared/person-attention.ts";
import { createProjectMessages } from "../index-leaves/projectMessages.ts";
import { closePersonRequest } from "./waiting-card-skip.ts";
import type { Message } from "../store.ts";
import { filterInbox, DEFAULT_INBOX_FILTERS } from "../../shared/approvals-inbox.ts";
import { groupWaitingCards, inboxWaitingFace, servedWaitingItems, waitingEntriesFrom, waitingItemOf, withWaitingGroups } from "../../shared/waiting-items.ts";

const card = (over: Partial<PersonAttentionCard> = {}): PersonAttentionCard => ({
  kind: "needs", items: [{ text: "Approve the invoice" }], botId: "b1", botName: "Ember", threadId: "work", sourceMessageId: "src", ...over,
} as PersonAttentionCard);

function deps(messages: Record<string, TodayMessage[]>, over: Partial<TodayDeps> = {}): TodayDeps {
  const bots = [{ id: "b1", name: "Ember" }];
  return {
    bots: () => bots,
    bot: (id) => bots.find((bot) => bot.id === id),
    threads: () => [{ threadId: "conv", title: "Ember" }],
    messages: (threadId) => messages[threadId] ?? [],
    isViewers: () => true,
    proposals: () => [],
    project: (_threadId, message) => message,
    ...over,
  };
}

describe("todayRows (#2689)", () => {
  it("keeps a report request through unrelated messages in either thread until explicitly handled", () => {
    const report = { id: "report", at: 100, attention: card({ routineRunId: "one", kind: "question", items: [{ text: "Which folder?" }] }) };
    const line = { id: "other", role: "user" as const, at: 200 };
    expect(attentionSettled(report, [line], [line])).toBe(false);
    expect(todayRows(deps({ conv: [report, line], work: [line] }))).toHaveLength(1);
    expect(todayRows(deps({ conv: [{ ...report, attention: { ...report.attention, handledAt: 300 } }] }))).toHaveLength(0);
  });

  it("lists an open attention card with its age and keeps it out of bulk answers", () => {
    const rows = todayRows(deps({ conv: [{ id: "m1", at: 100, role: "bot", attention: card() }] }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "attention", requestId: "attention:m1", messageId: "m1", at: 100, bulk: "question", decidable: true, scope: "mine" });
  });

  it("drops a card the person replied after, or marked handled", () => {
    expect(todayRows(deps({ conv: [{ id: "m1", at: 100, attention: card() }, { id: "u", at: 200, role: "user" }] }))).toHaveLength(0);
    expect(todayRows(deps({ conv: [{ id: "m1", at: 100, attention: card({ handledAt: 150 }) }] }))).toHaveLength(0);
    expect(attentionSettled({ id: "m1", at: 100, attention: card() }, [{ id: "u", at: 50, role: "user" }])).toBe(false);
    // the reply went into the thread the bot asked in
    expect(todayRows(deps({ conv: [{ id: "m1", at: 100, attention: card() }], work: [{ id: "r", at: 120, role: "user" }] }))).toHaveLength(0);
  });

  it("keeps older routine statements in the transcript without listing them as waiting", () => {
    const statement = "The saved report is unavailable.";
    const routine = { routineRunId: "run", routineName: "Daily inventory" };
    const report = { runId: "run", routineId: "routine", routineName: "Daily inventory", status: "completed", summary: "Daily inventory stopped early." };
    const rows = [
      { id: "statement", at: 100, kind: "text", attention: card({ ...routine, kind: "question", items: [{ text: statement }] }) },
      { id: "failure", at: 101, kind: "routine.run", routineRun: report, attention: card({ ...routine, kind: "failure", items: [{ text: statement }] }) },
      { id: "question", at: 102, attention: card({ ...routine, kind: "question", items: [{ text: "Which report should I use?" }] }) },
      { id: "choice", at: 103, attention: card({ ...routine, kind: "question", items: [{ text: "Choose a report." }], choices: ["Sales", "Inventory"] }) },
    ];
    expect(todayRows(deps({ conv: rows })).map((row) => row.messageId)).toEqual(["question", "choice"]);
    const project = createProjectMessages(() => ({
      privateRowHidden: () => false,
      scopeApprovalMessage: (_thread: string, message: TodayMessage) => message,
      markDeadThreadChip: (message: TodayMessage) => message,
    }));
    expect(project("conv", rows, {})).toEqual([
      { id: "statement", at: 100, kind: "text", text: statement },
      { id: "failure", at: 101, kind: "routine.run", routineRun: { ...report, summary: report.summary + "\n\n" + statement } },
      rows[2], rows[3],
    ]);
    expect(rows[0]?.attention).toBeDefined();
  });

  it("shows nothing from a conversation that is not the viewer's", () => {
    expect(todayRows(deps({ conv: [{ id: "m1", at: 100, attention: card() }] }, { isViewers: () => false }))).toHaveLength(0);
  });

  it("lists an open proactive proposal, not an answered one", () => {
    const messages = { conv: [{ id: "p", at: 300, card: { proactiveProposal: { id: "x" } } }, { id: "q", at: 310, card: { answered: "no" } }] };
    const rows = todayRows(deps(messages, {
      proposals: () => [
        { id: "x", botId: "b1", threadId: "conv", messageId: "p", createdAt: 300 },
        { id: "y", botId: "b1", threadId: "conv", messageId: "q", createdAt: 310 },
      ],
    }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "proposal", proactiveId: "x", bulk: "proposal" });
    // the conversation titled with the bot's own name adds no title
    expect(rows[0]!.threadTitle).toBeUndefined();
  });

  it("the Questions filter keeps attention cards, Permissions does not", () => {
    const rows = todayRows(deps({ conv: [{ id: "m1", at: 100, attention: card() }] }));
    expect(filterInbox(rows, { ...DEFAULT_INBOX_FILTERS, kind: "question" })).toHaveLength(1);
    expect(filterInbox(rows, { ...DEFAULT_INBOX_FILTERS, kind: "permission" })).toHaveLength(0);
  });
});

/** The host's one close (waiting-card-skip.ts) on in-memory rows: what was
 * patched, and the line the waiting work heard. */
function settleDeps(messages: Record<string, TodayMessage[]>, over: Partial<TodayDeps> = {}, kind: "handled" | "answered" = "handled") {
  const patched: Array<{ id: string; patch: Partial<TodayMessage> }> = [];
  const told: Array<{ work: string; text: string }> = [];
  const base = deps(messages, over);
  return {
    patched, told,
    deps: {
      ...base,
      close: (threadId: string, message: TodayMessage, quiet?: boolean) => closePersonRequest({
        patch: (id, messageId, patch) => {
          patched.push({ id: messageId, patch: patch as Partial<TodayMessage> });
          messages[id] = (messages[id] ?? []).map((row) => (row.id === messageId ? { ...row, ...(patch as Partial<TodayMessage>) } : row));
        },
        answerWork: (work, text) => { if (!quiet) told.push({ work, text }); return true; },
        noteWork: () => {},
        now: () => 500,
      }, threadId, message as unknown as Message, { kind }),
    },
  };
}

describe("settlePersonRequestCard: marked handled (#2689, #3543)", () => {
  it.each(["answered", "handled"] as const)("keeps the other request served after the head is %s", (kind) => {
    const conv: TodayMessage[] = [1, 2, 3].map((n) => ({
      id: `a${n}`, at: 490 + n, role: "bot", kind: "text", text: "Approve the invoice?",
      attention: card({ kind: "human", sourceMessageId: `s${n}` }),
    }));
    const work: TodayMessage[] = [];
    const host = settleDeps({ conv, work }, {}, kind).deps;
    const served = () => withWaitingGroups(servedWaitingItems(waitingEntriesFrom(todayRows(host), 510)))
      .map((item) => [item.id, item.groupHead]);
    expect(served()).toEqual([["attention:a1", "attention:a3"], ["attention:a2", "attention:a3"], ["attention:a3", undefined]]);
    if (kind === "answered") work.push({ id: "reply", role: "user", kind: "text", text: "Yes", at: 499, sendId: "card-reply-123456789" });
    expect(settlePersonRequestCard(host, "b1", "conv", "a3")).toBe(true);
    expect(served()).toEqual([["attention:a1", "attention:a2"], ["attention:a2", undefined]]);
    expect(settlePersonRequestCard(host, "b1", "conv", "a1")).toBe(true);
    expect(served()).toEqual([["attention:a2", undefined]]);
  });

  it("stamps handledAt once, on the viewer's own card only, and tells the waiting work", () => {
    const rows: Record<string, TodayMessage[]> = { conv: [{ id: "m1", at: 100, attention: card() }] };
    const { deps: base, patched, told } = settleDeps(rows);
    expect(settlePersonRequestCard({ ...base, isViewers: () => false }, "b1", "conv", "m1")).toBe(false);
    // a thread that is not a conversation of the bot named with it
    expect(settlePersonRequestCard({ ...base, threads: () => [{ threadId: "other" }] }, "b1", "conv", "m1")).toBe(false);
    expect(settlePersonRequestCard(base, "b1", "conv", "missing")).toBe(false);
    expect(settlePersonRequestCard(base, "b1", "conv", "m1")).toBe(true);
    expect(patched[0]?.patch.attention?.handledAt).toBe(500);
    expect(told).toEqual([{ work: "work", text: expect.stringMatching(/marked this handled without giving an answer/) }]);
    // a second "handled" finds it closed: nothing more is said
    expect(settlePersonRequestCard(base, "b1", "conv", "m1")).toBe(false);
    expect(told).toHaveLength(1);
  });
});

describe("#3512: an input request row is a question in words of Today too", () => {
  const request = (over: Record<string, unknown> = {}) => ({ botId: "b2", threadId: "work", botName: "Ada", title: "Build", question: "Which host?", ...over });

  it("lists an open input request once, drawn as the same card, and drops it when it closes", () => {
    const rows = todayRows(deps({ conv: [{ id: "r1", at: 100, role: "bot", inputRequest: request() }] }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "attention", requestId: "attention:r1", messageId: "r1", at: 100 });
    expect((rows[0]!.message as TodayMessage).attention).toMatchObject({ kind: "question", botId: "b2", threadId: "work", items: [{ text: "Which host?" }], sourceMessageId: "r1" });
    for (const closed of [{ answered: true }, { expired: true }, { expired: true, skipped: true }, { reminder: true }]) {
      expect(todayRows(deps({ conv: [{ id: "r1", at: 100, inputRequest: request(closed) }] }))).toHaveLength(0);
    }
  });

  // D-20261213-013: the previous paired fixture used another bot and
  // unrelated words. Only matching representations share settlement.
  const handoff = () => card({ kind: "question", botId: "b2", botName: "Ada", items: [{ text: "Which host?" }] });

  it("never pairs another bot, choice or changed detail just because it arrived nearby", () => {
    for (const change of [{ botId: "b3" }, { choices: ["Host A"] }, { items: [{ text: "Which host? " }] }, { items: [{ text: "Which host?", ticketId: 9 }] }]) {
      const rows = { conv: [{ id: "c1", at: 100, attention: { ...handoff(), ...change } }, { id: "r1", at: 105, inputRequest: request() }] };
      const host = settleDeps(rows).deps;
      expect(todayRows(host)).toHaveLength(2);
      expect(settlePersonRequestCard(host, "b1", "conv", "r1")).toBe(true);
      expect(todayRows(host).map((row) => row.messageId)).toEqual(["c1"]);
    }
  });

  it("the hand-off's card and the input request of the same ask are one item, and leave together", () => {
    const ask = handoff();
    const both: TodayMessage[] = [{ id: "c1", at: 100, attention: ask }, { id: "r1", at: 105, inputRequest: request() }];
    const rows = todayRows(deps({ conv: both }));
    expect(rows.map((row) => row.requestId)).toEqual(["attention:c1"]);
    // the work got its answer elsewhere: the card leaves with its input request
    expect(todayRows(deps({ conv: [both[0]!, { ...both[1]!, inputRequest: request({ answered: true }) }] }))).toHaveLength(0);
    // an input request of a later ask of the same work is its own item
    expect(todayRows(deps({ conv: [...both, { id: "r2", at: 100 + 11 * 60_000, inputRequest: request() }] })).map((row) => row.requestId)).toEqual(["attention:c1", "attention:r2"]);
  });

  it("marking an input request handled closes it, tells the work once, and closes the card of the same ask", () => {
    const fresh = (): Record<string, TodayMessage[]> => ({ conv: [{ id: "c1", at: 100, attention: handoff() }, { id: "r1", at: 105, inputRequest: request() }] });
    const first = settleDeps(fresh());
    expect(settlePersonRequestCard(first.deps, "b1", "conv", "r1")).toBe(true);
    expect(first.patched.map((row) => row.id)).toEqual(["r1", "c1"]);
    expect(first.patched[0]!.patch.inputRequest).toMatchObject({ answered: true });
    expect(first.patched[1]!.patch.attention?.handledAt).toBe(500);
    expect(first.told).toHaveLength(1);
    expect(first.told[0]!.work).toBe("work");
    // and the card handled first settles its input request, the work told once
    const second = settleDeps(fresh());
    expect(settlePersonRequestCard(second.deps, "b1", "conv", "c1")).toBe(true);
    expect(second.patched.map((row) => row.id)).toEqual(["c1", "r1"]);
    expect(second.patched[1]!.patch.inputRequest).toMatchObject({ answered: true });
    expect(second.told).toHaveLength(1);
  });
});

// #4234: a routine run's form, moved into the conversation the run reports
// to, waits on the person until it is answered: one item, read from the run
// that moved it, in Today, the pinned row and the connector's list.
describe("a routine run's form (#4234)", () => {
  const FORM = { root: { type: "Card", id: "n0" } };
  const forms = [{ botId: "b1", threadId: "conv", widgetId: "w1", routineName: "Evening drafts" }];

  it("lists an open form once, as a form row named by its routine", () => {
    const messages = { conv: [{ id: "w1", at: 500, role: "bot", kind: "widget", text: "Tonight's drafts", widget: FORM }] };
    const rows = todayRows(deps(messages, { forms: () => [...forms, ...forms] }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "form", requestId: "form:w1", messageId: "w1", routineName: "Evening drafts", at: 500, decidable: true, scope: "mine", bulk: "special" });
    const item = waitingItemOf(rows[0]!, 600)!;
    expect(item).toMatchObject({ id: "form:w1", kind: "form", title: "Tonight's drafts", text: "Tonight's drafts", options: [], answerWith: "text", freeText: true, ageMs: 100 });
  });

  it("leaves it once it is answered or gone, and never shows another person's", () => {
    const settled = { conv: [{ id: "w1", at: 500, role: "bot", kind: "widget", widget: { ...FORM, settled: { ref: "confirm", label: "Send", tone: "confirm", at: 550 } } }] };
    expect(todayRows(deps(settled, { forms: () => forms }))).toHaveLength(0);
    expect(todayRows(deps({ conv: [] }, { forms: () => forms }))).toHaveLength(0);
    const open = { conv: [{ id: "w1", at: 500, role: "bot", kind: "widget", widget: FORM }] };
    expect(todayRows(deps(open, { forms: () => forms, isViewers: () => false }))).toHaveLength(0);
    expect(todayRows(deps(open, { forms: () => forms, threads: () => [{ threadId: "conv", archivedAt: 1 }] }))).toHaveLength(0);
    // a form without words is named by its routine
    expect(waitingItemOf(todayRows(deps(open, { forms: () => forms }))[0]!, 600)!.title).toBe("Evening drafts");
  });

  it("groups two identical open forms under the newer one, and keeps a changed one apart (D-20261212-104)", () => {
    // The eighth review of #7536: two forms of one routine with the same
    // tree and the same words were listed apart, in the Inbox and in the
    // served list the phone and the tablet read.
    const tree = (second: string) => ({ v: 1, root: { type: "Card", id: "n0", children: [
      { type: "Checkbox", id: "n1", name: "draft-1", label: "Reply to the supplier", defaultChecked: true },
      { type: "Checkbox", id: "n2", name: "draft-2", label: second, defaultChecked: false },
    ], confirm: { label: "Send", action: { type: "submit" } } } });
    const both = [...forms, { ...forms[0]!, widgetId: "w2" }];
    const listed = (second: string, settle = false) => {
      const messages = { conv: [
        { id: "w1", at: 500, role: "bot", kind: "widget", text: "Tonight's drafts", widget: tree("Thank the team") },
        { id: "w2", at: 501, role: "bot", kind: "widget", text: "Tonight's drafts", widget: { ...tree(second), ...(settle ? { settled: { ref: "confirm", label: "Send", tone: "confirm", at: 550 } } : {}) } },
      ] };
      const rows = todayRows(deps(messages, { forms: () => both }));
      const served = withWaitingGroups(servedWaitingItems(waitingEntriesFrom(rows, 600)));
      return {
        inbox: groupWaitingCards(rows, inboxWaitingFace).map((group) => [group.visible.requestId, ...group.folded.map((row) => row.requestId)]),
        marks: served.map((item) => [item.id, item.groupHead]),
      };
    };
    expect(listed("Thank the team")).toEqual({ inbox: [["form:w2", "form:w1"]], marks: expect.arrayContaining([["form:w1", "form:w2"], ["form:w2", undefined]]) });
    expect(listed("Thank the client").inbox.map((group) => group.length)).toEqual([1, 1]);
    expect(listed("Thank the client").marks.every(([, head]) => head === undefined)).toBe(true);
    // answering the newer form leaves the older one open, on its own
    expect(listed("Thank the team", true)).toEqual({ inbox: [["form:w1"]], marks: [["form:w1", undefined]] });
  });
});

// D-20261213-013 supersedes the old one-row expectation. Separate
// conversations can have independent answers even with identical words.
describe("questions stay in their own conversation", () => {
  const bots = [{ id: "kiro", name: "Kiro" }, { id: "orla", name: "Orla" }, { id: "lead", name: "Lead" }];
  const ask = (id: string, at: number, question = "Which account should I bill?") => ({
    id, at, role: "bot", kind: "activity",
    inputRequest: { botId: "orla", threadId: "work", botName: "Orla", title: "@Kiro · work", question },
  }) as TodayMessage;
  const conversations: Record<string, string> = { kiro: "kiro-main", orla: "orla-main", lead: "lead-main" };
  const world = (messages: Record<string, TodayMessage[]>, over: Partial<TodayDeps> = {}, order = bots) => deps(messages, {
    bots: () => order,
    bot: (id) => bots.find((bot) => bot.id === id),
    threads: (botId) => [{ threadId: conversations[botId]!, title: bots.find((bot) => bot.id === botId)!.name }],
    ...over,
  });

  it("keeps both conversations in either traversal order", () => {
    const messages = { "kiro-main": [ask("in-kiro", 100)], "orla-main": [ask("in-orla", 100)] };
    for (const order of [bots, [...bots].reverse()]) {
      const rows = todayRows(world(messages, {}, order));
      expect(rows.map((row) => row.messageId).sort()).toEqual(["in-kiro", "in-orla"]);
      expect(rows.find((row) => row.botId === "orla")).toMatchObject({ botId: "orla", messageId: "in-orla", threadTitle: "@Kiro · work" });
    }
  });

  it("keeps the older question in another conversation", () => {
    const rows = todayRows(world({ "kiro-main": [ask("parent", 100)], "lead-main": [ask("root", 101)] }));
    expect(rows.map((row) => row.messageId)).toEqual(["parent", "root"]);
  });

  it("two different questions of the same work stay two rows", () => {
    const rows = todayRows(world({ "orla-main": [ask("a", 100)], "kiro-main": [ask("b", 105, "Which day should it run?")] }));
    expect(rows.map((row) => row.messageId).sort()).toEqual(["a", "b"]);
  });

  it("isolation: a copy the viewer cannot read never stands in for one they can, and another person sees none", () => {
    const messages = { "kiro-main": [ask("in-kiro", 100)], "orla-main": [ask("in-orla", 100)] };
    expect(todayRows(world(messages, { isViewers: (_bot, threadId) => threadId === "kiro-main" })).map((row) => row.messageId)).toEqual(["in-kiro"]);
    expect(todayRows(world(messages, { isViewers: () => false }))).toEqual([]);
  });
});
