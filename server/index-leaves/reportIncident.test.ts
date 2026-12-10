import { afterEach, describe, expect, it, vi } from "vitest";

const problems = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("../org/org-problem-log.ts", () => ({
  appendProblem: async (_dir: string, row: Record<string, unknown>) => { problems.push(row); },
  problemReason: () => "failed",
}));

import { setSameOwner } from "../peers/peer-roster.ts";
import { threadOwner } from "../threads/thread-privacy.ts";
import { createReportIncident } from "./reportIncident.ts";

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
  };
  // whose bots are one person's, as an organization server sets it: what retry_thread reads (canAccessBot)
  setSameOwner((a, b) => ownerOf(a as { ownerUserId?: string }) === ownerOf(b as { ownerUserId?: string }));
  const reportIncident = createReportIncident(() => host);
  const fail = (threadId: string, kind: "failed" | "could-not-start" = "failed") => reportIncident({ kind, bot: shared, threadId, detail: "the run ended without a result" });
  return { fail, turns, appended, notified };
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
    expect(problems.map((row) => [row.threadId, row.ownerPrincipalId, row.personPrincipalId, row.title])).toEqual([
      ["t-beck", "pr_ada", "pr_beck", "Harbor survey"],
      ["t-ada", "pr_ada", "pr_ada", "Lighthouse lamps"],
      ["t-unowned", "pr_ada", "pr_ada", "From before the rule"],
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
