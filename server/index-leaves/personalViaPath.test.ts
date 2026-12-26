// A bot uses a read-only tool of an MCP server its person runs on a computer
// they enrolled for remote access, or on their private network (#9928), and
// nobody else's turn does. The mount, the address check, the loopback route, the
// computer's session router and the forwarder are the real ones; only the
// gateway, the tunnel's binary and the desktop's socket are fakes. Example names.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { PersonalMcpVia } from "../../shared/personal-mcp-via.ts";
import { DesktopBridges } from "../desktop/desktop-bridge.ts";
import { beginDeviceAskTurn, deviceAskContext } from "../desktop/desktop-model-grant.ts";
import { RemoteMcpClient } from "../mcp/mcp-http.ts";
import { listingOf, parsePersonalMcpInput, type PersonalMcpServer } from "../people/person-connections.ts";
import { closeTailnetRoute, ROUTE_KEY_HEADER } from "../people/personal-mcp-route.ts";
import { createHostComputerRouter } from "../remote-support/host-computer-router.ts";
import { createHostComputerStore } from "../remote-support/host-computer-store.ts";
import { openPortStream, portForwardCommand } from "../remote-support/remote-port-stream.ts";
import { createAddPersonalMcpServer } from "./addPersonalMcpServer.ts";
import { createMountPersonalMcp } from "./mountPersonalMcp.ts";
import { createPersonalHostAnswerCached } from "./personalHostRefusalCached.ts";
import { createPersonalServerListing } from "./personalServerListing.ts";

const ADA = "pr_ada";
const NIMBUS = "pr_nimbus";
const STUDIO = `h_${"a".repeat(32)}`;
const SHARED = `h_${"b".repeat(32)}`;
const ENROLLED: PersonalMcpVia = { path: "enrolled", hostId: STUDIO };
const NETWORK: PersonalMcpVia = { path: "network" };
const LAN = "http://192.168.1.20:3000/mcp";

const closers: Array<() => unknown> = [];
afterEach(async () => {
  await closeTailnetRoute();
  for (const close of closers.splice(0).reverse()) await close();
});

/** A small MCP server with one read-only tool, on this machine's loopback: it
 * plays the server that runs on the other computer. */
async function mcpServer(): Promise<{ port: number; calls: Array<{ method: string; tool?: string; token?: string; host?: string }> }> {
  const calls: Array<{ method: string; tool?: string; token?: string; host?: string }> = [];
  const read = async (req: IncomingMessage) => { let text = ""; for await (const part of req) text += String(part); return text; };
  const server: Server = createServer(async (req, res) => {
    const message = JSON.parse(await read(req) || "{}") as { id?: number; method?: string; params?: { name?: string } };
    calls.push({ method: message.method ?? req.method ?? "", tool: message.params?.name, token: req.headers.authorization, host: req.headers.host });
    if (message.id === undefined) { res.writeHead(202).end(); return; }
    const result = message.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "stock", version: "1" } }
      : message.method === "tools/list" ? { tools: [{ name: "stock_count", description: "How many are left", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] }
        : { content: [{ type: "text", text: "42 left" }] };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  closers.push(() => { server.closeAllConnections(); server.close(); });
  return { port: (server.address() as AddressInfo).port, calls };
}

interface Setup {
  servers: Record<string, Record<string, PersonalMcpServer>>;
  access?: "always" | "ask" | "never";
  scope?: string[] | null;
  online?: boolean;
  /** what the person answers on the card of Ask every time */
  answer?: () => Promise<string | null>;
  desktops?: string[];
  desktopAccess?: "always" | "ask" | "never";
  networkOff?: boolean;
  /** where the fake desktop really connects a private address */
  lanPort?: number;
}

/** This server, with two people. Studio-Server is Ada's; a colleague shared
 * another computer with her. */
function host(setup: Setup) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-via-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const seen = new Date().toISOString();
  const row = (hostId: string, installedBy: string, extra = {}) => ({ hostId, hostname: "Studio-Server", org: "Acme", scope: "full-control", installedBy, enrolledAt: seen, expiresAt: "2099-01-01T00:00:00Z", lastSeenAt: h.setup.online === false ? "2020-01-01T00:00:00Z" : seen, revokedAt: null, state: "enrolled", ...extra });
  const log = { opened: [] as string[], ports: [] as Array<{ principalId: string; port: number }>, cards: 0, lan: [] as Array<{ person: string; host: string; port: number }> };
  const unattendedHosts = {
    // the gateway answers a whole organization: whose a host is, is Sagax's to read
    list: async () => ({ available: true as const, hosts: [row(STUDIO, "sub-ada"), row(SHARED, "sub-bo", { sharedBy: "Bo" })] as never }),
    open: async (viewer: { principalId: string }, _hostId: string, options: { seatFor?: { botId: string; threadId: string } }) => {
      log.opened.push(viewer.principalId);
      return { ok: true as const, code: "K7QMNP", botId: options.seatFor!.botId, threadId: options.seatFor!.threadId, session: `s-${viewer.principalId}` };
    },
    installCode: async () => { throw new Error("unused"); },
  };
  const hostComputers = createHostComputerRouter({
    store: createHostComputerStore({ dataDir: dir }),
    hosts: unattendedHosts,
    sessions: {
      target: ({ principalId, id }) => (log.opened.includes(principalId) && id === `s-${principalId}` ? { id, os: "linux" } : null),
      exec: async () => { throw new Error("no command is run"); },
      connectPort: async ({ principalId, port }) => {
        log.ports.push({ principalId, port });
        return openPortStream({ spawn: () => spawn("/bin/sh", ["-c", portForwardCommand("linux", port)], { stdio: ["pipe", "pipe", "ignore"] }), openMs: 5_000 }).catch((error: Error) => ({ error: error.message }));
      },
      screen: async () => null, close: async () => null, markQuiet: () => undefined,
    },
    botThread: (botId) => `t-${botId}`,
    botName: () => "Wren",
    consumeApproval: () => false,
    raiseQuestion: () => null,
  });
  const h: Record<string, any> = {
    setup, log, hostComputers, unattendedHosts,
    IDENTITY: { kind: "perspicax" },
    DATA_DIR: dir,
    cfg: { mcpServers: {} },
    PersonConnectionsError: Error,
    reservedMcpName: () => false,
    perspicaxSubOf: (person: string) => ({ [ADA]: "sub-ada", [NIMBUS]: "sub-nimbus" })[person] ?? null,
    personalHostChecks: new Map(),
    personConnections: {
      servers: (person: string) => h.setup.servers[person] ?? {},
      list: (person: string) => Object.entries(h.setup.servers[person] ?? {}).map(([name, server]) => listingOf(name, server as PersonalMcpServer)),
      add: () => undefined,
    },
    personGithub: () => undefined,
    orgCapabilities: { claimedNames: () => new Set<string>() },
    store: { bot: (id: string) => ({ id, owner: id === "wren" ? ADA : NIMBUS }) },
    effectiveBotOwner: (bot: { owner: string }) => bot.owner,
    remoteHostAccess: { get: () => h.setup.access ?? "always" },
    remoteHostSharing: { botScope: () => h.setup.scope ?? null },
    remoteHostBotGate: async () => { log.cards += 1; return h.setup.answer?.() ?? null; },
    workplacePreference: () => ({ network: h.setup.networkOff ? "off" : "all" }),
    desktopTunnels: {
      connected: (person: string) => (h.setup.desktops ?? []).includes(person),
      selectedBridge: (person: string) => ((h.setup.desktops ?? []).includes(person) ? `desk-${person}` : null),
      open: async (person: string, to: string, port: number) => {
        log.lan.push({ person, host: to, port });
        const socket = connect(h.setup.lanPort!, "127.0.0.1");
        await once(socket, "connect");
        return socket;
      },
    },
    desktopBridges: {
      accessFor: () => h.setup.desktopAccess ?? "always",
      allows: async () => { log.cards += 1; return (await h.setup.answer?.()) == null; },
    },
  };
  h.personalHostAnswerCached = createPersonalHostAnswerCached(() => h);
  return h;
}

const saved = (url: string, via: PersonalMcpVia, extra = {}): PersonalMcpServer => parsePersonalMcpInput({ name: "stock", url, via, ...extra }).server;

type Mounted = { custom: Record<string, { type: "http"; url: string; headers: Record<string, string> }>; leftOut: Array<{ name: string; reason: string }>; starting: string[] };
let threads = 0;
async function turn(h: Record<string, any>, principal: string, input: Record<string, unknown> = {}): Promise<Mounted> {
  const integrations: { custom?: Mounted["custom"] } = {};
  // each turn here is a conversation of its own, unless said otherwise
  const result = await createMountPersonalMcp(() => h)(integrations as never, { botId: principal === ADA ? "wren" : "owl", threadId: `t${threads += 1}`, generation: "g", customMcp: true, principal, unattended: true, ...input } as never);
  return { custom: integrations.custom ?? {}, leftOut: result.leftOut, starting: result.starting };
}

async function useTool(spec: Mounted["custom"][string]): Promise<{ tools: unknown; answer: unknown }> {
  const client = new RemoteMcpClient(spec);
  const signal = AbortSignal.timeout(15_000);
  await client.initialize("probe", signal);
  const tools = await client.request("tools/list", {}, signal);
  const answer = await client.request("tools/call", { name: "stock_count", arguments: {} }, signal);
  await client.close().catch(() => undefined);
  return { tools, answer };
}

describe.skipIf(process.platform === "win32")("a personal server on an enrolled computer", () => {
  it("a bot lists and calls its read-only tool, with the person's token", async () => {
    const there = await mcpServer();
    const h = host({ servers: { [ADA]: { stock: saved(`http://127.0.0.1:${there.port}/mcp`, ENROLLED, { auth: "token", token: "secret-1" }) } } });
    const { custom, leftOut, starting } = await turn(h, ADA);
    expect({ leftOut, starting }).toEqual({ leftOut: [], starting: [] });
    // what the engine holds names neither that computer nor its port
    expect(custom.stock!.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}$/);
    const used = await useTool(custom.stock!);
    expect(used.tools).toMatchObject({ tools: [{ name: "stock_count", annotations: { readOnlyHint: true } }] });
    expect(used.answer).toMatchObject({ content: [{ text: "42 left" }] });
    expect(there.calls.filter((call) => call.tool === "stock_count")).toEqual([{ method: "tools/call", tool: "stock_count", token: "Bearer secret-1", host: `127.0.0.1:${there.port}` }]);
    expect(new Set(h.log.ports.map((one: { principalId: string }) => one.principalId))).toEqual(new Set([ADA]));
    expect(h.log.opened).toEqual([ADA]);
  }, 30_000);

  it("answers a listening stream with 405: that path carries one call at a time", async () => {
    const h = host({ servers: { [ADA]: { stock: saved("http://127.0.0.1:3000/mcp", ENROLLED) } } });
    const { custom } = await turn(h, ADA);
    const got = await fetch(custom.stock!.url, { headers: { ...custom.stock!.headers, accept: "text/event-stream" } });
    expect(got.status).toBe(405);
    expect(h.log.ports).toEqual([]);
  });

  it("nobody else reaches it: not their turn, not their key, not a copy of the server", async () => {
    const there = await mcpServer();
    const server = saved(`http://127.0.0.1:${there.port}/mcp`, ENROLLED);
    const h = host({ servers: { [ADA]: { stock: server } } });
    const ada = await turn(h, ADA);
    // another person's turn has no such server
    expect(await turn(h, NIMBUS)).toMatchObject({ custom: {}, leftOut: [] });
    // the same entry saved by them names a computer that is not theirs
    h.setup.servers = { [ADA]: { stock: server }, [NIMBUS]: { stock: server } };
    const nimbus = await turn(h, NIMBUS);
    expect(nimbus.custom).toEqual({});
    expect(nimbus.leftOut).toEqual([{ name: "stock", reason: "enrolled_off" }]);
    // a path of hers opens with no key, or with a key of theirs, for nobody
    h.setup.servers[NIMBUS] = { near: saved(LAN, NETWORK) };
    h.setup.desktops = [NIMBUS];
    const theirs = (await turn(h, NIMBUS)).custom.near!;
    for (const headers of [{}, { [ROUTE_KEY_HEADER]: theirs.headers[ROUTE_KEY_HEADER]! }]) {
      expect((await fetch(ada.custom.stock!.url, { method: "POST", headers, body: "{}" })).status).toBe(404);
    }
    expect(there.calls).toEqual([]);
    expect(h.log.opened).toEqual([ADA]);
  });

  it("a computer a colleague shared is not one they enrolled", async () => {
    const h = host({ servers: { [ADA]: { stock: saved("http://127.0.0.1:3000/mcp", { path: "enrolled", hostId: SHARED }) } } });
    expect((await turn(h, ADA)).leftOut).toEqual([{ name: "stock", reason: "enrolled_off" }]);
    expect(h.log.opened).toEqual([]);
  });

  it("keeps the rules of that computer: Never, the bots it is kept to, and other people's bots", async () => {
    const servers = { [ADA]: { stock: saved("http://127.0.0.1:3000/mcp", ENROLLED) } };
    const refused = [{ name: "stock", reason: "path_not_allowed" }];
    expect((await turn(host({ servers, access: "never" }), ADA)).leftOut).toEqual(refused);
    expect((await turn(host({ servers, scope: ["ember"] }), ADA)).leftOut).toEqual(refused);
    expect((await turn(host({ servers }), ADA, { botId: "owl" })).leftOut).toEqual(refused);
    expect(Object.keys((await turn(host({ servers, scope: ["owl"] }), ADA, { botId: "owl" })).custom)).toEqual(["stock"]);
  });

  it("Ask every time: one card per turn, at its first call; a refusal ends with its turn; Never is obeyed at once", async () => {
    const there = await mcpServer();
    let answer: string | null = "no";
    const h = host({ servers: { [ADA]: { stock: saved(`http://127.0.0.1:${there.port}/mcp`, ENROLLED) } }, access: "ask", answer: async () => answer });
    beginDeviceAskTurn("wren", "same");
    const { custom, starting } = await turn(h, ADA, { threadId: "same" });
    // the mount asks nothing and opens nothing: the turn's first call does
    expect({ starting, cards: h.log.cards, opened: h.log.opened }).toEqual({ starting: [], cards: 0, opened: [] });
    const call = () => fetch(custom.stock!.url, { method: "POST", headers: custom.stock!.headers, body: "{}" });
    expect([(await call()).status, (await call()).status]).toEqual([502, 502]);
    expect(h.log).toMatchObject({ cards: 1, opened: [] });
    answer = null;
    beginDeviceAskTurn("wren", "same");
    await useTool(custom.stock!);
    expect(h.log.cards).toBe(2);
    h.setup.access = "never";
    expect((await call()).status).toBe(502);
    expect(h.log.cards).toBe(2);
  }, 30_000);

  it("stops at once when the server is removed, turned off or moved to another computer", async () => {
    const there = await mcpServer();
    const url = `http://127.0.0.1:${there.port}/mcp`;
    const h = host({ servers: { [ADA]: { stock: saved(url, ENROLLED) } } });
    for (const next of [{}, { stock: { ...saved(url, ENROLLED), enabled: false } }, { stock: saved(url, { path: "enrolled", hostId: SHARED }) }]) {
      h.setup.servers = { [ADA]: { stock: saved(url, ENROLLED) } };
      const { custom } = await turn(h, ADA);
      h.setup.servers = { [ADA]: next };
      expect((await fetch(custom.stock!.url, { method: "POST", headers: custom.stock!.headers, body: "{}" })).status).toBe(404);
    }
    expect(there.calls).toEqual([]);
  });

  it("starts nothing in a warm, and says when that computer is off or its server is down", async () => {
    const servers = { [ADA]: { stock: saved("http://127.0.0.1:1/mcp", ENROLLED) } };
    const warm = host({ servers });
    expect(await turn(warm, ADA, { warmOnly: true })).toMatchObject({ custom: {}, starting: [] });
    expect(warm.log.opened).toEqual([]);
    const down = (await turn(warm, ADA)).custom.stock!;
    const answer = await fetch(down.url, { method: "POST", headers: down.headers, body: "{}" });
    expect(answer.status).toBe(502);
    expect(await answer.text()).toContain("Nothing answers on that port");
    expect((await turn(host({ servers, online: false }), ADA)).leftOut).toEqual([{ name: "stock", reason: "enrolled_off" }]);
  });
});

describe("a personal server on the private network", () => {
  it("is opened by the person's own computer, and its tool answers", async () => {
    const there = await mcpServer();
    const h = host({ servers: { [ADA]: { stock: saved(LAN, NETWORK) } }, desktops: [ADA], lanPort: there.port });
    const { custom } = await turn(h, ADA);
    expect((await useTool(custom.stock!)).answer).toMatchObject({ content: [{ text: "42 left" }] });
    expect(h.log.lan.length).toBeGreaterThan(0);
    for (const opened of h.log.lan) expect(opened).toEqual({ person: ADA, host: "192.168.1.20", port: 3000 });
  });

  it("never through another person's computer, and never from this server", async () => {
    const h = host({ servers: { [ADA]: { stock: saved(LAN, NETWORK) } }, desktops: [NIMBUS] });
    expect((await turn(h, ADA)).leftOut).toEqual([{ name: "stock", reason: "network_computer_off" }]);
    h.setup.desktops = [ADA];
    const { custom } = await turn(h, ADA);
    h.setup.desktops = [NIMBUS];
    expect((await fetch(custom.stock!.url, { method: "POST", headers: custom.stock!.headers, body: "{}" })).status).toBe(502);
    expect(h.log.lan).toEqual([]);
  });

  it("follows that computer's option and rule", async () => {
    const servers = { [ADA]: { stock: saved(LAN, NETWORK) } };
    expect((await turn(host({ servers, desktops: [ADA], networkOff: true }), ADA)).leftOut).toEqual([{ name: "stock", reason: "network_routing_off" }]);
    expect((await turn(host({ servers, desktops: [ADA], desktopAccess: "never" }), ADA)).leftOut).toEqual([{ name: "stock", reason: "path_not_allowed" }]);
  });

  it("Ask every time, through the real desktop rule: one card per turn, shared with the turn's other requests, and a new one next turn", async () => {
    const there = await mcpServer();
    const bridges = new DesktopBridges(() => ADA);
    closers.push(() => bridges.close());
    const desk = { id: randomUUID(), name: "Work laptop", platform: "darwin", attachmentsDir: "/tmp/acme", capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: true } } as const;
    bridges.register(desk as never, "ada-1", "a".repeat(64));
    bridges.setAccess(ADA, desk.id, "ask");
    const answers = [true, false, true];
    const cards: string[] = [];
    bridges.setAskHook(async ({ device, context }) => { cards.push(`${device.name} ${context.botId} ${context.threadId}`); return answers[cards.length - 1]!; });
    const h = host({ servers: { [ADA]: { stock: saved(LAN, NETWORK) } }, desktops: [ADA], lanPort: there.port });
    h.desktopBridges = bridges;
    h.desktopTunnels.selectedBridge = () => desk.id;
    beginDeviceAskTurn("wren", "real");
    const { custom, starting } = await turn(h, ADA, { threadId: "real" });
    expect({ starting, cards }).toEqual({ starting: [], cards: [] });
    // the first turn: allowed once for its calls and for its other requests on that computer
    await useTool(custom.stock!);
    expect(await bridges.allows(ADA, desk.id, deviceAskContext({ botId: "wren", threadId: "real" }, ADA)!)).toBe(true);
    expect(cards).toEqual(["Work laptop wren real"]);
    // the next turn asks again, whatever the last answer; a refusal holds for that turn
    const call = async () => (await fetch(custom.stock!.url, { method: "POST", headers: custom.stock!.headers, body: "{}" })).status;
    beginDeviceAskTurn("wren", "real");
    expect([await call(), await call()]).toEqual([502, 502]);
    expect(cards).toHaveLength(2);
    beginDeviceAskTurn("wren", "real");
    await useTool(custom.stock!);
    expect(cards).toHaveLength(3);
    // Never closes it within the turn that was allowed
    bridges.setAccess(ADA, desk.id, "never");
    expect(await call()).toBe(502);
    expect(cards).toHaveLength(3);
  }, 30_000);
});

describe("the choice in My connections", () => {
  it("says the computer by its name, the path, and its state", async () => {
    const servers = { [ADA]: { stock: saved("http://127.0.0.1:3000/mcp", ENROLLED), nas: saved(LAN, NETWORK) } };
    const [stock, nas] = await createPersonalServerListing(() => host({ servers }))(ADA);
    expect(stock).toMatchObject({ via: ENROLLED, computer: "Studio-Server", ownComputer: false, authState: "ready" });
    expect(stock.pathState).toBeUndefined();
    expect(nas).toMatchObject({ via: NETWORK, pathState: "network_computer_off" });
  });

  it("refuses to save a path that is closed, or another person's computer", async () => {
    const h = host({ servers: {} });
    const add = (person: string, via: PersonalMcpVia, url: string) => createAddPersonalMcpServer(() => h)(person, { name: "stock", url, via });
    await add(ADA, ENROLLED, "http://127.0.0.1:3000/mcp");
    await expect(add(NIMBUS, ENROLLED, "http://127.0.0.1:3000/mcp")).rejects.toThrow(/no longer one of yours/);
    await expect(add(ADA, NETWORK, LAN)).rejects.toThrow(/private network/);
  });
});
