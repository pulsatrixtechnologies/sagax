// Characterization of the I5a bot-to-bot chat routes moved out of
// server/index.ts (#1388): ask-bot, delegations, retry-thread, delegate-bot,
// room-targets, coordinate-bots.
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setPeerScope } from "../peers/peer-roster.ts";
import type { InternalRouteContext } from "./internal-route.ts";
import {
  createInternalBotChatRoutes,
  type InternalBotChatBot,
  type InternalBotChatDeps,
} from "./internal-bot-chat.ts";
import { PASS } from "./table.ts";
import { enterGlobalTurn } from "../turns/global-turn-limit.ts";

const BOT: InternalBotChatBot = {
  id: "bot-1",
  name: "Ada",
  color: "#111",
  title: "Lead",
  section: "General",
  chiefOfStaff: true,
  threadId: "t-main",
  busy: false,
};

const PEER: InternalBotChatBot = {
  id: "bot-2",
  name: "Bea",
  color: "#222",
  title: "Peer",
  section: "General",
  threadId: "t-peer",
  busy: false,
};

function baseDeps(over: Partial<InternalBotChatDeps> = {}): InternalBotChatDeps {
  const bots = [BOT, PEER];
  return {
    store: {
      bot: (id) => bots.find((b) => b.id === id),
      get bots() { return bots; },
      group: () => undefined,
      groupByThread: () => undefined,
      groups: [],
      taskByThread: (botId, threadId) =>
        botId === PEER.id && threadId === "t-peer"
          ? { threadId: "t-peer", title: "Peer task" }
          : undefined,
      activePath: () => [],
      appendMessage: () => ({ id: "msg-1" }),
      messagesFor: () => [],
      createTask: () => ({ threadId: "t-new", title: "New" }),
      deleteTask: () => undefined,
      workThread: () => undefined,
    },
    startTurn: vi.fn(async () => undefined),
    coordinator: {
      node: () => null,
      has: () => false,
      enqueue: () => ({ node: { id: "n1", botId: PEER.id, threadId: "t-new", status: "queued" } }),
      tick: () => undefined,
      endTurn: () => undefined,
      status: () => undefined,
      poll: () => undefined,
      outstandingFor: () => [],
    },
    approvalBus: {} as InternalBotChatDeps["approvalBus"],
    delegationWatch: new Map(),
    phoneToolTaintedThreads: new Set(),
    incidentLedger: { lastAt: () => undefined, countInWindow: () => 0 },
    threadStarters: new Map(),
    directRequestOwners: new Map(),
    engineEligibility: () => undefined,
    connectorThread: (botId, threadId) =>
      botId === BOT.id && (threadId === "t-1" || threadId === "t-main") ? {} : null,
    pollOnlyCaller: () => false,
    delegateOnRuntime: (async () => [200, { ok: true, toBotName: PEER.name, receipt: { botId: PEER.id, outcome: "injected" } }]) as InternalBotChatDeps["delegateOnRuntime"],
    peerThreadFor: (bot) => String(bot.threadId ?? ""),
    threadBusy: () => false,
    runningTurnInstance: () => null,
    orgJoinsRunningTurn: () => true,
    peerSpeaker: () => ({ origin: "person" }),
    isUnattended: () => false,
    peerReviewRequired: () => false,
    cloudGuestDriven: () => false,
    idempotencyKeyOf: () => undefined,
    runtimeDelegationStatus: async () => [200, { status: "queued" }],
    openPersonCard: () => undefined,
    roomHandoffProblem: () => undefined,
    turnOrigin: () => ({ kind: "direct" }),
    joinPerson: () => undefined,
    applyDelegatedLevel: () => undefined,
    adoptReservedWorkThread: () => undefined,
    openerFrom: () => undefined,
    latestFailedTurnCause: () => null,
    requireActive: () => undefined,
    beginExternalRoot: () => undefined,
    ...over,
  };
}

function call(
  route: ReturnType<typeof createInternalBotChatRoutes>,
  opts: {
    path: string;
    method?: string;
    body?: Record<string, unknown>;
    query?: string;
    capability?: InternalRouteContext["capability"];
  },
) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const url = new URL(`http://x${opts.path}${opts.query ? `?${opts.query}` : ""}`);
  const ctx: InternalRouteContext = {
    res: {} as ServerResponse,
    path: opts.path,
    method: opts.method ?? "POST",
    url,
    headers: {},
    json: ((_r, status, body) => {
      sent.push({ status, body });
    }) as InternalRouteContext["json"],
    capability: opts.capability ?? {
      botId: BOT.id,
      threadId: "t-1",
      generation: "g1",
      depth: 0,
      openedThreads: 0,
      createdBots: 0,
      createdRooms: 0,
      roomPosts: 0,
    },
    readBody: async () => opts.body ?? {},
  };
  return { ctx, sent, run: () => route(ctx) };
}

describe("createInternalBotChatRoutes", () => {
  it("allows polling the same bot's engine part only from its source thread", async () => {
    const deps = baseDeps();
    const route = createInternalBotChatRoutes(deps);
    for (const sourceThreadId of ["t-1", "t-main"]) {
      deps.delegationWatch.set("part", { taskId: "part-id", sourceThreadId, toBotId: BOT.id });
      const { sent, run } = call(route, { method: "GET", path: "/api/internal/delegations/part-id" });
      await run();
      expect(sent[0]?.status).toBe(sourceThreadId === "t-1" ? 200 : 403);
    }
  });

  it("passes foreign paths", async () => {
    const route = createInternalBotChatRoutes(baseDeps());
    expect(await route(call(route, { path: "/api/internal/post-to-room" }).ctx)).toBe(PASS);
    expect(await route(call(route, { path: "/api/internal/create-bot" }).ctx)).toBe(PASS);
    expect(await route(call(route, { path: "/api/internal/memory" }).ctx)).toBe(PASS);
    expect(await route(call(route, { path: "/api/bots", method: "GET" }).ctx)).toBe(PASS);
  });

  it("POST /ask-bot refuses a foreign source conversation (403)", async () => {
    const route = createInternalBotChatRoutes(baseDeps({
      connectorThread: () => null,
    }));
    const { sent, run } = call(route, {
      path: "/api/internal/ask-bot",
      body: { toBotId: PEER.id, message: "hello" },
    });
    await run();
    expect(sent).toEqual([{ status: 403, body: { error: "source thread does not belong to sender" } }]);
  });

  it("POST /ask-bot consults a peer (happy)", async () => {
    const delegateOnRuntime = vi.fn(async () => [200, { text: "pong", toBotName: PEER.name }]) as unknown as InternalBotChatDeps["delegateOnRuntime"];
    const route = createInternalBotChatRoutes(baseDeps({ delegateOnRuntime }));
    const { sent, run } = call(route, {
      path: "/api/internal/ask-bot",
      body: { toBotId: PEER.id, message: "hello" },
    });
    await run();
    expect(delegateOnRuntime).toHaveBeenCalled();
    expect(sent[0]?.status).toBe(200);
    expect(sent[0]?.body).toMatchObject({ text: "pong" });
  });

  it("POST /delegate-bot refuses a missing peer (404)", async () => {
    const route = createInternalBotChatRoutes(baseDeps());
    const { sent, run } = call(route, {
      path: "/api/internal/delegate-bot",
      body: { toBotId: "missing", message: "do it" },
    });
    await run();
    expect(sent[0]?.status).toBe(404);
  });

  it("POST /retry-thread refuses a non-Primary Bot (403)", async () => {
    const route = createInternalBotChatRoutes(baseDeps({
      store: {
        ...baseDeps().store,
        bot: (id) => (id === BOT.id ? { ...BOT, chiefOfStaff: false } : PEER),
      },
    }));
    const { sent, run } = call(route, {
      path: "/api/internal/retry-thread",
      body: { toBotId: PEER.id, toThreadId: "t-peer", note: "try again" },
    });
    await run();
    expect(sent).toEqual([{ status: 403, body: { error: "only a Primary Bot can retry a teammate's thread" } }]);
  });

  it("GET /room-targets refuses without roomCoordination (403)", async () => {
    const route = createInternalBotChatRoutes(baseDeps());
    const { sent, run } = call(route, { path: "/api/internal/room-targets", method: "GET" });
    await run();
    expect(sent[0]?.status).toBe(403);
  });

  it("GET /room-targets lists peers when coordinating (happy)", async () => {
    const route = createInternalBotChatRoutes(baseDeps());
    const { sent, run } = call(route, {
      path: "/api/internal/room-targets",
      method: "GET",
      capability: {
        botId: BOT.id,
        threadId: "t-1",
        generation: "g1",
        depth: 0,
        roomCoordination: true,
      },
    });
    await run();
    expect(sent[0]?.status).toBe(200);
    expect(sent[0]?.body).toMatchObject({ bots: expect.any(Array), rooms: expect.any(Array) });
  });
});

// Isolation between people (2026-11-02): a receipt, a notice or an answer
// written after a wait (an approval card, a steer, the synchronous wait)
// names a teammate only if the sender can still reach it. A bot record is
// patched in place, so one read before the wait already carries the new
// name after it; these cases are an organization server in miniature where
// person B unshares and renames the bot it shared with person A meanwhile.
describe("peer receipts never name a teammate made private during a wait", () => {
  afterEach(() => {
    setPeerScope(null);
    vi.useRealTimers();
  });
  const PRIVATE = "Private codename";

  function world(over: (w: { helper: InternalBotChatBot; state: { shared: boolean }; goPrivate: () => void }) => Partial<InternalBotChatDeps> = () => ({})) {
    const ada: InternalBotChatBot = { ...BOT, chiefOfStaff: false };
    const helper: InternalBotChatBot = { id: "bot-3", name: "Shared helper", color: "#333", section: "General", threadId: "t-helper", busy: false };
    const bea: InternalBotChatBot = { ...PEER };
    const bots = [ada, helper, bea];
    const state = { shared: true };
    // The helper is person B's bot, in person A's scope only while B shares it.
    setPeerScope((_from, to) => to.id !== helper.id || state.shared);
    const goPrivate = () => { state.shared = false; helper.name = PRIVATE; };
    const tasks = new Map<string, { threadId: string; title: string }>();
    const created: string[] = [];
    const base = baseDeps();
    const store: InternalBotChatDeps["store"] = {
      ...base.store,
      bot: (id) => bots.find((b) => b.id === id),
      get bots() { return bots; },
      taskByThread: (botId, threadId) => tasks.get(`${botId}:${threadId}`) ?? base.store.taskByThread(botId, threadId),
      createTask: (botId) => {
        created.push(String(botId));
        const task = { threadId: `t-work-${String(botId)}`, title: "@Ada · work" };
        tasks.set(`${String(botId)}:${task.threadId}`, task);
        return task;
      },
    };
    const deps = baseDeps({ store, ...over({ helper, state, goPrivate }) });
    return { helper, created, route: createInternalBotChatRoutes(deps) };
  }
  const ask = (route: ReturnType<typeof createInternalBotChatRoutes>, toBotId: string) =>
    call(route, { path: "/api/internal/ask-bot", body: { toBotId, message: "hello" } });
  const deniedReview: [number, Record<string, unknown>] = [403, { error: "Denied by user; no work sent.", approvals: [{ botId: "bot-3", error: "denied by user", approvalOutcome: "deny", approvalSource: "user" }] }];

  it("POST /ask-bot: a review refused after the teammate was unshared and renamed carries its id, never its new name", async () => {
    const { helper, route } = world(({ goPrivate }) => ({
      // B acts while A's card is open; A then denies
      delegateOnRuntime: (async () => { goPrivate(); return deniedReview; }) as InternalBotChatDeps["delegateOnRuntime"],
    }));
    const { sent, run } = ask(route, helper.id);
    await run();
    expect(sent[0]?.status).toBe(200);
    expect(sent[0]?.body).toMatchObject({ approvalOutcome: "deny", approvalSource: "user", receipt: { botId: helper.id, outcome: "failed" } });
    expect((sent[0]!.body as { receipt: object }).receipt).not.toHaveProperty("botName");
    expect(JSON.stringify(sent)).not.toContain(PRIVATE);
  });

  it("POST /ask-bot: a teammate still shared keeps its name on the same refusal", async () => {
    const { helper, route } = world(() => ({
      delegateOnRuntime: (async () => deniedReview) as InternalBotChatDeps["delegateOnRuntime"],
    }));
    const { sent, run } = ask(route, helper.id);
    await run();
    expect(sent[0]?.body).toMatchObject({ receipt: { botId: helper.id, botName: "Shared helper", outcome: "failed" } });
  });

  it("POST /ask-bot from a poll-only caller: the queued answer written after the teammate went private names nobody", async () => {
    const { helper, route } = world(({ goPrivate }) => ({
      pollOnlyCaller: () => true,
      delegateOnRuntime: (async () => { goPrivate(); return [200, { queued: true, taskId: "n-held", approvalRequired: true }]; }) as InternalBotChatDeps["delegateOnRuntime"],
    }));
    const { sent, run } = ask(route, helper.id);
    await run();
    expect(sent[0]?.body).toMatchObject({ busy: true, taskId: "n-held", receipt: { botId: helper.id, outcome: "queued" } });
    expect(sent[0]?.body).not.toHaveProperty("toBotName");
    expect((sent[0]!.body as { receipt: object }).receipt).not.toHaveProperty("botName");
    expect(JSON.stringify(sent)).not.toContain(PRIVATE);
  });

  it("POST /ask-bot from a poll-only caller: the synchronous wait's answer reads the name when the wait ends", async () => {
    vi.useFakeTimers();
    let polls = 0;
    const { helper, route } = world(({ goPrivate }) => ({
      pollOnlyCaller: () => true,
      delegateOnRuntime: (async () => [200, { queued: true, taskId: "n-run" }]) as InternalBotChatDeps["delegateOnRuntime"],
      coordinator: {
        ...baseDeps().coordinator,
        // B unshares and renames the helper while its turn runs and A's call waits
        node: () => { if (++polls === 2) goPrivate(); return { status: "running", result: "", executions: 1 }; },
      },
    }));
    const { sent, run } = ask(route, helper.id);
    const done = run();
    await vi.advanceTimersByTimeAsync(20_000);
    await done;
    expect(polls).toBeGreaterThan(2);
    expect(sent[0]?.body).toMatchObject({ timeout: true, taskId: "n-run", receipt: { botId: helper.id, outcome: "injected" } });
    expect(sent[0]?.body).not.toHaveProperty("toBotName");
    expect((sent[0]!.body as { receipt: object }).receipt).not.toHaveProperty("botName");
    expect(JSON.stringify(sent)).not.toContain(PRIVATE);
  });

  it("POST /ask-bot from a poll-only caller: an answer its readers may not see is withheld", async () => {
    const answer = async (problem?: string) => {
      const { helper, route } = world(() => ({
        pollOnlyCaller: () => true,
        delegateOnRuntime: (async () => [200, { queued: true, taskId: "n-done" }]) as InternalBotChatDeps["delegateOnRuntime"],
        coordinator: { ...baseDeps().coordinator, node: () => ({ status: "completed", result: "the words", executions: 1 }) },
        resultWithheld: () => problem,
      }));
      const { sent, run } = ask(route, helper.id);
      await run();
      return sent[0]!;
    };
    expect(await answer()).toMatchObject({ status: 200, body: { text: "the words" } });
    expect(await answer("not for this room")).toEqual({ status: 403, body: { error: "Result withheld: not for this room" } });
  });

  it("POST /ask-bot aside: the answer written after the steer names a teammate made private by nobody", async () => {
    const { helper, route } = world(({ goPrivate }) => ({
      pollOnlyCaller: () => true,
      threadBusy: () => true,
      runningTurnInstance: () => ({ adapter: { capabilities: { queueing: true }, steer: async () => { goPrivate(); return "steered" as const; } } }),
    }));
    helper.busy = true;
    const { sent, run } = ask(route, helper.id);
    await run();
    expect(sent[0]?.body).toMatchObject({ busy: true, aside: "injected" });
    expect(sent[0]?.body).not.toHaveProperty("toBotName");
    expect(JSON.stringify(sent)).not.toContain(PRIVATE);
  });

  it("POST /ask-bot aside: what a request nothing proves is the person's asks is never folded into a turn of theirs", async () => {
    const steered: string[] = [];
    const { helper, route } = world(() => ({
      pollOnlyCaller: () => true, threadBusy: () => true, confinedVerdict: () => "unproven:text-a" as const,
      runningTurnInstance: () => ({ adapter: { capabilities: { queueing: true }, steer: async () => { steered.push("steered"); return "steered" as const; } } }),
    }));
    helper.busy = true;
    const { sent, run } = ask(route, helper.id);
    await run().catch(() => {});
    expect(steered).toEqual([]);
    expect(sent[0]?.body ?? {}).not.toHaveProperty("aside");
  });

  it("POST /coordinate-bots: a teammate unshared and renamed during the card gets no thread, no work and no name", async () => {
    const enqueued: string[] = [];
    const { helper, created, route } = world(({ helper, state, goPrivate }) => ({
      peerReviewRequired: () => true,
      // A's card: B unshares and renames the helper before A allows
      approvalBus: { store: {} as never, broadcast: () => undefined, autoApply: () => { goPrivate(); return true; } },
      roomHandoffProblem: (node) => node.botId === helper.id && !state.shared ? "The recipient is outside the sender's owner's bots" : undefined,
      coordinator: {
        ...baseDeps().coordinator,
        enqueue: (...args: unknown[]) => {
          const target = args[3] as { botId: string; threadId: string };
          enqueued.push(target.botId);
          return { node: { id: `n-${target.botId}`, botId: target.botId, threadId: target.threadId, status: "queued" }, duplicate: false };
        },
      },
    }));
    const { sent, run } = call(route, {
      path: "/api/internal/coordinate-bots",
      body: { botIds: [helper.id, PEER.id], message: "Review the export" },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", depth: 0, roomCoordination: true },
    });
    await run();
    expect(sent[0]?.status).toBe(200);
    const receipts = (sent[0]!.body as { receipts: Array<Record<string, unknown>> }).receipts;
    expect(receipts).toEqual([
      { botId: helper.id, outcome: "failed", detail: "that bot is no longer available to this bot" },
      expect.objectContaining({ botId: PEER.id, botName: "Bea", outcome: "queued" }),
    ]);
    expect(created).toEqual([PEER.id]);
    expect(enqueued).toEqual([PEER.id]);
    expect(JSON.stringify(sent)).not.toContain(PRIVATE);
  });
});

// send_status (#3246): the sender reads what became of its sends, and only
// the sends it made for the same person.
describe("GET /send-status", () => {
  const sentFrom = (threadId: string, extra: Record<string, unknown> = {}) => ({
    botId: BOT.id, threadId, delegationId: `d-${threadId}`, at: 1000, ...extra,
  });
  function depsWith(tasks: Array<{ threadId: string; title: string; openedBy?: Record<string, unknown>; ownerPrincipalId?: string }>, own: Record<string, string | undefined> = {}) {
    const base = baseDeps();
    return baseDeps({
      store: {
        ...base.store,
        taskByThread: (botId, threadId) => {
          if (botId === BOT.id) return { threadId, title: "mine", ownerPrincipalId: own[threadId] } as never;
          return (botId === PEER.id ? tasks.find((t) => t.threadId === threadId) : undefined) as never;
        },
        tasks: (botId: string) => (botId === PEER.id ? tasks : []) as never,
        messagesFor: (threadId: string) => (threadId === "t-a" ? [{ id: "r", role: "bot", kind: "text", text: "Booked." }] : []) as never,
      },
    });
  }

  it("lists this conversation's sends with their state and reply", async () => {
    const route = createInternalBotChatRoutes(depsWith([
      { threadId: "t-a", title: "Book", openedBy: sentFrom("t-1", { delegationId: "d-a" }) },
      { threadId: "t-b", title: "Other chat", openedBy: sentFrom("t-main", { delegationId: "d-b" }) },
    ]));
    const { sent, run } = call(route, { path: "/api/internal/send-status", method: "GET" });
    await run();
    expect(sent[0]?.status).toBe(200);
    const sends = (sent[0]!.body as { sends: Array<Record<string, unknown>> }).sends;
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({ threadId: "t-a", botName: PEER.name, state: "done", summary: "Booked.", delivered: true });
  });

  it("says why, in place of the reply, when this conversation may not read it", async () => {
    const asked: unknown[] = [];
    const deps = depsWith([{ threadId: "t-a", title: "Book", openedBy: sentFrom("t-1", { delegationId: "d-a" }) }]);
    deps.resultWithheld = (id, reader) => { asked.push([id, reader]); return "Not for this room"; };
    const { sent, run } = call(createInternalBotChatRoutes(deps), { path: "/api/internal/send-status", method: "GET" });
    await run();
    expect(sent[0]?.body).toMatchObject({ sends: [{ state: "done", summary: "Not for this room" }] });
    expect(JSON.stringify(sent[0]?.body)).not.toContain("Booked.");
    expect(asked).toEqual([["d-a", { botId: BOT.id, threadId: "t-1" }]]);
  });

  it("recovers a completed send from its receipt after the runtime and reply are gone", async () => {
    const deps = depsWith([{ threadId: "t-b", title: "Book", openedBy: sentFrom("t-1") }]);
    deps.store.messagesFor = (id) => id === "t-1" ? [
      { sendReceipt: { id: "d-t-1", senderId: BOT.id, botId: PEER.id, threadId: "t-b", state: "done", summary: "Booked." } },
    ] as never : [];
    const route = createInternalBotChatRoutes(deps);
    const list = call(route, { path: "/api/internal/send-status", method: "GET" });
    const one = call(route, { path: "/api/internal/send-status", method: "GET", query: "thread_id=t-b" });
    await list.run();
    await one.run();
    const expected = { threadId: "t-b", state: "done", read: true, summary: "Booked." };
    expect(list.sent[0]?.body).toMatchObject({ sends: [expected] });
    expect(one.sent[0]?.body).toMatchObject({ send: expected });
  });

  it("reads the receipt of this send, not another send's receipt in the same conversation", async () => {
    const deps = depsWith([{ threadId: "t-b", title: "Book", openedBy: sentFrom("t-1") }]);
    deps.store.messagesFor = (id) => id === "t-1" ? [
      { sendReceipt: { id: "d-t-1", senderId: BOT.id, botId: PEER.id, threadId: "t-b", state: "done", summary: "Booked." } },
      { sendReceipt: { id: "d-other", senderId: BOT.id, botId: PEER.id, threadId: "t-b", state: "done", summary: "Another send." } },
    ] as never : [];
    const route = createInternalBotChatRoutes(deps);
    const { sent, run } = call(route, { path: "/api/internal/send-status", method: "GET", query: "thread_id=t-b" });
    await run();
    expect(sent[0]?.body).toMatchObject({ send: { threadId: "t-b", state: "done", summary: "Booked." } });
  });

  it("does not read a receipt saved for another recipient thread", async () => {
    const deps = depsWith([{ threadId: "t-b", title: "Book", openedBy: sentFrom("t-1") }]);
    deps.store.messagesFor = (id) => id === "t-1" ? [
      { sendReceipt: { id: "d-t-1", senderId: BOT.id, botId: PEER.id, threadId: "t-other", state: "done", summary: "Elsewhere." } },
    ] as never : [];
    const route = createInternalBotChatRoutes(deps);
    const { sent, run } = call(route, { path: "/api/internal/send-status", method: "GET", query: "thread_id=t-b" });
    await run();
    expect(sent[0]?.body).toMatchObject({ send: { threadId: "t-b", state: "queued" } });
  });

  it("reads one send by thread id", async () => {
    const route = createInternalBotChatRoutes(depsWith([{ threadId: "t-a", title: "Book", openedBy: sentFrom("t-1") }]));
    const { sent, run } = call(route, { path: "/api/internal/send-status", method: "GET", query: "thread_id=t-a" });
    await run();
    expect(sent[0]).toMatchObject({ status: 200, body: { send: { threadId: "t-a", state: "done" } } });
  });

  it("refuses a send made for another person", async () => {
    const route = createInternalBotChatRoutes(depsWith(
      [{ threadId: "t-a", title: "Book", openedBy: sentFrom("t-main") }],
      { "t-1": "person-a", "t-main": "person-b" },
    ));
    const { sent, run } = call(route, { path: "/api/internal/send-status", method: "GET", query: "thread_id=t-a" });
    await run();
    expect(sent[0]?.status).toBe(403);
  });

  it("reads a send of the same person from another conversation", async () => {
    const route = createInternalBotChatRoutes(depsWith(
      [{ threadId: "t-a", title: "Book", openedBy: sentFrom("t-main") }],
      { "t-1": "person-a", "t-main": "Person-A" },
    ));
    const { sent, run } = call(route, { path: "/api/internal/send-status", method: "GET", query: "thread_id=t-a" });
    await run();
    expect(sent[0]?.status).toBe(200);
  });

  it("refuses a thread another bot opened, and an unknown one", async () => {
    const route = createInternalBotChatRoutes(depsWith([{ threadId: "t-a", title: "Book", openedBy: sentFrom("t-1", { botId: "someone" }) }]));
    const refused = call(route, { path: "/api/internal/send-status", method: "GET", query: "thread_id=t-a" });
    await refused.run();
    expect(refused.sent[0]?.status).toBe(403);
    const unknown = call(route, { path: "/api/internal/send-status", method: "GET", query: "thread_id=nope" });
    await unknown.run();
    expect(unknown.sent[0]?.status).toBe(404);
  });
});

// upstream #7611: a Primary Bot's retry of a thread where its own request failed asks again from its current turn,
// in that same thread, so the result comes back and resumes it. Every other retry stays a turn in the thread.
describe("POST /retry-thread of the Primary Bot's own failed request", () => {
  const COORDINATING = { botId: BOT.id, threadId: "t-1", generation: "g1", depth: 0, roomCoordination: true };
  const last = (over: Record<string, unknown> = {}) => ({ id: "ask-1", status: "failed", reply: "resume", parentId: "chief-turn", mode: "work", ...over });

  type Row = ReturnType<typeof last>;
  type Thread = { threadId: string; title: string; ownerPrincipalId?: string; openedBy?: { botId: string; name: string; kind?: "work"; threadId?: string; at: number } };
  function world(options: { last?: Partial<Row> & { status: string }; askedBy?: string; enqueue?: () => never; room?: boolean; owner?: string; threads?: Record<string, Thread> } = {}) {
    const enqueued: Array<{ target: unknown; mode: unknown; text: unknown }> = [];
    const created: unknown[] = [];
    const appended: Array<{ threadId: string; tool?: { name?: string } }> = [];
    const deps = baseDeps({
      store: {
        ...baseDeps().store,
        groupByThread: (threadId) => (options.room && threadId === "t-1" ? { id: "room-1", name: "Ops room", memberIds: [BOT.id, PEER.id], threadId: "t-1" } : undefined),
        // an organization server: both bots are one person's, and each thread is one person's
        ...(options.owner ? { bot: (id: string) => { const bot = baseDeps().store.bot(id); return bot ? { ...bot, ownerUserId: options.owner } : bot; } } : {}),
        ...(options.threads ? { taskByThread: (botId: string, threadId: string) => options.threads![`${botId}:${threadId}`] } : {}),
        createTask: (...args: unknown[]) => { created.push(args); return { threadId: "t-new", title: "New" }; },
        appendMessage: (threadId: string, message: Record<string, unknown>) => { appended.push({ threadId, ...message }); return { id: "msg-1" }; },
      },
      coordinator: {
        ...baseDeps().coordinator,
        node: (id: string) => (id === "chief-turn" ? { id, botId: options.askedBy ?? BOT.id, threadId: "t-0", status: "completed", result: "", executions: 1 } : null),
        // #7611 second review: asked for that teammate's work in that thread only (the indexed read)
        inThread: (botId: string, threadId: string) => botId !== PEER.id || threadId !== "t-peer" ? []
          : [last({ id: "ask-0", status: "completed" }), ...(options.last === undefined ? [last()] : [options.last])],
        enqueue: (...args: unknown[]) => {
          if (options.enqueue) options.enqueue();
          enqueued.push({ target: args[3], text: args[5], mode: args[11] });
          return { node: { id: "ask-2", botId: PEER.id, threadId: "t-peer", status: "queued" }, duplicate: false };
        },
      },
    });
    const route = createInternalBotChatRoutes(deps);
    return { deps, route, enqueued, created, appended };
  }

  it("asks again from the Primary Bot's turn, in the failed thread, so the result resumes it", async () => {
    const { deps, route, enqueued, created, appended } = world();
    const { sent, run } = call(route, { path: "/api/internal/retry-thread", body: { toBotId: PEER.id, toThreadId: "t-peer", note: "The service was down." }, capability: COORDINATING });
    await run();
    expect(sent).toEqual([{ status: 200, body: { started: true, message: "Bea's thread #Peer task is running again as a new request from you: its result comes back to this conversation and resumes you." } }]);
    expect(deps.startTurn).not.toHaveBeenCalled();
    expect(enqueued).toEqual([{ target: { groupId: undefined, threadId: "t-peer", botId: PEER.id }, mode: "work", text: expect.stringContaining("Continue the request above from where it stopped and finish it.") }]);
    expect(enqueued[0]!.text).toContain("Note: The service was down.");
    // No new thread: the request goes where the first one failed. One row in the conversation says it was sent.
    expect(created).toEqual([]);
    expect(appended.map((row) => [row.threadId, row.tool?.name])).toEqual([["t-1", "Sent to Bea"]]);
  });

  // The Primary Bot is shared with another person, who speaks to it in a conversation of their own ("t-1"). The work
  // thread it opens on a teammate records no person (it reads as the bot owner's), so the person's rule alone would
  // refuse the retry of that person's own failed request.
  const opened = (botId: string, threadId: string) => ({ botId, name: "Opener", kind: "work" as const, threadId, at: 1 });
  // coordinate_bots with thread "new" stamps the opener with no kind
  const fresh = (botId: string, threadId: string) => ({ botId, name: "Opener", threadId, at: 1 });
  const shared = (peer: Partial<Thread> | { openedBy: null }) => ({
    owner: "ada",
    threads: {
      [`${BOT.id}:t-1`]: { threadId: "t-1", title: "Their conversation", ownerPrincipalId: "beck" },
      [`${BOT.id}:t-0`]: { threadId: "t-0", title: "The owner's conversation" },
      // a stored null is not the declared opener shape; the route must still refuse it
      [`${PEER.id}:t-peer`]: { threadId: "t-peer", title: "Peer task", ...peer } as Thread,
    },
  });
  it.each([
    ["the work thread it opened from this conversation", 200, { openedBy: opened(BOT.id, "t-1") }],
    ["that person's own conversation with the teammate", 200, { ownerPrincipalId: "beck" }],
    ["a new thread it opened from this conversation", 200, { openedBy: fresh(BOT.id, "t-1") }],
    ["a work thread it opened from another person's conversation", 404, { openedBy: opened(BOT.id, "t-0") }],
    ["a new thread it opened from another person's conversation", 404, { openedBy: fresh(BOT.id, "t-0") }],
    ["a new thread another bot opened from a thread of that id", 404, { openedBy: fresh("bot-3", "t-1") }],
    ["a work thread another bot opened from a thread of that id", 404, { openedBy: opened("bot-3", "t-1") }],
    ["a thread it opened that records another person", 404, { openedBy: opened(BOT.id, "t-1"), ownerPrincipalId: "ada" }],
    ["a thread whose opener is stored as null", 404, { openedBy: null }],
    ["the bot owner's own conversation with the teammate", 404, {}],
  ] as const)("from a shared Primary Bot, %s answers %i", async (_name, status, peer) => {
    const { deps, route, enqueued } = world(shared(peer));
    const { sent, run } = call(route, { path: "/api/internal/retry-thread", body: { toBotId: PEER.id, toThreadId: "t-peer" }, capability: COORDINATING });
    await run();
    expect(sent[0]?.status).toBe(status);
    if (status === 404) {
      expect(sent[0]?.body).toEqual({ error: "no such thread on that bot" });
      expect(enqueued).toEqual([]);
      expect(deps.startTurn).not.toHaveBeenCalled();
    }
  });

  it("asks a failed question again as a question", async () => {
    const { route, enqueued } = world({ last: last({ mode: "consult" }) });
    const { sent, run } = call(route, { path: "/api/internal/retry-thread", body: { toBotId: PEER.id, toThreadId: "t-peer" }, capability: COORDINATING });
    await run();
    expect(sent[0]?.status).toBe(200);
    expect(enqueued.map((entry) => entry.mode)).toEqual(["consult"]);
  });

  it("tells the Primary Bot why when that request could not be sent, and starts nothing", async () => {
    const { deps, route } = world({ enqueue: () => { throw new Error("the work tree is out of budget"); } });
    const { sent, run } = call(route, { path: "/api/internal/retry-thread", body: { toBotId: PEER.id, toThreadId: "t-peer" }, capability: COORDINATING });
    await run();
    expect(sent).toEqual([{ status: 409, body: { error: "the work tree is out of budget" } }]);
    expect(deps.startTurn).not.toHaveBeenCalled();
  });

  it.each([
    ["another bot's request", { askedBy: "bot-3" }, COORDINATING],
    ["a person's own work in the thread", { last: { id: "own", status: "failed", reply: "resume", mode: "work" } }, COORDINATING],
    ["a one-way notice", { last: last({ reply: "none" }) }, COORDINATING],
    ["work that did not fail", { last: last({ status: "completed" }) }, COORDINATING],
    ["a turn that cannot hand out work", {}, { ...COORDINATING, roomCoordination: false }],
    ["a retry asked from a room", { room: true }, COORDINATING],
  ] as const)("retries %s as a turn in the thread, as before", async (_name, options, capability) => {
    const { deps, route, enqueued } = world(options);
    const { sent, run } = call(route, { path: "/api/internal/retry-thread", body: { toBotId: PEER.id, toThreadId: "t-peer" }, capability });
    await run();
    expect(enqueued).toEqual([]);
    expect(deps.startTurn).toHaveBeenCalledOnce();
    expect(vi.mocked(deps.startTurn).mock.calls[0]![1]).toContain("[Retry requested by Ada, your Primary Bot, after this thread's last run failed.");
    expect(sent).toEqual([{ status: 200, body: { started: true, message: "Bea's thread #Peer task is running again. Its result stays in that thread; you are not woken for it — check later with list_threads or session_search if you need to." } }]);
  });
});

// At a limit of one turn, a call that holds its caller until another turn
// answers gives the place to that turn instead of spending its whole wait.
describe("a blocking call and the limit of simultaneous turns", () => {
  const node = { id: "job-1", parentId: "root", botId: PEER.id, threadId: "t-peer", status: "running", result: "", executions: 1 };
  const row = (status: string) => ({ id: "job-1", rootId: "root", status, assignee: { botId: PEER.id }, result: "", mode: "work", reply: "resume", createdAt: 1 });
  const part = { toBotId: BOT.id, taskId: "job-1", sourceThreadId: "t-1" };
  it.each([
    ["ask_bot", { method: "POST", path: "/api/internal/ask-bot", body: { toBotId: PEER.id, message: "check", depth: 0 } }],
    ["assignment_status", { method: "GET", path: "/api/internal/assignment-status", query: "id=job-1&wait_ms=60000" }],
    ["send_status", { method: "GET", path: "/api/internal/send-status", query: "thread_id=t-peer&wait_ms=60000" }],
    ["a part still running", { method: "GET", path: "/api/internal/delegations/job-1", query: "wait_ms=60000" }],
  ])("%s lets the turn it waits on in, and its caller goes on first", async (name, request) => {
    vi.useFakeTimers();
    try {
      let status = "running";
      const base = baseDeps();
      const deps = baseDeps({
        pollOnlyCaller: () => true,
        delegateOnRuntime: (async () => [200, { queued: true, taskId: "job-1" }]) as InternalBotChatDeps["delegateOnRuntime"],
        delegationWatch: new Map([["t-peer", part]]),
        store: { ...base.store, taskByThread: (botId, threadId) => botId === PEER.id && threadId === "t-peer"
          ? { threadId, title: "Peer task", openedBy: { botId: BOT.id, name: BOT.name, at: 1, threadId: "t-1", delegationId: "job-1" } } as never : undefined },
        coordinator: { ...base.coordinator, node: (id) => id === "root" ? { ...node, id, parentId: undefined, threadId: "t-1", status: "completed" } : { ...node, status },
          status: () => ({ assignment: row(status), children: [], inbox: [] }) as never },
      });
      const host = {
        store: Object.assign(deps.store, { removeMessage: () => {} }), cfg: { threads: { maxGlobalTurns: 1 } }, turnSpeakerPrincipals: new Map(), joinPerson: () => "one",
        watchdog: { peek: () => undefined, setWaitingOnComputer: () => {} }, coordinator: { node: () => undefined }, awaitedAsks: new Set(), sandboxWakeNoted: new Map(),
      };
      const end = await enterGlobalTurn(host, "t-1", "g1", () => true);
      const { sent, run } = call(createInternalBotChatRoutes(deps), request);
      const answered = run();
      const granted = vi.fn();
      const peer = Promise.resolve(enterGlobalTurn(host, "t-peer", "peer", () => true)).then(release => { granted(); return release; });
      const next = vi.fn();
      const other = Promise.resolve(enterGlobalTurn(host, "t-other", "other", () => true)).then(release => { next(); return release; });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sent, name).toEqual([]);
      expect(granted).toHaveBeenCalled();
      (await peer)?.();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(next).not.toHaveBeenCalled();
      status = "completed";
      deps.delegationWatch.clear();
      await vi.advanceTimersByTimeAsync(1_000);
      await answered;
      expect(sent).toHaveLength(1);
      expect(next).not.toHaveBeenCalled();
      end?.();
      (await other)?.();
    } finally {
      vi.useRealTimers();
    }
  });
});
