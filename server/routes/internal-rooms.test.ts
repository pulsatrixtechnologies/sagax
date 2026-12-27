// Characterization of the I5b room / create routes moved out of
// server/index.ts (#1388): post-to-room, run-with-engine, threads (POST),
// create-bot, create-room, manage-room.
import { mkdirSync } from "node:fs";
import { DATA_DIR } from "../config.ts";
import type { ServerResponse } from "node:http";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InternalRouteContext } from "./internal-route.ts";
import {
  createInternalRoomsRoutes,
  type InternalRoomsBot,
  type InternalRoomsDeps,
  type InternalRoomsGroup,
} from "./internal-rooms.ts";
import { markShuttingDown, resetShuttingDownForTests } from "../process/http-shutdown.ts";
import { createStopDirectThreadByPerson } from "../index-leaves/stopDirectThreadByPerson.ts";
import { createFinalizeDelegationWatch } from "../index-leaves/finalizeDelegationWatch.ts";
import { findDelegationReceipt, loadDelegationReceipts } from "../peers/delegation-receipts.ts";
import { PASS } from "./table.ts";
import { anyWorkingFolder } from "../testing/any-working-folder.ts";

const BOT: InternalRoomsBot = {
  id: "bot-1",
  name: "Ada",
  color: "#111",
  title: "Lead",
  section: "General",
  chiefOfStaff: true,
  threadId: "t-main",
  modelSelection: { instanceId: "eng-1", model: "m1" },
};

const ROOM: InternalRoomsGroup = {
  id: "room-1",
  name: "Ops",
  memberIds: [BOT.id, "bot-2"],
  threadId: "t-room",
  section: "General",
};

function baseDeps(over: Partial<InternalRoomsDeps> = {}): InternalRoomsDeps {
  const bots = [BOT];
  return {
    store: {
      bot: (id) => bots.find((b) => b.id === id),
      get bots() { return bots; },
      group: (id) => (id === ROOM.id ? { ...ROOM } : undefined),
      groupByThread: (threadId) => (threadId === ROOM.threadId ? { ...ROOM } : undefined),
      groups: [ROOM],
      taskByThread: () => undefined,
      tasks: () => [],
      isConfidentialThread: () => false,
      appendMessage: () => ({ id: "msg-1" }),
      messagesFor: () => [],
      patchMessage: () => null,
      createTask: () => ({ threadId: "t-new", title: "New" }),
      deleteTask: () => undefined,
      patchTask: () => undefined,
      patchGroup: () => ROOM,
      activeGroupTask: () => undefined,
      createGroupTask: () => null,
      groupTaskByThread: () => undefined,
      renameGroupTask: () => null,
      titleGroupTaskFromFirstMessage: () => null,
      patchBot: (id, patch) => ({ ...BOT, ...patch, id }),
      createBot: (input) => ({ ...BOT, id: "bot-new", name: String(input.name), title: String(input.title ?? ""), modelSelection: input.modelSelection as InternalRoomsBot["modelSelection"] }),
      setTaskOpenedBy: () => undefined,
      projectBotForTask: () => ({ modelSelection: BOT.modelSelection }),
      workThread: () => undefined,
    },
    coordinator: {
      node: () => null,
      enqueue: () => ({ node: { id: "n1", botId: BOT.id, threadId: "t-new", status: "queued" } as never }),
      enqueueExternal: () => ({ node: { id: "n1", botId: BOT.id, threadId: "t-new", status: "queued" } as never }),
      tick: () => undefined,
      active: () => [],
    },
    approvalBus: {} as InternalRoomsDeps["approvalBus"],
    delegationWatch: new Map(),
    threadStarters: new Map(),
    directRequestOwners: new Map(),
    roomPostBudgets: new Map(),
    personAskAt: new Map(),
    turnAttachmentsByTurn: new Map(),
    liveTurnByThread: new Map(),
    connectorThread: (botId, threadId) =>
      botId === BOT.id && threadId === "t-1" ? {} : null,
    roomPostEligibility: () => ({ ok: true as const }),
    lastHumanRoomMessageAt: () => undefined,
    peerReviewRequired: () => false,
    isUnattended: () => false,
    turnAttachmentKey: (threadId, turnId) => `${threadId}:${turnId ?? ""}`,
    offerRoomPostToBots: () => undefined,
    proactiveHopsFromThread: () => 1,
    pollOnlyCaller: () => false,
    peerSpeaker: () => ({ origin: "person" }),
    cloudGuestDriven: () => false,
    botmailConfined: Object.assign(() => false, { setOff: () => ({}) }),
    confinedWrites: { waits: () => false, ask: () => { throw new Error("an ordinary turn asks nothing"); } },
    relayEnginesFor: () => [],
    approvalModeForBot: () => "ask",
    effectiveBotOwner: () => "person-1",
    cliDriverKind: () => "claudeAgent",
    openedThreadOwner: () => "person-1",
    openerFrom: () => undefined,
    noteRelayParent: () => undefined,
    isRelayPart: () => false,
    askBotAndWait: async () => ({ status: "reply", text: "done" }),
    mcpCallTimeoutMinutes: () => 10,
    externalCompletion: () => ({}),
    activeRoutineRunForThread: () => null,
    delegatedThisTurn: () => undefined,
    parentThreadModel: () => ({}),
    privateThreads: () => false,
    startOrQueueOpenedThread: async () => ({ state: "running" }),
    startParallelTask: async () => ({ parallel: { threadId: "t-p", title: "P", state: "running" } }),
    globalRuntimeSettings: () => ({}),
    turnOrigin: () => ({ kind: "direct" }),
    applyDelegatedLevel: () => undefined,
    threadBusy: () => false,
    botAtThreadCapacity: () => false,
    activeGroupTurnForBot: () => null,
    idempotencyKeyOf: () => undefined,
    joinPerson: () => undefined,
    threadRefUrl: () => "https://example.test/t",
    agentApiSecret: () => Buffer.alloc(32),
    nonPrimaryCreationRefusal: () => null,
    ownerBotsReadOnly: () => false,
    personDirectTurn: () => true,
    defaultSelection: async () => ({ instanceId: "eng-1", model: "m1" }),
    checkedModelSelection: () => ({ ok: true as const, selection: { instanceId: "eng-1", model: "m1" } }),
    hostedModelsAllows: () => true,
    hostedModelsError: () => "no",
    memberOwnedInOrg: () => false,
    workingFolder: anyWorkingFolder,
    settleMemberAutoLevels: () => undefined,
    isPerspicax: () => false,
    internalCapabilityIsActive: () => true,
    teamSetupSuggest: () => ({ state: "pending", requestId: "req-1", detail: "card" }),
    teamSetupSubmit: async () => ({
      state: "applied",
      requestId: "req-1",
      detail: "ok",
      result: { bots: [{ action: "created", id: "bot-new" }] },
    }),
    dataDir: () => "/tmp/data",
    fullAccessForSource: () => true,
    createChannel: (value) => {
      const v = value as { name: string; memberIds: string[] };
      return { id: "room-new", name: v.name, memberIds: v.memberIds, threadId: "t-room-new", section: "General" };
    },
    updateChannel: (id, patch) => ({ ...ROOM, id, ...(patch as object) }),
    deciderReadyRoomRouting: () => false,
    requireActive: () => undefined,
    ...over,
  };
}

function call(
  route: ReturnType<typeof createInternalRoomsRoutes>,
  opts: {
    path: string;
    method?: string;
    body?: Record<string, unknown>;
    capability?: InternalRouteContext["capability"];
    reachOut?: InternalRouteContext["reachOut"];
  },
) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const ctx: InternalRouteContext = {
    res: {} as ServerResponse,
    path: opts.path,
    method: opts.method ?? "POST",
    url: new URL(`http://x${opts.path}`),
    headers: {},
    ...(opts.reachOut ? { reachOut: opts.reachOut } : {}),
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

describe("createInternalRoomsRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createInternalRoomsRoutes(baseDeps());
    expect(await route(call(route, { path: "/api/internal/ask-bot" }).ctx)).toBe(PASS);
    expect(await route(call(route, { path: "/api/internal/delegate-bot" }).ctx)).toBe(PASS);
    expect(await route(call(route, { path: "/api/internal/memory" }).ctx)).toBe(PASS);
  });

  it("POST /post-to-room refuses a foreign source (403)", async () => {
    const route = createInternalRoomsRoutes(baseDeps({
      connectorThread: () => null,
    }));
    const { sent, run } = call(route, {
      path: "/api/internal/post-to-room",
      body: { groupId: ROOM.id, message: "hello room" },
    });
    await run();
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });

  it("POST /post-to-room posts into a room (happy)", async () => {
    const offerRoomPostToBots = vi.fn();
    const route = createInternalRoomsRoutes(baseDeps({ offerRoomPostToBots }));
    const { sent, run } = call(route, {
      path: "/api/internal/post-to-room",
      body: { groupId: ROOM.id, message: "hello room" },
    });
    await run();
    expect(sent[0]?.status).toBe(201);
    expect(sent[0]?.body).toMatchObject({ ok: true, roomName: ROOM.name });
    expect(offerRoomPostToBots).toHaveBeenCalled();
  });

  it("asks first when somebody else reads the room, where the turn says to ask, and draws no other card", async () => {
    for (const [humanIds, answer, status, asks] of [
      [["pr_owner", "pr_ben"], "allowed", 201, 1], [["pr_owner", "pr_ben"], { status: 403, body: { error: "no", code: "unproven_not_allowed" } }, 403, 1],
      [["pr_owner", "pr_ben"], null, 201, 1], [["PR_OWNER"], "allowed", 201, 0], [undefined, "allowed", 201, 0],
    ] as const) {
      const reachOut = vi.fn(async () => answer as never), peer = vi.fn(() => false);
      const deps = baseDeps({ effectiveBotOwner: () => "pr_owner", peerReviewRequired: peer });
      const room = { ...ROOM, humanIds };
      deps.store.group = () => room as never;
      const { sent, run } = call(createInternalRoomsRoutes(deps), { path: "/api/internal/post-to-room", body: { groupId: ROOM.id, message: "hello room" }, reachOut });
      await run();
      expect(sent[0]?.status, JSON.stringify([humanIds, answer])).toBe(status);
      expect(reachOut).toHaveBeenCalledTimes(asks);
      if (asks) expect(reachOut).toHaveBeenCalledWith({ room: ROOM.name, message: "hello room", group_id: ROOM.id });
      expect(peer, "the other card is not even considered after her yes").toHaveBeenCalledTimes(asks && answer === "allowed" ? 0 : status === 403 ? 0 : 1);
    }
  });

  it("titles the post from stored text and directs notifications and bot replies to its thread", async () => {
    const notifyRoomPost = vi.fn();
    const offerRoomPostToBots = vi.fn();
    const deps = baseDeps({ notifyRoomPost, offerRoomPostToBots });
    deps.store.createGroupTask = () => ({ threadId: "post" });
    deps.store.appendMessage = vi.fn(() => ({ id: "message", text: "stored" }));
    deps.store.titleGroupTaskFromFirstMessage = vi.fn(() => null);
    const { sent, run } = call(createInternalRoomsRoutes(deps), {
      path: "/api/internal/post-to-room",
      body: { groupId: ROOM.id, message: "original" },
    });
    await run();
    expect(sent[0]?.status).toBe(201);
    expect(deps.store.appendMessage).toHaveBeenCalledWith("post", expect.objectContaining({ text: "original" }));
    expect(deps.store.titleGroupTaskFromFirstMessage).toHaveBeenCalledWith(ROOM.id, "stored", "post");
    expect(notifyRoomPost.mock.calls[0]?.[0].threadId).toBe("post");
    expect(offerRoomPostToBots.mock.calls[0]?.[0].threadId).toBe("post");
  });

  // Refs #9790: rename_thread names the room thread of the bot that opened it.
  it("POST /thread-title renames the room thread of the bot that opened it", async () => {
    const deps = baseDeps();
    deps.store.groupTaskByThread = () => ({ threadId: ROOM.threadId, title: "Old name", openedByBotId: BOT.id });
    deps.store.renameGroupTask = vi.fn(() => ({ threadId: ROOM.threadId, title: "New name" }));
    const { sent, run } = call(createInternalRoomsRoutes(deps), {
      path: "/api/internal/thread-title",
      body: { title: "  New   name " },
      capability: { botId: BOT.id, threadId: ROOM.threadId, generation: "g1", depth: 0, openedThreads: 0, createdBots: 0, createdRooms: 0, roomPosts: 0 },
    });
    await run();
    expect(sent[0]?.status).toBe(200);
    expect(sent[0]?.body).toEqual({ renamed: true, title: "New name" });
    expect(deps.store.renameGroupTask).toHaveBeenCalledWith(ROOM.id, ROOM.threadId, "New name");
  });

  it("POST /thread-title waits for the person's yes in a confined turn, once the name is one it may give", async () => {
    const ask = vi.fn(() => ({ status: 202 as const, body: { waiting: true as const, code: "waits_for_person" as const, text: "Not done yet." } }));
    const deps = baseDeps({ confinedWrites: { waits: () => true, ask } });
    deps.store.groupTaskByThread = () => ({ threadId: ROOM.threadId, title: "Old name", openedByBotId: BOT.id });
    deps.store.renameGroupTask = vi.fn(() => null);
    const capability = { botId: BOT.id, threadId: ROOM.threadId, generation: "g1", depth: 0, openedThreads: 0, createdBots: 0, createdRooms: 0, roomPosts: 0 };
    const long = call(createInternalRoomsRoutes(deps), { path: "/api/internal/thread-title", body: { title: "x".repeat(81) }, capability });
    await long.run();
    expect(long.sent[0]?.status).toBe(400);
    expect(ask).not.toHaveBeenCalled();
    const { sent, run } = call(createInternalRoomsRoutes(deps), { path: "/api/internal/thread-title", body: { title: "New name" }, capability });
    await run();
    expect(sent[0]?.status).toBe(202);
    expect(deps.store.renameGroupTask).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledWith({ botId: BOT.id, threadId: ROOM.threadId }, { kind: "thread-title", payload: { groupId: ROOM.id, threadId: ROOM.threadId, title: "New name" }, exact: { groupId: ROOM.id, title: "New name" }, text: "New name", input: { title: "New name" } });
    // an Always allow the person kept for that very name: done at once
    deps.store.renameGroupTask = vi.fn(() => ({ title: "New name" })) as never;
    deps.confinedWrites = { waits: () => true, ask: () => null };
    const kept = call(createInternalRoomsRoutes(deps), { path: "/api/internal/thread-title", body: { title: "New name" }, capability });
    await kept.run();
    expect(kept.sent[0]).toMatchObject({ status: 200, body: { renamed: true } });
  });

  it("POST /thread-title refuses another bot and a thread outside a room", async () => {
    const deps = baseDeps();
    deps.store.groupTaskByThread = () => ({ threadId: ROOM.threadId, title: "Old name", openedByBotId: "bot-2" });
    const capability = { botId: BOT.id, threadId: ROOM.threadId, generation: "g1", depth: 0, openedThreads: 0, createdBots: 0, createdRooms: 0, roomPosts: 0 };
    const refused = call(createInternalRoomsRoutes(deps), { path: "/api/internal/thread-title", body: { title: "Mine" }, capability });
    await refused.run();
    expect(refused.sent[0]?.status).toBe(403);
    const outside = baseDeps();
    outside.store.groupByThread = () => undefined;
    const noRoom = call(createInternalRoomsRoutes(outside), { path: "/api/internal/thread-title", body: { title: "Mine" }, capability: { ...capability, threadId: "t-1" } });
    await noRoom.run();
    expect(noRoom.sent[0]?.status).toBe(409);
  });

  it("POST /create-bot refuses a foreign source (403)", async () => {
    const route = createInternalRoomsRoutes(baseDeps({
      connectorThread: () => null,
    }));
    const { sent, run } = call(route, {
      path: "/api/internal/create-bot",
      body: { name: "Ned", role: "Helper", instructions: "Help out." },
    });
    await run();
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });

  it("POST /create-bot creates via team setup (happy)", async () => {
    const created: InternalRoomsBot = {
      ...BOT,
      id: "bot-new",
      name: "Ned",
      title: "Helper",
    };
    const route = createInternalRoomsRoutes(baseDeps({
      store: {
        ...baseDeps().store,
        bot: (id) => (id === BOT.id ? BOT : id === created.id ? created : undefined),
      },
    }));
    const { sent, run } = call(route, {
      path: "/api/internal/create-bot",
      body: { name: "Ned", role: "Helper", instructions: "Help out." },
    });
    await run();
    expect(sent[0]?.status).toBe(201);
    expect(sent[0]?.body).toMatchObject({ id: "bot-new", name: "Ned", title: "Helper" });
  });

  it("POST /create-room refuses a non-Primary Bot (403)", async () => {
    const route = createInternalRoomsRoutes(baseDeps({
      store: {
        ...baseDeps().store,
        bot: (id) => (id === BOT.id ? { ...BOT, chiefOfStaff: false } : undefined),
      },
    }));
    const { sent, run } = call(route, {
      path: "/api/internal/create-room",
      body: { name: "War room", memberIds: [BOT.id] },
    });
    await run();
    expect(sent[0]?.status).toBe(403);
  });

  it("POST /threads refuses a foreign source (403)", async () => {
    const route = createInternalRoomsRoutes(baseDeps({
      connectorThread: () => null,
    }));
    const { sent, run } = call(route, {
      path: "/api/internal/threads",
      body: { title: "Job", message: "do the thing" },
    });
    await run();
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });
});

describe("POST /run-with-engine: who may run a part on another engine", () => {
  const GROK = { instanceId: "grok-1", driverKind: "grokAgent", displayName: "Grok", models: { default: "grok-4.7", options: [{ id: "grok-4.7" }] } };
  const capability = (depth: number): InternalRouteContext["capability"] => ({
    botId: BOT.id, threadId: "t-1", generation: "g1", depth, openedThreads: 0, createdBots: 0, createdRooms: 0, roomPosts: 0,
  });

  beforeEach(() => { mkdirSync(DATA_DIR, { recursive: true }); });

  it("keeps the return address during the initial wait and clears it on a synchronous reply", async () => {
    const deps = baseDeps({
      relayEnginesFor: () => [GROK],
      askBotAndWait: async () => {
        const during = new Map();
        loadDelegationReceipts(during);
        expect(during.get("t-new")).toMatchObject({ sourceThreadId: "t-1", toBotId: BOT.id });
        expect(deps.delegationWatch.size).toBe(0);
        markShuttingDown();
        return { status: "reply", text: "Done" };
      },
    });
    const { run, sent } = call(createInternalRoomsRoutes(deps), {
      path: "/api/internal/run-with-engine", body: { engine: "grok", message: "check the totals" }, capability: capability(0),
    });
    try {
      await run();
    } finally {
      resetShuttingDownForTests();
    }
    expect(sent[0]).toMatchObject({ status: 200, body: { status: "reply" } });
    const after = new Map();
    loadDelegationReceipts(after);
    expect(after.has("t-new")).toBe(false);
  });

  it.each([false, true])("recovers an engine part across restarts (stop early: %s)", async (stopEarly) => {
    const deps = baseDeps({ relayEnginesFor: () => [GROK], askBotAndWait: async () => ({ status: "timeout" }) });
    const { sent, run } = call(createInternalRoomsRoutes(deps), {
      path: "/api/internal/run-with-engine", body: { engine: "grok", message: "check the totals" }, capability: capability(0),
    });
    await run();
    expect(sent[0]).toMatchObject({ status: 200, body: { timeout: true } });
    const { taskId } = sent[0]!.body as { taskId: string };
    const delegationWatch = new Map();
    loadDelegationReceipts(delegationWatch);
    expect(delegationWatch.get("t-new")).toMatchObject({ taskId, sourceThreadId: "t-1" });
    const appendMessage = vi.fn();
    const wakeDelegationSource = vi.fn();
    const finalize = createFinalizeDelegationWatch(() => ({
      botmailConfined: { setOff: () => ({}), shownFor: (_from: string, write: () => unknown) => write() },
      delegationWatch, store: { ...deps.store, appendMessage, taskByThread: () => ({}) },
      recordMastery: vi.fn(), achievementThreadPerson: vi.fn(), masteryThreadModel: vi.fn(),
      markTaskContextExternallyUpdated: vi.fn(), threadContinuationSpeaker: vi.fn(), wakeDelegationSource,
    }));
    if (stopEarly) {
      const stop = createStopDirectThreadByPerson(() => ({
        delegationWatch, finalizeDelegationWatch: finalize, videoGenerations: { cancelThread: vi.fn() },
        threadBusy: () => true, idleThreads: { stopping: () => vi.fn() },
        stopDirectThread: vi.fn(), stopOwnSubagents: vi.fn(),
      }));
      await stop(BOT.id, "t-1");
      loadDelegationReceipts(delegationWatch);
      expect(findDelegationReceipt(taskId)?.status).toBe("cancelled");
      expect(finalize("t-new", true, "Late reply")).toBe(false);
      expect(wakeDelegationSource).not.toHaveBeenCalled();
      return;
    }
    expect(finalize("t-new", true, "Totals match")).toBe(true);
    expect(appendMessage).toHaveBeenCalledWith("t-1", expect.objectContaining({ text: expect.stringContaining("Totals match") }));
    expect(wakeDelegationSource).toHaveBeenCalledOnce();
    loadDelegationReceipts(delegationWatch);
    expect(finalize("t-new", true, "Duplicate")).toBe(false);
    expect(findDelegationReceipt(taskId)).toMatchObject({ status: "done", result: "Totals match" });
  });

  // production 2026-11-03 00:09 UTC: Robin, given work by a teammate (depth 1) on an
  // engine without Outlook, was refused run_with_engine to its Grok sign-in.
  it("a teammate's work turn (depth 1) runs its part on another engine, one level deeper", async () => {
    const askBotAndWait = vi.fn<InternalRoomsDeps["askBotAndWait"]>(async () => ({ status: "reply", text: "mail read" }));
    const route = createInternalRoomsRoutes(baseDeps({ relayEnginesFor: () => [GROK], askBotAndWait }));
    const { sent, run } = call(route, { path: "/api/internal/run-with-engine", body: { engine: "grok", message: "read the two archived messages", depth: 1 }, capability: capability(1) });
    await run();
    expect(askBotAndWait).toHaveBeenCalledOnce();
    expect(askBotAndWait.mock.calls[0]![2]).toBe(1);
    expect(sent[0]).toMatchObject({ status: 200, body: { status: "reply", engineLabel: "Grok" } });
  });

  // #4878: a routine's verification step ran as a part on an engine inside
  // its usage window; the failover carried it to the next engine of the
  // chain in the part's thread, and the answer still named the refused one.
  it("a part the usage-limit failover carried to the next engine names the engine that ran it, and the one that refused (#4878)", async () => {
    const CLAUDE = { instanceId: "claude-1", driverKind: "claudeAgent", displayName: "Claude", models: { default: "opus", options: [{ id: "opus" }] } };
    const askBotAndWait = vi.fn<InternalRoomsDeps["askBotAndWait"]>(async () => ({ status: "reply", text: "3 agreements verified" }));
    const deps = baseDeps({ relayEnginesFor: () => [CLAUDE, GROK], askBotAndWait });
    deps.store.projectBotForTask = (_botId, threadId) => ({ modelSelection: threadId === "t-new" ? { instanceId: "grok-1", model: "grok-4.7" } : BOT.modelSelection });
    const route = createInternalRoomsRoutes(deps);
    const { sent, run } = call(route, { path: "/api/internal/run-with-engine", body: { engine: "claude", message: "verify the reconciliation plan", depth: 0 }, capability: capability(0) });
    await run();
    expect(askBotAndWait).toHaveBeenCalledOnce();
    expect(sent[0]).toMatchObject({ status: 200, body: { status: "reply", engineLabel: "Grok", model: "grok-4.7", refusedBy: { engineLabel: "Claude", model: "opus" } } });
    const text = (sent[0]!.body as { text: string }).text;
    expect(text).toBe("Claude (opus) was at its usage limit, so the part went on to the next engine. Grok (grok-4.7) finished. Its result:\n3 agreements verified");
  });

  it("a part that ran on the engine asked for names that engine only (#4878)", async () => {
    const askBotAndWait = vi.fn<InternalRoomsDeps["askBotAndWait"]>(async () => ({ status: "reply", text: "mail read" }));
    const deps = baseDeps({ relayEnginesFor: () => [GROK], askBotAndWait });
    deps.store.projectBotForTask = (_botId, threadId) => ({ modelSelection: threadId === "t-new" ? { instanceId: "grok-1", model: "grok-4.7" } : BOT.modelSelection });
    const route = createInternalRoomsRoutes(deps);
    const { sent, run } = call(route, { path: "/api/internal/run-with-engine", body: { engine: "grok", message: "read the mail", depth: 0 }, capability: capability(0) });
    await run();
    expect(sent[0]!.body).not.toHaveProperty("refusedBy");
    expect((sent[0]!.body as { text: string }).text).toBe("Grok (grok-4.7) finished. Its result:\nmail read");
  });

  it("a part never hands a part on again: the part of a direct turn, and the part of a teammate's turn", async () => {
    for (const [depth, isRelayPart] of [[1, () => true], [2, () => false]] as const) {
      const askBotAndWait = vi.fn(async () => ({ status: "reply", text: "x" }));
      const route = createInternalRoomsRoutes(baseDeps({ relayEnginesFor: () => [GROK], askBotAndWait, isRelayPart }));
      const { sent, run } = call(route, { path: "/api/internal/run-with-engine", body: { engine: "grok", message: "again", depth }, capability: capability(depth) });
      await run();
      expect(askBotAndWait).not.toHaveBeenCalled();
      expect(sent).toEqual([{ status: 409, body: { error: "This turn is already a part run on another engine: do this work here." } }]);
    }
  });
});

describe("POST /compare-engines: one request on several models, side by side", () => {
  const GROK = { instanceId: "grok-1", driverKind: "grokAgent", displayName: "Grok", models: { default: "grok-4.7", options: [{ id: "grok-4.7" }] } };
  const CLAUDE = { instanceId: "claude-1", driverKind: "claudeAgent", displayName: "Claude", models: { default: "opus", options: [{ id: "opus" }] } };
  const capability = (): InternalRouteContext["capability"] => ({
    botId: BOT.id, threadId: "t-1", generation: "g1", depth: 0, openedThreads: 0, createdBots: 0, createdRooms: 0, roomPosts: 0,
  });
  /** A store that keeps rows, so the card can be read back as the person's client would. */
  function rowsStore(deps: InternalRoomsDeps, usage: Record<string, number | null>) {
    const rows: Array<Record<string, unknown> & { id: string }> = [];
    let n = 0;
    deps.store.appendMessage = (_thread, message) => { const row = { id: `m${++n}`, ...message }; rows.push(row); return row; };
    deps.store.messagesFor = () => rows as never;
    deps.store.patchMessage = (_thread, id, patch) => {
      const row = rows.find((item) => item.id === id);
      if (!row) return null;
      Object.assign(row, patch);
      return row as never;
    };
    let threads = 0;
    deps.store.createTask = () => ({ threadId: `t-run${++threads}`, title: "run" });
    deps.store.taskByThread = (_bot, thread) => (thread in usage ? { threadId: thread, title: "run", usage: { costUsd: usage[thread] } } : undefined);
    return rows;
  }
  const columnsOf = (row: Record<string, unknown>) => ((row.widget as { root: { columns: Array<Record<string, unknown>> } }).root.columns);

  it("draws one card with every run in its real state, then fills each with its model, cost and duration", async () => {
    const asks: Array<(value: { status: string; text?: string }) => void> = [];
    const askBotAndWait = vi.fn(() => new Promise<{ status: string; text?: string }>((resolve) => { asks.push(resolve); }));
    const deps = baseDeps({ relayEnginesFor: () => [CLAUDE, GROK], askBotAndWait: askBotAndWait as never });
    const rows = rowsStore(deps, { "t-run1": 0.0123 });
    const route = createInternalRoomsRoutes(deps);
    const { sent, run } = call(route, {
      path: "/api/internal/compare-engines",
      body: { engine: "claude", message: "Summarise the notes", also: [{ engine: "grok" }], depth: 0 },
      capability: capability(),
    });
    await run();
    expect(sent[0]).toMatchObject({ status: 200, body: { status: "started", messageId: "m1" } });
    expect(askBotAndWait).toHaveBeenCalledTimes(2);
    // both columns run: nothing measured is shown yet
    expect(columnsOf(rows[0]!)).toMatchObject([{ engine: "Claude", model: "opus", state: "running" }, { engine: "Grok", model: "grok-4.7", state: "running" }]);
    expect(columnsOf(rows[0]!)[0]).not.toHaveProperty("durationMs");
    asks[0]!({ status: "reply", text: "Short answer." });
    asks[1]!({ status: "failed", text: "Grok was not signed in" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [first, second] = columnsOf(rows[0]!);
    expect(first).toMatchObject({ state: "done", text: "Short answer.", costUsd: 0.0123 });
    expect(typeof first!.durationMs).toBe("number");
    // a cost the engine never declared stays absent, never zero
    expect(second).toMatchObject({ state: "failed", reason: "Grok was not signed in" });
    expect(second).not.toHaveProperty("costUsd");
    expect(rows[0]!.text).toContain("Short answer.");
  });

  it("opens each run confined when the turn that asks is (index-leaves/botmailConfined.ts)", async () => {
    for (const confined of [true, false]) {
      const setOff = vi.fn(() => (confined ? { confined: true as const } : {}));
      const deps = baseDeps({ relayEnginesFor: () => [CLAUDE, GROK], askBotAndWait: vi.fn(() => new Promise<never>(() => undefined)) as never, botmailConfined: Object.assign(() => confined, { setOff }) });
      rowsStore(deps, {});
      const opened: unknown[] = [];
      const create = deps.store.createTask;
      deps.store.createTask = ((...args: unknown[]) => { opened.push(args[4]); return (create as (...all: unknown[]) => unknown)(...args); }) as never;
      const { run } = call(createInternalRoomsRoutes(deps), { path: "/api/internal/compare-engines", body: { engine: "claude", message: "x", also: [{ engine: "grok" }], depth: 0 }, capability: capability() });
      await run();
      expect(setOff).toHaveBeenCalledWith({ threadId: "t-1" });
      expect(opened.map((by) => (by as { confined?: true }).confined)).toEqual(confined ? [true, true] : [undefined, undefined]);
    }
  });

  it("refuses a comparison of one, and engines the person may not use", async () => {
    const route = createInternalRoomsRoutes(baseDeps({ relayEnginesFor: () => [GROK] }));
    const one = call(route, { path: "/api/internal/compare-engines", body: { engine: "grok", message: "x", also: [], depth: 0 }, capability: capability() });
    await one.run();
    expect(one.sent[0]).toMatchObject({ status: 400 });
    const unknown = call(route, { path: "/api/internal/compare-engines", body: { engine: "grok", message: "x", also: [{ engine: "nope" }], depth: 0 }, capability: capability() });
    await unknown.run();
    expect(unknown.sent[0]).toMatchObject({ status: 200, body: { error: expect.stringContaining("not an engine you may use") } });
  });

  it("compares two or three, never four, and never the same engine and model twice (D-20261209-005)", async () => {
    const askBotAndWait = vi.fn(() => new Promise<never>(() => undefined));
    const deps = baseDeps({ relayEnginesFor: () => [CLAUDE, GROK], askBotAndWait: askBotAndWait as never });
    const rows = rowsStore(deps, {});
    const route = createInternalRoomsRoutes(deps);
    const four = call(route, { path: "/api/internal/compare-engines", body: { engine: "claude", message: "x", also: [{ engine: "grok" }, { engine: "claude", model: "opus" }, { engine: "grok", model: "grok-4.7" }], depth: 0 }, capability: capability() });
    await four.run();
    expect(four.sent[0]).toEqual({ status: 400, body: { error: "A comparison needs 2 to 3 runs, each with an engine." } });
    const twice = call(route, { path: "/api/internal/compare-engines", body: { engine: "grok", message: "x", also: [{ engine: "grok", model: "grok-4.7" }], depth: 0 }, capability: capability() });
    await twice.run();
    expect(twice.sent[0]).toEqual({ status: 400, body: { error: "A comparison needs different engines or models: Grok (grok-4.7) is listed twice." } });
    expect(rows).toHaveLength(0);
    expect(askBotAndWait).not.toHaveBeenCalled();
  });

  it("closes the threads already opened when a later run cannot open its own, or the card cannot be posted", async () => {
    const askBotAndWait = vi.fn(() => new Promise<never>(() => undefined));
    const deps = baseDeps({ relayEnginesFor: () => [CLAUDE, GROK], askBotAndWait: askBotAndWait as never });
    const rows = rowsStore(deps, {});
    const deleted: string[] = [];
    deps.store.deleteTask = (_bot, threadId) => { deleted.push(threadId); };
    let opened = 0;
    deps.store.createTask = () => (++opened === 2 ? null : { threadId: `t-run${opened}`, title: "run" });
    const route = createInternalRoomsRoutes(deps);
    const turn = capability();
    const second = call(route, { path: "/api/internal/compare-engines", body: { engine: "claude", message: "x", also: [{ engine: "grok" }], depth: 0 }, capability: turn });
    await second.run();
    expect(second.sent[0]).toMatchObject({ status: 500 });
    expect(deleted).toEqual(["t-run1"]);
    expect(deps.threadStarters.has("t-run1")).toBe(false);
    expect(turn.openedThreads).toBe(0);
    // the card itself cannot be written: both threads are closed, no run starts
    deleted.length = 0;
    opened = 2;
    deps.store.appendMessage = () => { throw new Error("should not be reached"); };
    const huge = call(route, { path: "/api/internal/compare-engines", body: { engine: "claude", model: "opus", message: "x", also: [{ engine: "grok" }], title: "t", depth: 0 }, capability: turn });
    const comparison = await import("../widgets/comparison.ts");
    const post = vi.spyOn(comparison, "postComparison").mockReturnValue({ ok: false, error: "The card is too large." });
    await huge.run();
    post.mockRestore();
    expect(huge.sent[0]).toEqual({ status: 400, body: { error: "The card is too large." } });
    expect(deleted).toEqual(["t-run3", "t-run4"]);
    expect(turn.openedThreads).toBe(0);
    expect(rows).toHaveLength(0);
    expect(askBotAndWait).not.toHaveBeenCalled();
  });

  it("the preferred answer is the run's whole text, read from its own thread, when the column held only its share", async () => {
    const { decideComparison, postComparison, settleColumn, wholeRunAnswer } = await import("../widgets/comparison.ts");
    const { comparisonTextShare } = await import("../../shared/widget-comparison.ts");
    const share = comparisonTextShare(2);
    const whole = `Start. ${"word ".repeat(share / 2)}The very last sentence.`;
    expect(whole.length).toBeGreaterThan(share);
    const rows: Array<Record<string, unknown> & { id: string }> = [];
    const store = {
      messagesFor: () => rows as never,
      appendMessage: (_t: string, message: Record<string, unknown>) => { const row = { id: "m1", ...message }; rows.push(row); return row; },
      patchMessage: (_t: string, id: string, patch: Record<string, unknown>) => { const row = rows.find((item) => item.id === id)!; Object.assign(row, patch); return row as never; },
    };
    const columns = ["a", "b"].map((id, i) => ({ id: `run${i + 1}`, engine: "Eng", model: `m-${id}`, state: "running" as const, threadId: `t-${id}` }));
    const posted = postComparison({ store, threadId: "t-1", prompt: "p", columns, french: false });
    if (!posted.ok) throw new Error(posted.error);
    // as the route settles it: the column holds its share, marked truncated
    settleColumn(store, "t-1", "m1", "run1", { state: "done", text: whole.slice(0, share), truncated: true });
    settleColumn(store, "t-1", "m1", "run2", { state: "done", text: "Short." });
    expect(String(rows[0]!.text)).not.toContain("The very last sentence.");
    const thread = [
      { id: "u0", role: "user", kind: "text", text: "an earlier request" }, { id: "b0", role: "bot", kind: "text", text: "Start. An earlier answer of the same thread that is much longer than the share. ".repeat(400) },
      { id: "u1", role: "user", kind: "text", text: "the request" }, { id: "b1", role: "bot", kind: "text", text: whole },
    ];
    const wholeAnswer = vi.fn((threadId: string) => (threadId === "t-a" ? wholeRunAnswer(thread as never, whole.slice(0, share)) : undefined));
    const root = (rows[0]!.widget as { root: never }).root;
    const refs = (await import("../../shared/widget.ts")).widgetActions(root).map((entry) => entry.ref);
    const preferred = await decideComparison({ store, threadId: "t-1", message: rows[0] as never, ref: refs[0]!, stopRun: vi.fn(async () => undefined), wholeAnswer });
    expect(preferred.ok).toBe(true);
    // the conversation's answer is complete; the column keeps its share for the side-by-side view
    expect(rows[0]!.text).toBe(whole);
    expect(columnsOf(rows[0]!)[0]).toMatchObject({ text: whole.slice(0, share), truncated: true });
    expect(wholeAnswer).toHaveBeenCalledExactlyOnceWith("t-a");
    // a thread that no longer holds that answer leaves the share, never another message
    expect(wholeRunAnswer([{ id: "u1", role: "user", kind: "text", text: "x" }, { id: "b9", role: "bot", kind: "text", text: `Other words. ${"z".repeat(share + 10)}` }] as never, whole.slice(0, share))).toBeUndefined();
    expect(wholeRunAnswer([] as never, whole.slice(0, share))).toBeUndefined();
  });

  it("Prefer keeps that answer as the answer of the conversation; Stop stops only the runs still going", async () => {
    const { decideComparison, postComparison, settleColumn } = await import("../widgets/comparison.ts");
    const rows: Array<Record<string, unknown> & { id: string }> = [];
    const store = {
      messagesFor: () => rows as never,
      appendMessage: (_t: string, message: Record<string, unknown>) => { const row = { id: "m1", ...message }; rows.push(row); return row; },
      patchMessage: (_t: string, id: string, patch: Record<string, unknown>) => { const row = rows.find((item) => item.id === id)!; Object.assign(row, patch); return row as never; },
    };
    const columns = ["a", "b", "c"].map((id, i) => ({ id: `run${i + 1}`, engine: "Eng", model: `m-${id}`, state: "running" as const, threadId: `t-${id}` }));
    const posted = postComparison({ store, threadId: "t-1", prompt: "p", columns, french: false });
    if (!posted.ok) throw new Error(posted.error);
    settleColumn(store, "t-1", "m1", "run1", { state: "done", text: "Answer A", durationMs: 1200 });
    settleColumn(store, "t-1", "m1", "run2", { state: "done", text: "Answer B", durationMs: 900, costUsd: 0.01 });
    const root = (rows[0]!.widget as { root: never }).root;
    const refs = (await import("../../shared/widget.ts")).widgetActions(root).map((entry) => ({ ref: entry.ref, action: entry.action.type }));
    expect(refs.map((entry) => entry.action)).toEqual(["prefer_answer", "prefer_answer", "prefer_answer", "stop_comparison"]);
    const stopRun = vi.fn(async () => undefined);
    // a column still running cannot be preferred
    const notYet = await decideComparison({ store, threadId: "t-1", message: rows[0] as never, ref: refs[2]!.ref, stopRun });
    expect(notYet).toMatchObject({ ok: false, status: 409 });
    // Stop: the third run is stopped, the finished two keep their answers
    const stopped = await decideComparison({ store, threadId: "t-1", message: rows[0] as never, ref: refs[3]!.ref, stopRun });
    expect(stopped.ok).toBe(true);
    expect(stopRun).toHaveBeenCalledTimes(1);
    expect(stopRun).toHaveBeenCalledWith("t-c");
    expect(columnsOf(rows[0]!).map((c) => c.state)).toEqual(["done", "done", "stopped"]);
    // a late answer of the stopped run changes nothing
    expect(settleColumn(store, "t-1", "m1", "run3", { state: "done", text: "late" })).toBeNull();
    // Prefer B: it is the conversation's answer, the others stay readable
    const preferred = await decideComparison({ store, threadId: "t-1", message: rows[0] as never, ref: refs[1]!.ref, sendId: "s1", stopRun });
    expect(preferred.ok).toBe(true);
    expect(rows[0]!.text).toBe("Answer B");
    expect(columnsOf(rows[0]!).map((c) => c.text)).toEqual(["Answer A", "Answer B", undefined]);
    expect((rows[0]!.widget as { root: { preferred: string }; settled: { ref: string } }).root.preferred).toBe("run2");
    // the same press again is one press; another answer is refused
    expect(await decideComparison({ store, threadId: "t-1", message: rows[0] as never, ref: refs[1]!.ref, sendId: "s1", stopRun })).toMatchObject({ ok: true });
    expect(await decideComparison({ store, threadId: "t-1", message: rows[0] as never, ref: refs[0]!.ref, sendId: "s2", stopRun })).toMatchObject({ ok: false, status: 409 });
  });
});

it("marks only clock reports and still counts them against the room's unanswered limit", async () => {
  const deps = baseDeps();
  const posts: unknown[] = [];
  deps.store.appendMessage = (thread, row) => {
    if (thread === ROOM.threadId) posts.push(row.peerPost);
    return { id: "row" };
  };
  let triggerSource = "schedule";
  deps.activeRoutineRunForThread = () => ({ id: "brief", triggerSource });
  const route = createInternalRoomsRoutes(deps);
  async function post(message: string) {
    const { sent, run } = call(route, { path: "/api/internal/post-to-room", body: { groupId: ROOM.id, message, scheduled: true } });
    await run();
    return sent[0]?.status;
  }
  expect(await post("Morning")).toBe(201);
  triggerSource = "manual";
  expect(await post("Follow up")).toBe(201);
  triggerSource = "schedule";
  expect(await post("Evening")).toBe(429);
  expect(posts).toEqual([{ scheduled: true }, {}]);
});
