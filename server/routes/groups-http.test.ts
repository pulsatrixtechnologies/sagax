// Characterization of the P4 groups routes moved out of server/index.ts
// (#1388): /api/groups*, tasks, messages, leave, read, queue, interrupt.
// Auth gate already ran; these tests cover PASS, permission refusals, and
// happy paths with fake deps.
import { BOT_ACT_ROUTE_HEADER } from "../../shared/agent-tool-headers.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { GroupRecord } from "../store.ts";
import { createGroupsHttpRoutes, type GroupsHttpDeps, type GroupsHttpStore } from "./groups-http.ts";
import { PASS, type RouteContext } from "./table.ts";
import { anyWorkingFolder } from "../testing/any-working-folder.ts";

vi.mock("../messages/message-db.ts", async (original) => ({
  ...await original<typeof import("../messages/message-db.ts")>(),
  readOneMessage: (thread: string, id: string) => thread === "shown" && id === "m2" ? { id } : null,
}));

type Sent = { status: number; body: unknown };

const room = {
  id: "g1",
  name: "Ops",
  threadId: "t-g1",
  memberIds: ["b1"],
  humanIds: ["pr_member"],
  defaultResponder: { kind: "first" },
  unread: false,
  bulletin: "",
  createdAt: 1,
} as unknown as GroupRecord;

const sessionMember: RequestAuth = {
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: {
    id: "s1",
    label: "web",
    scopes: ["client"],
    createdAt: 0,
    expiresAt: 0,
    lastUsedAt: 0,
    principalId: "pr_member",
  } as never,
};

const sessionAdmin: RequestAuth = {
  ...sessionMember,
  scopes: ["admin", "client"],
  session: { ...sessionMember.session!, scopes: ["admin", "client"] } as never,
};

function storeStub(over: Partial<GroupsHttpStore> = {}): GroupsHttpStore {
  return {
    groups: [room],
    group: (id) => (id === "g1" ? room : undefined),
    bot: (id) => (id === "b1" ? { id: "b1", name: "Ada", hidden: false } as never : null),
    patchGroup: (_id, patch) => ({ ...room, ...patch } as GroupRecord),
    createGroupTask: () => ({ threadId: "t-new", title: "New" }),
    groupProject: () => undefined,
    groupTaskByThread: (gid, tid) => (gid === "g1" && tid === "t-g1" ? { threadId: "t-g1", title: "General" } : null),
    switchGroupTask: () => room,
    patchGroupTask: () => ({ threadId: "t-g1", title: "Renamed" }),
    setGroupTaskTurnTimeout: () => ({ threadId: "t-g1" }),
    setGroupTaskPinned: () => ({ threadId: "t-g1", pinned: true }),
    renameGroupTask: () => ({ threadId: "t-g1", title: "Renamed" }),
    deleteGroupTask: () => room,
    groupTasks: () => [{ threadId: "t-g1" }],
    appendMessage: (_t, message) => ({ id: "m1", ...message } as never),
    messagesFor: () => [],
    deleteGroup: () => undefined,
    ...over,
  };
}

function baseDeps(over: Partial<GroupsHttpDeps> = {}): GroupsHttpDeps {
  return {
    store: storeStub(),
    botmailConfined: { mayJoin: () => true, joining: () => () => undefined },
    visibleFor: () => ({ everything: true, group: () => true, bot: () => true }),
    viewerId: () => "pr_member",
    groupVisible: () => true,
    peopleDmProjection: (g) => ({ id: g.id, peopleDm: true }),
    groupReaderId: () => "pr_member",
    knowsPersonThreads: () => true,
    publicGroupState: (g) => ({ id: g.id, name: g.name, threadId: g.threadId, memberIds: g.memberIds }),
    refusePlacedBots: () => null,
    isPerspicax: false,
    channelActorRole: () => "member",
    refuseHumanEdit: () => null,
    createChannel: () => room,
    withCreatorListed: (_a, body) => body,
    channelActorId: () => "pr_member",
    mayPlaceRoomIn: () => false,
    recordRoomPlacement: () => undefined,
    phoneHasGroup: () => false,
    phoneHasThread: () => false,
    peopleDmSetSelection: () => undefined,
    peopleDmForgetThread: () => undefined,
    recordThreadStarter: () => undefined,
    defaultPage: 50,
    viewerForApproval: () => ({ id: "pr_member" } as never),
    actorKey: () => "actor",
    projectGroupTranscript: (g) => g,
    groupWithThread: (g) => g,
    pageSize: () => 50,
    messagePage: () => ({ messages: [] }),
    groupThreadIsWorking: () => false,
    applyRoomHoldsFromMessage: () => {},
    groupOwnerRuleApplies: () => false,
    groupActor: () => ({ id: "pr_member", email: "a@example.test" } as never),
    effectiveBotOwner: () => "pr_owner",
    companionRequest: () => false,
    callerCan: () => false,
    roomSectionMoveRefusal: () => null,
    recordRoomMove: () => undefined,
    updateChannel: (_id, body) => ({ ...room, ...(body as object) } as GroupRecord),
    workingFolder: anyWorkingFolder,
    botGrants: () => [],
    principalById: () => ({ name: "Ann", login: "ann" }),
    channelTurnOpen: () => false,
    failTurnIfMemberLeft: () => undefined,
    broadcast: () => undefined,
    roomMemberContexts: { request: () => false },
    disableRoutinesForGroup: () => undefined,
    notePushRead: () => undefined,
    actorPrincipalId: () => "pr_member",
    readCursor: () => ({}),
    peopleDmThreadOf: () => "t-g1",
    groupIsWorking: () => false,
    stagedSkillCleanupsForThread: () => [],
    clearLastReply: () => undefined,
    cancelTeamSetupResumesForThread: () => undefined,
    clearTurnDigestState: () => undefined,
    closeWarmEnginesForThreads: async () => undefined,
    revokeInternalCapabilitiesForThread: () => undefined,
    rejectDeletedThreadSkillStages: () => undefined,
    groupPostAllowed: () => true,
    misuseActor: () => ({ triage: false }),
    usageTriggerFor: () => undefined,
    assertSpendCap: () => undefined,
    stopGroupThreads: vi.fn(async () => 1),
    groupEngineCommandRoute: () => null,
    harnessCommandSource: () => null,
    harnessCommandSpeaker: () => ({ origin: "person" as const }),
    harnessCommands: { cached: () => undefined, read: async () => ({ engine: "claude", commands: [], at: 0 }) } as never,
    desktopManaged: false,
    runSend: async (_k, _f, work) => work(),
    notifyRoomMentions: () => undefined,
    messageSender: () => undefined,
    startGroupTurn: vi.fn(() => ({ id: "m-out", role: "user", kind: "text", text: "hi" } as never)),
    resolveReplyTarget: () => undefined,
    sendPeopleDmMessage: () => ({ ok: true }),
    groupSpeakerBotId: () => undefined,
    runningTurnInstance: () => undefined,
    activeGroupOperations: () => [],
    drainQueuedChannelSends: () => undefined,
    profileName: () => "User",
    ...over,
  };
}

function call(
  deps: GroupsHttpDeps,
  opts: { method?: string; path?: string; auth?: RequestAuth; body?: unknown; query?: string; headers?: Record<string, string> } = {},
) {
  const sent: Sent[] = [];
  const path = opts.path ?? "/api/groups";
  const url = new URL(`http://x${path}${opts.query ? `?${opts.query}` : ""}`);
  const route = createGroupsHttpRoutes(deps);
  return (async () => {
    const out = await route({
      req: { headers: opts.headers ?? {} } as IncomingMessage,
      res: {} as ServerResponse,
      url,
      path: url.pathname,
      method: opts.method ?? "GET",
      auth: opts.auth ?? sessionMember,
      json: ((_r, status, body) => { sent.push({ status, body }); }) as RouteContext["json"],
      readBody: (async () => opts.body ?? {}) as RouteContext["readBody"],
    });
    return { out, sent: sent[0] };
  })();
}

describe("createGroupsHttpRoutes", () => {
  it("returns PASS for foreign paths", async () => {
    const deps = baseDeps();
    expect((await call(deps, { path: "/api/search" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/teams/export", method: "POST" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/groups/g1/memory" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/groups/g1/folders" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/groups/g1/bots/b1/payer" })).out).toBe(PASS);
  });

  it("lists groups on the happy path", async () => {
    const result = await call(baseDeps());
    expect(result.sent?.status).toBe(200);
    expect(result.sent?.body).toMatchObject({ groups: [{ id: "g1", name: "Ops" }] });
  });

  it("refuses creating a room that places someone else's bot", async () => {
    const deps = baseDeps({
      refusePlacedBots: () => "only the owner of a bot can place it",
    });
    const result = await call(deps, {
      method: "POST",
      body: { name: "Stolen", memberIds: ["b-other"] },
    });
    expect(result.sent).toEqual({
      status: 403,
      body: { error: "only the owner of a bot can place it", code: "bot_place_owner_only" },
    });
  });

  it("creates a channel on the happy path", async () => {
    const createChannel = vi.fn(() => room);
    const result = await call(baseDeps({ createChannel }), {
      method: "POST",
      body: { name: "Ops", memberIds: ["b1"] },
    });
    expect(createChannel).toHaveBeenCalled();
    expect(result.sent?.status).toBe(201);
    expect(result.sent?.body).toMatchObject({ group: { id: "g1", messages: [] } });
  });

  it("404s leave for an invisible group", async () => {
    const result = await call(baseDeps({ groupVisible: () => false }), {
      method: "POST",
      path: "/api/groups/g1/leave",
    });
    expect(result.sent).toEqual({ status: 404, body: { error: "no such group" } });
  });

  it("refuses leave when the caller is not a signed-in person", async () => {
    const result = await call(baseDeps({
      groupActor: () => ({ id: "anon:loop", email: "" } as never),
    }), {
      method: "POST",
      path: "/api/groups/g1/leave",
    });
    expect(result.sent).toEqual({
      status: 403,
      body: { error: "only a signed-in person can leave a group", code: "no_person" },
    });
  });

  it("refuses leave when the caller is the sole remaining person (#2119)", async () => {
    const alone = {
      ...room,
      createdBy: "pr_member",
      humanIds: ["pr_member"],
      memberIds: ["b1"],
    } as unknown as GroupRecord;
    const result = await call(baseDeps({
      store: storeStub({ group: (id) => (id === "g1" ? alone : undefined), groups: [alone] }),
      groupActor: () => ({ id: "pr_member", email: "a@example.test", orgAdmin: false } as never),
      effectiveBotOwner: () => "pr_member",
      botGrants: () => [],
    }), {
      method: "POST",
      path: "/api/groups/g1/leave",
    });
    expect(result.sent).toEqual({
      status: 409,
      body: {
        error: "you are the only person left in this group; delete it instead of leaving",
        code: "sole_member",
      },
    });
  });

  it("identifies the refusal to delete the last room thread", async () => {
    const result = await call(baseDeps({ store: storeStub({ deleteGroupTask: () => null }) }), {
      method: "DELETE",
      path: "/api/groups/g1/tasks/t-g1",
    });
    expect(result.sent).toMatchObject({ status: 400, body: { code: "last_room_thread" } });
  });

  it("refuses delete without admin when owner rules do not apply", async () => {
    const result = await call(baseDeps({ groupOwnerRuleApplies: () => false }), {
      method: "DELETE",
      path: "/api/groups/g1",
      auth: sessionMember,
    });
    expect(result.sent).toEqual({
      status: 403,
      body: { error: "forbidden: deleting a channel needs the admin scope", code: "channel_delete_admin_only" },
    });
  });

  it("refuses delete from a non-owner when owner rules apply (#2119)", async () => {
    const owned = {
      ...room,
      createdBy: "pr_owner",
      humanIds: ["pr_owner", "pr_member"],
    } as unknown as GroupRecord;
    const result = await call(baseDeps({
      store: storeStub({ group: (id) => (id === "g1" ? owned : undefined), groups: [owned] }),
      groupOwnerRuleApplies: () => true,
      groupActor: () => ({ id: "pr_member", email: "a@example.test", orgAdmin: false } as never),
    }), {
      method: "DELETE",
      path: "/api/groups/g1",
      auth: sessionMember,
    });
    expect(result.sent).toEqual({
      status: 403,
      body: { error: "forbidden: only the group's owner can delete it", code: "not_group_owner" },
    });
  });

  it("deletes a channel when the session has admin", async () => {
    const deleteGroup = vi.fn();
    const deps = baseDeps({
      store: storeStub({ deleteGroup }),
      groupOwnerRuleApplies: () => false,
    });
    const result = await call(deps, {
      method: "DELETE",
      path: "/api/groups/g1",
      auth: sessionAdmin,
    });
    expect(deleteGroup).toHaveBeenCalledWith("g1");
    expect(result.sent).toEqual({ status: 200, body: { ok: true } });
  });

  it("refuses posting when the member is read-only on an organization server", async () => {
    const result = await call(baseDeps({
      isPerspicax: true,
      groupPostAllowed: () => false,
    }), {
      method: "POST",
      path: "/api/groups/g1/messages",
      body: { text: "hello" },
    });
    expect(result.sent).toEqual({
      status: 403,
      body: { error: "you may read this channel, not post in it", code: "read_only" },
    });
  });

  it("posts a message through the injected group runner", async () => {
    const startGroupTurn = vi.fn(() => ({ id: "m-out", role: "user", kind: "text", text: "hello" } as never));
    const result = await call(baseDeps({ startGroupTurn }), {
      method: "POST",
      path: "/api/groups/g1/messages",
      body: { text: "hello", typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" } },
    });
    expect(startGroupTurn).toHaveBeenCalled();
    expect((startGroupTurn.mock.calls as unknown[][])[0]!.at(-1), "what the client says of who wrote it").toMatchObject({ typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" } });
    expect(result.sent?.status).toBe(202);
    expect(result.sent?.body).toMatchObject({ ok: true, threadId: "t-g1" });
  });

  it("a line nothing proves the sender of is only words there: no goal, no engine command", async () => {
    const startGroupTurn = vi.fn(() => ({ id: "m-out", role: "user", kind: "text", text: "hello" } as never));
    const groupEngineCommandRoute = vi.fn(() => null);
    const post = (body: Record<string, unknown>) => call(baseDeps({ startGroupTurn, groupEngineCommandRoute }), { method: "POST", path: "/api/groups/g1/messages", body: { unproven: "sms", typed: true, ...body } });
    expect((await post({ text: "Ship it.", mode: "goal" })).sent?.status).toBe(400);
    expect(startGroupTurn).not.toHaveBeenCalled();
    expect((await post({ text: "/compact @Ops" })).sent?.status).toBe(202);
    expect(groupEngineCommandRoute).not.toHaveBeenCalled();
    expect((startGroupTurn.mock.calls as unknown[][])[0]!.at(-1)).toMatchObject({ unproven: true, provenance: "unproven" });
    expect((startGroupTurn.mock.calls as unknown[][])[0]!.at(-1)).not.toHaveProperty("typed");
  });

  it("a goal that a bot starts in the person's name, once they allowed it, starts and keeps whose words it is", async () => {
    const startGroupTurn = vi.fn(() => ({ id: "m-out", role: "user", kind: "text", text: "hello" } as never));
    const sent = await call(baseDeps({ startGroupTurn }), { method: "POST", path: "/api/groups/g1/messages", headers: { [BOT_ACT_ROUTE_HEADER]: "unproven:text-a" }, body: { text: "Ship it.", mode: "goal" } });
    expect(sent.sent?.status).toBe(202);
    expect((startGroupTurn.mock.calls as unknown[][])[0]![4]).toBe("goal");
    expect((startGroupTurn.mock.calls as unknown[][])[0]!.at(-1)).toMatchObject({ unproven: true, unprovenBy: "text-a", provenance: "unproven" });
  });

  it("interrupts the room via stopGroupThreads", async () => {
    const stopGroupThreads = vi.fn(async () => 1);
    const result = await call(baseDeps({ stopGroupThreads }), {
      method: "POST",
      path: "/api/groups/g1/interrupt",
      body: {},
    });
    expect(stopGroupThreads).toHaveBeenCalled();
    expect(result.sent).toEqual({ status: 200, body: { ok: true } });
  });

  it("interrupt on a working room with no engine found says so instead of plain ok", async () => {
    const stopGroupThreads = vi.fn(async () => 0);
    const result = await call(baseDeps({ stopGroupThreads, groupThreadIsWorking: () => true }), {
      method: "POST",
      path: "/api/groups/g1/interrupt",
      body: {},
    });
    expect(result.sent?.status).toBe(409);
  });

  it("rejects a stale or queued goal card before interrupting room work", async () => {
    const stopGroupThreads = vi.fn(async () => 1);
    const deps = baseDeps({
      stopGroupThreads,
      activeGroupOperations: () => [
        { threadId: "t-g1", goalRun: { runId: "current", finished: false } },
        { threadId: "t-g1", goalRun: { runId: "next", finished: false } },
      ],
    });
    const interrupt = (goalRunId: string) => call(deps, {
      method: "POST",
      path: "/api/groups/g1/interrupt",
      body: { threadId: "t-g1", goalRunId },
    });
    expect((await interrupt("old")).sent?.status).toBe(409);
    expect((await interrupt("next")).sent?.status).toBe(409);
    expect(stopGroupThreads).not.toHaveBeenCalled();
    expect((await interrupt("current")).sent?.status).toBe(200);
    expect(stopGroupThreads).toHaveBeenCalledWith(expect.objectContaining({ id: "g1" }), ["t-g1"]);
  });

  it("404s an unknown group on PATCH via updateChannel", async () => {
    const updateChannel = vi.fn(() => {
      throw Object.assign(new Error("no such room"), { status: 404 });
    });
    await expect(call(baseDeps({
      store: storeStub({ group: () => undefined }),
      updateChannel,
    }), {
      method: "PATCH",
      path: "/api/groups/missing",
      body: { name: "X" },
    })).rejects.toMatchObject({ status: 404, message: "no such room" });
    expect(updateChannel).toHaveBeenCalled();
  });

  it("lets a member session set the group's picture, as it may rename it (M-20261207-033)", async () => {
    const updateChannel = vi.fn((_id: string, body: unknown) => ({ ...room, ...(body as object) } as GroupRecord));
    const result = await call(baseDeps({ updateChannel }), {
      method: "PATCH",
      path: "/api/groups/g1",
      body: { avatarUrl: "/api/attachments/crew.png" },
    });
    expect(updateChannel).toHaveBeenCalledWith("g1", { avatarUrl: "/api/attachments/crew.png" });
    expect(result.sent?.status).toBe(200);
  });

  it("refuses the group's picture to someone who may not rename it on an organization server", async () => {
    const updateChannel = vi.fn((_id: string, body: unknown) => ({ ...room, ...(body as object) } as GroupRecord));
    const result = await call(baseDeps({
      updateChannel,
      groupOwnerRuleApplies: () => true,
      groupActor: () => ({ id: "pr_member", email: "a@example.test", orgAdmin: false }),
      store: storeStub({ group: (id) => (id === "g1" ? { ...room, createdBy: "pr_owner" } as GroupRecord : undefined) }),
    }), {
      method: "PATCH",
      path: "/api/groups/g1",
      body: { avatarUrl: null },
    });
    // no picture yet: a removal changes nothing and passes
    expect(result.sent?.status).toBe(200);
    const refused = await call(baseDeps({
      updateChannel,
      groupOwnerRuleApplies: () => true,
      groupActor: () => ({ id: "pr_member", email: "a@example.test", orgAdmin: false }),
      store: storeStub({ group: (id) => (id === "g1" ? { ...room, createdBy: "pr_owner" } as GroupRecord : undefined) }),
    }), {
      method: "PATCH",
      path: "/api/groups/g1",
      body: { avatarUrl: "/api/attachments/crew.png" },
    });
    expect(refused.sent).toMatchObject({ status: 403, body: { code: "not_group_owner" } });
    expect(updateChannel).toHaveBeenCalledTimes(1);
  });

  it("lets only the room's owner set its recorded lead (#5898)", async () => {
    const owned = { ...room, createdBy: "pr_owner" } as GroupRecord;
    const updateChannel = vi.fn((_id: string, body: unknown) => ({ ...owned, ...(body as object) } as GroupRecord));
    const org = (actor: string) => baseDeps({
      updateChannel,
      groupOwnerRuleApplies: () => true,
      groupActor: () => ({ id: actor, email: `${actor}@example.test`, orgAdmin: false }),
      store: storeStub({ group: (id) => (id === "g1" ? owned : undefined) }),
    });
    const lead = { method: "PATCH", path: "/api/groups/g1", body: { leadBotId: "b1" } };
    // A member listed in someone else's room: refused, alone or with the routing.
    expect((await call(org("pr_member"), lead)).sent?.status).toBe(403);
    expect((await call(org("pr_member"), { ...lead, body: { defaultResponder: { kind: "member", botId: "b1" }, leadBotId: "b1" } })).sent?.status).toBe(403);
    // A member session where the owner rule does not apply has no owner extra.
    expect((await call(baseDeps({ updateChannel }), lead)).sent?.status).toBe(403);
    expect(updateChannel).not.toHaveBeenCalled();
    // The owner sends it with the routing ("Make lead").
    const made = await call(org("pr_owner"), { ...lead, body: { defaultResponder: { kind: "member", botId: "b1" }, leadBotId: "b1" } });
    expect(made.sent?.status).toBe(200);
    expect(updateChannel).toHaveBeenCalledWith("g1", { defaultResponder: { kind: "member", botId: "b1" }, leadBotId: "b1" });
  });

  it("pins and clears a message on the displayed thread while another is active", async () => {
    const patchGroupTask = vi.fn(() => ({ threadId: "shown" }));
    const deps = baseDeps({ store: storeStub({
      groupTaskByThread: (_, id) => id === "shown" ? { threadId: id } : null,
      patchGroupTask,
    }) });
    const patch = (pinnedMessageId: unknown) => call(deps, {
      method: "PATCH", path: "/api/groups/g1/tasks/shown", body: { pinnedMessageId },
    });
    expect((await patch("m2")).sent?.status).toBe(200);
    expect(patchGroupTask).toHaveBeenCalledWith("g1", "shown", { pinnedMessageId: "m2" });
    expect((await patch(null)).sent?.status).toBe(200);
    expect(patchGroupTask).toHaveBeenLastCalledWith("g1", "shown", { pinnedMessageId: undefined });
    expect((await patch("other-thread-message")).sent?.status).toBe(400);
    expect((await patch(42)).sent?.status).toBe(400);
    expect(patchGroupTask).toHaveBeenCalledTimes(2);
  });

  // Refs #5722: a person closes a finished room thread and reopens it.
  it("closes a finished room thread with the person's name and reopens it, never while it runs", async () => {
    const patchGroupTask = vi.fn(() => ({ threadId: "t-g1", title: "General" }));
    const deps = (over: Partial<GroupsHttpDeps> = {}) => baseDeps({ store: storeStub({ patchGroupTask }), messageSender: () => ({ name: "Ann", id: "pr_member" }), ...over });
    const patch = (body: unknown, over: Partial<GroupsHttpDeps> = {}) => call(deps(over), { method: "PATCH", path: "/api/groups/g1/tasks/t-g1", body });
    expect((await patch({ closed: true })).sent?.status).toBe(200);
    expect(patchGroupTask).toHaveBeenLastCalledWith("g1", "t-g1", { closedBy: { botId: "", name: "Ann", at: expect.any(Number) } });
    expect((await patch({ closed: false })).sent?.status).toBe(200);
    expect(patchGroupTask).toHaveBeenLastCalledWith("g1", "t-g1", { closedBy: undefined });
    expect((await patch({ closed: "yes" })).sent?.status).toBe(400);
    expect((await patch({ closed: true }, { groupThreadIsWorking: () => true })).sent?.status).toBe(409);
    expect(patchGroupTask).toHaveBeenCalledTimes(2);
  });

  it("creates a task on the happy path", async () => {
    const createGroupTask = vi.fn(() => ({ threadId: "t-new", title: "Books" }));
    const result = await call(baseDeps({
      store: storeStub({ createGroupTask }),
    }), {
      method: "POST",
      path: "/api/groups/g1/tasks",
      body: { title: "Books" },
    });
    expect(createGroupTask).toHaveBeenCalled();
    expect(result.sent?.status).toBe(201);
    expect(result.sent?.body).toMatchObject({ task: { threadId: "t-new" } });
  });
});
