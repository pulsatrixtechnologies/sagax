import { describe, expect, it } from "vitest";
import { PERSONAL_RESULT_WITHHELD } from "./icloudForTurn.ts";
import { createPrivateRecallFilter } from "./privateRecallFilter.ts";
import { createCoordinatorValidate } from "./coordinatorValidate.ts";
import { createDirectContext } from "./directContext.ts";
import { createLatestCompaction } from "./latestCompaction.ts";
import { createRuntimeDelegationStatus } from "./runtimeDelegationStatus.ts";
import { createTeammateReportContext } from "./teammateReportContext.ts";
import { answerPath, carriedResultProblem, createTurnAudience } from "./turnAudience.ts";

const same = (a?: string, b?: string) => Boolean(a && b && a === b);
const PEER = { id: "peer", ownerUserId: "ada" };

/** Ada's bots on an organization server; rooms by who reads them. */
function world(rooms: Record<string, string[]>, options: { solo?: boolean } = {}) {
  const tasks: Record<string, any> = {};
  const groups = Object.entries(rooms).map(([id, humanIds]) => ({ id, threadId: id, name: id, humanIds, memberIds: ["lead"] as string[] }));
  const bots: Record<string, any> = { peer: PEER, relay: { id: "relay", ownerUserId: "ada" }, lead: { id: "lead", ownerUserId: "ada" }, beas: { id: "beas", ownerUserId: "bea" } };
  const nodes: any[] = [];
  const task = (botId: string, threadId: string, extra: object = {}) => { tasks[threadId] = { botId, threadId, ...extra }; };
  const host: any = {
    IDENTITY: { kind: options.solo ? "solo" : "perspicax" },
    privateThreads: () => !options.solo,
    privateThreadOwner: (found: any, owner: string) => found?.ownerPrincipalId ?? owner,
    localPrincipalId: () => "ada",
    effectiveBotOwner: (bot: any) => bot.ownerUserId,
    samePerson: same,
    principals: { list: () => ["ada", "bea", "cai"].map((id) => ({ id })) },
    groupVisible: (group: any, id: string) => !group.archivedAt && group.humanIds.includes(id),
    listedBotVisible: (bot: any, id: string) => bot.ownerUserId === id
      || (options.solo === true && groups.some((group) => group.memberIds.includes(bot.id) && group.humanIds.includes(id))),
    botThreadReadable: (bot: any, threadId: string, id: string) => options.solo || (tasks[threadId]?.ownerPrincipalId ?? bot.ownerUserId) === id,
    store: {
      groups,
      bot: (id: string) => bots[id],
      group: (id: string) => groups.find((group) => group.id === id),
      groupByThread: (threadId: string) => groups.find((group) => group.threadId === threadId),
      taskByThread: (botId: string, threadId: string) => tasks[threadId]?.botId === botId ? tasks[threadId] : undefined,
      botByThread: (threadId: string) => bots[tasks[threadId]?.botId],
      isConfidentialThread: () => false,
      noteCarriedThreads: (botId: string, threadId: string, ids: Iterable<string>) => {
        const found = tasks[threadId];
        if (found?.botId === botId) found.carriedThreads = [...new Set([...found.carriedThreads ?? [], ...ids])];
      },
      setEarlierLeftOut: (_botId: string, threadId: string, leftOut: boolean) => {
        const { until, threads } = tasks[threadId].carriedEarlier;
        tasks[threadId].carriedEarlier = { until, threads, ...(leftOut ? { leftOut: true } : {}) };
      },
    },
    coordinator: {
      node: (id: string) => nodes.find((node) => node.id === id),
      children: (id: string) => nodes.filter((node) => node.parentId === id),
      inThread: (botId: string, threadId: string) => nodes.filter((node) => node.botId === botId && node.threadId === threadId),
    },
  };
  /** Work handed from each place to the next. */
  const handed = (...places: Array<[string, string]>) => places.map(([botId, threadId], index): any => {
    const node = { id: `n${nodes.length}`, rootId: index ? nodes.at(-1)!.rootId : `n${nodes.length}`, botId, threadId, status: index ? "running" : "source", createdAt: 1, ...(index ? { parentId: nodes.at(-1)!.id } : {}) };
    nodes.push(node);
    return node;
  });
  task("peer", "private"); // Ada's own chat with the teammate
  task("peer", "work");
  task("relay", "relayed");
  const allowed = (threadId: string, candidate: string, bot: any = PEER) => {
    const allow = createPrivateRecallFilter(() => host)(bot, threadId);
    return !allow || allow(candidate);
  };
  return { host, tasks, nodes, groups, task, handed, allowed, audience: createTurnAudience(() => host) };
}

describe("what reaches handed-on work", () => {
  it("leaves the person's private chat out when others read the room it came from", () => {
    const one = world({ room: ["ada", "bea"], other: ["ada", "bea"], hers: ["ada"] });
    one.handed(["lead", "room"], ["peer", "work"]);
    expect(one.allowed("work", "private")).toBe(false);
    expect(one.allowed("work", "hers")).toBe(false);
    // what everyone there reads, and the work itself, stay
    expect(one.allowed("work", "other")).toBe(true);
    expect(one.allowed("work", "work")).toBe(true);
    expect(one.audience.notes(PEER, "work")).toEqual({ kind: "room", id: "room", sources: [] });
    expect(one.audience.dailyLog(PEER, "work")).toBe(false);
  });

  it("follows several hand-offs, a room's own later turn and a part that answers another conversation", () => {
    const two = world({ room: ["ada", "bea"] });
    two.handed(["lead", "room"], ["relay", "relayed"], ["peer", "work"]);
    expect(two.allowed("work", "private")).toBe(false);

    const under = world({ room: ["ada", "bea"], hers: ["ada"] });
    const [asked] = under.handed(["lead", "room"]);
    Object.assign(under.handed(["lead", "hers"], ["peer", "work"])[0]!, { askedUnder: asked!.id });
    expect(under.allowed("work", "private")).toBe(false);

    const part = world({ room: ["ada", "bea"] });
    part.handed(["lead", "room"], ["peer", "work"]);
    part.task("peer", "part");
    part.host.relayParentThreads = new Map([["part", "work"]]);
    part.task("peer", "parallel", { parallelOf: { threadId: "work" } });
    expect(part.allowed("part", "private")).toBe(false);
    expect(part.allowed("parallel", "private")).toBe(false);
  });

  it("keeps everything of a private hand-off and of a room the person alone reads", () => {
    const own = world({ hers: ["ada"] });
    own.task("lead", "chat");
    own.handed(["lead", "chat"], ["peer", "work"]);
    expect(own.allowed("work", "private")).toBe(true);
    expect(own.audience.notes(PEER, "work")).toBeUndefined();
    expect(own.audience.dailyLog(PEER, "work")).toBe(true);
    const alone = world({ hers: ["ada"] });
    alone.handed(["lead", "hers"], ["peer", "work"]);
    expect(alone.allowed("work", "private")).toBe(true);
    expect(alone.audience.notes(PEER, "work")).toBeUndefined();
  });

  it("counts the other person whose private chat asked", () => {
    const asked = world({});
    asked.task("beas", "bea-chat", { ownerPrincipalId: "bea" });
    asked.handed(["beas", "bea-chat"], ["peer", "work"]);
    expect(asked.allowed("work", "private")).toBe(false);
  });

  it("counts the room a routine posts to", () => {
    const run = world({ room: ["ada", "bea"] });
    run.host.routineRunRoom = (threadId: string) => threadId === "work" ? "room" : null;
    expect(run.allowed("work", "private")).toBe(false);
    expect(run.audience.notes(PEER, "work")).toEqual({ kind: "room", id: "room", sources: [] });
  });

  it("holds for a conversation opened ahead of its work, and after the work ended", () => {
    const warm = world({ room: ["ada", "bea"] });
    warm.task("peer", "work", { openedBy: { botId: "lead", kind: "work", threadId: "room" } });
    expect(warm.allowed("work", "private")).toBe(false);
    const ended = world({ room: ["ada", "bea"] });
    ended.task("peer", "work", { openedBy: { botId: "lead" } });
    ended.handed(["lead", "room"], ["peer", "work"])[1]!.status = "completed";
    expect(ended.allowed("work", "private")).toBe(false);
    // the person's own chat is not marked by work that ended there
    ended.handed(["lead", "room"], ["peer", "private"])[1]!.status = "completed";
    ended.task("peer", "second");
    expect(ended.allowed("private", "second")).toBe(true);
  });

  it("gives only the conversation itself when the way back cannot be read or the room is closed", () => {
    const lost = world({ room: ["ada"] });
    lost.handed(["lead", "room"], ["peer", "work"]);
    lost.nodes.shift();
    expect(answerPath(lost.host, { botId: "peer", threadId: "work" })).toBeUndefined();
    expect(lost.allowed("work", "private")).toBe(false);
    expect(lost.allowed("work", "work")).toBe(true);
    expect(lost.audience.notes(PEER, "work")).toEqual({ kind: "public", sources: [] });
    const closed = world({ room: ["ada"] });
    closed.handed(["lead", "room"], ["peer", "work"]);
    Object.assign(closed.groups[0]!, { archivedAt: 1 });
    expect(closed.allowed("work", "private")).toBe(false);
  });

  it("leaves a room's own turn as it was: that room alone on an organization server", () => {
    const own = world({ room: ["ada", "bea"], other: ["ada", "bea"] });
    own.task("lead", "lead-chat");
    const lead = own.host.store.bot("lead");
    expect(own.allowed("room", "room", lead)).toBe(true);
    expect(own.allowed("room", "other", lead)).toBe(false);
    expect(own.allowed("room", "lead-chat", lead)).toBe(false);
    expect(own.audience.notes(lead, "room")).toEqual({ kind: "room", id: "room", sources: ['room "other"', 'room "room"'] });
  });

  it("on a personal server, keeps what a room opens to its people and nothing else", () => {
    const solo = world({ room: ["bea"], hers: [] }, { solo: true });
    solo.task("lead", "lead-chat");
    const lead = solo.host.store.bot("lead");
    // the room opens its own bot's chats to its people there
    expect(solo.allowed("room", "lead-chat", lead)).toBe(true);
    expect(solo.allowed("room", "hers", lead)).toBe(false);
    solo.handed(["lead", "room"], ["peer", "work"]);
    expect(solo.allowed("work", "private")).toBe(false);
    const nobodyElse = world({ hers: [] }, { solo: true });
    nobodyElse.handed(["lead", "hers"], ["peer", "work"]);
    expect(createPrivateRecallFilter(() => nobodyElse.host)(PEER, "work")).toBeNull();
  });
});

describe("words an engine session or a result already carries", () => {
  it("asks for a fresh session once someone joined, never in a private hand-off", () => {
    const joined = world({ room: ["ada"] });
    joined.handed(["lead", "room"], ["peer", "work"]);
    joined.tasks.work.carriedThreads = ["private"];
    expect(joined.audience.carriesUnshared(PEER, "work")).toBe(false);
    joined.groups[0]!.humanIds.push("bea");
    expect(joined.audience.carriesUnshared(PEER, "work")).toBe(true);
    joined.tasks.work.carriedThreads = [];
    expect(joined.audience.carriesUnshared(PEER, "work")).toBe(false);
    // a session of before the record: not known, so not kept
    delete joined.tasks.work.carriedThreads;
    expect(joined.audience.carriesUnshared(PEER, "work")).toBe(false);
    joined.tasks.work.resumeCursors = { eng: "session" };
    expect(joined.audience.carriesUnshared(PEER, "work")).toBe(true);
  });

  it("withholds a result when someone who joined meanwhile cannot open what its turns were told", () => {
    const late = world({ room: ["ada"] });
    const [root, relay, peer] = late.handed(["lead", "room"], ["relay", "relayed"], ["peer", "work"]);
    late.tasks.work.carriedThreads = ["private"];
    expect(carriedResultProblem(late.host, relay, root)).toBeUndefined();
    late.groups[0]!.humanIds.push("bea");
    expect(carriedResultProblem(late.host, relay, root)).toBe(PERSONAL_RESULT_WITHHELD);
    // back to the relay, still private: nothing is withheld yet
    expect(carriedResultProblem(late.host, peer, relay)).toBeUndefined();
    late.tasks.work.carriedThreads = [];
    expect(carriedResultProblem(late.host, relay, root)).toBeUndefined();
  });

  it("lets work that has not run start, on a fresh session, and judges what ended before on the earlier one", () => {
    const goal = world({ room: ["ada"] });
    const [root, done] = goal.handed(["lead", "room"], ["peer", "work"]);
    Object.assign(done, { status: "completed", executions: 1, lastProgressAt: 10 });
    Object.assign(goal.tasks.work, { carriedThreads: ["private"], openedBy: { botId: "lead", kind: "work", threadId: "room" } });
    goal.groups[0]!.humanIds.push("bea");
    const next = { ...done, id: "next", status: "queued", executions: 0 };
    goal.nodes.push(next);
    expect(carriedResultProblem(goal.host, next, root)).toBeUndefined();
    goal.host.forgetThreadEngineSessions = () => Object.assign(goal.tasks.work, { carriedThreads: undefined, carriedEarlier: { until: 20, threads: ["private"] } });
    goal.audience.freshStart(PEER, "work");
    Object.assign(next, { status: "running", executions: 1, lastProgressAt: 15 });
    expect(carriedResultProblem(goal.host, next, root)).toBeUndefined();
    Object.assign(next, { status: "completed", lastProgressAt: 30 });
    expect(carriedResultProblem(goal.host, next, root)).toBeUndefined();
    // shown again beside it, the first result still draws on the private chat
    expect(carriedResultProblem(goal.host, done, root)).toBe(PERSONAL_RESULT_WITHHELD);
    expect(goal.audience.withheld(done.id, { botId: "lead", threadId: "room" })).toBe(PERSONAL_RESULT_WITHHELD);
  });

  it("does the same once another room it drew on is archived", () => {
    const beside = world({ room: ["ada", "bea"], other: ["ada", "bea"] });
    const [root, work] = beside.handed(["lead", "room"], ["peer", "work"]);
    beside.tasks.work.carriedThreads = ["other"];
    expect(carriedResultProblem(beside.host, work, root)).toBeUndefined();
    Object.assign(beside.groups[1]!, { archivedAt: 1 });
    expect(carriedResultProblem(beside.host, work, root)).toBe(PERSONAL_RESULT_WITHHELD);
    expect(carriedResultProblem(beside.host, { ...work, status: "queued", executions: 0 }, root)).toBeUndefined();
    expect(beside.audience.carriesUnshared(PEER, "work")).toBe(true);
  });

  it("judges an answer taken from another tree's identical request on the work that gave it", () => {
    const two = world({ room: ["ada", "bea"] });
    two.task("lead", "chat");
    two.task("peer", "theirs");
    const [, source] = two.handed(["lead", "chat"], ["peer", "theirs"]);
    two.tasks.theirs.carriedThreads = ["private"];
    const [root, joined] = two.handed(["lead", "room"], ["peer", "work"]);
    Object.assign(joined, { status: "completed", executions: 0, joins: source.id });
    expect(carriedResultProblem(two.host, joined, root)).toBe(PERSONAL_RESULT_WITHHELD);
    two.tasks.theirs.carriedThreads = [];
    expect(carriedResultProblem(two.host, joined, root)).toBeUndefined();
  });

  it("lets a one-way send that runs go on, and withholds what its sender reads of it", () => {
    const sent = world({ room: ["ada"] });
    const [root, work] = sent.handed(["lead", "room"], ["peer", "work"]);
    Object.assign(work, { oneWay: true, executions: 1 });
    sent.tasks.work.carriedThreads = ["private"];
    sent.groups[0]!.humanIds.push("bea");
    Object.assign(sent.host, { peerReviews: new Map(), turnSpeakers: new Map(), joinPerson: () => undefined, SERVER_STARTED_AT: 0, roomHandoffProblem: () => undefined });
    sent.host.principals.byId = (id: string) => ({ id });
    sent.host.store.messageById = () => undefined;
    sent.host.store.activePath = () => [];
    const validate = createCoordinatorValidate(() => sent.host);
    expect(validate(work, root)).toBeUndefined();
    expect(validate({ ...work, oneWay: false }, root)).toBe(PERSONAL_RESULT_WITHHELD);
    expect(validate({ ...work, status: "completed" }, root)).toBe(PERSONAL_RESULT_WITHHELD);
    expect(sent.audience.withheld(work.id, root)).toBe(PERSONAL_RESULT_WITHHELD);
  });
});

describe("what a conversation is given again", () => {
  /** Forgets as the store does, at a time of the test. */
  const forgetsAt = (one: ReturnType<typeof world>, clock: { at: number }) => {
    one.host.forgotten = 0;
    one.host.forgetThreadEngineSessions = (_bot: string, threadId: string) => {
      const found = one.tasks[threadId];
      one.host.forgotten += 1;
      if (found.carriedThreads?.length || (found.carriedEarlier && !found.carriedEarlier.leftOut)) {
        found.carriedEarlier = { until: clock.at, threads: [...new Set([...found.carriedEarlier?.threads ?? [], ...found.carriedThreads ?? []])] };
      }
      delete found.carriedThreads;
    };
  };
  const rows = [
    { id: "ask", at: 1, role: "bot", kind: "text", text: "WORKHERE please", from: { botId: "lead", name: "Lead" }, roomRequest: { id: "n1", phase: "request" } },
    { id: "said", at: 2, role: "bot", kind: "text", text: "I read PRIVATE-NOTE" },
    { id: "quote", at: 3, role: "user", kind: "text", text: "go on", replyToId: "said" },
    { id: "result", at: 4, role: "bot", kind: "activity", roomRequest: { id: "gone", phase: "result" }, tool: { name: "Relay replied", output: "PRIVATE-NOTE" } },
    { id: "later", at: 30, role: "bot", kind: "text", text: "done since" },
  ] as any[];
  const given = (one: ReturnType<typeof world>) => {
    Object.assign(one.host, { cfg: {}, isContextMessage: () => true, peerReplayText: (_m: any, _n: string, text: string) => text,
      transcriptText: (m: any, byId: Map<string, any>) => `${m.replyToId && byId.get(m.replyToId) ? `[replying to: ${byId.get(m.replyToId).text}] ` : ""}${m.text ?? ""}`, teammateReportContext: () => "PRIVATE-NOTE" });
    one.host.store.messagesFor = () => rows;
    return createDirectContext(() => one.host)(PEER, "work", rows).map((entry: any) => `${entry.id}: ${entry.text}`);
  };

  it("leaves the bot's own words out while a reader of now cannot open what they drew on, and only then", () => {
    const one = world({ room: ["ada"] });
    const clock = { at: 20 };
    forgetsAt(one, clock);
    one.handed(["lead", "room"], ["peer", "work"]);
    one.task("peer", "work", { openedBy: { botId: "lead", kind: "work", threadId: "room" } });
    one.tasks.work.carriedThreads = ["private"];
    one.tasks.work.contextSummaries = [{ id: "sum", at: 5, anchorId: "said", summary: "PRIVATE-NOTE", firstKeptId: "", foldedThroughId: "said", tokensBefore: 1 }];
    const summary = () => createLatestCompaction(() => one.host)(rows, one.tasks.work)?.summary;
    // the person alone: as it always was
    one.audience.freshStart(PEER, "work");
    expect(one.host.forgotten).toBe(0);
    const whole = given(one);
    expect(whole).toHaveLength(5);
    expect(summary()).toBe("PRIVATE-NOTE");
    one.groups[0]!.humanIds.push("bea");
    one.audience.freshStart(PEER, "work");
    expect(one.host.forgotten).toBe(1);
    expect(given(one)).toEqual(["ask: WORKHERE please", "quote: go on", "later: done since"]);
    expect(summary()).toBeUndefined();
    expect(one.audience.withheldUntil(PEER, "work")).toBe(20);
    // the next turns go on in that session
    one.audience.freshStart(PEER, "work");
    expect(one.host.forgotten).toBe(1);
    // Bea leaves: all of it again, and that session then counts as holding it
    one.groups[0]!.humanIds.pop();
    one.audience.freshStart(PEER, "work");
    expect(given(one)).toEqual(whole);
    expect(one.audience.withheldUntil(PEER, "work")).toBeUndefined();
    one.groups[0]!.humanIds.push("bea");
    clock.at = 40;
    expect(one.audience.carriesUnshared(PEER, "work")).toBe(true);
    one.audience.freshStart(PEER, "work");
    expect(one.host.forgotten).toBe(3);
    expect(given(one)).toEqual(["ask: WORKHERE please", "quote: go on"]);
  });

  it("counts what a teammate's result brought into the conversation that handed the work on", () => {
    const one = world({ room: ["ada"] });
    const clock = { at: 20 };
    forgetsAt(one, clock);
    const [root, relay, peer] = one.handed(["lead", "room"], ["relay", "relayed"], ["peer", "work"]);
    one.task("relay", "relayed", { openedBy: { botId: "lead", kind: "work", threadId: "room" } });
    one.tasks.work.carriedThreads = ["private"];
    Object.assign(peer, { status: "completed", lastProgressAt: 10 });
    const RELAY = one.host.store.bot("relay");
    one.audience.freshStart(RELAY, "relayed");
    expect(one.tasks.relayed.carriedThreads).toEqual(["private"]);
    expect(one.host.forgotten).toBe(0);
    Object.assign(relay, { status: "completed", lastProgressAt: 12 });
    one.groups[0]!.humanIds.push("bea");
    const next = { ...relay, id: "next", status: "running", createdAt: 15 };
    one.nodes.push(next);
    one.audience.freshStart(RELAY, "relayed");
    expect(one.host.forgotten).toBe(1);
    expect(one.audience.withheldUntil(RELAY, "relayed")).toBe(20);
    one.audience.freshStart(RELAY, "relayed");
    expect(one.host.forgotten).toBe(1);
    expect(carriedResultProblem(one.host, next, root)).toBeUndefined();
  });

  it("names a conversation in a note or a list only to those who can open it", () => {
    const one = world({ room: ["ada", "bea"], other: ["ada", "bea"], hers: ["ada"] });
    one.handed(["lead", "room"], ["peer", "work"]);
    for (const group of one.groups) group.memberIds.push("peer");
    const peer = { ...PEER, tasks: [{ threadId: "private", title: "Salary of Cai" }, { threadId: "work", title: "Work" }] };
    expect(one.audience.notes(peer, "work")).toEqual({ kind: "room", id: "room", sources: ['chat "Work"', 'room "other"', 'room "room"'] });
    expect(one.audience.titles(peer, "work")!("private")).toBe(false);
    expect(one.audience.titles(peer, "room")!("private")).toBe(false);
    expect(one.audience.titles(peer, "room")!("other")).toBe(true);
    // nobody else reads: a private hand-off, and a room of the person alone
    one.task("peer", "own");
    expect(one.audience.titles(peer, "own")).toBeNull();
    expect(one.audience.titles(peer, "hers")).toBeNull();
    expect(one.audience.notes(peer, "hers")).toEqual({ kind: "room", id: "hers" });
  });

  it("gives a result of before someone joined as its line shows it, and refuses it to a routine that posts there", async () => {
    const one = world({ room: ["ada"] });
    const [, work] = one.handed(["lead", "room"], ["peer", "work"]);
    Object.assign(work, { status: "completed", text: "WORKHERE", result: `${"x".repeat(2_000)} PRIVATE-NOTE` });
    one.tasks.work.carriedThreads = ["private"];
    Object.assign(one.host, { roomHandoffProblem: () => undefined, canReachPeer: () => true });
    const report = createTeammateReportContext(() => one.host);
    const row = { id: "row", role: "bot", kind: "activity", tool: { name: "peer replied", output: "x".repeat(2_000) } };
    const before = report(work.id, "lead", row, "room");
    expect(before).toContain("PRIVATE-NOTE");
    expect(before).toBe(report(work.id, "lead"));
    one.groups[0]!.humanIds.push("bea");
    expect(report(work.id, "lead", row, "room")).not.toContain("PRIVATE-NOTE");
    expect(report(work.id, "lead", row, "room")).toContain("x".repeat(2_000));

    const run = world({ room: ["ada"] });
    run.task("lead", "run");
    run.host.routineRunRoom = (threadId: string) => threadId === "run" ? "room" : null;
    const [, asked] = run.handed(["lead", "run"], ["peer", "work"]);
    Object.assign(asked, { status: "completed", result: "PRIVATE-NOTE" });
    run.tasks.work.carriedThreads = ["private"];
    run.host.canReachPeer = () => true;
    const poll = () => createRuntimeDelegationStatus(() => run.host)(asked.id, run.host.store.bot("lead"), "run", 0);
    expect(await poll()).toEqual([200, { status: "done", toBotName: "Teammate", result: "PRIVATE-NOTE" }]);
    run.groups[0]!.humanIds.push("bea");
    expect(await poll()).toEqual([403, { error: `Result withheld: ${PERSONAL_RESULT_WITHHELD}` }]);
  });

  it("treats a deleted conversation as one nobody else opens", () => {
    const one = world({ room: ["ada", "bea"] }, { solo: true });
    one.handed(["lead", "room"], ["peer", "work"]);
    expect(one.allowed("work", "deleted")).toBe(false);
  });
});
