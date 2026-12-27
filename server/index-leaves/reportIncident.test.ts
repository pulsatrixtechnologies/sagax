import { afterEach, describe, expect, it, vi } from "vitest";

const problems = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("../org/org-problem-log.ts", () => ({
  appendProblem: async (_dir: string, row: Record<string, unknown>) => { problems.push(row); },
  problemReason: () => "failed",
}));

import { setSameOwner } from "../peers/peer-roster.ts";
import { threadOwner } from "../threads/thread-privacy.ts";
import { createIncidentRefused } from "./incidentRefused.ts";
import { deliverableNotification } from "../notify.ts";
import { roomReadable } from "./roomIncidentAudience.ts";
import { createReportIncident } from "./reportIncident.ts";
import * as steerQueue from "../turns/steer-queue.ts";

/** #3581: who hears of a failed turn depends on whose the thread is. */
function world(via?: "mcp" | "teammate" | "proactive" | "routine") {
  const nova = { id: "nova", name: "Nova", section: "team", threadId: "nova-main" };
  const chief = { id: "chief", name: "Chief", section: "team", threadId: "chief-main", chiefOfStaff: true };
  const turns: Array<{ botId: string; text: string }> = [];
  const appended: Array<{ threadId: string }> = [];
  const host = {
    store: {
      bots: [nova, chief],
      taskByThread: () => undefined,
      groupByThread: () => undefined,
      tasks: (botId: string) => botId === "chief" ? [{ threadId: "chief-incidents", title: "Team incidents" }] : [],
      createTask: () => ({ threadId: "chief-incidents" }),
      appendMessage: (threadId: string) => { appended.push({ threadId }); },
    },
    IDENTITY: { kind: "reference" },
    effectiveBotOwner: () => "person-1",
    latestFailedTurnCause: () => null,
    incidentContext: () => ({}),
    incidentLedger: { note: () => ({ muted: false, count: 1 }) },
    delegationWatch: new Set<string>(),
    coordinator: { assignerOf: () => undefined },
    threadBusy: () => false,
    botAtThreadCapacity: () => false,
    activeGroupTurnForBot: () => undefined,
    relayViaOf: (_botId: string, threadId: string) => threadId !== "nova-main" ? via : undefined,
    notify: vi.fn(),
    startTurn: async (botId: string, text: string) => { turns.push({ botId, text }); },
    incidentRefused: vi.fn(),
    botmailConfined: { setOff: (_by: unknown): { confined?: true } => ({}) },
  };
  const reportIncident = createReportIncident(() => host);
  return { reportIncident, host, turns, appended, nova };
}

describe("reportIncident: who hears of a failure (#3581)", () => {
  it("a failed or stalled turn of an AI client's conversation starts no Primary Bot report; the problem log keeps it", () => {
    for (const kind of ["failed", "stalled"] as const) {
      problems.length = 0;
      const { reportIncident, host, turns, appended, nova } = world("mcp");
      reportIncident({ kind, bot: nova, threadId: "client-thread", detail: "the run ended without a result" });
      expect(turns).toEqual([]);
      expect(appended).toEqual([]);
      expect(host.notify).not.toHaveBeenCalled();
      expect(problems.map((row) => row.kind)).toEqual([kind]);
    }
  });

  it("a failed routine, a failed wake and a failed job a bot opened on itself still reach the Primary Bot", () => {
    const routine = world("routine");
    routine.reportIncident({ kind: "routine-failed", bot: routine.nova, threadId: "run-thread", detail: "Daily check: timeout", routine: { routineId: "r1" }, run: "routine" });
    expect(routine.turns.map((turn) => turn.botId)).toEqual(["chief"]);
    const wake = world("proactive");
    wake.reportIncident({ kind: "failed", bot: wake.nova, threadId: "wake-thread", detail: "the run ended without a result" });
    expect(wake.turns.map((turn) => turn.botId)).toEqual(["chief"]);
    const job = world("teammate");
    job.reportIncident({ kind: "failed", bot: job.nova, threadId: "job-thread", detail: "the run ended without a result" });
    expect(job.turns.map((turn) => turn.botId)).toEqual(["chief"]);
  });

  // server/index-leaves/botmailConfined.ts decides; the report carries it, in a conversation of its own
  it.each([[true, false], [true, true], [undefined, false], [undefined, true]] as const)("the report of a turn that ran confined (%s) starts so, waiting for its turn or not (%s)", (confined, busy) => {
    const { reportIncident, host, nova } = world("routine");
    const asked: unknown[] = [];
    const opened: Array<Record<string, any>> = [];
    const tasks: Array<Record<string, any>> = [{ threadId: "chief-incidents", title: "Team incidents", openedBy: { botId: "chief" } }];
    const started: Array<Record<string, any>> = [];
    Object.assign(host.store, {
      tasks: () => tasks,
      createTask: (_bot: string, title: string, _activate: boolean, _project: unknown, openedBy: Record<string, any>) => { const task = { threadId: "chief-confined", title, openedBy }; tasks.push(task); opened.push(task); return task; },
    });
    const queue = vi.spyOn(steerQueue, "queueSteeredMessage").mockImplementation((_bot, threadId, text, options) => { started.push({ threadId, text, ...options }); return { id: "q" }; });
    Object.assign(host, {
      incidentLedger: { note: () => ({ muted: false, count: 1, mayRetry: true }) },
      threadBusy: () => busy,
      startTurn: async (_bot: string, text: string, turn: Record<string, any>) => { started.push({ text, ...turn }); },
      botmailConfined: { openingSource: () => "calendar", setOff: (by: unknown) => { asked.push(by); return confined ? { confined } : {}; } },
    });
    if (confined) tasks.push({ threadId: "previous", title: "Team incidents", openedBy: { confined, source: "botmail" } });
    const run = { id: "run-1" };
    const report = (setOffBy?: { runs: unknown[] }) => reportIncident({ kind: "routine-failed", bot: nova, threadId: "run-thread", detail: "the mailbox is full", run: "webhook", setOffBy });
    report({ runs: [run] });
    report();
    queue.mockRestore();
    expect(asked, "the run when it is one, else the conversation that failed").toEqual([{ runs: [run] }, { threadId: "run-thread" }]);
    expect(started.map((turn) => [turn.threadId, turn.confined])).toEqual(Array(2).fill([confined ? "chief-confined" : "chief-incidents", confined]));
    expect(opened.map((task) => task.openedBy.confined), "opened once, then reused").toEqual(confined ? [true] : []);
    if (confined) expect(opened[0]?.openedBy.source).toBe("calendar");
    expect(started[0]!.text.includes("retry_thread"), "a confined turn cannot hand work out").toBe(!confined);
  });

  it("a failed turn in the person's own conversation still reports", () => {
    const { reportIncident, turns, nova } = world("mcp");
    reportIncident({ kind: "failed", bot: nova, threadId: "nova-main", detail: "the run ended without a result" });
    expect(turns.map((turn) => turn.botId)).toEqual(["chief"]);
  });
});

/** D-20261210-003: on an organization server the report follows the person
 * whose conversation the run failed in, never the owner of a shared bot. */
function orgWorld(options: { memberHasPrimary?: boolean; sharedIsPrimary?: boolean; ownerless?: boolean } = {}) {
  const ownerOf = (bot: { ownerUserId?: string }) => bot.ownerUserId ?? "pr_local";
  const shared = { id: "shared", name: "Shared", threadId: "t-ada", ...(options.ownerless ? {} : { ownerUserId: "pr_ada" }), ...(options.sharedIsPrimary ? { chiefOfStaff: true } : {}) };
  const ownerChief = { id: "chief-ada", name: "Chief", threadId: "chief-ada-main", chiefOfStaff: true, ...(options.ownerless ? {} : { ownerUserId: "pr_ada" }) };
  const memberChief = { id: "chief-beck", name: "Helper", threadId: "chief-beck-main", chiefOfStaff: true, ownerUserId: "pr_beck" };
  const bots = [shared, ...(options.sharedIsPrimary ? [] : [ownerChief]), ...(options.memberHasPrimary ? [memberChief] : [])];
  const threads: Record<string, { threadId: string; title: string; ownerPrincipalId?: string; confidential?: boolean }> = {
    "t-beck": { threadId: "t-beck", title: "Harbor survey", ownerPrincipalId: "PR_Beck" },
    "t-beck-secret": { threadId: "t-beck-secret", title: "Sealed", ownerPrincipalId: "pr_beck", confidential: true },
    "t-ada": { threadId: "t-ada", title: "Lighthouse lamps", ownerPrincipalId: "pr_ada" },
    "t-unowned": { threadId: "t-unowned", title: "From before the rule" },
  };
  const turns: Array<{ botId: string; text: string; threadId: string }> = [];
  const appended: Array<{ threadId: string; row: Record<string, any> }> = [];
  const notified: Array<Record<string, any>> = [];
  const host = {
    store: {
      bots,
      taskByThread: (botId: string, threadId: string) => botId === "shared" ? threads[threadId] : undefined,
      groupByThread: () => undefined,
      tasks: (botId: string) => [{ threadId: `${botId}-incidents`, title: "Team incidents" }],
      createTask: (botId: string) => ({ threadId: `${botId}-incidents` }),
      appendMessage: (threadId: string, row: Record<string, any>) => { appended.push({ threadId, row }); },
      primaryBotOf: (owner: string) => bots.find((bot) => "chiefOfStaff" in bot && bot.chiefOfStaff && (bot.ownerUserId ?? "") === owner),
    },
    IDENTITY: { kind: "perspicax" },
    effectiveBotOwner: ownerOf,
    primaryBotSameOwner: (a: { ownerUserId?: string }, b: { ownerUserId?: string }) => ownerOf(a) === ownerOf(b),
    privateThreadOwner: threadOwner,
    latestFailedTurnCause: () => null,
    incidentContext: (threadId: string) => ({ lastRequest: `request in ${threadId}`, lastReply: `reply in ${threadId}` }),
    incidentLedger: { note: () => ({ muted: false, count: 1, mayRetry: true }) },
    delegationWatch: new Set<string>(),
    coordinator: { assignerOf: () => undefined },
    threadBusy: () => false,
    botAtThreadCapacity: () => false,
    activeGroupTurnForBot: () => undefined,
    relayViaOf: () => undefined,
    notify: (notification: Record<string, any>) => { notified.push(notification); },
    startTurn: async (botId: string, text: string, turn: { threadId: string }) => { turns.push({ botId, text, threadId: turn.threadId }); },
    incidentRefused: vi.fn(),
    botmailConfined: { setOff: (_by: unknown): { confined?: true } => ({}) },
  };
  // whose bots are one person's, as an organization server sets it: what retry_thread reads (canAccessBot)
  setSameOwner((a, b) => ownerOf(a as { ownerUserId?: string }) === ownerOf(b as { ownerUserId?: string }));
  const reportIncident = createReportIncident(() => host);
  const fail = (threadId: string, kind: "failed" | "could-not-start" = "failed") => reportIncident({ kind, bot: shared, threadId, detail: "the run ended without a result" });
  return { fail, turns, appended, notified, host, shared, reportIncident };
}

describe("reportIncident: a shared bot's failure is reported to the person whose conversation it is (D-20261210-003)", () => {
  afterEach(() => setSameOwner(null));

  it("a person's own conversation with a bot shared with them: their Primary Bot gets the report, the owner's gets nothing", () => {
    const { fail, turns, appended, notified } = orgWorld({ memberHasPrimary: true });
    fail("t-beck");
    expect(turns.map((turn) => [turn.botId, turn.threadId])).toEqual([["chief-beck", "chief-beck-incidents"]]);
    // the same content as any report: the title, the request and the last reply
    expect(turns[0]!.text).toContain("#Harbor survey");
    expect(turns[0]!.text).toContain("request in t-beck");
    expect(turns[0]!.text).toContain("reply in t-beck");
    // D-20261210-012: retry_thread refuses a bot that is only shared with the person, so this report asks for no
    // retry (the assertion on its thread_id went with that instruction): the person asks again themselves
    expect(turns[0]!.text).not.toMatch(/retry/i);
    expect(turns[0]!.text).not.toContain("thread_id");
    expect(turns[0]!.text).toContain("Tell the person in one or two plain sentences that the run failed in their conversation with Shared and that they can ask again there, then stop.");
    expect(appended.map((line) => [line.threadId, line.row.threadRef?.threadId])).toEqual([["chief-beck-incidents", "t-beck"]]);
    expect(notified).toEqual([]);
  });

  it("that person has no Primary Bot: they are told by the incident notification, and no Primary Bot is", () => {
    const { fail, turns, appended, notified } = orgWorld();
    fail("t-beck");
    expect(turns).toEqual([]);
    expect(appended).toEqual([]);
    expect(notified.map((notification) => [notification.kind, notification.threadId, notification.botId])).toEqual([["incident", "t-beck", "shared"]]);
  });

  it("a run that could not start has buzzed them already: nothing is said twice, and still nothing reaches the owner", () => {
    const { fail, turns, appended, notified } = orgWorld();
    fail("t-beck", "could-not-start");
    expect([turns, appended, notified]).toEqual([[], [], []]);
  });

  it("a shared Primary Bot has no Primary Bot: its failure in their conversation is theirs to hear, by the notification", () => {
    const { fail, turns, notified } = orgWorld({ memberHasPrimary: true, sharedIsPrimary: true });
    fail("t-beck");
    expect(turns).toEqual([]);
    expect(notified.map((notification) => notification.threadId)).toEqual(["t-beck"]);
  });

  it("the owner's own conversation, and a thread that records no person, are reported to the owner's Primary Bot as before", () => {
    for (const threadId of ["t-ada", "t-unowned"]) {
      const { fail, turns, appended, notified } = orgWorld({ memberHasPrimary: true });
      fail(threadId);
      expect(turns.map((turn) => turn.botId)).toEqual(["chief-ada"]);
      expect(turns[0]!.text).toContain(`request in ${threadId}`);
      // the owner's Primary Bot reaches the bot: its report asks for the retry, as before (D-20261210-012)
      expect(turns[0]!.text).toContain(`2. Otherwise call retry_thread with bot_id "shared" and thread_id "${threadId}" to resume that thread where it stopped;`);
      expect(appended.map((line) => line.threadId)).toEqual(["chief-ada-incidents"]);
      expect(notified).toEqual([]);
    }
  });

  it("the console's problem row records whose conversation it is: the person's on a shared bot, the owner's otherwise", () => {
    const { fail } = orgWorld({ memberHasPrimary: true });
    problems.length = 0;
    for (const threadId of ["t-beck", "t-ada", "t-unowned", "t-beck-secret"]) fail(threadId);
    // a conversation's title is words of its person: the row stores none (the console reads it from the conversation)
    expect(problems.map((row) => [row.threadId, row.ownerPrincipalId, row.personPrincipalId, row.title])).toEqual([
      ["t-beck", "pr_ada", "pr_beck", null],
      ["t-ada", "pr_ada", "pr_ada", null],
      ["t-unowned", "pr_ada", "pr_ada", null],
      ["t-beck-secret", "pr_ada", "pr_beck", null],
    ]);
  });

  it("a bot with no recorded owner is the operator's, and its failure is reported to the operator's Primary Bot as before", () => {
    const { fail, turns, notified } = orgWorld({ ownerless: true, memberHasPrimary: true });
    fail("t-unowned");
    expect(turns.map((turn) => turn.botId)).toEqual(["chief-ada"]);
    expect(notified).toEqual([]);
  });
});

// The admitted message and the last line differ. Billing and the bot's
// owner cannot stand in for the writer, even when both are room members.
describe("room incident isolation (D-20261212-007)", () => {
  afterEach(() => setSameOwner(null));

  function room(readers: string[], writer?: string, primary = true) {
    problems.length = 0;
    const w = orgWorld({ memberHasPrimary: primary });
    const group = { id: "g", name: "Moon harbor", threadId: "t-room" };
    const lines = [{ id: "first", sender: { id: writer } }, { id: "later", sender: { id: "pr_ada" } }];
    Object.assign(w.host.store, {
      groupByThread: () => group, messagesFor: () => lines,
      bot: (id: string) => w.host.store.bots.find((bot) => bot.id === id),
    });
    const state = {
      groupApprovalRequests: new Map(writer ? [["t-room", { messageId: "first" }]] : []),
      turnTriggers: new Map(), turnSpeakers: new Map(), activeInternalGenerationByThread: new Map(), directCoordinationSettlers: new Map(),
      principals: { list: () => ["pr_ada", "pr_beck", "pr_cove", "pr_outside"].map((id) => ({ id })) },
      groupVisible: (_room: unknown, id: string) => readers.includes(id),
      deliverableNotification, failedTurnTool: vi.fn(),
    };
    Object.assign(w.host, state, {
      effectiveRunAs: ({ runAs }: { runAs?: string }) => runAs || w.shared.ownerUserId,
    });
    return { ...w, ...state, run: (runAs?: string) => w.reportIncident({
      kind: "routine-failed", bot: w.shared, threadId: "t-room", detail: "failed", routine: { routineId: "r", runAs },
    }) };
  }

  it.each([
    ["the owner wrote", "pr_ada", ["pr_ada", "pr_beck"], "ada"],
    ["a member wrote and the owner is outside", "PR_Beck", ["pr_beck"], "beck"],
    ["a member wrote and the owner is inside", "pr_beck", ["pr_beck", "pr_ada"], "beck"],
  ] as const)("%s", (_, writer, readers, target) => {
    const w = room([...readers], writer);
    w.fail("t-room");
    expect(w.turns.map((turn) => turn.botId)).toEqual([`chief-${target}`]);
    expect(w.turns[0]!.text).toContain("Moon harbor");
    expect(w.appended.map((entry) => entry.threadId)).toEqual([`chief-${target}-incidents`]);
    expect(w.notified).toEqual([]);
    expect(problems).toMatchObject([{ personPrincipalId: `pr_${target}`, roomAudience: [`pr_${target}`] }]);
  });

  it("only the writer gets the fallback notification, including after a refused Primary Bot turn", () => {
    const w = room(["pr_ada", "pr_beck"], "pr_beck", false);
    w.fail("t-room");
    expect(w.turns).toEqual([]);
    expect(w.appended).toEqual([]);
    expect(w.notified).toMatchObject([{ audience: ["pr_beck"] }]);
    const refuse = createIncidentRefused(() => w.host);
    refuse({ ownerUserId: "pr_beck" }, "chief-beck-incidents", [{ botId: "shared", incident: { threadId: "t-room" } }], "busy");
    expect(w.notified.map((note) => note.audience)).toEqual([["pr_beck"], ["pr_beck"]]);
  });

  it.each(["routine", "peer", "wake"])("%s follows the represented reader only", (kind) => {
    const w = room(["pr_beck", "pr_cove"]);
    if (kind === "routine") w.run("pr_beck");
    else {
      if (kind === "peer") w.turnSpeakers.set("t-room", { origin: "peer", principalId: "pr_beck" });
      else w.turnTriggers.set("t-room", { kind: "routine", runAsPrincipalId: "pr_beck" });
      w.fail("t-room");
    }
    expect(w.turns.map((turn) => turn.botId)).toEqual(["chief-beck"]);
    expect(w.appended.map((line) => line.threadId)).toEqual(["chief-beck-incidents"]);
    expect(problems).toMatchObject([{ roomAudience: ["pr_beck"] }]);
    expect(w.notified).toEqual([]);
  });

  it.each(["generation", "restart", "handoff"])("a resumed %s uses the root writer before a later speaker or stale trigger", (kind) => {
    const w = room(["pr_ada", "pr_beck", "pr_cove"], "pr_beck");
    w.groupApprovalRequests.clear();
    w.turnSpeakers.set("t-room", { origin: "person", principalId: "pr_ada" });
    w.turnTriggers.set("t-room", { kind: "routine", runAsPrincipalId: "pr_cove" });
    const root = { threadId: "t-room", botId: "shared", request: "first" };
    const child = { threadId: "t-room", botId: "shared", parentId: "root", rootId: "root" };
    w.activeInternalGenerationByThread.set("t-room", kind === "generation" ? "root" : "new");
    if (kind === "restart") w.directCoordinationSettlers.set("new", { nodeId: "root" });
    Object.assign(w.host.coordinator, {
      node: (id: string) => id === "root" ? root : undefined,
      runningIn: () => [child],
    });
    w.fail("t-room");
    expect(w.turns.map(turn => turn.botId)).toEqual(["chief-beck"]);
    expect(w.notified).toEqual([]);
    expect(problems).toMatchObject([{ roomAudience: ["pr_beck"] }]);
  });

  it("a person resuming without a request takes precedence over a previous routine", () => {
    const w = room(["pr_ada", "pr_beck", "pr_cove"]);
    w.turnSpeakers.set("t-room", { origin: "person", principalId: "pr_beck" });
    w.turnTriggers.set("t-room", { kind: "routine", runAsPrincipalId: "pr_ada" });
    w.fail("t-room");
    expect(w.turns.map(turn => turn.botId)).toEqual(["chief-beck"]);
    expect(w.notified).toEqual([]);
    expect(problems).toMatchObject([{ roomAudience: ["pr_beck"] }]);
  });

  it("distinguishes known private threads from missing rooms in the console", () => {
    const w = room([]);
    Object.assign(w.host.store, {
      groupByThread: (id: string) => id === "dm" ? { dm: true } : undefined,
      botByThread: (id: string) => id === "private" ? w.shared : null,
    });
    expect(roomReadable(w.host, "deleted", "pr_ada")).toBe(false);
    expect(roomReadable(w.host, "private", "pr_ada")).toBe("private");
    expect(roomReadable(w.host, "dm", "pr_ada")).toBe("private");
  });

  it("console visibility follows current room access", () => {
    const readers = ["pr_beck"];
    const w = room(readers);
    expect(roomReadable(w.host, "t-room", "pr_beck")).toBe(true);
    readers.pop();
    expect(roomReadable(w.host, "t-room", "pr_beck")).toBe(false);
  });

  it("a routine without explicit runAs follows its effective principal", () => {
    const w = room(["pr_ada", "pr_beck", "pr_cove"]);
    w.run();
    expect(w.turns.map(turn => turn.botId)).toEqual(["chief-ada"]);
    expect(problems).toMatchObject([{ roomAudience: ["pr_ada"] }]);
  });

  // D-20261212-007: only an unknown principal permits a room-wide fallback.
  it.each(["routine", "peer", "wake", "person"])("a known %s principal outside the room gets no substitute", kind => {
    const w = room(["pr_beck", "pr_cove"]);
    if (kind === "routine") w.run("pr_ada");
    else {
      if (kind === "wake") w.turnTriggers.set("t-room", { kind: "routine", runAsPrincipalId: "pr_ada" });
      else w.turnSpeakers.set("t-room", { origin: kind, principalId: "pr_ada" });
      w.fail("t-room");
    }
    expect([w.turns, w.appended, w.notified]).toEqual([[], [], []]);
    expect(problems).toMatchObject([{ roomAudience: [] }]);
  });

  it("automation with an unknown principal reaches only readers, once", () => {
    const w = room(["pr_beck", "pr_cove"]);
    w.turnTriggers.set("t-room", { kind: "routine", runAsPrincipalId: undefined });
    w.fail("t-room");
    expect(w.turns.map((turn) => turn.botId)).toEqual(["chief-beck"]);
    expect(w.appended.map((line) => line.threadId)).toEqual(["chief-beck-incidents"]);
    expect(w.notified.map((note) => note.audience)).toEqual([["pr_cove"]]);
    expect(problems).toMatchObject([{ roomAudience: ["pr_beck", "pr_cove"], personPrincipalId: null }]);
  });

  it("no reader or a departed writer never redirects the report to the owner", () => {
    for (const w of [room([]), room(["pr_ada"], "pr_beck")]) {
      w.fail("t-room");
      expect([w.turns, w.appended, w.notified]).toEqual([[], [], []]);
      expect(problems.at(-1)?.roomAudience).toEqual([]);
    }
  });
});
