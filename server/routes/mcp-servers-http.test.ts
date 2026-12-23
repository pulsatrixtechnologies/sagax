import { mkdtempSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { McpOAuthManager, McpOAuthVault } from "../mcp/mcp-oauth.ts";
import { startFakeOAuthMcp } from "../testing/fake-oauth-mcp-server.ts";
import {
  createMcpServersHttpRoutes,
  type McpServersHttpDeps,
} from "./mcp-servers-http.ts";
import type { RouteContext } from "./table.ts";
import { PASS } from "./table.ts";

const probe = vi.hoisted(() => vi.fn());
vi.mock("../mcp/mcp-probe.ts", () => ({ probeMcpServer: probe }));

const admin: RequestAuth = {
  kind: "session",
  via: "cookie",
  scopes: ["admin"],
  session: {
    id: "s1",
    label: "web",
    scopes: ["admin"],
    createdAt: 0,
    expiresAt: 0,
    lastUsedAt: 0,
    principalId: "pr_admin",
  } as never,
};

const member: RequestAuth = {
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: {
    id: "s2",
    label: "web",
    scopes: ["client"],
    createdAt: 0,
    expiresAt: 0,
    lastUsedAt: 0,
    principalId: "pr_member",
  } as never,
};

function harness(over: Partial<McpServersHttpDeps> = {}) {
  let servers: Record<string, unknown> = {
    notes: { url: "https://mcp.example.test/mcp", headers: {}, enabled: true },
  };
  let busy = false;
  let probes = 0;
  const forgotten: string[] = [];
  const deps: McpServersHttpDeps = {
    vaultKeyRead: () => null,
    mcpServers: () => servers,
    mcpViewer: () => "pr_admin",
    mcpServerResponse: () => ({ servers: Object.keys(servers).map((name) => ({ name })) }),
    mcpServerNamesResponse: () => ({ servers: Object.keys(servers).map((name) => ({ name, enabled: true })) }),
    probeMcpOAuth: async () => undefined,
    mcpOAuth: {
      status: () => ({ auth: "none" }),
      pendingFor: () => false,
      probe: async () => ({ auth: "none" }),
      disconnect: async () => undefined,
      forget: async (name) => { forgotten.push(name); },
      refresh: async () => false,
      withAuthHeaders: (s) => s,
      vault: { accounts: () => [] },
    },
    remoteMcpServers: (names) => {
      const out: Record<string, { url: string; headers: Record<string, string>; enabled: boolean }> = {};
      for (const [name, raw] of Object.entries(servers)) {
        if (names && !names.includes(name)) continue;
        if (raw && typeof raw === "object" && "url" in raw) out[name] = raw as never;
      }
      return out as never;
    },
    managedPolicy: { mcpAllowed: () => true },
    mcpPolicyRefusal: () => undefined,
    persistMcpServers: (next) => { servers = next; },
    bots: () => [],
    patchBot: () => null,
    broadcast: () => undefined,
    wireBot: (bot) => bot,
    startMcpSignIn: async () => ({ status: 200, body: { authorizationUrl: "https://auth.example.test" } }),
    personalMcpNamesForGuard: () => new Set(),
    acquireMcpConfig: () => (busy ? false : (busy = true)),
    releaseMcpConfig: () => { busy = false; },
    mcpProbesInFlight: () => probes,
    beginMcpProbe: () => { probes += 1; },
    endMcpProbe: () => { probes -= 1; },
    MAX_CONCURRENT_MCP_PROBES: 2,
    mcpServerBody: (body) => {
      const out: Record<string, unknown> = {};
      if (!body || typeof body !== "object") return out;
      const record = body as Record<string, unknown>;
      for (const key of ["command", "args", "env", "type", "url", "headers", "oauth", "enabled", "resultBudget"]) {
        if (record[key] !== undefined) out[key] = record[key];
      }
      return out;
    },
    identityKind: () => "sagax",
    ORG_HOST_COMMAND_REFUSAL: "org host command refused",
    sharedMcpPersonalRefusal: () => null,
    sessionsIsLive: () => true,
    callerCan: () => false,
    ...over,
  };
  const route = createMcpServersHttpRoutes(deps);
  const call = async (
    method: string,
    path: string,
    opts: { body?: unknown; auth?: RequestAuth; search?: string; contentType?: string } = {},
  ) => {
    const sent: Array<{ status: number; body: unknown }> = [];
    const out = await route({
      req: { headers: { "content-type": opts.contentType ?? "application/json" } } as RouteContext["req"],
      res: {
        setHeader: () => undefined,
        once: () => undefined,
        off: () => undefined,
        writableEnded: false,
      } as unknown as ServerResponse,
      url: new URL(`http://local${path}${opts.search ?? ""}`),
      path,
      method,
      auth: opts.auth ?? admin,
      json: ((_res, status, payload) => { sent.push({ status, body: payload }); }) as RouteContext["json"],
      readBody: (async () => opts.body ?? {}) as RouteContext["readBody"],
    });
    return { out, sent: sent[0], forgotten, servers: () => servers, setBusy: (v: boolean) => { busy = v; }, setProbes: (n: number) => { probes = n; } };
  };
  return { call, forgotten, servers: () => servers, setBusy: (v: boolean) => { busy = v; }, setProbes: (n: number) => { probes = n; }, deps };
}

describe("createMcpServersHttpRoutes", () => {
  it("saves through storage and resolves only the temporary OAuth probe", async () => {
    const pointer = "vault:" + "d".repeat(24);
    const persist = vi.fn();
    const h = harness({ persistMcpServers: persist, vaultKeyRead: (_id, auth) => auth === admin ? "demo" : null });
    const server = { name: "docs", url: "https://example.test/mcp", oauth: { clientId: "docs", clientSecret: pointer }, headers: {} };
    await h.call("POST", "/api/mcp/servers", { body: server });
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({ docs: expect.anything() }));
    h.servers().docs = server;
    const probe = vi.spyOn(h.deps.mcpOAuth, "probe");
    await h.call("POST", "/api/mcp/servers/docs/oauth/probe");
    expect(probe.mock.calls[0][1]).toMatchObject({ oauth: { clientSecret: "demo" } });
    expect(server.oauth.clientSecret).toBe(pointer);
  });

  it("resolves stdio keys only for the connection test", async () => {
    const id = "a".repeat(24);
    const h = harness({ vaultKeyRead: (item) => item === id ? "demo" : null });
    const env = { KEY: `vault:${id}`, MODE: "test" };
    h.servers().notes = { command: "demo", args: [], env };
    probe.mockReset().mockResolvedValueOnce({ ok: true });
    const { sent } = await h.call("POST", "/api/mcp/servers/notes/test");
    expect(sent?.body).toEqual({ ok: true });
    expect(probe.mock.calls[0]?.[0].env).toEqual({ KEY: "demo", MODE: "test" });
    expect(env.KEY).toBe(`vault:${id}`);
  });

  it("uses resolved headers for the remote test and its OAuth retry", async () => {
    const h = harness({ vaultKeyRead: () => "demo" });
    const pointer = "vault:" + "b".repeat(24);
    h.servers().notes = { type: "http", url: "https://mcp.example.test/mcp", headers: { "x-key": pointer } };
    h.deps.mcpOAuth.refresh = async (_name, _server, force) => !!force;
    probe.mockReset().mockResolvedValueOnce({ ok: false, status: 401 }).mockResolvedValueOnce({ ok: true });
    const { sent } = await h.call("POST", "/api/mcp/servers/notes/test");
    expect(sent?.body).toEqual({ ok: true });
    expect(probe.mock.calls.map(([server]) => server.headers["x-key"])).toEqual(["demo", "demo"]);
    expect(h.servers().notes).toMatchObject({ headers: { "x-key": pointer } });
  });

  it("DELETE drops the server and its sign-in", async () => {
    const h = harness();
    const { sent } = await h.call("DELETE", "/api/mcp/servers/notes");
    expect(sent?.status).toBe(200);
    expect(h.servers()).toEqual({});
    expect(h.forgotten).toEqual(["notes"]);
  });

  it("DELETE leaves no account's sign-in to reach the connector with", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-delete-"));
    const fake = await startFakeOAuthMcp();
    try {
      const oauth = new McpOAuthManager({ vault: new McpOAuthVault(dir, () => ({ kind: "key", key: Buffer.alloc(32, 7) })) });
      const server = { type: "http" as const, url: fake.mcpUrl, headers: {} };
      await oauth.probe("notes", server);
      for (const account of ["default", "work"]) {
        const { authorizationUrl } = await oauth.start("notes", server, { redirectUri: "http://127.0.0.1:65000/api/mcp-oauth/callback", account });
        await oauth.callback((await fake.authorize(authorizationUrl)).searchParams);
      }
      expect(oauth.withAuthHeaders({ notes: server }).notes?.headers).toHaveProperty("Authorization");
      const h = harness({ mcpOAuth: oauth });
      await h.call("DELETE", "/api/mcp/servers/notes");
      expect(oauth.vault.accounts("notes")).toEqual([]);
      for (const account of ["default", "work"]) {
        expect(oauth.withAuthHeaders({ notes: server }, () => account).notes?.headers ?? {}).not.toHaveProperty("Authorization");
      }
    } finally {
      await fake.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("PASSes foreign paths and /rename", async () => {
    const h = harness();
    expect((await h.call("GET", "/api/config")).out).toBe(PASS);
    expect((await h.call("POST", "/api/mcp/servers/notes/rename", { body: { to: "x" } })).out).toBe(PASS);
    expect((await h.call("GET", "/api/mcp/other")).out).toBe(PASS);
  });

  it("GET lists servers; a non-admin without host.shell gets the names view", async () => {
    const names = vi.fn(() => ({ servers: [{ name: "notes", enabled: true }] }));
    const full = vi.fn(() => ({ servers: [{ name: "notes" }] }));
    const h = harness({ mcpServerNamesResponse: names, mcpServerResponse: full });
    expect((await h.call("GET", "/api/mcp/servers")).sent).toEqual({ status: 200, body: { servers: [{ name: "notes" }] } });
    expect(full).toHaveBeenCalled();
    const memberView = await h.call("GET", "/api/mcp/servers", { auth: member });
    expect(memberView.sent).toEqual({ status: 200, body: { servers: [{ name: "notes", enabled: true }] } });
    expect(names).toHaveBeenCalled();
  });

  it("GET ?probe=background answers before a slow sign-in probe (#2273)", async () => {
    let finish!: () => void;
    const slow = new Promise<void>((resolve) => { finish = resolve; });
    const probeMcpOAuth = vi.fn(() => slow);
    const h = harness({ probeMcpOAuth });
    // the list does not wait for the probe: it says one is still running
    const fast = await h.call("GET", "/api/mcp/servers", { search: "?probe=background" });
    expect(fast.sent).toEqual({ status: 200, body: { servers: [{ name: "notes" }], probing: true } });
    expect(probeMcpOAuth).toHaveBeenCalledTimes(1);
    // the plain listing still waits for the probe (other callers, the settle read)
    let settled = false;
    const waiting = h.call("GET", "/api/mcp/servers").then((result) => { settled = true; return result; });
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    finish();
    expect((await waiting).sent).toEqual({ status: 200, body: { servers: [{ name: "notes" }] } });
  });

  it("GET ?probe=background has no probing mark once every server is known", async () => {
    const h = harness({ probeMcpOAuth: async () => undefined });
    expect((await h.call("GET", "/api/mcp/servers", { search: "?probe=background" })).sent).toEqual({ status: 200, body: { servers: [{ name: "notes" }] } });
  });

  it("POST creates a remote server; refuses policy and busy writer", async () => {
    const h = harness();
    const created = await h.call("POST", "/api/mcp/servers", {
      body: { name: "docs", url: "https://docs.example.test/mcp", headers: {} },
    });
    expect(created.sent?.status).toBe(201);
    expect(Object.keys(h.servers())).toContain("docs");
    expect(h.forgotten).toContain("docs");

    expect((await h.call("POST", "/api/mcp/servers", {
      body: { name: "notes", url: "https://n.example.test/mcp", headers: {} },
    })).sent?.status).toBe(409);

    const refused = harness({
      mcpPolicyRefusal: () => "Not approved.",
    });
    expect((await refused.call("POST", "/api/mcp/servers", {
      body: { name: "blocked", url: "https://b.example.test/mcp", headers: {} },
    })).sent).toEqual({ status: 403, body: { error: "Not approved.", code: "managed_policy" } });

    h.setBusy(true);
    expect((await h.call("POST", "/api/mcp/servers", {
      body: { name: "busy", url: "https://busy.example.test/mcp", headers: {} },
    })).sent?.status).toBe(409);
  });

  it("POST and import run the one limit check: shared servers count for every bot (server/mcp/mcp-server-cap.ts)", async () => {
    const h = harness();
    const stored: Record<string, unknown> = { notes: { url: "https://mcp.example.test/mcp", headers: {}, enabled: true } };
    for (let i = 0; i < 10; i++) stored[`paul${i}`] = { url: `https://p${i}.example.test/mcp`, headers: {}, enabled: true, bot: "paul" };
    for (let i = 0; i < 8; i++) stored[`shared${i}`] = { url: `https://s${i}.example.test/mcp`, headers: {}, enabled: true };
    h.deps.persistMcpServers(stored);
    // 9 shared (notes too) plus Paul's 10: the 20th server Paul reaches fits, a 21st does not.
    expect((await h.call("POST", "/api/mcp/servers", { body: { name: "docs", url: "https://docs.example.test/mcp", headers: {} } })).sent?.status).toBe(201);
    expect((await h.call("POST", "/api/mcp/servers", { body: { name: "more", url: "https://more.example.test/mcp", headers: {} } })).sent)
      .toEqual({ status: 400, body: { error: expect.stringMatching(/at most 20 MCP servers/) } });
    const paste = JSON.stringify({ mcpServers: { a: { url: "https://a.example.test/mcp" } } });
    expect((await h.call("POST", "/api/mcp/servers/import", { body: { json: paste } })).sent)
      .toEqual({ status: 400, body: { error: expect.stringMatching(/at most 20 MCP servers/) } });
    expect(Object.keys(h.servers())).not.toContain("more");
    expect(Object.keys(h.servers())).not.toContain("a");
  });

  it("PUT that moves a server to another bot runs the one limit check; one that keeps the owner passes", async () => {
    const h = harness();
    const stored: Record<string, unknown> = {};
    for (let i = 0; i < 10; i++) stored[`s${i}`] = { url: `https://s${i}.example.test/mcp`, headers: {}, enabled: true };
    for (let i = 0; i < 10; i++) stored[`p${i}`] = { url: `https://p${i}.example.test/mcp`, headers: {}, enabled: true, bot: "paul" };
    for (let i = 0; i < 10; i++) stored[`i${i}`] = { url: `https://i${i}.example.test/mcp`, headers: {}, enabled: true, bot: "iris" };
    h.deps.persistMcpServers(stored);
    // 10 shared plus Paul's 10: moving one of Iris's servers to Paul would make him reach 21.
    expect((await h.call("PUT", "/api/mcp/servers/i0", { body: { url: "https://i0.example.test/mcp", headers: {}, bot: "paul" } })).sent)
      .toEqual({ status: 400, body: { error: expect.stringMatching(/at most 20 MCP servers/) } });
    expect((h.servers().i0 as { bot?: string }).bot).toBe("iris");
    // An edit that keeps the owner (bot sent again, or left out) changes no count.
    expect((await h.call("PUT", "/api/mcp/servers/i0", { body: { url: "https://i0b.example.test/mcp", headers: {}, bot: "iris" } })).sent?.status).toBe(200);
    expect((await h.call("PUT", "/api/mcp/servers/p0", { body: { url: "https://p0b.example.test/mcp", headers: {} } })).sent?.status).toBe(200);
    expect(h.servers().p0).toMatchObject({ url: "https://p0b.example.test/mcp", bot: "paul" });
    // A move that fits passes: one of Iris's to Ana, who then reaches 10 shared plus 1.
    expect((await h.call("PUT", "/api/mcp/servers/i1", { body: { url: "https://i1.example.test/mcp", headers: {}, bot: "ana" } })).sent?.status).toBe(200);
    expect((h.servers().i1 as { bot?: string }).bot).toBe("ana");
  });

  it("POST import refuses an empty paste and a dead session", async () => {
    const h = harness();
    expect((await h.call("POST", "/api/mcp/servers/import", { body: { json: "" } })).sent?.status).toBe(400);
    const dead = harness({ sessionsIsLive: () => false });
    expect((await dead.call("POST", "/api/mcp/servers/import", {
      body: { json: '{"mcpServers":{"x":{"url":"https://x.example.test/mcp","headers":{}}}}' },
      auth: member,
    })).sent?.status).toBe(401);
  });

  it("PATCH toggles enabled; DELETE removes; PUT refuses org host command", async () => {
    const h = harness();
    expect((await h.call("PATCH", "/api/mcp/servers/notes", { body: { enabled: false } })).sent?.status).toBe(200);
    expect((h.servers().notes as { enabled: boolean }).enabled).toBe(false);

    expect((await h.call("DELETE", "/api/mcp/servers/notes")).sent?.status).toBe(200);
    expect(h.servers().notes).toBeUndefined();

    const org = harness({ identityKind: () => "perspicax" });
    expect((await org.call("POST", "/api/mcp/servers", {
      body: { name: "local", command: "npx", args: ["-y", "x"] },
    })).sent).toEqual({
      status: 403,
      body: { error: "org host command refused", code: "org_host_command" },
    });
  });

  it("OAuth status and start; probe refuses unmanaged; test hits probe limit", async () => {
    const h = harness();
    expect((await h.call("GET", "/api/mcp/servers/notes/oauth/status")).sent?.status).toBe(200);
    expect((await h.call("POST", "/api/mcp/servers/notes/oauth/start", { body: {} })).sent).toEqual({
      status: 200,
      body: { authorizationUrl: "https://auth.example.test" },
    });

    const blocked = harness({ managedPolicy: { mcpAllowed: () => false }, mcpPolicyRefusal: () => "blocked" });
    expect((await blocked.call("POST", "/api/mcp/servers/notes/oauth/probe", { body: {} })).sent).toEqual({
      status: 403,
      body: { error: "blocked", code: "managed_policy" },
    });

    h.setProbes(2);
    expect((await h.call("POST", "/api/mcp/servers/notes/test", { body: {} })).sent?.status).toBe(429);
  });
});
