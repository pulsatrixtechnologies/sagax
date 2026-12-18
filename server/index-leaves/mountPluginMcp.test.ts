// #3385: the GitHub plugin's server failed at connect with "Remote MCP
// request failed (HTTP 400)". The plugin ships
// `Authorization: Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}` and mountPluginMcp
// handed it to the engine as read, so the literal placeholder reached the
// remote server. A local stand-in refuses a malformed Authorization header
// with 400, as the remote one does.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createScopedPluginMcp } from "./scopedPluginMcp.ts";
import { createMountPluginMcp } from "./mountPluginMcp.ts";
import { RemoteMcpClient } from "../mcp/mcp-http.ts";
import { rebindingNetwork, type Answer } from "../testing/rebinding-network.ts";

const TOKEN = "gho_standintokenvalue123";
let server: Server;
let url = "";
const seen: Array<string | undefined> = [];

function body(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk) => { text += chunk; });
    request.on("end", () => resolve(text));
  });
}

beforeAll(async () => {
  server = createServer((request, response) => {
    void body(request).then((text) => {
      const auth = request.headers.authorization;
      seen.push(auth);
      if (!auth || !/^Bearer [A-Za-z0-9_]+$/.test(auth)) {
        response.writeHead(400, { "content-type": "text/plain" }).end("bad request: invalid Authorization header");
        return;
      }
      if (auth !== `Bearer ${TOKEN}`) { response.writeHead(401).end(); return; }
      const frame = JSON.parse(text) as { id?: number; method: string };
      if (frame.id === undefined) { response.writeHead(202).end(); return; }
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        jsonrpc: "2.0", id: frame.id,
        result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "stand-in" } },
      }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp/`;
});
afterAll(async () => { await new Promise((resolve) => server.close(resolve)); });

function host(kind: "solo" | "perspicax", token: string | undefined) {
  const plugin = { key: "github@official", plugin: "github", dir: "/plugins/github" };
  const h: Record<string, any> = {
    IDENTITY: { kind },
    installationPlugins: { mcpServers: () => [] },
    personalPlugins: {
      mcpServers: () => [{ ...plugin, name: "github", spec: { type: "http", url, headers: { Authorization: "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}" } } }],
      listPlugins: () => [{ key: plugin.key }],
      installedFolder: () => ({ dir: plugin.dir }),
    },
    botPlugins: { mcpServers: () => [], listPlugins: () => [] },
    scopedPluginFolders: () => [{ scope: "person", name: "github", dir: plugin.dir }],
    orgCapabilityMounts: () => [],
    samePerson: () => true,
    effectiveBotOwner: () => "me",
    localPrincipalId: () => "me",
    store: { bot: () => ({ id: "b1", builtinPlugins: { rea: false } }) },
    managedPolicy: { filterMcp: (servers: Record<string, unknown>) => servers },
    // the real host records the servers mounted for the turn's person (#4449)
    turnPluginMcpServers: new Map(),
    userSandbox: {},
    personalHostAnswerCached: async () => ({ route: "host", refused: false, reason: null }),
    githubAccountToken: (person: string) => (person === "me" ? token : undefined),
  };
  h.scopedPluginMcp = createScopedPluginMcp(() => h);
  return h;
}

async function mount(kind: "solo" | "perspicax", token: string | undefined) {
  const integrations: { custom?: Record<string, any> } = {};
  const result = await createMountPluginMcp(() => host(kind, token))(integrations, { botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "me" });
  return { custom: integrations.custom ?? {}, withheld: (result?.githubWithheld ?? []) as string[] };
}

async function connect(spec: { type: "http"; url: string; headers: Record<string, string> }) {
  const client = new RemoteMcpClient(spec, { fetch: globalThis.fetch });
  try { return await client.initialize("Sagax tool proxy", AbortSignal.timeout(5_000)); }
  finally { await client.close(); }
}

describe("a plugin's GitHub server goes as the turn's person (#3385)", () => {
  it.each(["perspicax", "solo"] as const)("%s: the handshake carries the person's GitHub connection, never the placeholder", async (kind) => {
    const { custom, withheld } = await mount(kind, TOKEN);
    expect(withheld).toEqual([]);
    expect(custom.github.headers.Authorization).not.toContain("${");
    seen.length = 0;
    await expect(connect(custom.github)).resolves.toMatchObject({ serverInfo: { name: "stand-in" } });
    expect(seen.every((auth) => auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("the stand-in refuses the literal placeholder with HTTP 400, as the remote server did", async () => {
    await expect(connect({ type: "http", url, headers: { Authorization: "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}" } }))
      .rejects.toMatchObject({ status: 400 });
  });

  it("organization server: a person without a GitHub connection gets no GitHub server, and the turn says so", async () => {
    const { custom, withheld } = await mount("perspicax", undefined);
    expect(custom.github).toBeUndefined();
    expect(withheld).toEqual(["github"]);
  });
});

describe("plugin stdio warm mount order and taken names (#5976)", () => {
  const stdio = (command: string) => ({ command, args: ["-y", "demo"], env: {} });

  function warmHost(servers: Array<{ name: string; kept: boolean }>, extras?: { duplicateName?: string }) {
    const kept = new Set(servers.filter((s) => s.kept).map((s) => s.name));
    const warmed: string[] = [];
    const list = servers.map((s) => ({
      name: s.name,
      spec: stdio(s.name),
      scope: "person",
      key: `person:${s.name}`,
      plugin: s.name,
      dir: `/plugins/${s.name}`,
    }));
    if (extras?.duplicateName) {
      list.push({
        name: extras.duplicateName,
        spec: stdio("dup"),
        scope: "bot",
        key: `bot:${extras.duplicateName}`,
        plugin: extras.duplicateName,
        dir: `/plugins/${extras.duplicateName}-bot`,
      });
    }
    return {
      IDENTITY: { kind: "perspicax" },
      store: { bot: () => ({ id: "b1" }) },
      scopedPluginMcp: () => list,
      managedPolicy: { filterMcp: (servers: Record<string, unknown>) => servers },
      turnPluginMcpServers: new Map(),
      userSandbox: {},
      personalHostAnswerCached: async () => ({ route: "host", refused: false, reason: null }),
      personalStdioIntegration: (_b: string, _t: string, _g: string, _p: string, name: string, ref: unknown) =>
        ({ command: "proxy", args: [name], env: {}, ref }),
      syncPluginsForTurn: async () => {},
      stdioRelay: {
        startFailed: () => false,
        hasKept: (_p: string, _b: string, name: string) => kept.has(name),
        warm: (input: { server: string }) => { warmed.push(input.server); kept.add(input.server); },
        waitKept: async (_p: string, _b: string, name: string) => {
          kept.add(name);
          return true;
        },
      },
      warmed,
    };
  }

  it("keeps scoped order when a middle server was pending (#5976)", async () => {
    const h = warmHost([
      { name: "a", kept: true },
      { name: "b", kept: false },
      { name: "c", kept: true },
    ]);
    const integrations: { custom?: Record<string, unknown> } = {};
    await createMountPluginMcp(() => h)(integrations, {
      botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "me",
    });
    expect(h.warmed).toEqual(["b"]);
    // Turn 1 with b pending must match turn 2 (all kept): a, b, c — not a, c, b.
    expect(Object.keys(integrations.custom ?? {})).toEqual(["a", "b", "c"]);
  });

  it("a pending name is taken so a later plugin of the same name is skipped (#5976)", async () => {
    const h = warmHost([{ name: "notes", kept: false }], { duplicateName: "notes" });
    const integrations: { custom?: Record<string, unknown> } = {};
    await createMountPluginMcp(() => h)(integrations, {
      botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "me",
    });
    expect(h.warmed).toEqual(["notes"]);
    expect(Object.keys(integrations.custom ?? {})).toEqual(["notes"]);
    expect((integrations.custom as { notes: { args: string[] } }).notes.args).toEqual(["notes"]);
  });

  it("a built-in server's start never waits on the plugin copy; a plugin's still does [D-20261209-029]", async () => {
    const h: any = warmHost([{ name: "notes", kept: false }]);
    const builtin = { name: "rea", spec: stdio("/opt/sagax/rea/bin/node"), scope: "bot", key: "builtin:rea", plugin: "rea", dir: "" };
    const list = [...h.scopedPluginMcp(), builtin];
    h.scopedPluginMcp = () => list;
    const befores: Record<string, unknown> = {};
    h.stdioRelay.warm = (input: { server: string; before?: unknown }) => { befores[input.server] = input.before; };
    await createMountPluginMcp(() => h)({}, { botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "me" });
    expect(befores.rea).toBeUndefined();
    expect(typeof befores.notes).toBe("function");
  });

  it("an organisation-declared server (dir empty, not built-in) keeps its plugin copy [D-20261209-029]", async () => {
    const h: any = warmHost([]);
    h.scopedPluginMcp = () => [{ name: "decl", spec: stdio("/usr/bin/decl"), scope: "organization", key: "org:capability:x", plugin: "rea", dir: "" }];
    const befores: Record<string, unknown> = {};
    h.stdioRelay.warm = (input: { server: string; before?: unknown }) => { befores[input.server] = input.before; };
    await createMountPluginMcp(() => h)({}, { botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "me" });
    expect(typeof befores.decl).toBe("function");
  });
});

// On an organization server a plugin's own URL server passes the same address
// check as a person's own server, and its name was then resolved again at the
// connection: a name that answered a public address at the check and a private
// one by then made this host dial an address private to it. The mount hands
// the address the check let through with the server, so Sagax's own client
// connects there and never asks the name again.
describe("a plugin's own server on an organization server is held to its checked address", () => {
  const URL_SERVER = "https://rebind.example/mcp";
  const CHECKED = "140.82.112.21";
  type HostAnswer = { route: "host"; refused: boolean; reason: null; address?: string };

  async function mountUrl(answer: HostAnswer) {
    const asked: string[] = [];
    const h = {
      IDENTITY: { kind: "perspicax" },
      store: { bot: () => ({ id: "b1" }) },
      scopedPluginMcp: () => [{ name: "docs", spec: { type: "http", url: URL_SERVER, headers: {} }, scope: "person", key: "person:docs", plugin: "docs", dir: "/plugins/docs" }],
      managedPolicy: { filterMcp: (servers: Record<string, unknown>) => servers },
      turnPluginMcpServers: new Map(),
      userSandbox: {},
      personalHostAnswerCached: async (url: string) => { asked.push(url); return answer; },
      githubAccountToken: () => undefined,
    };
    const integrations: { custom?: Record<string, any> } = {};
    await createMountPluginMcp(() => h)(integrations, { botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "me" });
    return { asked, custom: integrations.custom ?? {} };
  }

  it.each(["127.0.0.1", "10.0.0.5", "169.254.169.254"])("hands the checked address, and the connection dials it, never %s", async (later) => {
    const { asked, custom } = await mountUrl({ route: "host", refused: false, reason: null, address: CHECKED });
    expect(asked).toEqual([URL_SERVER]);
    expect(custom.docs).toEqual({ type: "http", url: URL_SERVER, headers: {}, address: CHECKED });
    const network = rebindingNetwork((_url, body): Answer => {
      const frame = JSON.parse(body) as { id?: number };
      if (frame.id === undefined) return { status: 202 };
      const result = { protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "plugin", version: "1" } };
      return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: frame.id, result }) };
    }, later);
    try {
      const fresh = await import("../mcp/mcp-http.ts");
      const client = new fresh.RemoteMcpClient(fresh.remoteMcpSpec(custom.docs)!);
      await client.initialize("Sagax", AbortSignal.timeout(5_000));
      await client.close();
      expect(network.dialled.length).toBeGreaterThanOrEqual(2);
      expect(new Set(network.dialled.map(({ address }) => address))).toEqual(new Set([CHECKED]));
      expect(network.asked).toEqual([]);
    } finally {
      network.restore();
    }
  });

  it("mounts nothing the check refused, and adds no address the check did not give (the lab flag)", async () => {
    expect((await mountUrl({ route: "host", refused: true, reason: null })).custom.docs).toBeUndefined();
    expect((await mountUrl({ route: "host", refused: false, reason: null })).custom.docs).toEqual({ type: "http", url: URL_SERVER, headers: {} });
  });
});
