// The fetch of one person's own sign-ins never dials a tailnet address from
// this host. Example names and addresses only.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { SandboxTailscaleExec } from "../bots/bot-tailscale-sandbox.ts";
import type { McpOAuthManager as SignInManager } from "../mcp/mcp-oauth.ts";

// The host's own DNS: one public name under ts.net (a Tailscale Funnel), one
// name under ts.net that answers inside a tailnet. Every other name is unknown.
// The modules under test are loaded after it, fresh: the test setup has already
// loaded the address check with the real resolver.
vi.resetModules();
vi.doMock("node:dns/promises", async (original) => ({
  ...(await original<typeof import("node:dns/promises")>()),
  lookup: async (name: string) => {
    if (name === "box.example.ts.net") return [{ address: "140.82.112.21", family: 4 }];
    if (name === "files.example.ts.net") return [{ address: "100.64.0.9", family: 4 }];
    throw new Error("no such name");
  },
}));
const { AUTH_KEY_PREFIX } = await import("../../shared/bot-tailscale.ts");
const { BotTailscaleService, botTailscaleScope } = await import("../bots/bot-tailscale.ts");
const { createAddPersonalMcpServer } = await import("../index-leaves/addPersonalMcpServer.ts");
const { createPersonOAuth, personalRemoteSpec } = await import("../index-leaves/personOAuth.ts");
const { McpOAuthManager, McpOAuthVault } = await import("../mcp/mcp-oauth.ts");
const { PERSONAL_MCP_TAILNET_REFUSAL, PERSONAL_MCP_TAILNET_ROUTE_REFUSAL, PersonConnectionsError, principalDir } = await import("./person-connections.ts");
const { personalMcpFetch } = await import("./personal-mcp-fetch.ts");
const { closeTailnetRoute } = await import("./personal-mcp-route.ts");

const dirs: string[] = [];
afterEach(async () => {
  await closeTailnetRoute();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.SAGAX_PERSONAL_MCP_ALLOW_PRIVATE;
  vi.unstubAllGlobals();
});

/** Every request this host would send itself, answered 401 with a challenge
 * that names a metadata document on a tailnet address. */
function recorder() {
  const sent: string[] = [];
  const inner = (async (resource: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url;
    sent.push(`${init?.method ?? "GET"} ${url}`);
    return new Response("", { status: 401, headers: { "www-authenticate": 'Bearer resource_metadata="https://100.64.0.9/.well-known/oauth-protected-resource"' } });
  }) as typeof fetch;
  return { sent, inner };
}

describe("personalMcpFetch", () => {
  const person = (tailnet: boolean, dialable: boolean) => ({ tailnet: () => tailnet, dialable: () => dialable });

  it("never sends a request of this host to an address written as a tailnet's", async () => {
    for (const url of ["http://100.64.0.9:8080/mcp", "http://[fd7a:115c:a1e0::9]:8080/mcp", "http://files.example.ts.net:8080/mcp", "https://files.example.ts.net/.well-known/oauth-authorization-server"]) {
      for (const [tailnet, dialable] of [[true, false], [false, false], [false, true]] as const) {
        const { sent, inner } = recorder();
        const refused = tailnet ? PERSONAL_MCP_TAILNET_ROUTE_REFUSAL : PERSONAL_MCP_TAILNET_REFUSAL;
        await expect(personalMcpFetch(person(tailnet, dialable), inner)(url, { method: "POST" }), `${url} ${tailnet} ${dialable}`).rejects.toThrow(refused);
        expect(sent, url).toEqual([]);
      }
    }
  });

  it("fails, and dials nothing, when their node dials the address and this launch has no way to ask it", async () => {
    const { sent, inner } = recorder();
    // a launch that says it has a path, with nothing wired to speak through it
    await expect(personalMcpFetch(person(true, true), inner)("http://100.64.0.9:8080/mcp")).rejects.toThrow(PERSONAL_MCP_TAILNET_ROUTE_REFUSAL);
    // a path that could not be opened this time
    await expect(personalMcpFetch({ ...person(true, true), throughTheirNode: async () => null }, inner)("http://100.64.0.9:8080/mcp")).rejects.toThrow(PERSONAL_MCP_TAILNET_ROUTE_REFUSAL);
    expect(sent).toEqual([]);
  });

  it("speaks the request through their own node when this launch has a path there", async () => {
    const { sent, inner } = recorder();
    const through: string[] = [];
    const theirs = { ...person(true, true), throughTheirNode: async (target: URL) => { through.push(target.href); return new Response("theirs"); } };
    expect(await (await personalMcpFetch(theirs, inner)("http://files.example.ts.net:8080/mcp")).text()).toBe("theirs");
    expect(through).toEqual(["http://files.example.ts.net:8080/mcp"]);
    expect(sent).toEqual([]);
  });

  // The behaviour before this rule, kept: a public name under ts.net (a
  // Tailscale Funnel) is this host's to fetch while no path takes it instead,
  // and over https only.
  it("keeps a public address under ts.net this host's own request, node or no node", async () => {
    for (const tailnet of [true, false]) {
      const { sent, inner } = recorder();
      expect((await personalMcpFetch(person(tailnet, false), inner)("https://box.example.ts.net/mcp")).status).toBe(401);
      expect(sent).toEqual(["GET https://box.example.ts.net/mcp"]);
      await expect(personalMcpFetch(person(tailnet, false), inner)("http://box.example.ts.net/mcp")).rejects.toThrow();
      expect(sent).toHaveLength(1);
    }
  });

  it("is no business of any other address, and no rule at all in a lab", async () => {
    const { sent, inner } = recorder();
    const fetcher = personalMcpFetch(person(false, false), inner);
    await fetcher("https://docs.example.com/mcp");
    await fetcher(new URL("https://auth.example.com/token"), { method: "POST" });
    process.env.SAGAX_PERSONAL_MCP_ALLOW_PRIVATE = "1";
    await fetcher("http://100.64.0.9:8080/mcp");
    expect(sent).toEqual(["GET https://docs.example.com/mcp", "POST https://auth.example.com/token", "GET http://100.64.0.9:8080/mcp"]);
  });
});

// The whole path a person takes: their own node is connected and they save a
// tailnet address with OAuth sign-in. The add path, the sign-in manager, the
// per-person tailnet store and the route are the real ones; only the network is
// watched. This install has server environments, so the route into their
// network is wired at the first question (personalTailnetRoute.ts).
describe("saving a tailnet address with OAuth sign-in", () => {
  /** a request to a path of the route: this machine's loopback, a token, no address of theirs */
  const ROUTED = /^(GET|POST) http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}$/;
  async function joinTailnet(dataDir: string, principalId: string): Promise<void> {
    const exec: SandboxTailscaleExec = {
      async exec(input) {
        if (input.argv[1] !== "status") return { exitCode: 0, stdout: "", stderr: "" };
        return { exitCode: 0, stderr: "", stdout: JSON.stringify({ BackendState: "Running", Self: { HostName: "workstation", DNSName: "workstation.example.ts.net", TailscaleIPs: ["100.64.9.9"] } }) };
      },
    };
    const service = new BotTailscaleService(dataDir, { sandboxExecFor: async () => exec });
    const scope = botTailscaleScope(true, principalId)!;
    await service.setup(scope, { mode: "authKey", authKey: `${AUTH_KEY_PREFIX}ephemeral1` });
    await service.join(scope, { computerId: `sandbox:${principalId}`, keyKind: "ephemeral" });
  }

  function host(dataDir: string) {
    const saved: string[] = [];
    const h: Record<string, unknown> = {
      PersonConnectionsError, McpOAuthManager, McpOAuthVault, principalDir, personalRemoteSpec,
      cfg: { mcpServers: {} },
      IDENTITY: { kind: "perspicax" },
      DATA_DIR: dataDir,
      userSandbox: {},
      vaultKeySource: () => ({ kind: "key", key: Buffer.alloc(32, 7) }),
      personOAuthManagers: new Map(),
      reservedMcpName: () => false,
      personConnections: { add: (principalId: string, name: string, server: { url: string; auth: string }) => saved.push(`${principalId} ${name} ${server.url} ${server.auth}`) },
    };
    h.personOAuth = createPersonOAuth(() => h);
    return { h, saved };
  }

  it("saves it, and every request of the sign-in goes to the route into their network, never to the address itself", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-personal-fetch-"));
    dirs.push(dir);
    await joinTailnet(dir, "pr_ada");
    const { sent, inner } = recorder();
    vi.stubGlobal("fetch", inner);
    const { h, saved } = host(dir);
    const add = createAddPersonalMcpServer(() => h);
    for (const [name, url] of [["range", "http://100.64.0.9:8080/mcp"], ["named", "http://files.example.ts.net:8080/mcp"]]) {
      await add("pr_ada", { name, url, auth: "oauth" });
    }
    expect(saved).toEqual(["pr_ada range http://100.64.0.9:8080/mcp oauth", "pr_ada named http://files.example.ts.net:8080/mcp oauth"]);
    // the probe, and the metadata documents it led to (the challenge named one
    // on a tailnet address): all of it on the route, nothing dialed by this host
    expect(sent.length).toBeGreaterThan(2);
    expect(sent.filter((line) => !ROUTED.test(line))).toEqual([]);
  });

  // The same address for a person with no node of theirs: refused when saved,
  // and nothing is sent anywhere.
  it("sends nothing for a person whose own node is not connected", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-personal-fetch-"));
    dirs.push(dir);
    await joinTailnet(dir, "pr_ada");
    const { sent, inner } = recorder();
    vi.stubGlobal("fetch", inner);
    const { h, saved } = host(dir);
    await expect(createAddPersonalMcpServer(() => h)("pr_nimbus", { name: "range", url: "http://100.64.0.9:8080/mcp", auth: "oauth" })).rejects.toMatchObject({ code: "tailnet_off" });
    const manager = (h.personOAuth as (principalId: string) => SignInManager)("pr_nimbus");
    await manager.probe("range", personalRemoteSpec({ type: "http", url: "http://100.64.0.9:8080/mcp" }), AbortSignal.timeout(5_000)).catch(() => undefined);
    expect(saved).toEqual([]);
    expect(sent).toEqual([]);
  });

  // A public address under ts.net (a Tailscale Funnel): this host's own request
  // for a person with no node, as before this rule, and their node's once their
  // node is connected and a path exists.
  it("probes a public address under ts.net from this host for a person with no node, and through their node otherwise", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-personal-fetch-"));
    dirs.push(dir);
    await joinTailnet(dir, "pr_ada");
    const { sent, inner } = recorder();
    vi.stubGlobal("fetch", inner);
    const { h } = host(dir);
    await createAddPersonalMcpServer(() => h)("pr_nimbus", { name: "funnel", url: "https://box.example.ts.net/mcp", auth: "oauth" });
    expect(sent[0]).toBe("POST https://box.example.ts.net/mcp");
    // the challenge named a metadata document on a tailnet address: never fetched from here
    expect(sent.filter((line) => line.includes("100.64.0.9"))).toEqual([]);
    sent.length = 0;
    await createAddPersonalMcpServer(() => h)("pr_ada", { name: "funnel", url: "https://box.example.ts.net/mcp", auth: "oauth" });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((line) => !ROUTED.test(line))).toEqual([]);
  });
});
