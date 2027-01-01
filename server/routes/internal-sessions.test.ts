// Characterization of the I4 internal session/file routes moved out of
// server/index.ts (#1388): agents, threads, close, attach-file, vm-exec,
// rooms, session-search, session-read, skills, skills/stage.
import type { ServerResponse } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { InternalRouteContext } from "./internal-route.ts";
import { createInternalSessionsRoutes, type InternalSessionsDeps } from "./internal-sessions.ts";
import { PASS } from "./table.ts";
import { appendMemoryLog, updateMemory } from "../workspace/workspace.ts";

// #2702: session_read reads real rows; here, one message per thread
vi.mock("../messages/message-db.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../messages/message-db.ts")>()),
  readMessageText: (threadId: string, messageId: string) => messageId === "m-app" ? { threadId, messageId, text: "send the report", at: 1, role: "user", from: "Osprey Desk" } : (messageId === "m1" ? { threadId, messageId, text: `report in ${threadId}`, at: 1, role: "bot" } : null),
  readLatestMessageText: (threadId: string) => ({ threadId, messageId: "m-last", text: `latest in ${threadId}`, at: 2, role: "bot" }),
  recallMessages: (_q: string, threadIds: readonly string[]) => threadIds.filter((id) => id !== "t-1").map((threadId) => ({ threadId, messageId: "m1", at: 1, role: "bot", kind: "text", snippet: `[harbour] in ${threadId}` })),
}));

const BOT = {
  id: "bot-1",
  name: "Ledger",
  color: "#111",
  section: "Finance",
  title: "Books",
  description: "Keeps the books",
  modelSelection: { model: "m1" },
  activity: undefined as undefined,
  busy: false,
  threadId: "t-main",
  tasks: [{ threadId: "t-1" }],
  memoryEnabled: true,
};

function baseDeps(over: Partial<InternalSessionsDeps> = {}): InternalSessionsDeps {
  return {
    bot: (id) => (id === BOT.id ? { ...BOT } : undefined),
    bots: () => [{ ...BOT }],
    tasks: (botId) => (botId === BOT.id
      ? [{ threadId: "t-1", title: "Task one", createdAt: 1, openedBy: { botId: BOT.id, at: 1 } }]
      : []),
    taskByThread: (botId, threadId) =>
      botId === BOT.id && threadId === "t-1"
        ? { threadId: "t-1", title: "Task one", createdAt: 1, openedBy: { botId: BOT.id, at: 1 } }
        : undefined,
    groups: () => [],
    groupByThread: () => undefined,
    isConfidentialThread: () => false,
    ownsThread: (botId, threadId) => (botId === BOT.id && (threadId === "t-1" || threadId === "t-main") ? { group: undefined } : null),
    threadBusy: () => false,
    awaitingAnswer: () => false,
    activeDirect: () => false,
    appendMessage: () => ({ id: "msg-1" }),
    patchAttachment: () => true,
    attachmentWords: (_threadId, state) => state.name,
    patchTask: () => undefined,
    setTaskClosedBy: () => undefined,
    roomPostEligibility: () => ({ ok: true as const }),
    attachmentVm: async () => undefined,
    personDirectTurn: () => false,
    messageFileRoots: () => ["/tmp/bot-files"],
    closedProjectsForThread: () => [],
    dataDir: () => "/tmp/data",
    isActive: () => true,
    requireActive: () => undefined,
    computerHeld: () => false,
    commandVariables: () => ({}),
    touchVmIdle: () => undefined,
    containerRuntime: async () => "docker",
    containerExec: async () => ({ stdout: "ok", exitCode: 0 }),
    roomFeedsBot: () => true,
    privateRecallFilter: () => null,
    noteCarriedThreads: () => undefined,
    turnSpeaker: () => undefined,
    localPrincipalId: () => "pr_local",
    isPerspicax: () => false,
    runningTurnInstance: () => ({ driverKind: "claudeAgent" }),
    scopedSkillInventory: () => ({ rows: [], incomplete: false }),
    stagedSkillListing: (staged) => ({ id: staged.id, name: staged.name, action: staged.action }),
    skillAuthoringEnabled: () => true,
    vaultPrincipal: () => "pr_local",
    personalFeatureOn: () => true,
    appliesDirectly: () => "self",
    skillProposalPersistence: () => ({ ok: true as const }),
    recordSkillLearned: () => undefined,
    keptCardRule: () => undefined,
    appendSkillRequestCard: () => ({ requestId: "req-1", summary: "Enable skill" }),
    applyOwnStagedSkill: () => ({
      result: {
        name: "demo",
        description: "",
        enabled: true,
        editable: false,
        source: "learned",
        sha256: "0".repeat(64),
        importedAt: new Date(0).toISOString(),
        warnings: [],
        skippedFiles: [],
      },
    }),
    appendDecision: () => undefined,
    ...over,
  };
}

function call(
  route: ReturnType<typeof createInternalSessionsRoutes>,
  opts: {
    path: string;
    method: string;
    body?: Record<string, unknown>;
    query?: string;
    capability?: InternalRouteContext["capability"];
  },
) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const url = new URL(`http://x${opts.path}${opts.query ? `?${opts.query}` : ""}`);
  return (async () => {
    const out = await route({
      res: {} as ServerResponse,
      path: opts.path,
      method: opts.method,
      url,
      json: ((_res: ServerResponse, status: number, body: unknown) => {
        sent.push({ status, body });
      }) as InternalRouteContext["json"],
      capability: opts.capability ?? { botId: BOT.id, threadId: "t-1", generation: "g1" },
      readBody: async () => opts.body ?? {},
    });
    return { out, sent };
  })();
}

describe("createInternalSessionsRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createInternalSessionsRoutes(baseDeps());
    expect((await call(route, { path: "/api/internal/routines", method: "GET" })).out).toBe(PASS);
    expect((await call(route, { path: "/api/internal/ask-bot", method: "POST" })).out).toBe(PASS);
    expect((await call(route, { path: "/api/internal/memory", method: "POST" })).out).toBe(PASS);
    expect((await call(route, { path: "/api/bots", method: "GET" })).out).toBe(PASS);
  });

  it("GET /agents lists reachable peers (happy)", async () => {
    const route = createInternalSessionsRoutes(baseDeps());
    const { sent, out } = await call(route, { path: "/api/internal/agents", method: "GET" });
    expect(out).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.status).toBe(200);
    const body = sent[0]!.body as { bots: Array<{ id: string; name: string }> };
    expect(body.bots.some((b) => b.id === BOT.id)).toBe(false); // peers only, not self
  });

  it("GET /threads refuses a foreign source conversation (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({
      ownsThread: () => null,
    }));
    const { sent, out } = await call(route, { path: "/api/internal/threads", method: "GET" });
    expect(out).toBeUndefined();
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });

  it("GET /threads lists the caller's threads (happy)", async () => {
    const route = createInternalSessionsRoutes(baseDeps());
    const { sent, out } = await call(route, { path: "/api/internal/threads", method: "GET" });
    expect(out).toBeUndefined();
    expect(sent[0]!.status).toBe(200);
    const body = sent[0]!.body as { threads: Array<{ threadId: string; own: boolean }> };
    expect(body.threads.some((t) => t.threadId === "t-1" && t.own)).toBe(true);
  });

  // #5366: Full access lists person-facing threads on reachable peers, with ids.
  it("GET /threads lists peer person-facing threads when the caller is Full access", async () => {
    const peer = {
      id: "peer-1", name: "Client", color: "#222", section: "Clients", title: "", description: "",
      modelSelection: { model: "m1" }, activity: undefined as undefined, busy: false, threadId: "t-peer-main",
      tasks: [{ threadId: "t-peer-ticket" }], memoryEnabled: true, approvalMode: "ask",
    };
    const full = { ...BOT, approvalMode: "full", peers: [peer.id] };
    const route = createInternalSessionsRoutes(baseDeps({
      bot: (id) => (id === full.id ? full : id === peer.id ? peer : undefined) as never,
      bots: () => [full, peer] as never,
      tasks: (botId) => botId === full.id
        ? [{ threadId: "t-1", title: "Own", createdAt: 1, openedBy: { botId: full.id, at: 1 } }]
        : botId === peer.id
          ? [
              { threadId: "t-peer-ticket", title: "#1 - Ticket", createdAt: 2, openedBy: { botId: peer.id, at: 2 } },
              { threadId: "t-hidden", title: "AI", createdAt: 3, hidden: true },
              { threadId: "t-run", title: "Run", createdAt: 4, routineRunId: "r1" },
            ]
          : [],
      ownsThread: (botId, threadId) => (botId === full.id && (threadId === "t-1" || threadId === "t-main") ? { group: undefined } : null),
    }));
    const { sent } = await call(route, { path: "/api/internal/threads", method: "GET" });
    expect(sent[0]!.status).toBe(200);
    const body = sent[0]!.body as { threads: Array<{ threadId: string; title: string; own: boolean }> };
    expect(body.threads.map((t) => t.threadId).sort()).toEqual(["t-1", "t-peer-ticket"]);
    expect(body.threads.every((t) => Boolean(t.threadId))).toBe(true);
  });

  it("POST /threads/:id/close refuses a foreign source (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({ ownsThread: () => null }));
    const { sent } = await call(route, { path: "/api/internal/threads/t-other/close", method: "POST" });
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });

  it("POST /attach-file refuses a foreign source (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({ ownsThread: () => null }));
    const { sent } = await call(route, {
      path: "/api/internal/attach-file",
      method: "POST",
      body: { path: "/home/cua/workspace/a.txt" },
    });
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });

  it("POST /attach-file leaves a project's folder out where the conversation's verdict shuts it (M-20261216-012)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "attach-project-"));
    try {
      mkdirSync(join(dir, "projects", "p1", "files"), { recursive: true });
      writeFileSync(join(dir, "projects", "p1", "files", "brief.md"), "brief");
      const closedProjectsForThread = vi.fn(() => [dir]);
      const route = createInternalSessionsRoutes(baseDeps({ messageFileRoots: () => [dir], closedProjectsForThread, isPerspicax: () => true, turnSpeaker: () => "pr_bob" }));
      for (const path of ["projects/p1/files/brief.md", "Projects/p1/files/brief.md", join(dir, "projects", "p1", "files", "brief.md")]) {
        const { sent } = await call(route, { path: "/api/internal/attach-file", method: "POST", body: { path } });
        expect(sent[0]?.status, path).toBe(404);
      }
      // the verdict is this conversation's, with the person of its turn
      expect(closedProjectsForThread).toHaveBeenCalledWith(BOT.id, "t-1", ["pr_bob"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("POST /vm-exec refuses a foreign source (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({ ownsThread: () => null }));
    const { sent } = await call(route, {
      path: "/api/internal/vm-exec",
      method: "POST",
      body: { command: "true" },
    });
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });

  it("POST /vm-exec surfaces an expired capability as 401", async () => {
    const route = createInternalSessionsRoutes(baseDeps({
      attachmentVm: async () => ({ workspaceDir: "/tmp/vm" }),
      requireActive: () => {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      },
    }));
    const { sent, out } = await call(route, {
      path: "/api/internal/vm-exec",
      method: "POST",
      body: { command: "true" },
    });
    expect(out).toBeUndefined();
    expect(sent).toEqual([{ status: 401, body: { error: "the internal turn capability has expired" } }]);
  });

  it("POST /vm-exec runs a command when a Local VM is claimed (happy)", async () => {
    const exec = vi.fn(async () => ({ stdout: "hi", exitCode: 0 }));
    const commandVariables = vi.fn(() => ({}));
    const route = createInternalSessionsRoutes(baseDeps({
      attachmentVm: async () => ({ workspaceDir: "/tmp/vm" }),
      containerExec: exec,
      commandVariables,
    }));
    const { sent } = await call(route, {
      path: "/api/internal/vm-exec",
      method: "POST",
      body: { command: "printf hi" },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g7" },
    });
    expect(sent).toEqual([{ status: 200, body: { stdout: "hi", exitCode: 0 } }]);
    expect(exec).toHaveBeenCalledOnce();
    // the command variables are asked for the calling turn, by its own identifier
    expect(commandVariables.mock.calls).toEqual([[BOT.id, "t-1", "g7"]]);
  });

  it("GET /rooms refuses a foreign source (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({ ownsThread: () => null }));
    const { sent } = await call(route, { path: "/api/internal/rooms", method: "GET" });
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });

  it("GET /rooms lists postable rooms (happy)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({
      groups: () => [{
        id: "g1",
        name: "Ops",
        memberIds: [BOT.id],
        threadId: "t-room",
      }],
    }));
    const { sent } = await call(route, { path: "/api/internal/rooms", method: "GET" });
    expect(sent[0]!.status).toBe(200);
    expect(sent[0]!.body).toEqual({
      rooms: [{ id: "g1", name: "Ops", members: ["Ledger"] }],
      unpostable: [],
    });
  });

  it("GET /session-search leaves the daily log and the person's own lines out of work others will read", async () => {
    appendMemoryLog(BOT.id, "Filed the quarterly ledger");
    updateMemory(BOT.id, { action: "append", text: "The ledger opens in spring" }, { readers: { kind: "person" } });
    const hits = async (over: Partial<InternalSessionsDeps>) => {
      const { sent } = await call(createInternalSessionsRoutes(baseDeps(over)), { path: "/api/internal/session-search", method: "GET", query: `fromBotId=${BOT.id}&q=ledger&scope=memory` });
      return (sent[0]!.body as { memoryHits: Array<{ file: string }> }).memoryHits.map((hit) => hit.file.replace(/\/[\d-]+\.md$/, "")).sort();
    };
    expect(await hits({})).toEqual(["MEMORY.md", "memory/log"]);
    expect(await hits({ turnAudience: { notes: () => undefined, dailyLog: () => true } })).toEqual(["MEMORY.md", "memory/log"]);
    expect(await hits({ turnAudience: { notes: () => ({ kind: "room", id: "r1" }), dailyLog: () => false } })).toEqual([]);
  });

  it("names no conversation the readers of this one cannot open, and keeps the row", async () => {
    const carried: string[][] = [];
    const over = (titles: ((id: string) => boolean) | null): Partial<InternalSessionsDeps> => ({
      turnAudience: { notes: () => undefined, dailyLog: () => true, titles: () => titles }, noteCarriedThreads: (_bot, _thread, ids) => { carried.push([...ids]); } });
    const list = async (from: Partial<InternalSessionsDeps>) => (await call(createInternalSessionsRoutes(baseDeps(from)), { path: "/api/internal/threads", method: "GET", capability: { botId: BOT.id, threadId: "t-main", generation: "g1" } })).sent[0]!.body as { threads: any[] };
    const all = await list({});
    expect(await list(over(null))).toEqual(all);
    expect(carried).toEqual([["t-1"]]);
    const hidden = await list(over(() => false));
    expect(hidden).toEqual({ threads: [{ ...all.threads[0], title: "Title not shown here" }] });
    expect(carried.at(-1)).toEqual([]);
    const { sent } = await call(createInternalSessionsRoutes(baseDeps(over(() => false))), { path: "/api/internal/threads/t-1/close", method: "POST", capability: { botId: BOT.id, threadId: "t-main", generation: "g1" } });
    expect(sent[0]).toMatchObject({ status: 200, body: { closed: true, title: "Title not shown here" } });
  });

  it("reads back none of the bot's own words its readers of now may not see", async () => {
    const withheldUntil = (until?: number) => baseDeps({ turnAudience: { notes: () => undefined, dailyLog: () => true, withheldUntil: () => until }, ownsThread: () => ({}) });
    const main = { botId: BOT.id, threadId: "t-main", generation: "g1" };
    const read = async (until: number | undefined, query: string) => (await call(createInternalSessionsRoutes(withheldUntil(until)), { path: "/api/internal/session-read", method: "GET", query: `fromBotId=${BOT.id}&${query}`, capability: main })).sent[0]!.status;
    expect(await read(undefined, "threadId=t-main&messageId=m1")).toBe(200);
    expect(await read(1, "threadId=t-main&messageId=m1")).toBe(404);
    expect(await read(1, "threadId=t-main&messageId=m-app")).toBe(200);
    expect(await read(1, "threadId=t-main")).toBe(200);
    const hits = async (until?: number) => ((await call(createInternalSessionsRoutes(withheldUntil(until)), { path: "/api/internal/session-search", method: "GET", query: `fromBotId=${BOT.id}&q=harbour&scope=conversations`, capability: main })).sent[0]!.body as { hits: any[] }).hits.length;
    expect(await hits()).toBe(1);
    expect(await hits(1)).toBe(0);
  });

  it("GET /session-search refuses an unknown sender (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps());
    const { sent } = await call(route, {
      path: "/api/internal/session-search",
      method: "GET",
      query: "fromBotId=nope&q=hello",
    });
    expect(sent).toEqual([{ status: 403, body: { error: "unknown sender" } }]);
  });

  it("GET /session-search refuses a foreign source (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({ ownsThread: () => null }));
    const { sent } = await call(route, {
      path: "/api/internal/session-search",
      method: "GET",
      query: `fromBotId=${BOT.id}&q=hello`,
    });
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });

  it("#9826: session_read gives an application's line back as the application's words", async () => {
    const read = await call(createInternalSessionsRoutes(baseDeps()), { path: "/api/internal/session-read", method: "GET", query: `fromBotId=${BOT.id}&threadId=t-main&messageId=m-app` });
    expect(read.sent[0]).toMatchObject({ status: 200, body: { from: "Osprey Desk", text: expect.stringContaining('The application "Osprey Desk" sent this') } });
  });

  it("#4407: session_search and session_read note the threads they bring into this conversation", async () => {
    const noteCarriedThreads = vi.fn();
    const route = createInternalSessionsRoutes(baseDeps({ noteCarriedThreads }));
    const search = await call(route, { path: "/api/internal/session-search", method: "GET", query: `fromBotId=${BOT.id}&q=harbour&scope=conversations` });
    expect(search.sent[0]).toMatchObject({ status: 200, body: { hits: [{ threadId: "t-main" }] } });
    expect(noteCarriedThreads).toHaveBeenLastCalledWith(BOT.id, "t-1", ["t-main"]);
    const read = await call(route, { path: "/api/internal/session-read", method: "GET", query: `fromBotId=${BOT.id}&threadId=t-main&messageId=m1` });
    expect(read.sent[0]).toMatchObject({ status: 200, body: { text: "report in t-main" } });
    expect(noteCarriedThreads).toHaveBeenLastCalledWith(BOT.id, "t-1", ["t-main"]);
    expect(noteCarriedThreads).toHaveBeenCalledTimes(2);
    // nothing found, nothing carried
    await call(route, { path: "/api/internal/session-read", method: "GET", query: `fromBotId=${BOT.id}&threadId=t-other&messageId=m1` });
    expect(noteCarriedThreads).toHaveBeenCalledTimes(2);
  });

  it("GET /session-read refuses an unknown sender (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps());
    const { sent } = await call(route, {
      path: "/api/internal/session-read",
      method: "GET",
      query: "fromBotId=nope&threadId=t-1&messageId=m1",
    });
    expect(sent).toEqual([{ status: 403, body: { error: "unknown sender" } }]);
  });

  it("#2702: GET /session-read reads a room hit the search returned, and still hides a room the bot is not in", async () => {
    const room = { id: "g1", name: "Ops", memberIds: [BOT.id], threadId: "t-room", tasks: [{ threadId: "t-room-task", title: "Studio-Server pool guard" }] };
    const route = createInternalSessionsRoutes(baseDeps({ groups: () => [room, { id: "g2", name: "Other", memberIds: ["bot-2"], threadId: "t-other" }] }));
    const roomRead = await call(route, { path: "/api/internal/session-read", method: "GET", query: `fromBotId=${BOT.id}&threadId=t-room-task&messageId=m1` });
    expect(roomRead.sent[0]).toMatchObject({ status: 200, body: { text: "report in t-room-task", task: "Studio-Server pool guard", crossed: false } });
    const latest = await call(route, { path: "/api/internal/session-read", method: "GET", query: `fromBotId=${BOT.id}&threadId=t-room` });
    expect(latest.sent[0]).toMatchObject({ status: 200, body: { text: "latest in t-room" } });
    const own = await call(route, { path: "/api/internal/session-read", method: "GET", query: `fromBotId=${BOT.id}&threadId=t-1&messageId=m1` });
    expect(own.sent[0]).toMatchObject({ status: 200, body: { task: "Task one" } });
    const other = await call(route, { path: "/api/internal/session-read", method: "GET", query: `fromBotId=${BOT.id}&threadId=t-other&messageId=m1` });
    expect(other.sent).toEqual([{ status: 404, body: { error: "no such message in your conversations" } }]);
    const narrow = createInternalSessionsRoutes(baseDeps({ groups: () => [room], roomFeedsBot: () => false }));
    const hidden = await call(narrow, { path: "/api/internal/session-read", method: "GET", query: `fromBotId=${BOT.id}&threadId=t-room&messageId=m1` });
    expect(hidden.sent[0]!.status).toBe(404);
  });

  it("GET /skills refuses a foreign source (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({ ownsThread: () => null }));
    const { sent } = await call(route, { path: "/api/internal/skills", method: "GET" });
    expect(sent).toEqual([{ status: 403, body: { error: "source conversation does not belong to sender" } }]);
  });

  it("GET /skills returns the discovery page (happy)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({
      scopedSkillInventory: () => ({
        rows: [{
          id: "bot:file-expense",
          name: "file-expense",
          kind: "skill" as const,
          scope: "bot" as const,
          source: "bot",
          enabled: true,
          description: "Files an expense",
        }],
        incomplete: false,
      }),
    }));
    const { sent } = await call(route, { path: "/api/internal/skills", method: "GET", query: "query=&offset=0" });
    expect(sent[0]!.status).toBe(200);
    const body = sent[0]!.body as { skills?: unknown; incomplete: boolean; staged: unknown[] };
    expect(body.incomplete).toBe(false);
    expect(Array.isArray(body.staged)).toBe(true);
  });

  it("POST /skills/stage refuses when skill authoring is off (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps({
      personalFeatureOn: () => false,
    }));
    const { sent } = await call(route, {
      path: "/api/internal/skills/stage",
      method: "POST",
      body: { action: "create", skill_md: "---\nname: x\n---\n", source: "conversation" },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", skillAuthoring: true },
    });
    expect(sent).toEqual([{ status: 403, body: { error: "skill authoring is not enabled in Settings" } }]);
  });

  it("POST /skills/stage refuses when the turn has no skillAuthoring grant (403)", async () => {
    const route = createInternalSessionsRoutes(baseDeps());
    const { sent } = await call(route, {
      path: "/api/internal/skills/stage",
      method: "POST",
      body: { action: "create", skill_md: "---\nname: x\n---\n", source: "conversation" },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", skillAuthoring: false },
    });
    expect(sent).toEqual([{ status: 403, body: { error: "skill authoring is not enabled for this turn" } }]);
  });
});

it.each([
  ["self", true, 403], ["primary", false, 403], ["primary", true, 400], ["peers", false, 400],
] as const)("checks %s skill editors before staging a peer update (primary=%s)", async (skillEditors, chiefOfStaff, status) => {
  const target = { ...BOT, id: "peer", threadId: "other", skillEditors };
  const route = createInternalSessionsRoutes(baseDeps({
    bot: id => id === BOT.id ? { ...BOT, chiefOfStaff } : target,
  }));
  const { sent } = await call(route, {
    path: "/api/internal/skills/stage", method: "POST", body: { action: "update", target_bot_id: target.id },
    capability: { botId: BOT.id, threadId: "t-1", generation: "g1", skillAuthoring: true },
  });
  // Allowed requests reach the missing-body check. Refused ones never stage anything.
  expect(sent[0]?.status).toBe(status);
});

it("refuses a list of skills aimed at a peer, even from an allowed editor", async () => {
  const skills = await import("../skills/skills.ts");
  const stage = vi.spyOn(skills, "stageSkillWrite");
  try {
    const target = { ...BOT, id: "peer", threadId: "other", skillEditors: "peers" as const };
    const route = createInternalSessionsRoutes(baseDeps({ bot: id => id === BOT.id ? BOT : target }));
    const { sent } = await call(route, {
      path: "/api/internal/skills/stage", method: "POST",
      body: { action: "update", target_bot_id: target.id, items: [{ action: "create", skill_md: "---\nname: x\n---\n", source: "conversation" }] },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", skillAuthoring: true },
    });
    expect(sent).toEqual([{ status: 403, body: { error: "This bot cannot edit the requested skill" } }]);
    expect(stage).not.toHaveBeenCalled();
  } finally {
    stage.mockRestore();
  }
});

it("stages an authorized update on the target and leaves its receipt in that bot's chat", async () => {
  const skills = await import("../skills/skills.ts");
  const stage = vi.spyOn(skills, "stageSkillWrite").mockReturnValue({
    name: "order-audit", action: "update", sha256: "a".repeat(64), id: "update", warnings: [],
  } as never);
  try {
    const target = { ...BOT, id: "peer", threadId: "other", skillEditors: "primary" as const };
    const apply = vi.fn(baseDeps().applyOwnStagedSkill);
    const route = createInternalSessionsRoutes(baseDeps({
      bot: id => id === BOT.id ? { ...BOT, chiefOfStaff: true } : target,
      applyOwnStagedSkill: apply,
    }));
    const { sent } = await call(route, {
      path: "/api/internal/skills/stage", method: "POST",
      body: { action: "update", target_bot_id: target.id, skill_name: "order-audit", skill_md: "Check totals.", source: "conversation" },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", skillAuthoring: true },
    });
    expect(sent[0]).toMatchObject({ status: 201, body: { state: "applied" } });
    expect(stage).toHaveBeenCalledWith(target.id, expect.objectContaining({ targetName: "order-audit" }));
    expect(apply).toHaveBeenCalledWith(target, target.threadId, expect.anything(), "self");
  } finally {
    stage.mockRestore();
  }
});
