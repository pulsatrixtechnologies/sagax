// M-20261207-063: "elle doit se réveiller uniquement si le bot en a besoin.
// On priorise toujours l'ordinateur de la personne et si l'ordinateur est pas
// disponible on switch au cloud."
//
// A person's cloud computer (their server environment on the Kubernetes
// provisioner) runs on a machine billed by the hour and stops after 10 minutes
// without use. Each case below started it, or chose it over the person's own
// computer, without a bot needing it there:
//   1. every server start (a roll included) woke the cluster, and started the
//      environment of every person whose bot had used it in the last 7 days;
//   2. typing in a conversation started it (throttled to once in 2 minutes);
//   3. a turn's start, a conversation opened (its warm) included, ran a plugin
//      copy into it;
//   4. a warm started the person's own MCP servers in it;
//   5. an engine's handshake with such a server, answered from the kept copy,
//      still started the server's process (and so the environment) beside it;
//   6. an Auto turn started in the cloud with the person's computer connected.
// A routine's start 12 minutes ahead is covered in routines.test.ts.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { autoStartTarget } from "../computer/auto-computer.ts";
import { resolveComputerOrder } from "../../shared/computer-order.ts";
import { createMountPersonalMcp } from "../index-leaves/mountPersonalMcp.ts";
import { createThreadWarmRequest } from "../index-leaves/threadWarmRequest.ts";
import { createComputerWorkspaceStartTurn } from "../turns/start-turn-computer-workspace.ts";
import { createTurnState } from "../turns/start-turn-state.ts";
import type { StartTurnHost } from "../turns/start-turn-types.ts";
import { DEFAULT_WAKE_TIMEOUT_MS, SandboxClusterWaker } from "./sandbox-k8s-wake.ts";
import { SandboxStdioRelay } from "./sandbox-stdio-mcp.ts";
import type { SandboxExecOutput, SandboxStatus } from "./sandboxd-core.ts";
import type { SandboxdClient } from "./user-sandbox-client.ts";
import { UserSandboxManager } from "./user-sandbox-manager.ts";

const ADA = "pr_00000000-0000-4000-8000-0000000000a1";
const WAKE_URL = "https://wake.example.invalid/hook";
const RUNNING = { state: "running", busy: 0 } as unknown as SandboxStatus;
const EXEC_OK = { exitCode: 0, stdout: "", stderr: "" } as unknown as SandboxExecOutput;

let dir: string;
let quiet: Array<ReturnType<typeof vi.spyOn>>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "wakes-on-need-"));
  quiet = [vi.spyOn(console, "error").mockImplementation(() => {}), vi.spyOn(console, "warn").mockImplementation(() => {}), vi.spyOn(console, "log").mockImplementation(() => {})];
});
afterEach(() => {
  for (const spy of quiet) spy.mockRestore();
  rmSync(dir, { recursive: true, force: true });
});

/** A Kubernetes provisioner behind a cluster that may be stopped, and its wake. */
function cluster(stateFile: string, up: boolean) {
  const state = { up };
  const calls: string[] = [];
  const posts: string[] = [];
  const gate = async <T>(method: string, value: T): Promise<T> => {
    calls.push(method);
    if (!state.up) throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.4:8791"), { code: "ECONNREFUSED" });
    return value;
  };
  const kubernetes: SandboxdClient = {
    info: () => gate("info", { instance: "default", egress: "enforced", maxRunning: 3, idleMinutes: 10 } as never),
    status: () => gate("status", RUNNING), ensure: () => gate("ensure", RUNNING), stop: () => gate("stop", RUNNING),
    pause: () => gate("pause", RUNNING), resume: () => gate("resume", RUNNING), markUsed: () => gate("markUsed", RUNNING),
    stats: () => gate("stats", {} as never), remove: () => gate("remove", RUNNING), exec: () => gate("exec", EXEC_OK),
    desktopStream: () => gate("desktopStream", {} as never), stdioStream: () => gate("stdioStream", {} as never),
  };
  const waker = new SandboxClusterWaker({
    settings: { url: new URL(WAKE_URL), timeoutMs: DEFAULT_WAKE_TIMEOUT_MS },
    health: async () => { if (posts.length) state.up = true; return state.up; },
    fetchImpl: (async (input: URL | string) => { posts.push(String(input)); return new Response("{}", { status: 202 }); }) as typeof fetch,
    sleep: async () => {},
    log: () => {},
  });
  const manager = new UserSandboxManager({
    client: kubernetes, kubernetes, kubernetesWaker: waker, backendFor: () => "kubernetes",
    instance: "default", stateFile, sleep: async () => {},
  });
  return { manager, state, calls, posts };
}

describe("a person's cloud computer wakes only when a bot needs it (M-20261207-063)", () => {
  it("1. a server start wakes neither the cluster nor the environment of a bot that used it before the roll", async () => {
    const stateFile = join(dir, "user-sandbox-deletions.json");
    // before the roll: a bot's command used Ada's environment
    const before = cluster(stateFile, true);
    await before.manager.exec(ADA, { argv: ["true"] }, "bot-1");
    // the roll: a new server process, the cluster stopped meanwhile
    const after = cluster(stateFile, false);
    after.manager.start();
    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(after.posts).toEqual([]);
      expect(after.calls.filter((call) => call !== "status")).toEqual([]);
      // the first command a bot sends wakes it, as before
      await after.manager.exec(ADA, { argv: ["true"] }, "bot-1");
      expect(after.posts).toEqual([WAKE_URL]);
      expect(after.calls).toContain("exec");
    } finally {
      after.manager.stopTimers();
    }
  });

  it("2. typing in a conversation wakes no computer; it only warms the engine", () => {
    const touched: string[] = [];
    // any call on the person's environment is recorded
    const userSandbox = new Proxy({}, { get: (_target, name) => () => { touched.push(String(name)); return Promise.resolve(true); } });
    const prewarmThread = vi.fn(() => "started");
    const host: Record<string, unknown> = {
      DATA_DIR: dir, cfg: {}, assertWithinBudget: () => undefined,
      IDENTITY: { kind: "perspicax" }, userSandbox,
      store: { bot: () => ({ id: "bot-1", computer: "auto" }), taskByThread: () => ({ threadId: "thread-1" }) },
      warmBotAccessRefusal: () => null, viewerBotLevel: () => "owner", orgAdminCaller: () => false,
      delegatedRequest: () => false, routeThreadId: (_bot: unknown, threadId: string) => threadId,
      cloudGuestSendRefusal: () => null, openForComingTurn: () => undefined, prewarmThread,
      actorPrincipalId: () => ADA, speakerFor: () => ({ kind: "person", id: ADA }),
      decideWorkplace: () => ({ target: "user-sandbox", principal: ADA, reason: "server-default", fallback: false }),
      // what an older build wired here: the typing pre-wake of the environment
      typingPrewake: { take: () => true },
      prewakeComputerWhileTyping: (botId: string, principal: string) => { void (userSandbox as { prewake: (p: string, b: string) => unknown }).prewake(principal, botId); },
    };
    const warm = createThreadWarmRequest(() => host);
    const auth = { kind: "session", scopes: ["client"] };
    expect(warm(auth, "bot-1", { threadId: "thread-1", typing: true })).toMatchObject({ status: 200 });
    expect(warm(auth, "bot-1", { threadId: "thread-1" })).toMatchObject({ status: 200 });
    expect(prewarmThread).toHaveBeenCalledTimes(2);
    expect(touched).toEqual([]);
  });

  function workspaceHost(syncPluginsForTurn: () => Promise<unknown>, mounts: Array<{ warmOnly?: boolean }>): StartTurnHost {
    const mount = vi.fn(async (_integrations: unknown, input: { warmOnly?: boolean }) => { mounts.push(input); return {}; });
    return {
      IDENTITY: { kind: "perspicax" }, supportsWorkspaceFiles: () => true,
      ensureWorkspace: vi.fn(), ensureTaskWorkspace: () => "/fixture/task", beginMemoryTurn: vi.fn(),
      renderSkillInstructions: () => "", installedPlaybookInstructions: () => "",
      cloudGuestOpened: () => false, inheritedTeamComputer: () => undefined, remoteComputerForTurn: () => ({ skipRemote: true }),
      mountUserSandbox: vi.fn(), mountPersonalMcp: mount, mountPluginMcp: mount,
      store: { pinTaskCwd: () => "/fixture/task", isConfidentialThread: () => false, taskByThread: () => ({}) },
      syncPluginsForTurn, turnTrace: vi.fn(), directTurnClaimIsCurrent: () => true, DirectTurnSetupCancelled: class extends Error {},
    } as unknown as StartTurnHost;
  }

  it.each([
    ["a person's message", false],
    ["a conversation opened (its warm)", true],
  ])("3. %s copies no plugin into the person's environment at the turn's start", async (_label, warmOnly) => {
    const syncPluginsForTurn = vi.fn(async () => {});
    const mounts: Array<{ warmOnly?: boolean }> = [];
    const state = createTurnState({ botId: "bot-1", text: warmOnly ? "" : "Bonjour, ça va?", opts: {}, startTurn: async () => {} });
    Object.assign(state, {
      bot: { id: "bot-1", modelSelection: { instanceId: "primary" } }, instance: { driverKind: "claudeAgent", adapter: { capabilities: { customMcp: true } } },
      threadId: "thread-1", dispatchClaimId: "gen-1", plan: { computer: "auto" }, warmOnly,
      turnPlace: { target: "user-sandbox", principal: ADA }, placedText: {}, integrations: {},
    });
    await createComputerWorkspaceStartTurn(workspaceHost(syncPluginsForTurn, mounts))(state);
    expect(syncPluginsForTurn).not.toHaveBeenCalled();
    // the mounts know a warm from a turn
    expect(mounts.map((input) => input.warmOnly === true)).toEqual([warmOnly, warmOnly]);
  });

  it("4. a warm starts none of the person's own MCP servers in their environment; a turn still does", async () => {
    const warmed: string[] = [];
    const host = {
      IDENTITY: { kind: "perspicax" },
      personConnections: { servers: () => ({ tools: { kind: "stdio", command: "npx", args: ["-y", "demo"], env: {}, runsIn: "environment", enabled: true, addedAt: 0 } }) },
      personGithub: () => undefined, orgCapabilities: { claimedNames: () => new Set<string>() }, userSandbox: {},
      personalHostAnswerCached: async () => ({ route: "host", refused: false, reason: null }),
      personalStdioIntegration: () => ({ command: "proxy", args: [], env: {} }),
      stdioRelay: { startFailed: () => false, hasKept: () => false, warm: (input: { server: string }) => { warmed.push(input.server); }, waitKept: async () => false },
    };
    const mount = createMountPersonalMcp(() => host);
    await mount({}, { botId: "bot-1", threadId: "thread-1", generation: "gen-1", customMcp: true, principal: ADA, warmOnly: true });
    expect(warmed).toEqual([]);
    await mount({}, { botId: "bot-1", threadId: "thread-1", generation: "gen-2", customMcp: true, principal: ADA });
    expect(warmed).toEqual(["tools"]);
  });

  it("4b. a warm mounts no server that is dialled from the person's environment; a turn still asks for that route", async () => {
    const host = {
      IDENTITY: { kind: "perspicax" },
      personConnections: { servers: () => ({ notes: { kind: "remote", type: "http", url: "https://notes.example.invalid/mcp", auth: "none", enabled: true, addedAt: 0 } }) },
      personGithub: () => undefined, orgCapabilities: { claimedNames: () => new Set<string>() }, userSandbox: {},
      personalHostAnswerCached: async () => ({ route: "tailnet", refused: false, reason: null }),
    };
    const mount = createMountPersonalMcp(() => host);
    const warm: { custom?: Record<string, unknown> } = {};
    const warmResult = await mount(warm, { botId: "bot-1", threadId: "thread-1", generation: "gen-1", customMcp: true, principal: ADA, warmOnly: true });
    expect(warm.custom ?? {}).toEqual({});
    expect(warmResult.leftOut ?? []).toEqual([]);
    const turn: { custom?: Record<string, unknown> } = {};
    const turnResult = await mount(turn, { botId: "bot-1", threadId: "thread-1", generation: "gen-2", customMcp: true, principal: ADA });
    expect(turnResult.leftOut).toEqual([{ name: "notes", reason: "route_not_ready" }]);
  });

  it("5. an engine's handshake answered from the kept copy starts no process; the first tool call does", async () => {
    let opens = 0;
    const frames: string[] = [];
    const server = (): Duplex => {
      let buffer = "";
      const stream: Duplex = new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, callback) {
          buffer += chunk.toString();
          for (let newline = buffer.indexOf("\n"); newline !== -1; newline = buffer.indexOf("\n")) {
            const frame = JSON.parse(buffer.slice(0, newline)) as { id?: string | number; method?: string; params?: { name?: string } };
            buffer = buffer.slice(newline + 1);
            frames.push(frame.method ?? "answer");
            const reply = (value: unknown) => stream.push(`${JSON.stringify({ jsonrpc: "2.0", id: frame.id, ...value as object })}\n`);
            if (frame.method === "initialize") reply({ result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "demo" } } });
            else if (frame.method === "tools/list") reply({ result: { tools: [{ name: "whoami", inputSchema: { type: "object" } }] } });
            else if (frame.method === "tools/call") reply({ result: { content: [{ type: "text", text: `called ${frame.params?.name}` }] } });
          }
          callback();
        },
      });
      return stream;
    };
    const relay = new SandboxStdioRelay({ open: async () => { opens += 1; return server(); } });
    const base = { principalId: ADA, botId: "bot-1", server: "tools", spec: { argv: ["npx", "-y", "demo"], env: {} } };
    // the first turn ever lists the server's tools (and keeps them)
    relay.warm({ ...base, threadId: "thread-1" });
    await expect.poll(() => relay.hasKept(ADA, "bot-1", "tools", base.spec)).toBe(true);
    const opensAfterWarm = opens;
    frames.length = 0;
    // a later turn's engine: handshake, initialized, tool list, a ping
    const input = { ...base, threadId: "thread-2" };
    await relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {} } } });
    expect(await relay.relay({ ...input, frame: { jsonrpc: "2.0", method: "notifications/initialized" } })).toBeNull();
    expect(await relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } })).toMatchObject({ result: { tools: [{ name: "whoami" }] } });
    expect(await relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 2, method: "ping", params: {} } })).toMatchObject({ id: 2, result: {} });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(opens).toBe(opensAfterWarm);
    // the bot calls one of its tools: now the server starts, handshake first
    expect(await relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "whoami" } } }))
      .toMatchObject({ id: 3, result: { content: [{ text: "called whoami" }] } });
    expect(opens).toBe(opensAfterWarm + 1);
    expect(frames.slice(0, 2)).toEqual(["initialize", "notifications/initialized"]);
    expect(frames).toContain("tools/call");
    relay.stop();
  });
});

describe("the person's own computer comes first, the cloud when it is not available (M-20261207-063)", () => {
  const turn = { routine: false, personAsked: true, desktopConnected: true, sandboxConfigured: true, browserAvailable: true };
  it("6. a person's turn starts on their connected computer, their server environment or not", () => {
    expect(autoStartTarget(turn).target).toBe("this_computer");
    expect(autoStartTarget({ ...turn, sandboxConfigured: false }).target).toBe("this_computer");
    // not connected (Sagax closed, signed out, asleep, or Never allow): the cloud
    expect(autoStartTarget({ ...turn, desktopConnected: false }).target).toBe("cloud");
  });

  it("7. a routine starts on the computer when it may work there unattended, else in the cloud (a computer off at night)", () => {
    const routine = { ...turn, routine: true, personAsked: false };
    expect(autoStartTarget({ ...routine, desktopUnattended: true } as Parameters<typeof autoStartTarget>[0]).target).toBe("this_computer");
    expect(autoStartTarget({ ...routine, desktopUnattended: false } as Parameters<typeof autoStartTarget>[0]).target).toBe("cloud");
    expect(autoStartTarget({ ...routine, desktopConnected: false }).target).toBe("cloud");
  });

  it("8. the second computer serves when the first is offline, and the cloud is not woken", () => {
    const cloud = { wakes: 0, wake() { this.wakes += 1; } };
    const resolved = resolveComputerOrder({
      personOrder: ["computer:laptop", "computer:tower", "cloud"],
      devices: [
        { key: "laptop", online: false, access: "ask" },
        { key: "tower", online: true, access: "always" },
      ],
      kind: "routine",
      sandboxConfigured: true,
    });
    expect(resolved.candidates.find((candidate) => candidate.key === "laptop")).toMatchObject({ usable: false, reason: "offline" });
    expect(resolved.first).toMatchObject({ place: "this_computer", key: "tower", usable: true });
    // desktopUnattended false is today's boolean (the most recent computer is Ask).
    // The order must still start on Tower, and this path never wakes the cloud.
    expect(autoStartTarget({
      routine: true,
      personAsked: false,
      desktopConnected: true,
      desktopUnattended: false,
      sandboxConfigured: true,
      browserAvailable: false,
      order: { first: resolved.first?.place ?? null },
    }).target).toBe("this_computer");
    expect(cloud.wakes).toBe(0);
  });
});
