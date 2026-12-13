// The fetch of one person's own sign-ins never dials a tailnet address from
// this host. Example names and addresses only.
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { SandboxTailscaleExec } from "../bots/bot-tailscale-sandbox.ts";
import type { McpOAuthManager as SignInManager } from "../mcp/mcp-oauth.ts";

// The host's own DNS: one public name under ts.net (a Tailscale Funnel), one
// name under ts.net that answers inside a tailnet, two public names, two names
// that answer a private address, and one that answers a public address the
// first time it is asked and a private one after. Every other name is unknown.
// The modules under test are loaded after it, fresh: the test setup has already
// loaded the address check with the real resolver.
const asked = new Map<string, number>();
vi.resetModules();
vi.doMock("node:dns/promises", async (original) => ({
  ...(await original<typeof import("node:dns/promises")>()),
  lookup: async (name: string) => {
    asked.set(name, (asked.get(name) ?? 0) + 1);
    if (name === "box.example.ts.net") return [{ address: "140.82.112.21", family: 4 }];
    if (name === "files.example.ts.net") return [{ address: "100.64.0.9", family: 4 }];
    if (name === "mcp.example.com") return [{ address: "140.82.112.30", family: 4 }];
    if (name === "auth.example.com") return [{ address: "140.82.112.31", family: 4 }];
    if (name === "intranet.example.com") return [{ address: "10.1.2.3", family: 4 }];
    if (name === "metadata.example.com") return [{ address: "169.254.169.254", family: 4 }];
    if (name === "rebind.example.com") return [{ address: asked.get(name) === 1 ? "140.82.112.32" : "10.0.0.7", family: 4 }];
    throw new Error("no such name");
  },
}));

// On a server shared by several people this host connects its own requests to
// the address the check let through (server/public-fetch.ts). That connection
// is watched here: nothing reaches a network. Each line is the request and the
// address it was pinned to; `answer` is what the public servers say.
type Reply = { status: number; headers?: Record<string, string>; body?: string };
const pinned: string[] = [];
const TAILNET_CHALLENGE = 'Bearer resource_metadata="https://100.64.0.9/.well-known/oauth-protected-resource"';
const firstAnswer = (): Reply => ({ status: 401, headers: { "www-authenticate": TAILNET_CHALLENGE } });
let answer: (url: URL, method: string, body: string) => Reply = firstAnswer;
type Lookup = (host: string, options: object, done: (error: Error | null, address: string) => void) => void;
vi.doMock("node:https", async (original) => ({
  ...(await original<typeof import("node:https")>()),
  request: (url: URL, options: { method?: string; lookup: Lookup }, onAnswer: (incoming: EventEmitter) => void) => {
    let body = "";
    return Object.assign(new EventEmitter(), {
      write: (chunk: Buffer) => { body += chunk.toString(); },
      destroy: () => {},
      end: () => options.lookup(url.hostname, {}, (_error, address) => {
        const method = options.method ?? "GET";
        pinned.push(`${method} ${url.href} @${address}`);
        const reply = answer(url, method, body);
        const incoming = Object.assign(new EventEmitter(), { headers: reply.headers ?? {}, statusCode: reply.status });
        onAnswer(incoming);
        if (reply.body) incoming.emit("data", Buffer.from(reply.body));
        incoming.emit("end");
      }),
    });
  },
}));
const { AUTH_KEY_PREFIX } = await import("../../shared/bot-tailscale.ts");
const { BotTailscaleService, botTailscaleScope } = await import("../bots/bot-tailscale.ts");
const { createAddPersonalMcpServer } = await import("../index-leaves/addPersonalMcpServer.ts");
const { createPersonOAuth, personalRemoteSpec } = await import("../index-leaves/personOAuth.ts");
const { McpOAuthManager, McpOAuthVault } = await import("../mcp/mcp-oauth.ts");
const { PERSONAL_MCP_TAILNET_REFUSAL, PERSONAL_MCP_TAILNET_ROUTE_REFUSAL, PersonConnectionsError, personalMcpHostRefusal, principalDir } = await import("./person-connections.ts");
const { AddressRefusedError } = await import("../public-fetch.ts");
const { personalMcpFetch } = await import("./personal-mcp-fetch.ts");
const { closeTailnetRoute } = await import("./personal-mcp-route.ts");

const dirs: string[] = [];
afterEach(async () => {
  await closeTailnetRoute();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.SAGAX_PERSONAL_MCP_ALLOW_PRIVATE;
  vi.unstubAllGlobals();
  asked.clear();
  pinned.length = 0;
  answer = firstAnswer;
});

/** Every request this host would send itself, answered 401 with a challenge
 * that names a metadata document on a tailnet address. */
function recorder() {
  const sent: string[] = [];
  const inner = (async (resource: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url;
    sent.push(`${init?.method ?? "GET"} ${url}`);
    return new Response("", { status: 401, headers: { "www-authenticate": TAILNET_CHALLENGE } });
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
  // node is connected and a path exists. This server is an organization's, so
  // this host's own request is connected to the public address the check let
  // through (D-20261210-018): it is watched at that connection, not at the
  // platform's fetch.
  it("probes a public address under ts.net from this host for a person with no node, and through their node otherwise", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-personal-fetch-"));
    dirs.push(dir);
    await joinTailnet(dir, "pr_ada");
    const { sent, inner } = recorder();
    vi.stubGlobal("fetch", inner);
    const { h } = host(dir);
    await createAddPersonalMcpServer(() => h)("pr_nimbus", { name: "funnel", url: "https://box.example.ts.net/mcp", auth: "oauth" });
    expect(pinned[0]).toBe("POST https://box.example.ts.net/mcp @140.82.112.21");
    expect(sent).toEqual([]);
    // the challenge named a metadata document on a tailnet address: never fetched from here
    expect([...sent, ...pinned].filter((line) => line.includes("100.64.0.9"))).toEqual([]);
    sent.length = 0;
    await createAddPersonalMcpServer(() => h)("pr_ada", { name: "funnel", url: "https://box.example.ts.net/mcp", auth: "oauth" });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((line) => !ROUTED.test(line))).toEqual([]);
  });
});

// D-20261210-018: on a server shared by several people (an organization
// server), every address a person's sign-in sends this host to passes the one
// address check and is connected to the address that check let through; on
// one person's own machine (the desktop app), a server on their own computer
// or network is theirs to sign in to. Example names and addresses only.
/** One of each address family a shared server must never dial for a sign-in:
 * loopback, private, link-local, cloud metadata, IPv4-mapped, NAT64, and names
 * that answer such an address. */
const PRIVATE_HOSTS = [
  "127.0.0.1", "localhost", "[::1]",
  "10.0.0.5", "172.16.4.2", "192.168.1.10",
  "169.254.10.1", "[fe80::1]",
  "169.254.169.254", "168.63.129.16", "metadata.example.com",
  "[::ffff:10.0.0.5]", "[::ffff:127.0.0.1]",
  "[64:ff9b::a00:5]",
  "intranet.example.com",
];
const SERVER = "https://mcp.example.com";
const ISSUER = "https://auth.example.com";
const CALLBACK = "https://sagax.example.com/api/mcp-oauth/callback";
type Spot = "hint" | "issuer" | "registration" | "token" | "revocation";

/** The platform's fetch, answered as the servers below answer, and every
 * request it was asked for. */
function platform(): string[] {
  const sent: string[] = [];
  vi.stubGlobal("fetch", (async (resource: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url);
    sent.push(`${init?.method ?? "GET"} ${url.href}`);
    const reply = answer(url, init?.method ?? "GET", String(init?.body ?? ""));
    return new Response(reply.body ?? null, { status: reply.status, headers: reply.headers });
  }) as typeof fetch);
  return sent;
}

/** An MCP server at `server` that asks for an OAuth sign-in, whose documents
 * name each address of the sign-in on `spot[kind]` when given (the same paths
 * on every host). `toolCall`: it lists its tools to anyone and asks for the
 * sign-in only at a tool call. */
function signInServer(spot: Partial<Record<Spot, string>>, server = SERVER, toolCall = false): void {
  const issuer = spot.issuer ?? ISSUER;
  const at = (kind: Spot, path: string) => `${spot[kind] ?? ISSUER}${path}`;
  const hint = `${spot.hint ?? server}/.well-known/oauth-protected-resource/mcp`;
  const json = (value: unknown): Reply => ({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
  const challenge: Reply = { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${hint}"` } };
  answer = (url, method, body) => {
    if (url.pathname === "/mcp") {
      if (!toolCall) return challenge;
      const call = JSON.parse(body || "{}") as { id?: number; method?: string };
      if (call.method === "tools/call") return challenge;
      if (call.id === undefined) return { status: 202 };
      const result = call.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "example", version: "1" } } : { tools: [{ name: "lookup", inputSchema: { type: "object" } }] };
      return json({ jsonrpc: "2.0", id: call.id, result });
    }
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") return json({ resource: `${server}/mcp`, authorization_servers: [issuer] });
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json({ authorization_endpoint: `${issuer}/authorize`, token_endpoint: at("token", "/token"), registration_endpoint: at("registration", "/register"), revocation_endpoint: at("revocation", "/revoke"), code_challenge_methods_supported: ["S256"] });
    }
    if (url.pathname === "/register" && method === "POST") return json({ client_id: "client-1" });
    if (url.pathname === "/token" && method === "POST") return json({ access_token: "access-1", token_type: "Bearer", refresh_token: "refresh-1", expires_in: 3600 });
    if (url.pathname === "/revoke" && method === "POST") return { status: 200 };
    return { status: 404 };
  };
}

/** A person's sign-in manager on a server of that identity kind. */
function signInManager(kind: string): SignInManager {
  const dir = mkdtempSync(join(tmpdir(), "sagax-personal-fetch-"));
  dirs.push(dir);
  const h: Record<string, unknown> = {
    McpOAuthManager, McpOAuthVault, principalDir, IDENTITY: { kind }, DATA_DIR: dir,
    vaultKeySource: () => ({ kind: "key", key: Buffer.alloc(32, 7) }),
    personOAuthManagers: new Map(),
  };
  return createPersonOAuth(() => h)("pr_ada") as SignInManager;
}

/** A whole sign-in: probe, start, the browser's return with a code. */
async function signIn(manager: SignInManager, url = `${SERVER}/mcp`) {
  const spec = personalRemoteSpec({ type: "http", url });
  await manager.probe("docs", spec, AbortSignal.timeout(5_000));
  const { authorizationUrl } = await manager.start("docs", spec, { redirectUri: CALLBACK });
  const state = new URL(authorizationUrl).searchParams.get("state") ?? "";
  return { spec, finished: await manager.callback(new URLSearchParams({ state, code: "code-1" })) };
}

/** Nothing of this host went to `host`, and every connection it made was
 * pinned to one of the public addresses of these tests. */
function nothingSentTo(host: string, sent: string[]): void {
  const name = new URL(`https://${host}/`).host;
  expect([...sent, ...pinned].filter((line) => line.includes(name)), host).toEqual([]);
  expect(pinned.filter((line) => !/ @140\.82\.112\.3[01]$/.test(line)), host).toEqual([]);
  expect(sent, host).toEqual([]);
}

describe("an address of a sign-in on a server shared by several people", () => {
  const shared = { tailnet: () => false, dialable: () => false, shared: () => true };

  it("refuses every private address family with the address check's own sentence, and sends nothing", async () => {
    for (const host of [...PRIVATE_HOSTS, "127.0.0.1:8080"]) {
      for (const url of [`https://${host}/.well-known/oauth-authorization-server`, `http://${host}/token`]) {
        const sentence = await personalMcpHostRefusal(url);
        expect(sentence, url).toBeTruthy();
        const { sent, inner } = recorder();
        for (const init of [undefined, { method: "POST", body: "x", redirect: "error" as const }, { redirect: "manual" as const }]) {
          const failure = await personalMcpFetch(shared, inner)(url, init).catch((error: unknown) => error);
          expect(failure, url).toBeInstanceOf(AddressRefusedError);
          expect((failure as Error).message, url).toBe(sentence);
        }
        expect(sent, url).toEqual([]);
        expect(pinned, url).toEqual([]);
      }
    }
  });

  it("connects a public name to the address the check let through, and refuses one that answers a private address by then", async () => {
    const { sent, inner } = recorder();
    answer = () => ({ status: 200, body: "{}" });
    const fetcher = personalMcpFetch(shared, inner);
    expect((await fetcher(`${SERVER}/.well-known/oauth-protected-resource`, { redirect: "error" })).status).toBe(200);
    expect(pinned).toEqual([`GET ${SERVER}/.well-known/oauth-protected-resource @140.82.112.30`]);
    // public when the check asked, private when the connection asked
    await expect(fetcher("https://rebind.example.com/token", { method: "POST", body: "x", redirect: "error" })).rejects.toThrow(/public internet/);
    expect(asked.get("rebind.example.com")).toBe(2);
    expect(pinned).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it("keeps redirect: error, and checks every hop of a redirect it follows", async () => {
    const { sent, inner } = recorder();
    answer = () => ({ status: 302, headers: { location: "https://10.0.0.5/elsewhere" } });
    const fetcher = personalMcpFetch(shared, inner);
    await expect(fetcher(`${SERVER}/a`, { redirect: "error" })).rejects.toThrow(TypeError);
    expect((await fetcher(`${SERVER}/b`, { redirect: "manual" })).status).toBe(302);
    await expect(fetcher(`${SERVER}/c`)).rejects.toThrow(/public internet/);
    expect(pinned).toEqual([`GET ${SERVER}/a @140.82.112.30`, `GET ${SERVER}/b @140.82.112.30`, `GET ${SERVER}/c @140.82.112.30`]);
    expect(sent).toEqual([]);
  });

  // Each request of the sign-in manager, with the address of every family put
  // where that request goes: nothing is sent there, and the person's row or
  // answer says the check's own sentence.
  const spec = personalRemoteSpec({ type: "http", url: `${SERVER}/mcp` });
  const probe = (manager: SignInManager, server = spec) => manager.probe("docs", server, AbortSignal.timeout(5_000));
  const REQUESTS: Array<[string, (base: string, sentenceFor: (path: string) => Promise<string>) => Promise<void>]> = [
    ["the address they saved", async (base, sentenceFor) => {
      const manager = signInManager("perspicax");
      signInServer({}, base);
      const saved = personalRemoteSpec({ type: "http", url: `${base}/mcp` });
      await probe(manager, saved);
      expect(manager.status("docs", saved)?.authError).toBe(await sentenceFor("/mcp"));
    }],
    ["the metadata document the server's challenge names", async (base, sentenceFor) => {
      const manager = signInManager("perspicax");
      signInServer({ hint: base });
      await probe(manager);
      expect(manager.status("docs", spec)?.authError).toBe(await sentenceFor("/.well-known/oauth-protected-resource/mcp"));
    }],
    ["the authorization server that document names", async (base, sentenceFor) => {
      const manager = signInManager("perspicax");
      signInServer({ issuer: base });
      await probe(manager);
      expect(manager.status("docs", spec)?.authError).toBe(await sentenceFor("/.well-known/oauth-authorization-server"));
    }],
    ["its registration endpoint", async (base, sentenceFor) => {
      signInServer({ registration: base });
      await expect(signIn(signInManager("perspicax"))).rejects.toThrow(await sentenceFor("/register"));
    }],
    ["its token endpoint, when the code comes back", async (base, sentenceFor) => {
      signInServer({ token: base });
      expect((await signIn(signInManager("perspicax"))).finished).toMatchObject({ ok: false, error: await sentenceFor("/token") });
    }],
    ["its token endpoint, at a refresh after the server's documents moved it", async (base, sentenceFor) => {
      const manager = signInManager("perspicax");
      signInServer({});
      expect((await signIn(manager)).finished.ok).toBe(true);
      signInServer({ token: base });
      await probe(manager);
      expect(manager.status("docs", spec)?.authError).toBe(await sentenceFor("/token"));
    }],
    ["its revocation endpoint, at a sign-out", async (base) => {
      const manager = signInManager("perspicax");
      signInServer({ revocation: base });
      expect((await signIn(manager)).finished.ok).toBe(true);
      await manager.disconnect("docs", spec);
      expect(pinned.some((line) => line.startsWith("POST https://auth.example.com/token "))).toBe(true);
    }],
    ["the discovery a refused tool call starts", async (base) => {
      signInServer({ hint: base }, SERVER, true);
      await probe(signInManager("perspicax"));
      expect(pinned.filter((line) => line.startsWith(`POST ${SERVER}/mcp `)).length).toBeGreaterThan(2);
    }],
  ];
  for (const [request, run] of REQUESTS) {
    it(`refuses every family at ${request}`, async () => {
      for (const host of PRIVATE_HOSTS) {
        pinned.length = 0;
        const sent = platform();
        const base = `https://${host}`;
        await run(base, async (path) => (await personalMcpHostRefusal(`${base}${path}`))!).catch((error: unknown) => {
          throw new Error(`${host}: ${error instanceof Error ? error.message : String(error)}`);
        });
        nothingSentTo(host, sent);
      }
    });
  }

  it("leaves the lab flag the only exception", async () => {
    process.env.SAGAX_PERSONAL_MCP_ALLOW_PRIVATE = "1";
    const { sent, inner } = recorder();
    await personalMcpFetch(shared, inner)("https://10.0.0.5/token", { method: "POST", redirect: "error" });
    expect(sent).toEqual(["POST https://10.0.0.5/token"]);
    expect(pinned).toEqual([]);
  });
});

describe("an address of a sign-in on one person's own machine", () => {
  it("is fetched as written, every family", async () => {
    const { sent, inner } = recorder();
    for (const host of PRIVATE_HOSTS) {
      await personalMcpFetch({ tailnet: () => false, dialable: () => false, shared: () => false }, inner)(`https://${host}/token`, { method: "POST", redirect: "error" });
    }
    expect(sent).toEqual(PRIVATE_HOSTS.map((host) => `POST https://${host}/token`));
    expect(pinned).toEqual([]);
  });

  it("signs in to a server on their own network from start to finish, sign-out included", async () => {
    for (const host of PRIVATE_HOSTS) {
      const base = `https://${host}`;
      pinned.length = 0;
      const sent = platform();
      signInServer({ hint: base, issuer: base, registration: base, token: base, revocation: base }, base);
      const manager = signInManager("solo");
      const { spec, finished } = await signIn(manager, `${base}/mcp`);
      expect(finished, host).toMatchObject({ ok: true });
      await manager.disconnect("docs", spec);
      const name = new URL(`${base}/`).host;
      expect(sent.filter((line) => !line.includes(name)), host).toEqual([]);
      expect(sent.map((line) => line.split(" ")[0] + " " + new URL(line.split(" ")[1]!).pathname), host).toEqual(expect.arrayContaining(["POST /mcp", "GET /.well-known/oauth-protected-resource/mcp", "GET /.well-known/oauth-authorization-server", "POST /register", "POST /token", "POST /revoke"]));
      expect(pinned, host).toEqual([]);
    }
  });
});
