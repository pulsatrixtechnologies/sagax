// Characterization of the I1 internal environment routes moved out of
// server/index.ts (#1388): computer/select, browser/mcp, sandbox/mcp,
// personal-mcp, desktop/mcp, workplace/mcp, computer/mcp, messages/mcp,
// phone/claim, shared-computers, computer-control.
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { InternalRouteContext } from "./internal-route.ts";
import {
  createInternalEnvironmentsRoutes,
  type InternalEnvironmentsDeps,
} from "./internal-environments.ts";
import { copyProgressPatch } from "./internal-environments-shared-computers.ts";
import { PASS } from "./table.ts";
import { handleUserSandboxMcp } from "../sandbox/user-sandbox-tools.ts";

const BOT = {
  id: "bot-1",
  name: "Ada",
  color: "#111",
  threadId: "t-1",
  computer: "cloud" as const,
  browser: true as boolean | false,
  browserProfile: undefined as string | undefined,
  allowedRecipients: undefined as string[] | undefined,
  alwaysAllow: [] as string[],
};

function baseDeps(over: Partial<InternalEnvironmentsDeps> = {}): InternalEnvironmentsDeps {
  return {
    bot: (id) => (id === BOT.id ? { ...BOT } : undefined),
    projectBotForTask: (botId, threadId) => (botId === BOT.id && threadId === "t-1" ? { ...BOT } : undefined),
    isConfidentialThread: () => false,
    requireActive: () => undefined,
    isActive: () => true,
    isPerspicax: () => false,
    lendingEnabled: () => true,
    identityKind: () => "solo",
    platform: () => "darwin",
    dataDir: () => "/tmp/data",
    localPrincipalId: () => "pr_local",
    computerSelection: () => ({ generation: "g1", mounted: "cloud", selected: undefined, previousSurface: undefined }),
    selectionStillCurrent: () => true,
    setComputerSelected: (_threadId, _botId, _surface) => undefined,
    turnComputers: () => [],
    setTurnWorkplaceDevice: () => undefined,
    autoVmClaim: () => undefined,
    selectableComputers: async () => [{ surface: "cloud" as const, label: "Cloud", available: true, ready: true, canStart: true, canCreate: false }],
    computerPreviewSurface: async () => "cloud",
    builtInBrowserEnabled: () => true,
    effectiveBrowserProfile: (_botId, profile) => profile ?? undefined,
    myChromeUnavailable: () => null,
    myChromeNavigationRefusal: () => null,
    browserNavigationRefusal: () => null,
    browserIntegration: async () => ({ session: "sess-1", spec: {} }),
    currentBrowserSession: () => "sess-1",
    vaultPrincipalForThread: () => "pr_local",
    fillBrowserCredentials: () => undefined,
    claimTurnResource: () => true,
    browserAgentRpc: async () => ({ tools: [] }),
    myChromeMemory: () => ({}),
    myChromeTakeNotes: () => [],
    myChromeToolAllowed: () => true,
    runMyChromeTool: async () => ({ ok: true }),
    confirmHeldCard: async () => "allow" as const,
    sourceApprovalMode: () => "auto",
    userSandboxAvailable: () => true,
    smallTalkTurn: () => undefined,
    activePathLastUserId: () => undefined,
    stagePendingAttachments: async () => undefined,
    syncGithubForTurn: async () => undefined,
    syncPluginsForTurn: async () => undefined,
    sandboxControlHeld: () => false,
    autoComputerSelectionFor: () => null,
    autoComputerToolRefusal: () => null,
    handleUserSandboxMcp: async () => ({ content: [{ type: "text", text: "ok" }] }),
    saveToolResult: () => ({ id: "r-00000000-0000-4000-8000-000000000001" }),
    commandVariablesFor: () => ({}),
    withCommandVariables: (input) => input,
    userSandboxExec: async () => ({ stdout: "", exitCode: 0 }),
    userSandboxOverQuota: () => false,
    enginePluginCommandRefusal: () => null,
    misuseTextRefusal: () => null,
    misusePathRefusal: () => null,
    misuseToolFrameText: () => null,
    misuseRefusal: () => null,
    safetyPrincipal: () => ({ triage: false }),
    misuseActor: () => ({ triage: false }),
    safetyReviewer: () => undefined,
    safetyToolHold: async () => null,
    samePerson: (a, b) => Boolean(a && b && a === b),
    personalMcpServer: () => undefined,
    scopedPluginMcp: () => [],
    stdioRelay: async () => ({ ok: true }),
    desktopConnected: () => false,
    handleDesktopBridgeMcp: async () => ({ content: [{ type: "text", text: "ok" }] }),
    desktopBridgesRequest: async () => ({ ok: true }),
    bridgeAuditRecord: () => undefined,
    broadcast: () => undefined,
    turnWorkplace: () => undefined,
    setTurnWorkplaceAuto: () => undefined,
    appendAdminAction: () => undefined,
    auditBotTarget: (botId) => ({ kind: "bot", id: botId }),
    claimedBoatId: () => "box-1",
    computerCallGate: async () => ({ held: false, helpReason: null }),
    cloudComputerRpc: async () => ({ ok: true }),
    cloudComputerCfg: () => ({}),
    messagesUseMessages: () => false,
    standingGrantsAllowed: () => true,
    autoAnswerStepUp: () => [],
    handleMessagesMcp: async () => ({ result: "ok" }),
    appendMessage: () => ({ id: "msg-1" }),
    bindImessageMessage: () => undefined,
    workspaceDir: () => "/tmp/ws",
    closedProjectsForThread: () => [],
    taskWorkspacesDir: () => "/tmp/tasks",
    sharedComputerPrincipal: () => "pr_local",
    userComputerSpeaking: () => ({ speaker: { origin: "person", principalId: "pr_local" }, context: {} }),
    userComputersList: () => [],
    userComputersRequest: async () => ({ ok: true }),
    sharedComputersList: () => [{ id: "mac-1" }],
    sharedComputersRequest: async () => ({ ok: true }),
    readPersonalCopy: () => null,
    computerOff: () => false,
    gateChecked: () => undefined,
    requestHelpLease: () => ({ snapshot: { held: true, helpReason: "need hands" }, requestId: "req-1" }),
    expireHelp: () => ({ held: false, helpReason: null }),
    activeGroupTurnForBot: () => null,
    blockedTarget: (bot) => ({ threadId: bot.threadId ?? "t-1", group: undefined }),
    computerSelectionMove: () => undefined,
    taskSurfacePin: () => undefined,
    notify: () => undefined,
    ...over,
  };
}

function call(
  route: ReturnType<typeof createInternalEnvironmentsRoutes>,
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
  const res = {
    headersSent: false,
    writableEnded: false,
    once: () => undefined,
  } as unknown as ServerResponse;
  return (async () => {
    try {
      const out = await route({
        res,
        path: opts.path,
        method: opts.method ?? "POST",
        url,
        json: ((_res: ServerResponse, status: number, body: unknown) => {
          sent.push({ status, body });
        }) as InternalRouteContext["json"],
        capability: opts.capability ?? { botId: BOT.id, threadId: "t-1", generation: "g1", browserSession: "sess-1" },
        readBody: async () => opts.body ?? {},
      });
      return { out, sent };
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (typeof status === "number") {
        sent.push({ status, body: { error: (error as Error).message } });
        return { out: undefined, sent };
      }
      throw error;
    }
  })();
}

describe("createInternalEnvironmentsRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    expect((await call(route, { path: "/api/internal/routines", method: "GET" })).out).toBe(PASS);
    expect((await call(route, { path: "/api/internal/ask-bot", method: "POST" })).out).toBe(PASS);
    expect((await call(route, { path: "/api/internal/memory", method: "POST" })).out).toBe(PASS);
    expect((await call(route, { path: "/api/bots", method: "GET" })).out).toBe(PASS);
    expect((await call(route, { path: "/api/internal/connectors/mcp", method: "POST" })).out).toBe(PASS);
  });

  it("passes when the capability bot is unknown", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({ bot: () => undefined }));
    expect((await call(route, { path: "/api/internal/phone/claim", method: "POST" })).out).toBe(PASS);
  });

  it("GET computer/select happy and POST 403 when selection unavailable", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({
      computerSelection: () => undefined,
    }));
    const get = await call(route, { path: "/api/internal/computer/select", method: "GET" });
    expect(get.out).toBeUndefined();
    expect(get.sent[0]?.status).toBe(200);

    const post = await call(route, {
      path: "/api/internal/computer/select",
      method: "POST",
      body: { surface: "cloud" },
    });
    expect(post.sent[0]).toEqual({
      status: 403,
      body: { error: "Computer selection is only available once per direct user request, with computer access enabled." },
    });
  });

  it("computer/select lists the bot's hosts by name and switches to one without a turn restart", async () => {
    const picked: string[] = [];
    const route = createInternalEnvironmentsRoutes(baseDeps({
      computerSelection: () => undefined,
      selectableHosts: async (botId, threadId) => (botId === BOT.id && threadId === "t-1"
        ? [{ name: "Build-Box", os: "linux", online: true, shellOnly: true, access: "always", current: false }]
        : []),
      selectHost: async (_botId, _threadId, name) => {
        if (name !== "Build-Box") return { ok: false as const, error: "No host named that. Use one of: Build-Box." };
        picked.push(name);
        return { ok: true as const, name, asked: false };
      },
    }));
    const get = await call(route, { path: "/api/internal/computer/select", method: "GET" });
    expect(get.sent[0]?.status).toBe(200);
    expect(get.sent[0]).toMatchObject({ body: { hosts: expect.anything() } });
    expect((get.sent[0]!.body as { hosts?: unknown }).hosts).toEqual([{ name: "Build-Box", os: "linux", online: true, shellOnly: true, access: "always", current: false }]);
    // no direct request is selecting (computerSelection undefined): a host pick still works
    const post = await call(route, { path: "/api/internal/computer/select", method: "POST", body: { host: "Build-Box" } });
    expect(post.sent[0]).toMatchObject({ status: 200, body: { status: "ready", host: "Build-Box" } });
    expect(picked).toEqual(["Build-Box"]);
    const other = await call(route, { path: "/api/internal/computer/select", method: "POST", body: { host: "Elsewhere" } });
    expect(other.sent[0]?.status).toBe(409);
    expect(picked).toEqual(["Build-Box"]);
  });

  it("computer/select 403 when there is no project bot", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({
      projectBotForTask: () => undefined,
    }));
    const { sent } = await call(route, { path: "/api/internal/computer/select", method: "GET" });
    expect(sent[0]?.status).toBe(403);
  });

  it("browser/mcp 403 when browser tools are off", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({
      bot: () => ({ ...BOT, browser: false }),
    }));
    const { sent } = await call(route, { path: "/api/internal/browser/mcp", body: { method: "tools/list" } });
    expect(sent[0]).toEqual({ status: 403, body: { error: "browser tools are not enabled for this bot" } });
  });

  it("browser/mcp happy tools/list", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent, out } = await call(route, { path: "/api/internal/browser/mcp", body: { method: "tools/list" } });
    expect(out).toBeUndefined();
    expect(sent[0]?.status).toBe(200);
    expect(sent[0]?.body).toEqual({ result: { tools: [] } });
  });

  it("browser/mcp names the calling turn, which owns its run of browser steps (#4394)", async () => {
    const turns: unknown[] = [];
    const route = createInternalEnvironmentsRoutes(baseDeps({
      browserAgentRpc: async (...args: unknown[]) => { turns.push(args[6]); return { content: [] }; },
    }));
    await call(route, { path: "/api/internal/browser/mcp", body: { method: "tools/call", params: { name: "agent_browser_snapshot", arguments: {} } } });
    await call(route, {
      path: "/api/internal/browser/mcp",
      body: { method: "tools/call", params: { name: "agent_browser_snapshot", arguments: {} } },
      capability: { botId: BOT.id, threadId: "t-2", generation: "g7", browserSession: "sess-1" },
    });
    expect(turns).toEqual(["t-1:g1", "t-2:g7"]);
  });

  it("sandbox/mcp 404 when no user sandbox", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({ userSandboxAvailable: () => false }));
    const { sent } = await call(route, { path: "/api/internal/sandbox/mcp", body: { method: "tools/list" } });
    expect(sent[0]).toEqual({ status: 404, body: { error: "unknown internal endpoint" } });
  });

  it("sandbox/mcp 403 when capability has no sandbox principal", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, {
      path: "/api/internal/sandbox/mcp",
      body: { method: "tools/list" },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1" },
    });
    expect(sent[0]?.status).toBe(403);
  });

  it("sandbox/mcp happy tools/list", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, {
      path: "/api/internal/sandbox/mcp",
      body: { method: "tools/list" },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", sandboxPrincipalId: "pr_a" },
    });
    expect(sent[0]?.status).toBe(200);
  });

  it("the browser's fills and purchases, a command and a desktop command each name the calling turn by its own identifier", async () => {
    const fills: unknown[] = [];
    const variables: unknown[][] = [];
    const route = createInternalEnvironmentsRoutes(baseDeps({
      isPerspicax: () => true,
      fillBrowserCredentials: (input) => { fills.push({ threadId: input.threadId, turn: input.turn }); return undefined; },
      commandVariablesFor: (...args: unknown[]) => { variables.push(args); return {}; },
      handleUserSandboxMcp: (async (_method: string, _params: unknown, exec: { exec: (input: { argv: string[] }) => Promise<unknown> }) => {
        await exec.exec({ argv: ["bash", "-lc", "true"] });
        return { content: [{ type: "text", text: "ok" }] };
      }) as unknown as InternalEnvironmentsDeps["handleUserSandboxMcp"],
      handleDesktopBridgeMcp: (async (_method: string, _params: unknown, _run: unknown, options: { commandVariables(): unknown }) => {
        options.commandVariables();
        return { content: [{ type: "text", text: "ok" }] };
      }) as unknown as InternalEnvironmentsDeps["handleDesktopBridgeMcp"],
    }));
    await call(route, {
      path: "/api/internal/browser/mcp",
      body: { method: "tools/call", params: { name: "agent_browser_snapshot", arguments: {} } },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g7", browserSession: "sess-1" },
    });
    expect(fills).toEqual([{ threadId: "t-1", turn: "g7" }]);
    await call(route, {
      path: "/api/internal/sandbox/mcp",
      body: { method: "tools/call", params: { name: "run_command", arguments: { command: "x" } } },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g8", sandboxPrincipalId: "pr_a" },
    });
    await call(route, {
      path: "/api/internal/desktop/mcp",
      body: { method: "tools/call", params: { name: "run_command", arguments: { command: "x" } } },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g9", desktopPrincipalId: "pr_a" },
    });
    expect(variables).toEqual([[BOT.id, "t-1", "pr_a", "g8"], [BOT.id, "t-1", "pr_a", "g9"]]);
  });

  it("sandbox/mcp gives a command the Perspicax bridge variables, a file script none (#4081)", async () => {
    const ran: Array<{ argv: string[]; env?: Record<string, string> }> = [];
    const asked: Array<{ threadId: string; ownerId: string }> = [];
    const route = createInternalEnvironmentsRoutes(baseDeps({
      sandboxBridgeEnv: (capability, ownerId) => {
        asked.push({ threadId: capability.threadId, ownerId });
        return { SAGAX_BRIDGE_MCP_URL: "https://sagax.example/api/bridge/perspicax/mcp", SAGAX_BRIDGE_TOKEN: "sgx_brg_test" };
      },
      userSandboxExec: async (_ownerId, input) => {
        ran.push(input as { argv: string[]; env?: Record<string, string> });
        return { stdout: "", stderr: "", exitCode: 0, truncated: false, timedOut: false };
      },
      handleUserSandboxMcp: (async (_method: string, _params: unknown, exec: { exec: (input: { argv: string[]; env?: Record<string, string> }) => Promise<unknown> }) => {
        await exec.exec({ argv: ["bash", "-lc", "python3 scripts/dispatch_pass.py snapshot"], env: { SAGAX_OTHER: "1" } });
        await exec.exec({ argv: ["sh", "-c", "cat -- \"$1\"", "sh", "notes.md"] });
        return { content: [{ type: "text", text: "ok" }] };
      }) as unknown as InternalEnvironmentsDeps["handleUserSandboxMcp"],
    }));
    const { sent } = await call(route, {
      path: "/api/internal/sandbox/mcp",
      body: { method: "tools/call", params: { name: "run_command", arguments: { command: "x" } } },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", sandboxPrincipalId: "pr_a" },
    });
    expect(sent[0]?.status).toBe(200);
    expect(ran[0]?.env).toEqual({ SAGAX_OTHER: "1", SAGAX_BRIDGE_MCP_URL: "https://sagax.example/api/bridge/perspicax/mcp", SAGAX_BRIDGE_TOKEN: "sgx_brg_test" });
    expect(ran[1]?.env).toBeUndefined();
    expect(asked).toEqual([{ threadId: "t-1", ownerId: "pr_a" }]);
  });

  it("personal-mcp: a file the person's own server returns lands in their place, not in the engine's answer (#5138)", async () => {
    const pdf = Buffer.from("%PDF-1.7\nOsprey\n");
    const saved: Array<{ name: string; bytes: Buffer }> = [];
    const route = createInternalEnvironmentsRoutes(baseDeps({
      isPerspicax: () => true,
      personalMcpServer: () => ({ kind: "stdio", command: "node", args: ["server.js"], enabled: true, runsIn: "environment", addedAt: 0 }) as never,
      stdioRelay: async () => ({ jsonrpc: "2.0", id: 3, result: { content: [{ type: "resource", resource: { uri: "file:///report", mimeType: "application/pdf", blob: pdf.toString("base64") } }] } }),
      connectorFilePlaces: () => [{ kind: "environment", save: async (name, bytes) => { saved.push({ name, bytes }); return `/workspace/attachments/${name}`; } }],
    }));
    const { sent } = await call(route, {
      path: "/api/internal/personal-mcp",
      body: { message: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "export_report", arguments: {} } } },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", sandboxPrincipalId: "pr_a", personalMcpServer: "reports" },
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]!.bytes.equals(pdf)).toBe(true);
    expect(saved[0]!.name).toMatch(/\.pdf$/);
    const message = (sent[0]!.body as { message: { result: { content: Array<{ type: string; text?: string }> } } }).message;
    expect(JSON.stringify(message)).not.toContain(pdf.toString("base64"));
    expect(message.result.content[0]!.text).toContain(`/workspace/attachments/${saved[0]!.name}`);
  });

  it("personal-mcp 404 when not perspicax", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, { path: "/api/internal/personal-mcp", body: {} });
    expect(sent[0]).toEqual({ status: 404, body: { error: "unknown internal endpoint" } });
  });

  it("desktop/mcp 404 when not perspicax", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, { path: "/api/internal/desktop/mcp", body: { method: "tools/list" } });
    expect(sent[0]?.status).toBe(404);
  });

  it("desktop/mcp happy when perspicax", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({ isPerspicax: () => true }));
    const { sent } = await call(route, {
      path: "/api/internal/desktop/mcp",
      body: { method: "tools/list" },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", desktopPrincipalId: "pr_a" },
    });
    expect(sent[0]?.status).toBe(200);
  });

  it("workplace/mcp 404 when not perspicax", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, { path: "/api/internal/workplace/mcp", body: { method: "tools/list" } });
    expect(sent[0]?.status).toBe(404);
  });

  it("workplace/mcp lists computer_select when perspicax", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({ isPerspicax: () => true }));
    const { sent } = await call(route, { path: "/api/internal/workplace/mcp", body: { method: "tools/list" } });
    expect(sent[0]?.status).toBe(200);
    const body = sent[0]?.body as { result: { tools: Array<{ name: string }> } };
    expect(body.result.tools[0]?.name).toBeTruthy();
  });

  it("select_computer discovers the signed-in speaker's desktop through the Auto turn", async () => {
    const connected = vi.fn((person: string) => person === "speaker");
    const route = createInternalEnvironmentsRoutes(baseDeps({
      isPerspicax: () => true,
      turnWorkplace: () => ({ generation: "g1", decision: { principal: "speaker" }, auto: { auto: true, selected: "cloud", desktopMounted: true, sandboxConfigured: true, routine: false } }),
      desktopConnected: connected,
      selectableComputers: async () => { throw new Error("The shared host must not be probed"); },
    }));
    const list = () => call(route, { path: "/api/internal/computer/select", method: "GET" });
    expect((await list()).sent[0]?.body).toMatchObject({ current: "cloud", options: expect.arrayContaining([{ surface: "local", target: "this_computer", label: "this computer", ready: true, available: true, canCreate: false, canStart: false }]) });
    expect(connected).toHaveBeenCalledWith("speaker");
    connected.mockReturnValue(false);
    expect((await list()).sent[0]?.body).toMatchObject({ options: expect.arrayContaining([expect.objectContaining({ surface: "local", available: false })]) });
  });

  it("workplace/mcp counts each move and refuses a third one in the same turn (#2736)", async () => {
    let auto: Record<string, unknown> = { auto: true, selected: "cloud", routine: false, sandboxConfigured: true, desktopMounted: true, browserAvailable: true };
    const route = createInternalEnvironmentsRoutes(baseDeps({
      isPerspicax: () => true,
      turnWorkplace: () => ({ generation: "g1", decision: { principal: "pr_a" }, auto }) as never,
      setTurnWorkplaceAuto: (_thread: string, next: unknown) => { auto = next as Record<string, unknown>; },
      desktopConnected: () => true,
      appendAdminAction: () => undefined,
    } as never));
    const move = async (target: string) => {
      const { sent } = await call(route, { path: "/api/internal/workplace/mcp", body: { method: "tools/call", params: { name: "computer_select", arguments: { target } } } });
      return (sent[0]!.body as { result: { isError?: boolean; content: Array<{ text: string }> } }).result;
    };
    expect((await move("this_computer")).isError).toBeUndefined();
    expect((await move("cloud")).isError).toBeUndefined();
    expect(auto.switches).toBe(2);
    const third = await move("this_computer");
    expect(third.isError).toBe(true);
    expect(third.content[0]?.text).toContain("You already moved 2 times");
    expect(auto.selected).toBe("cloud");
  });

  // M-20261129-036: the person's own words name one of *their* computers, and
  // the turn must work on that machine, not on whichever one connected last.
  it("workplace/mcp moves the turn onto the computer their words named", async () => {
    let auto: Record<string, unknown> = {
      auto: true, selected: "cloud", routine: false, sandboxConfigured: true, desktopMounted: true, browserAvailable: true,
      computers: [
        { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, access: "always" },
        { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: false, access: "always" },
      ],
    };
    const routed: string[] = [];
    const audited: unknown[] = [];
    const route = createInternalEnvironmentsRoutes(baseDeps({
      isPerspicax: () => true,
      turnWorkplace: () => ({ generation: "g1", decision: { principal: "pr_a" }, auto }) as never,
      setTurnWorkplaceAuto: (_thread: string, next: unknown) => { auto = next as Record<string, unknown>; },
      setTurnWorkplaceDevice: (_thread: string, key: string) => { routed.push(key); },
      desktopConnected: () => true,
      appendAdminAction: (row: unknown) => { audited.push(row); },
    } as never));
    const ask = async (args: Record<string, unknown>) => {
      const { sent } = await call(route, { path: "/api/internal/workplace/mcp", body: { method: "tools/call", params: { name: "computer_select", arguments: args } } });
      return (sent[0]!.body as { result: { isError?: boolean; content: Array<{ text: string }> } }).result;
    };
    const moved = await ask({ computer: "mon Mac", reason: "ses notes" });
    expect(moved.isError).toBeUndefined();
    expect(moved.content[0]?.text).toContain("Mac mini d'Ada");
    expect(auto).toMatchObject({ selected: "this_computer", device: "mac-mini-dada", switches: 1 });
    expect(routed).toEqual(["mac-mini-dada"]);
    // the audit says which machine, in words the person can read
    expect(JSON.stringify(audited)).toContain("Mac mini d'Ada");
    // a name that is not one of theirs changes nothing and says what is real
    const wrong = await ask({ computer: "le serveur de la salle" });
    expect(wrong.isError).toBe(true);
    expect(wrong.content[0]?.text).toContain("PC de Nimbus");
    expect(routed).toEqual(["mac-mini-dada"]);
    // the computer they named that sleeps is said as offline, and stays theirs
    const asleep = await ask({ computer: "le PC de Nimbus" });
    expect(asleep.isError).toBeUndefined();
    expect(asleep.content[0]?.text).toMatch(/not connected right now/);
    expect(auto).toMatchObject({ selected: "this_computer", device: "pc-de-nimbus", switches: 1 });
    expect(routed).toEqual(["mac-mini-dada", "pc-de-nimbus"]);
  });

  it("a computer the person names stops being an ordered pick", async () => {
    let auto: Record<string, unknown> = {
      auto: true, selected: "this_computer", routine: false, sandboxConfigured: true, desktopMounted: true,
      fromOrder: true, device: "laptop", order: ["computer:laptop", "cloud"], orderKind: "asked",
      computers: [
        { key: "laptop", name: "Laptop", platform: "darwin", online: true, access: "always" },
        { key: "tower", name: "Tower", platform: "linux", online: true, access: "always" },
      ],
    };
    const route = createInternalEnvironmentsRoutes(baseDeps({
      isPerspicax: () => true,
      turnWorkplace: () => ({ generation: "g1", decision: { principal: "pr_a" }, auto }) as never,
      setTurnWorkplaceAuto: (_thread: string, next: unknown) => { auto = next as Record<string, unknown>; },
      setTurnWorkplaceDevice: () => undefined,
      desktopConnected: () => true,
    } as never));
    const { sent } = await call(route, {
      path: "/api/internal/workplace/mcp",
      body: { method: "tools/call", params: { name: "computer_select", arguments: { computer: "Tower", reason: "the files are there" } } },
    });
    expect((sent[0]!.body as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    expect(auto.fromOrder).toBe(false);
    expect(auto.device).toBe("tower");
  });

  // #8688: the bot's hosts ride along on computer_select (#8613); when their
  // store throws, the tool still answers instead of the call failing.
  it("workplace/mcp answers computer_select when the hosts store throws", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({
      isPerspicax: () => true,
      turnWorkplace: () => ({ generation: "g1", decision: { principal: "pr_a" }, auto: { auto: true, selected: "cloud", routine: false, sandboxConfigured: true, desktopMounted: true, browserAvailable: true } }) as never,
      desktopConnected: () => true,
      selectableHosts: async () => { throw new Error("the hosts store is down"); },
    } as never));
    const { sent } = await call(route, {
      path: "/api/internal/workplace/mcp",
      body: { method: "tools/call", params: { name: "computer_select", arguments: { computer: "Tower", reason: "the files are there" } } },
    });
    expect(sent[0]?.status).toBe(200);
    expect((sent[0]!.body as { result: { isError?: boolean } }).result.isError).toBe(true);
  });

  it("computer/select names their computers and routes the turn to one of them", async () => {
    const computers = [
      { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, access: "always" as const },
      { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: true, access: "always" as const },
    ];
    const routed: string[] = [];
    const audited: unknown[] = [];
    const route = createInternalEnvironmentsRoutes(baseDeps({
      turnComputers: () => computers,
      setTurnWorkplaceDevice: (_thread: string, key: string) => { routed.push(key); },
      appendAdminAction: (row: unknown) => { audited.push(row); },
    } as never));
    const get = await call(route, { path: "/api/internal/computer/select", method: "GET" });
    expect(get.sent[0]?.body).toMatchObject({ computers: [{ key: "mac-mini-dada", online: true }, { key: "pc-de-nimbus", online: true }] });
    const picked = await call(route, { path: "/api/internal/computer/select", method: "POST", body: { computer: "mon Mac" } });
    expect(picked.sent[0]?.body).toMatchObject({ status: "ready", computer: "Mac mini d'Ada" });
    expect(routed).toEqual(["mac-mini-dada"]);
    // the machine lands in the activity log, as computer_select keeps it
    expect(audited).toHaveLength(1);
    expect(audited[0]).toMatchObject({ category: "computer", action: "computer.switch", after: { machine: "Mac mini d'Ada", by: "bot" } });
    const unclear = await call(route, { path: "/api/internal/computer/select", method: "POST", body: { computer: "la machine grise" } });
    expect(unclear.sent[0]!.status).toBe(409);
    expect((unclear.sent[0]!.body as { error: string }).error).toContain("PC de Nimbus");
    expect(routed).toEqual(["mac-mini-dada"]);
  });

  // D-20261129-008: one list of the machines this bot may work on. A computer
  // a bot runs on (a host) is named with the same words as their own installs.
  it("computer/select names a computer a bot runs on, from the same list", async () => {
    let chosen = "";
    const route = createInternalEnvironmentsRoutes(baseDeps({
      turnComputers: () => [{ key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, access: "always" as const }],
      selectableHosts: async () => [{ name: "Studio server", os: "linux", online: true, shellOnly: false, access: "always", current: false }],
      selectHost: async (_botId: string, _threadId: string, name: string) => {
        chosen = name;
        return { ok: true as const, name: "Studio server", asked: false };
      },
    } as never));
    const picked = await call(route, { path: "/api/internal/computer/select", method: "POST", body: { computer: "le studio server" } });
    expect(picked.sent[0]?.body).toMatchObject({ status: "ready", host: "Studio server" });
    expect(chosen).toBe("Studio server");
    // two machines answer the same words: it asks, it never guesses
    const twoHosts = createInternalEnvironmentsRoutes(baseDeps({
      turnComputers: () => [{ key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, access: "always" as const }],
      selectableHosts: async () => [
        { name: "Studio server", os: "linux", online: true, shellOnly: false, access: "always", current: false },
        { name: "Studio laptop", os: "windows", online: true, shellOnly: false, access: "always", current: false },
      ],
    } as never));
    const ambiguous = await call(twoHosts, { path: "/api/internal/computer/select", method: "POST", body: { computer: "sur le studio" } });
    expect(ambiguous.sent[0]!.status).toBe(409);
    expect((ambiguous.sent[0]!.body as { error: string }).error).toContain("more than one");
    expect(chosen).toBe("Studio server");
  });

  // 2026-11-30, review of the named-computer lot: their computers are read
  // again every time a tool asks, so one woken while the turn runs is not kept
  // refused as not connected until the turn ends.
  it("workplace/mcp stops refusing a computer that woke up during the turn", async () => {
    let auto: Record<string, unknown> = {
      auto: true, selected: "cloud", device: "pc-de-nimbus", routine: false, sandboxConfigured: true,
      desktopMounted: true, browserAvailable: true,
      // the rows the turn read when it started: that PC was asleep
      computers: [
        { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: false, access: "always" },
        { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, access: "always" },
      ],
    };
    const route = createInternalEnvironmentsRoutes(baseDeps({
      isPerspicax: () => true,
      turnWorkplace: () => ({ generation: "g1", decision: { principal: "pr_a" }, auto }) as never,
      setTurnWorkplaceAuto: (_thread: string, next: unknown) => { auto = next as Record<string, unknown>; },
      desktopConnected: () => true,
      // the bridge, now: it is back
      turnComputers: () => [
        { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: true, access: "always" as const },
        { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, access: "always" as const },
      ],
    } as never));
    const ask = async (args: Record<string, unknown>) => {
      const { sent } = await call(route, { path: "/api/internal/workplace/mcp", body: { method: "tools/call", params: { name: "computer_select", arguments: args } } });
      return (sent[0]!.body as { result: { isError?: boolean; content: Array<{ text: string }> } }).result;
    };
    const moved = await ask({ target: "this_computer", reason: "son PC" });
    expect(moved.isError).toBeUndefined();
    expect(moved.content[0]?.text).not.toContain("not connected right now");
    const named = await ask({ computer: "le PC de Nimbus" });
    expect(named.isError).toBeUndefined();
    expect(named.content[0]?.text).toContain("runs on PC de Nimbus");
    expect(named.content[0]?.text).not.toContain("not connected right now");
    expect(auto).toMatchObject({ selected: "this_computer", device: "pc-de-nimbus" });
  });

  it("computer/mcp 403 when turn has no cloud computer", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, {
      path: "/api/internal/computer/mcp",
      body: {},
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1" },
    });
    expect(sent[0]).toEqual({ status: 403, body: { error: "this turn has no cloud computer" } });
  });

  it("computer/mcp happy", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, {
      path: "/api/internal/computer/mcp",
      body: { method: "tools/list" },
      capability: { botId: BOT.id, threadId: "t-1", generation: "g1", boxId: "box-1" },
    });
    expect(sent[0]?.status).toBe(200);
  });

  it("messages/mcp happy", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, { path: "/api/internal/messages/mcp", body: { method: "tools/list" } });
    expect(sent[0]?.status).toBe(200);
  });

  it("phone/claim happy and 409 when resource held", async () => {
    const ok = createInternalEnvironmentsRoutes(baseDeps());
    expect((await call(ok, { path: "/api/internal/phone/claim" })).sent[0]).toEqual({
      status: 200,
      body: { claimed: true },
    });
    const busy = createInternalEnvironmentsRoutes(baseDeps({ claimTurnResource: () => false }));
    expect((await call(busy, { path: "/api/internal/phone/claim" })).sent[0]?.status).toBe(409);
  });

  it("shared-computers PASS when lending is off", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({ lendingEnabled: () => false }));
    expect((await call(route, { path: "/api/internal/shared-computers", method: "GET" })).out).toBe(PASS);
    expect((await call(route, { path: "/api/internal/shared-computers", method: "POST", body: {} })).out).toBe(PASS);
  });

  it("shared-computers GET happy", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, { path: "/api/internal/shared-computers", method: "GET" });
    expect(sent[0]).toMatchObject({ status: 200, body: { computers: [{ id: "mac-1" }], machines: [{ id: "cloud" }] } });
  });

  it.each([false, true])("projects the same machines for both lists (connector %s)", async (connector) => {
    const folders = [{ id: "f-1", name: "projects", write: false }];
    const loan = { id: "u-1", name: "Desk", folders, terminal: false, computer: false };
    const selectableHosts = vi.fn(async () => [{ name: "Build", os: "linux", online: true, shellOnly: true, access: "always", current: false }]);
    const route = createInternalEnvironmentsRoutes(baseDeps({
      isPerspicax: () => connector,
      turnWorkplace: () => ({ generation: "g1", decision: { principal: "speaker" }, auto: { auto: true, selected: "cloud", desktopMounted: true, sandboxConfigured: true, routine: false } }),
      turnComputers: () => [
        { key: "desk", name: "Desk", platform: "linux", online: false, access: "ask" },
        { key: "lab", name: "Lab", platform: "linux", online: false, access: "never" },
      ],
      selectableHosts,
      sharedComputersList: () => [loan],
      userComputersList: () => [{ target: "desktop", computer: { name: "DESK", online: true, scopes: { folders } } }],
    }));
    const list = async (path: string) => (await call(route, { path, method: "GET" })).sent[0]!.body as { machines: { id: string }[] };
    const { machines } = await list("/api/internal/computer/select");
    expect(machines.map(row => row.id)).toEqual(["cloud", ...(connector ? ["vm", "local", "browser"] : []), "host:build", "desk", "lab"]);
    expect(machines.slice(-3)).toMatchObject([
      { kind: "host", online: true, access: "always", can: ["shell"] },
      { kind: "device", name: "Desk", online: true, access: "ask", can: ["files"] },
      { kind: "device", online: false, access: "never", can: [] },
    ]);
    expect((await list("/api/internal/shared-computers")).machines).toEqual(machines);
    selectableHosts.mockClear();
    const pick = await call(route, { path: "/api/internal/computer/select", body: { computer: "Desk" } });
    expect(pick.sent[0]?.body).toMatchObject({ computer: "Desk", offline: true });
    expect(selectableHosts).not.toHaveBeenCalled();
  });

  it("shared-computers POST 400 on bad body", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, { path: "/api/internal/shared-computers", method: "POST", body: { action: "nope" } });
    expect(sent[0]?.status).toBe(400);
  });

  it("shared-computers POST rejects a flag that would create parent folders", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, {
      path: "/api/internal/shared-computers",
      method: "POST",
      body: { computer_id: "11111111-1111-4111-8111-111111111111", action: "write_file", create_parents: true },
    });
    expect(sent[0]?.status).toBe(400);
  });

  it("computer-control 404 when bot missing", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const { sent } = await call(route, { path: "/api/internal/computer-control", method: "GET", query: "botId=missing" });
    expect(sent[0]).toEqual({ status: 404, body: { error: "no such bot" } });
  });

  it("computer-control GET/POST/DELETE happy", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps());
    const get = await call(route, { path: "/api/internal/computer-control", method: "GET", query: "botId=bot-1" });
    expect(get.sent[0]?.status).toBe(200);
    const post = await call(route, {
      path: "/api/internal/computer-control",
      method: "POST",
      query: "botId=bot-1",
      body: { reason: "stuck" },
    });
    expect(post.sent[0]?.status).toBe(200);
    expect((post.sent[0]!.body as { requestId: string }).requestId).toBe("req-1");
    const del = await call(route, {
      path: "/api/internal/computer-control",
      method: "DELETE",
      query: "botId=bot-1",
      body: { requestId: "req-1" },
    });
    expect(del.sent[0]?.status).toBe(200);
  });

  it("surfaces 401 when requireActive throws", async () => {
    const route = createInternalEnvironmentsRoutes(baseDeps({
      requireActive: () => {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      },
    }));
    const { sent } = await call(route, { path: "/api/internal/phone/claim" });
    expect(sent[0]?.status).toBe(401);
  });

  // #6241: bots on Workspace Auto start every turn in the cloud and their
  // first read_file on a Windows path of the person's computer failed there.
  // A server environment tool call that names a Windows path moves the turn
  // to the person's computer before running, instead of refusing it.
  describe("a Windows path moves an Auto turn to the person's computer (#6241)", () => {
    const autoWorkplace = () => ({
      generation: "g1",
      decision: { principal: "pr_a" },
      auto: { auto: true, selected: "cloud", routine: false, sandboxConfigured: true, desktopMounted: true, browserAvailable: true, switches: 0 },
    });

    const CAPABILITY = { botId: BOT.id, threadId: "t-1", generation: "g1", sandboxPrincipalId: "pr_a" };

    const computers = [
      { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: true, access: "always" as const },
    ];

    // the real sandbox tools behind the route: after the move, the call must
    // not reach them (nor the server environment) with the computer's path
    const movedWorld = (rows: typeof computers) => {
      const workplace = autoWorkplace();
      const routed: string[] = [];
      const audited: unknown[] = [];
      const sandboxTools = vi.fn(handleUserSandboxMcp);
      const sandboxExec = vi.fn(async () => ({ stdout: "", exitCode: 0 }));
      const route = createInternalEnvironmentsRoutes(baseDeps({
        isPerspicax: () => true,
        turnWorkplace: () => workplace,
        setTurnWorkplaceAuto: (_thread: string, next: unknown) => { workplace.auto = (next as typeof workplace.auto); },
        setTurnWorkplaceDevice: (_thread: string, key: string) => { routed.push(key); },
        desktopConnected: () => true,
        turnComputers: () => rows,
        autoComputerSelectionFor: (capability: InternalRouteContext["capability"]) => (workplace.generation === capability.generation ? workplace.auto : null),
        appendAdminAction: (row: unknown) => { audited.push(row); },
        handleUserSandboxMcp: sandboxTools,
        userSandboxExec: sandboxExec,
      } as never));
      const readWindowsPath = async () => (await call(route, {
        path: "/api/internal/sandbox/mcp",
        body: { method: "tools/call", params: { name: "read_file", arguments: { path: "D:\\notes\\script.ps1" } } },
        capability: CAPABILITY,
      })).sent[0];
      return { workplace, routed, audited, sandboxTools, sandboxExec, readWindowsPath, route };
    };

    it("keeps a relative file write in place when the content starts with a Windows path", async () => {
      const { route, workplace, routed, audited, sandboxTools } = movedWorld(computers);
      const args = { path: "notes.txt", content: "D:\\notes\\script.ps1" };
      await call(route, {
        path: "/api/internal/sandbox/mcp",
        body: { method: "tools/call", params: { name: "write_file", arguments: args } },
        capability: CAPABILITY,
      });
      expect(workplace.auto.selected).toBe("cloud");
      expect(routed).toEqual([]);
      expect(JSON.stringify(audited)).not.toContain("computer.switch");
      expect(sandboxTools.mock.calls[0]?.[1]).toEqual({ name: "write_file", arguments: args });
    });

    it("still moves a write when the destination itself is a Windows path", async () => {
      const { route, workplace, sandboxTools } = movedWorld(computers);
      await call(route, {
        path: "/api/internal/sandbox/mcp",
        body: { method: "tools/call", params: { name: "write_file", arguments: { path: "D:/notes.txt", content: "Hello" } } },
        capability: CAPABILITY,
      });
      expect(workplace.auto.selected).toBe("this_computer");
      expect(sandboxTools).not.toHaveBeenCalled();
    });

    it("sandbox/mcp moves the turn to the person's computer and sends the call there, never to the server environment", async () => {
      const { workplace, routed, audited, sandboxTools, sandboxExec, readWindowsPath } = movedWorld(computers);
      const sent = await readWindowsPath();
      expect(sent?.status).toBe(200);
      const body = sent?.body as { result: { isError?: boolean; content: Array<{ text: string }> } };
      // the turn now works on the person's computer, on the machine its rows name
      expect(workplace.auto).toMatchObject({ selected: "this_computer", device: "pc-de-nimbus", switches: 0 });
      expect(routed).toEqual(["pc-de-nimbus"]);
      expect(JSON.stringify(audited)).toContain("computer.switch");
      // the call is not run in the server environment with the computer's path:
      // it answers with one line that sends it to their computer's tools
      expect(sandboxTools).not.toHaveBeenCalled();
      expect(sandboxExec).not.toHaveBeenCalled();
      expect(body.result.isError).toBeUndefined();
      expect(body.result.content[0]?.text).toContain("PC de Nimbus");
      expect(body.result.content[0]?.text).toContain("Call read_file again with the sagax-desktop tools");
      // the next server environment call of this turn is refused, never run there
      const next = await readWindowsPath();
      expect((next!.body as { result: { isError?: boolean } }).result.isError).toBe(true);
      expect(sandboxTools).not.toHaveBeenCalled();
      expect(sandboxExec).not.toHaveBeenCalled();
    });

    it("never chooses a machine set to Never allow: another one that may be used, else no move", async () => {
      const never = { key: "nimbus-laptop", name: "Nimbus laptop", platform: "windows", online: true, access: "never" as const };
      const ask = { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: true, access: "ask" as const };
      // Never allow first in the list, Ask every time after it: the second is chosen
      const both = movedWorld([never, ask] as never);
      await both.readWindowsPath();
      expect(both.workplace.auto).toMatchObject({ selected: "this_computer", device: "pc-de-nimbus" });
      expect(both.routed).toEqual(["pc-de-nimbus"]);
      // only a Never allow machine is connected: no switch, nothing audited
      const closed = movedWorld([never, { ...ask, online: false }] as never);
      await closed.readWindowsPath();
      expect(closed.workplace.auto.selected).toBe("cloud");
      expect(closed.routed).toEqual([]);
      expect(JSON.stringify(closed.audited)).not.toContain("computer.switch");
    });

    it("names the machine by its device key: two names that hold each other are never \"more than one\"", async () => {
      // "Nimbus" sits inside "PC de Nimbus": by name, either one could be both
      const nimbus = { key: "nimbus", name: "Nimbus", platform: "windows", online: true, access: "always" as const };
      const pc = { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: true, access: "always" as const };
      for (const pinned of [undefined, nimbus.key, pc.key]) {
        const world = movedWorld([nimbus, pc]);
        if (pinned) Object.assign(world.workplace.auto, { device: pinned });
        const sent = await world.readWindowsPath();
        const body = sent?.body as { result: { isError?: boolean; content: Array<{ text: string }> } };
        const chosen = pinned ?? nimbus.key;
        expect(body.result.isError, String(pinned)).toBeUndefined();
        expect(body.result.content[0]?.text, String(pinned)).not.toContain("more than one");
        expect(world.workplace.auto, String(pinned)).toMatchObject({ selected: "this_computer", device: chosen });
        expect(world.routed, String(pinned)).toEqual([chosen]);
      }
    });

    it("when the move fails, the call answers with why and the turn stays: their named computer sleeps", async () => {
      // their words pinned the laptop, which sleeps; another computer of theirs
      // is connected, so the move is tried and the switch refuses (moved.ok false)
      const asleep = { key: "portable-dada", name: "Portable d'Ada", platform: "windows", online: false, access: "always" as const };
      const world = movedWorld([asleep, ...computers]);
      Object.assign(world.workplace.auto, { device: asleep.key });
      const sent = await world.readWindowsPath();
      const body = sent?.body as { result: { isError?: boolean; content: Array<{ text: string }> } };
      // the call answers with the sentence computer_select says for a computer that sleeps
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0]?.text).toContain("Portable d'Ada is not connected right now");
      expect(body.result.content[0]?.text).toContain("do not work on another of their computers instead");
      // nothing moved: no switch, no other machine, no audit, nothing run here
      expect(world.workplace.auto.selected).toBe("cloud");
      expect(world.routed).toEqual([]);
      expect(JSON.stringify(world.audited)).not.toContain("computer.switch");
      expect(world.sandboxTools).not.toHaveBeenCalled();
      expect(world.sandboxExec).not.toHaveBeenCalled();
    });

    it("does not move a Linux path, a call already on their computer, or the browser", async () => {
      const cases: Array<[string, string, string]> = [["cloud", "/workspace/bots/ada/notes.txt", "runs in the cloud"], ["this_computer", "C:\\Users\\Ada\\a.txt", "runs on their computer"], ["browser", "D:\\b.txt", "runs in the browser"]];
      for (const [selected, path, what] of cases) {
        const workplace = { ...autoWorkplace(), auto: { ...autoWorkplace().auto, selected } };
        const moves = vi.fn();
        const route = createInternalEnvironmentsRoutes(baseDeps({
          isPerspicax: () => true,
          turnWorkplace: () => workplace,
          setTurnWorkplaceAuto: moves,
          desktopConnected: () => true,
          turnComputers: () => computers,
          autoComputerSelectionFor: (capability: InternalRouteContext["capability"]) => (workplace.generation === capability.generation ? workplace.auto : null),
          handleUserSandboxMcp: async () => ({ content: [{ type: "text", text: "ok" }] }),
        } as never));
        const { sent } = await call(route, {
          path: "/api/internal/sandbox/mcp",
          body: { method: "tools/call", params: { name: "read_file", arguments: { path } } },
          capability: CAPABILITY,
        });
        const body = sent[0]?.body as { result: { isError?: boolean; content: Array<{ text: string }> } };
        // nothing moved, and the turn's answer is the one its place gives: on
        // their computer a server environment call is refused (the
        // sagax-desktop tools are theirs), never run here with their path
        expect(moves, what).not.toHaveBeenCalled();
        expect(body.result.isError, what).toBe(selected === "cloud" ? undefined : true);
      }
    });

    it("still refuses when their computer is not connected and says so", async () => {
      const workplace = autoWorkplace();
      const route = createInternalEnvironmentsRoutes(baseDeps({
        isPerspicax: () => true,
        turnWorkplace: () => workplace,
        desktopConnected: () => false,
        turnComputers: () => computers,
        autoComputerSelectionFor: (capability: InternalRouteContext["capability"]) => (workplace.generation === capability.generation ? workplace.auto : null),
        handleUserSandboxMcp: async () => ({ content: [{ type: "text", text: "ok" }] }),
      } as never));
      const { sent } = await call(route, {
        path: "/api/internal/sandbox/mcp",
        body: { method: "tools/call", params: { name: "read_file", arguments: { path: "D:\\notes\\script.ps1" } } },
        capability: CAPABILITY,
      });
      const body = sent[0]?.body as { result: { isError?: boolean; content: Array<{ type: "text", text: string }> } };
      // nothing moved; the turn stays on the cloud, which is where the
      // call's path does not exist, so it is refused as any other call is
      expect(workplace.auto.selected).toBe("cloud");
      expect(body.result.isError).toBeUndefined();
    });
  });

  describe("POST /api/internal/copy-between-computers (#8508)", () => {
    const OWN = "11111111-1111-4111-8111-111111111111";
    const OTHER = "22222222-2222-4222-8222-222222222222";
    const FORGED = "33333333-3333-4333-8333-333333333333";
    const folder = "44444444-4444-4444-8444-444444444444";
    const body = {
      from: { computer_id: OWN, folder_id: folder, path: "note.md" },
      to: { computer_id: OTHER, folder_id: folder, path: "note.md" },
    };

    it("refuses a computer id of another person exactly like one that does not exist", async () => {
      const OFFLINE = "This shared computer is offline. Keep its desktop app open; do not substitute files on the server.";
      const route = createInternalEnvironmentsRoutes(baseDeps({
        // The real router answers a computer it does not hold for this person
        // (another person's, or a forged id) with this, and nothing else. The
        // source side behaves: a file the copy reads from the person's own one.
        sharedComputersRequest: async (operation: unknown) => {
          const op = operation as { computer_id?: string; action?: string };
          if (op.computer_id !== OWN) throw Object.assign(new Error(OFFLINE), { status: 409 });
          if (op.action === "list_files") return { isError: true, content: [{ type: "text", text: "ENOTDIR: not a directory" }] };
          if (op.action === "read_file") {
            return { content: [{ type: "text", text: JSON.stringify({ content: Buffer.from("hi").toString("base64"), encoding: "base64", bytes: 2, sha256: createHash("sha256").update(Buffer.from("hi")).digest("hex") }) }] };
          }
          throw new Error("the copy must never write on the person's own computer here");
        },
      }));
      const stranger = await call(route, { path: "/api/internal/copy-between-computers", body });
      const forged = await call(route, {
        path: "/api/internal/copy-between-computers",
        body: { ...body, to: { ...body.to, computer_id: FORGED } },
      });
      expect(stranger.sent[0]).toEqual({ status: 409, body: { error: OFFLINE } });
      expect(forged.sent[0]).toEqual(stranger.sent[0]);
    });

    it("surfaces a read-only destination folder as a clear error, not a success", async () => {
      const answer = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
      const refused = (message: string) => ({ isError: true, content: [{ type: "text", text: message }] });
      const sha = createHash("sha256").update(Buffer.from("hi")).digest("hex");
      const route = createInternalEnvironmentsRoutes(baseDeps({
        sharedComputersRequest: async (operation: unknown) => {
          const action = (operation as { action?: string }).action;
          if (action === "list_files") return refused("ENOTDIR: not a directory");
          if (action === "read_file") {
            return answer({ content: Buffer.from("hi").toString("base64"), encoding: "base64", bytes: 2, sha256: sha });
          }
          return refused("This folder is read-only");
        },
      }));
      const out = await call(route, { path: "/api/internal/copy-between-computers", body });
      expect(out.sent[0]?.status).toBe(409);
      expect(String((out.sent[0]?.body as { error?: string })?.error)).toMatch(/read-only/);
    });

    it("names each file on the working line and keeps what landed when the turn ends", async () => {
      const progress: string[] = [];
      let live = true;
      const answer = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
      const shaOf = (text: string) => createHash("sha256").update(text).digest("hex");
      const route = createInternalEnvironmentsRoutes(baseDeps({
        isActive: () => live,
        reportCopyProgress: (_threadId, filePath) => {
          progress.push(filePath);
          live = false;
        },
        sharedComputersRequest: async (operation: unknown) => {
          const op = operation as { action?: string; path?: string };
          if (op.action === "list_files" && op.path === "pair") {
            return answer({ entries: [{ name: "one.txt", type: "file" }, { name: "two.txt", type: "file" }], truncated: false });
          }
          if (op.action === "list_files") return { isError: true, content: [{ type: "text", text: "ENOTDIR: not a directory" }] };
          const name = String(op.path ?? "").split("/").pop() ?? "one.txt";
          const text = name === "two.txt" ? "2" : "1";
          if (op.action === "read_file") {
            return answer({ content: Buffer.from(text).toString("base64"), encoding: "base64", bytes: 1, sha256: shaOf(text) });
          }
          return answer({ written: true, bytes: 1, sha256: shaOf(text) });
        },
      }));
      const out = await call(route, {
        path: "/api/internal/copy-between-computers",
        body: {
          from: { computer_id: OWN, folder_id: folder, path: "pair" },
          to: { computer_id: OTHER, folder_id: folder, path: "pair" },
        },
      });
      expect(progress).toEqual(["pair/one.txt"]);
      expect(out.sent[0]?.status).toBe(409);
      const body = out.sent[0]?.body as { error?: string; copied?: Array<{ path: string }> };
      expect(body.error).toMatch(/turn ended/);
      expect(body.copied?.map(file => file.path)).toEqual(["pair/one.txt"]);
    });

    it("holds each written path, and a refusal keeps the files already copied", async () => {
      const held: string[] = [];
      const answer = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
      const shaOf = (text: string) => createHash("sha256").update(text).digest("hex");
      const route = createInternalEnvironmentsRoutes(baseDeps({
        misuseRefusal: (text: string) => {
          held.push(text);
          return text.includes("secret.txt") ? { status: 409, message: "refused secret.txt", code: "misuse_blocked" } : null;
        },
        sharedComputersRequest: async (operation: unknown) => {
          const op = operation as { action?: string; path?: string };
          if (op.action === "list_files" && op.path === "box") {
            return answer({ entries: [{ name: "ok.txt", type: "file" }, { name: "secret.txt", type: "file" }], truncated: false });
          }
          if (op.action === "list_files") return { isError: true, content: [{ type: "text", text: "ENOTDIR: not a directory" }] };
          const name = String(op.path ?? "").split("/").pop() ?? "";
          const text = name === "secret.txt" ? "no" : "yes";
          if (op.action === "read_file") {
            return answer({ content: Buffer.from(text).toString("base64"), encoding: "base64", bytes: text.length, sha256: shaOf(text) });
          }
          return answer({ written: true, bytes: text.length, sha256: shaOf(text) });
        },
      }));
      const out = await call(route, {
        path: "/api/internal/copy-between-computers",
        body: {
          from: { computer_id: OWN, folder_id: folder, path: "box" },
          to: { computer_id: OTHER, folder_id: folder, path: "out" },
        },
      });
      expect(held.some(text => text.includes("secret.txt"))).toBe(true);
      expect(out.sent[0]?.status).toBe(409);
      const body = out.sent[0]?.body as { error?: string; copied?: Array<{ path: string }>; pending?: string[] };
      expect(body.error).toMatch(/secret\.txt/);
      expect(body.copied?.map(file => file.path)).toEqual(["out/ok.txt"]);
      expect(body.pending).toContain("out/secret.txt");
    });

    it("puts the file name on the open copy step", () => {
      expect(copyProgressPatch([
        { id: "done", kind: "activity", tool: { name: "copy_between_computers", ok: true } },
        { id: "open", kind: "activity", tool: { name: "copy_between_computers" } },
      ], "notes/deep/idea.txt")).toEqual({
        id: "open",
        tool: { name: "copy_between_computers", step: { key: "writeFile", detail: "idea.txt" } },
      });
      expect(copyProgressPatch([], "a.txt")).toBeNull();
    });
  });
});
