// Characterization of the B1 bots-core routes moved out of server/index.ts
// (#1388): list/create, defaults, profile, primary, soul, active-branch,
// projects/tasks. Auth gate already ran; fake deps cover PASS, refusals,
// and happy paths.
import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { BotRecord, TaskRecord } from "../store.ts";
import {
  createBotsCoreRoutes,
  type BotsCoreRouteDeps,
  type BotsCoreStore,
} from "./bots-core.ts";
import { PASS, type RouteContext } from "./table.ts";
import { watchCardsFor } from "./bots-watch-cards.ts";

const bot = {
  id: "b1",
  name: "Ada",
  threadId: "t1",
  modelSelection: { instanceId: "i1", model: "m" },
  ownerUserId: "pr_owner",
  soul: "Be helpful.",
  soulHash: "h1",
} as unknown as BotRecord;

const sessionOwner: RequestAuth = {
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
    principalId: "pr_owner",
  } as never,
};

const sessionOther: RequestAuth = {
  ...sessionOwner,
  session: { ...sessionOwner.session!, principalId: "pr_other" } as never,
};

function storeStub(over: Partial<BotsCoreStore> = {}): BotsCoreStore {
  return {
    bots: [bot],
    groups: [],
    sections: [],
    bot: (id) => (id === "b1" ? bot : null),
    createBot: () => bot,
    patchBot: () => bot,
    patchBotProfile: () => bot,
    deleteBot: () => undefined,
    setPrimaryBot: () => [bot],
    clearPrimaryBot: () => [bot],
    setSoul: () => bot,
    projectBotForTask: () => bot,
    tasks: () => [],
    taskByThread: () => ({ threadId: "t1", title: "Chat" } as never),
    messagesFor: () => [],
    messagesTail: () => ({ messages: [] }),
    patchMessage: () => ({ id: "m1" } as never),
    setActiveLeaf: () => "leaf-1",
    activeLeaf: () => null,
    patchTask: () => ({ threadId: "t1" } as never),
    createTask: () => ({ threadId: "t-new" } as never),
    switchTask: () => bot,
    refreshTaskPermissions: () => ({ threadId: "t1" } as never),
    switchTaskModel: () => ({ threadId: "t1" } as never),
    deleteTask: () => bot,
    retitleTask: () => ({ threadId: "t1", title: "New" } as never),
    reorderProjects: () => [],
    project: () => ({ id: "p1" }),
    createProject: () => ({ id: "p1" }),
    patchProject: () => ({ id: "p1" }),
    deleteProject: () => bot,
    isConfidentialThread: () => false,
    ...over,
  };
}

function baseDeps(over: Partial<BotsCoreRouteDeps> = {}): BotsCoreRouteDeps {
  return {
    store: storeStub(),
    cfg: {},
    identity: { kind: "solo" },
    desktopManaged: false,
    fixedWorkspaceSeam: false,
    threadDeletedMessage: "deleted",
    visibleFor: () => ({
      everything: true,
      bot: () => true,
      thread: () => true,
      group: () => true,
      sections: (all) => [...all],
    }),
    viewerId: () => "pr_owner",
    refreshGroupUsage: () => undefined,
    pageSize: () => 50,
    listedBotVisible: () => true,
    publicBotQueuedMessages: () => ({}),
    threadsWithActiveCoordination: () => new Set(),
    privateThreads: () => false,
    ensureViewerThread: () => undefined,
    wireBot: (b) => ({ id: b.id, name: b.name }),
    viewerBotActivity: () => ({}),
    listedTasks: (_sel, tasks) => [...tasks],
    threadsShownTo: (_b, tasks) => [...tasks],
    wireTask: (task) => task,
    messagePage: () => ({ messages: [] }),
    viewerForApproval: () => ({ id: "pr_owner" } as never),
    threadKeyedForViewer: (entries) => entries,
    orgVisibleSections: (all) => [...all],
    groupVisible: () => true,
    peopleDmProjection: (g) => ({ id: g.id }),
    groupReaderId: () => "pr_owner",
    knowsPersonThreads: () => false,
    publicGroupState: (g) => ({ id: g.id, name: g.name, threadId: g.threadId, memberIds: g.memberIds }),
    botComputerControlSnapshot: () => ({ held: false, helpReason: null }),
    newBotApprovalMode: () => "ask",
    memberDefaultSelection: async () => ({ instanceId: "i1", model: "m" }),
    defaultSelection: async () => ({ instanceId: "i1", model: "m" }),
    githubCredentialsFor: () => [],
    orgAvatarImageConfig: async () => null,
    requesterPrincipal: () => "pr_owner",
    takeTemporaryCreateToken: () => null,
    botCreationAllowed: () => true,
    personBotsReadOnly: () => false,
    botsReadOnlyRefusal: () => ({ error: "read_only" }),
    memberBotFieldRefusal: () => null,
    presetStore: { resolve: () => null },
    orgInstallStatuses: () => new Map(),
    requestedWorksOn: () => undefined,
    memberAutoRefused: () => false,
    creatingBotOwnerId: () => "pr_owner",
    storedAvatarExists: () => true,
    personalProfileOf: () => false,
    memberFolderRefusal: () => null,
    memberFolderPrincipal: () => null,
    checkedModelSelection: () => ({ ok: true, selection: { instanceId: "i1", model: "m" } }),
    hostedModels: null,
    ownerChosenVisibility: (_a, v) => v,
    routines: { create: () => ({ id: "r1" }), remove: () => undefined, update: () => undefined, isActiveThread: () => false },
    projectBotTranscript: (b) => b,
    publicBot: (b) => ({ id: b.id, name: b.name }),
    botEditsNeedOwner: () => false,
    memberOwnsBot: (auth, b) => (auth.kind === "session" ? auth.session.principalId : "") === b.ownerUserId,
    viewerBotLevel: () => "owner",
    lockedLookRefusal: () => null,
    ownerSettingsForbidden: () => null,
    recordPersonaSave: () => undefined,
    broadcast: () => undefined,
    actorPrincipalId: (auth) => (auth.kind === "session" ? auth.session.principalId ?? "" : ""),
    effectiveBotOwner: (b) => String(b.ownerUserId ?? ""),
    ownerOrAdminOf: (auth, b) => {
      if (auth.kind === "session" && auth.scopes.includes("admin")) return true;
      return (auth.kind === "session" ? auth.session.principalId : "") === b.ownerUserId;
    },
    computerOwner: () => false,
    previewSystemPrompt: () => ({ prompt: "hi" }),
    botOverview: async () => ({ overview: true }),
    requestedTaskBot: () => bot,
    requirePinnedClientThread: () => undefined,
    threadBusy: () => false,
    phoneSecretSubmissions: { hasThread: () => false, hasBot: () => false },
    callerCan: () => false,
    terminalPrincipalId: () => undefined,
    remoteSessions: { list: () => [], listDir: async () => ({ entries: [] }) } as never,
    callerBotsReadOnly: () => false,
    orgFullAccessRefusalFor: () => null,
    localPrincipalId: () => "pr_owner",
    personComputers: () => [],
    sharedWorkspaceFullAccessEnabled: () => false,
    approvalModeStepUpGate: () => null,
    ruleManager: () => null,
    supportsApprovalMode: () => true,
    confidentialThreadsByDefault: () => false,
    scopedThreadViewer: () => undefined,
    conversationThreadFor: () => "t1",
    selectViewerThread: () => undefined,
    noteStreamSend: () => undefined,
    refreshStreamDigests: () => undefined,
    actorKey: () => "actor",
    threadStarters: { set: () => undefined },
    makeThreadConfidential: () => undefined,
    privateFolderThread: () => true,
    liveCoordination: () => false,
    computerSelectionMoves: { delete: () => undefined },
    checkedTaskModelSwitch: () => ({ ok: true }),
    auditApprovalModeChange: () => undefined,
    runningTurnLevels: () => ({}),
    applyStricterApprovalLive: async () => undefined,
    stricterApprovalStopError: () => "stop failed",
    primaryAskedReplay: () => false,
    memberOwnedInOrg: () => false,
    stagedSkillCleanupsForThread: () => [],
    coordinator: { cancelDirect: () => undefined },
    cancelTeamSetupResumesForThread: () => undefined,
    confidentialThreadAttachments: () => [],
    stagedFilesOfThread: () => [],
    removeStagedFiles: () => {},
    threadEngineKeys: () => [],
    wipeConfidentialThread: () => undefined,
    clearTurnDigestState: () => undefined,
    revokeInternalCapabilitiesForThread: () => undefined,
    handoffs: { forget: () => undefined },
    routableSteers: { forgetThread: () => undefined },
    directTurnGenerationByThread: { get: () => undefined },
    settleDirectFollowup: () => undefined,
    rejectDeletedThreadSkillStages: () => undefined,
    threadTitleGate: () => ({ ok: false, refusal: "no title" }),
    titleRegenerations: new Set(),
    generateThreadTitle: async () => "Titled",
    ...over,
  };
}

function context(path: string, method = "GET", auth: RequestAuth = sessionOwner, body: unknown = {}, query = "") {
  const json = vi.fn();
  const readBody = vi.fn(async () => body);
  return {
    json,
    ctx: {
      req: { headers: {} },
      res: { setHeader: () => undefined, headersSent: false, writableEnded: false },
      url: new URL(`http://x${path}${query}`),
      path,
      method,
      auth,
      json,
      readBody,
    } as unknown as RouteContext,
  };
}

describe("bots-core foreign paths", () => {
  it("passes /api/routines, bot messages, and bot skills", async () => {
    const handler = createBotsCoreRoutes(baseDeps());
    expect(await handler(context("/api/routines").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/x/messages").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/x/skills").ctx)).toBe(PASS);
  });

  it("passes when the method is wrong for an owned path", async () => {
    const handler = createBotsCoreRoutes(baseDeps());
    expect(await handler(context("/api/bots", "DELETE").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/b1/primary", "GET").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/b1/active-branch", "GET").ctx)).toBe(PASS);
  });
});

describe("bots-core auth refusals", () => {
  it("refuses a project folder when the owner lacks the working-folder right", async () => {
    // Current profiles tie bot ownership access and this right together. Split them here.
    const callerCan = vi.fn(() => false);
    const patchProject = vi.fn(() => ({ id: "p1" }));
    const handler = createBotsCoreRoutes(baseDeps({
      identity: { kind: "perspicax" },
      callerCan,
      store: storeStub({ patchProject }),
    }));
    const { ctx, json } = context("/api/bots/b1/projects/p1", "PATCH", sessionOwner, {
      project: { place: { where: "cloud", folder: "/work" } },
    });
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 403, expect.objectContaining({
      error: "forbidden",
      permission: "folders.botWorkingFolder",
    }));
    expect(callerCan).toHaveBeenCalledWith(sessionOwner, "folders.botWorkingFolder");
    expect(patchProject).not.toHaveBeenCalled();
  });

  it("refuses primary when the caller is not the owner", async () => {
    const handler = createBotsCoreRoutes(baseDeps({
      identity: { kind: "perspicax" },
      actorPrincipalId: () => "pr_other",
      effectiveBotOwner: () => "pr_owner",
    }));
    const { ctx, json } = context("/api/bots/b1/primary", "POST", sessionOther);
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 403, expect.objectContaining({ code: "not_bot_owner" }));
  });

  it("refuses soul GET when the caller is not owner or admin", async () => {
    const handler = createBotsCoreRoutes(baseDeps({
      ownerOrAdminOf: () => false,
    }));
    const { ctx, json } = context("/api/bots/b1/soul", "GET", sessionOther);
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 403, expect.objectContaining({ code: "bot_instructions_owner_only" }));
  });

  it("refuses profile PATCH when botEditsNeedOwner and caller lacks edit", async () => {
    const handler = createBotsCoreRoutes(baseDeps({
      botEditsNeedOwner: () => true,
      memberOwnsBot: () => false,
      viewerBotLevel: () => null,
    }));
    const { ctx, json } = context("/api/bots/b1/profile", "PATCH", sessionOther, { name: "Renamed" });
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 403, expect.objectContaining({ code: "bot_profile_owner_only" }));
  });
});

describe("bots-core happy paths", () => {
  it("starts a fresh conversation on Auto without inheriting a fixed effort", async () => {
    const saved = { ...bot.modelSelection, effort: "high" as const };
    const automatic = { ...bot.modelSelection, auto: true as const, autoOptimize: "balance" as const };
    const store = storeStub({
      bot: () => ({ ...bot, modelSelection: saved }),
      createTask: (...args) => ({ threadId: "t-new", modelSelection: args[7] } as TaskRecord),
      taskByThread: () => undefined,
    });
    const handler = createBotsCoreRoutes(baseDeps({ store }));
    const { ctx, json } = context("/api/bots/b1/tasks", "POST");
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 201, expect.objectContaining({
      task: expect.objectContaining({ modelSelection: automatic }),
    }));
    expect(saved).toEqual({ ...bot.modelSelection, effort: "high" });
  });

  it("keeps a manual model and effort when reusing an empty topic", async () => {
    const manual = { instanceId: "i2", model: "chosen", effort: "low" as const };
    const createTask = vi.fn(storeStub().createTask);
    const store = storeStub({ createTask, projectBotForTask: () => ({ ...bot, modelSelection: manual }) });
    const handler = createBotsCoreRoutes(baseDeps({ store, publicBot: (b) => ({ ...b }) }));
    const { ctx, json } = context("/api/bots/b1/tasks", "POST", sessionOwner, { stream: true });
    await handler(ctx);
    expect(createTask).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(ctx.res, 200, expect.objectContaining({
      bot: expect.objectContaining({ modelSelection: manual }),
    }));
  });

  it("lists bots on GET /api/bots", async () => {
    const handler = createBotsCoreRoutes(baseDeps());
    const { ctx, json } = context("/api/bots", "GET");
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({
      bots: expect.any(Array),
    }));
  });

  it("carries the account's watch cards on GET /api/bots, only the listed bots' (#6827)", async () => {
    const mine = { id: "wait-w1", botId: "b1", threadId: "t1", label: "the build" };
    const otherPerson = { id: "wait-w2", botId: "b2", threadId: "t2", label: "their build" };
    const ended = { id: "wait-w3", botId: "b1", threadId: "t1", label: "gone", ending: { status: "fired", text: "done" } };
    const cards = watchCardsFor(new Set(["b1", "b2"]), [mine, otherPerson, ended]);
    expect(cards).toHaveLength(2);
    const handler = createBotsCoreRoutes(baseDeps({
      store: storeStub({ bots: [bot] }),
      visibleFor: () => ({ everything: false, bot: (id) => id === "b1", thread: () => true, group: () => true, sections: (all) => [...all] }),
      watchCards: () => cards,
    }));
    const { ctx, json } = context("/api/bots", "GET");
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({
      watchCards: [expect.objectContaining({ id: "wait-wait-w1", botId: "b1", template: "hero", title: "the build",
        action: { kind: "button", label: "Talk", intent: "openChat" } })],
    }));
    // A snapshot without the dependency carries the empty list, never a crash.
    const plain = createBotsCoreRoutes(baseDeps());
    const bare = context("/api/bots", "GET");
    await plain(bare.ctx);
    expect(bare.json).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({ watchCards: [] }));
  });

  it("answers GET /api/bot-defaults", async () => {
    const handler = createBotsCoreRoutes(baseDeps());
    const { ctx, json } = context("/api/bot-defaults", "GET");
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({
      defaults: expect.any(Object),
      suggestedName: expect.any(String),
    }));
  });

  it("suggestedName ignores another person's bot names (#2045)", async () => {
    // Peer took the first curated name ("Scout"). With owner scoping it stays
    // free for the viewer; Math.random pinned so the pick is deterministic.
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const peerScout = { ...bot, id: "b-peer", name: "Scout", ownerUserId: "pr_other" } as unknown as BotRecord;
    const handler = createBotsCoreRoutes(baseDeps({
      store: storeStub({ bots: [bot, peerScout] }),
      viewerId: () => "pr_owner",
      effectiveBotOwner: (b) => String(b.ownerUserId ?? ""),
      requesterPrincipal: () => "pr_owner",
    }));
    const { ctx, json } = context("/api/bot-defaults", "GET", sessionOwner);
    await handler(ctx);
    random.mockRestore();
    expect(json).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({
      suggestedName: "Scout",
    }));
  });

  it("sets primary on POST", async () => {
    const setPrimaryBot = vi.fn(() => [bot]);
    const handler = createBotsCoreRoutes(baseDeps({
      store: storeStub({ setPrimaryBot }),
      actorPrincipalId: () => "pr_owner",
      effectiveBotOwner: () => "pr_owner",
    }));
    const { ctx, json } = context("/api/bots/b1/primary", "POST", sessionOwner);
    await handler(ctx);
    expect(setPrimaryBot).toHaveBeenCalledWith("b1");
    expect(json).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({
      changed: ["b1"],
    }));
  });

  it("switches active-branch", async () => {
    const setActiveLeaf = vi.fn(() => "leaf-9");
    const patchTask = vi.fn(() => ({ threadId: "t1" } as never));
    const handler = createBotsCoreRoutes(baseDeps({
      store: storeStub({ setActiveLeaf, patchTask }),
      requestedTaskBot: () => bot,
    }));
    const { ctx, json } = context("/api/bots/b1/active-branch", "POST", sessionOwner, { threadId: "t1", messageId: "m9" });
    await handler(ctx);
    expect(setActiveLeaf).toHaveBeenCalledWith("t1", "m9");
    expect(json).toHaveBeenCalledWith(expect.anything(), 200, { activeLeafId: "leaf-9" });
  });
});

describe("a new bot's chosen MCP list (server/mcp/mcp-server-cap.ts)", () => {
  it("refuses more than 20 names, shared or own, before the bot is created", async () => {
    const createBot = vi.fn(() => bot);
    const deleteBot = vi.fn();
    const handler = createBotsCoreRoutes(baseDeps({ store: storeStub({ createBot, deleteBot }) }));
    const chosen = [...Array(21)].map((_, i) => `shared${i}`);
    const { ctx, json } = context("/api/bots", "POST", sessionOwner, { name: "Iris", settings: { mcpServers: chosen } });
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 400, { error: "Invalid MCP server selection" });
    expect(createBot, "nothing is created for a refused list").not.toHaveBeenCalled();
    expect(deleteBot).not.toHaveBeenCalled();
  });
});
