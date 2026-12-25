// A test of an MCP server whose sign-in was left half-way: the sign-in is
// resumed (same page, same state), and the test itself changes nothing.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { RemoteMcpSpec } from "../contracts.ts";
import { createMcpServersHttpRoutes, type McpServersHttpDeps } from "../routes/mcp-servers-http.ts";
import type { RouteContext } from "../routes/table.ts";
import { startFakeHttpMcp, type FakeHttpMcp } from "../testing/fake-http-mcp-server.ts";
import { startFakeOAuthMcp, type FakeOAuthMcp } from "../testing/fake-oauth-mcp-server.ts";
import { McpOAuthManager, McpOAuthVault, PENDING_FLOW_TTL_MS } from "./mcp-oauth.ts";
import { SIGN_IN_CHECK_TOOL } from "./mcp-sign-in-check.ts";

const REDIRECT = "http://127.0.0.1:65000/api/mcp-oauth/callback";

let dir: string;
let clock: number;
let fake: FakeOAuthMcp | undefined;
let open: FakeHttpMcp | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcp-resume-"));
  clock = 1_000_000;
});
afterEach(async () => {
  await fake?.close();
  await open?.close();
  fake = undefined;
  open = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const manager = (fetcher?: typeof fetch) => new McpOAuthManager({
  vault: new McpOAuthVault(dir, () => ({ kind: "key", key: Buffer.alloc(32, 7) })),
  now: () => clock,
  timeoutMs: 5_000,
  ...(fetcher ? { fetch: fetcher } : {}),
});

/** A real fetch whose requests to paths ending in `suffix` wait for `release`. */
function holding(suffix: string) {
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reached = new Promise<void>((resolve) => { arrived = resolve; });
  let armed = false;
  const fetcher: typeof fetch = async (input, init) => {
    if (armed && String(input).endsWith(suffix)) {
      armed = false;
      arrived();
      await gate;
    }
    return fetch(input, init);
  };
  return { fetcher, reached, release, arm: () => { armed = true; } };
}
const remote = (url: string): RemoteMcpSpec => ({ type: "http", url, headers: {} });
const stateOf = (authorizationUrl: string) => new URL(authorizationUrl).searchParams.get("state");

/** The settings' Test button, through the real route, probe and sign-in manager. */
async function pressTest(oauth: McpOAuthManager, url: string) {
  const servers = { notes: { type: "http", url, headers: {}, enabled: true } };
  const route = createMcpServersHttpRoutes({
    mcpServers: () => servers,
    mcpOAuth: oauth,
    vaultKeyRead: () => null,
    personalMcpNamesForGuard: () => new Set<string>(),
    mcpProbesInFlight: () => 0,
    beginMcpProbe: () => {},
    endMcpProbe: () => {},
    MAX_CONCURRENT_MCP_PROBES: 2,
  } as unknown as McpServersHttpDeps);
  let body: unknown;
  await route({
    req: { headers: {} },
    res: { once: () => {}, off: () => {}, writableEnded: true },
    url: new URL("http://127.0.0.1/api/mcp/servers/notes/test"),
    path: "/api/mcp/servers/notes/test",
    method: "POST",
    auth: { kind: "local" } as unknown as RequestAuth,
    json: (_res: unknown, _status: number, answer: unknown) => { body = answer; },
    readBody: async () => ({}),
  } as unknown as RouteContext);
  return body as { ok: boolean; auth?: string; tools?: Array<{ name: string }>; signInPending?: boolean };
}

describe("resuming a sign-in left half-way", () => {
  it("reopens the same sign-in after a test, then the test lists the tools", async () => {
    fake = await startFakeOAuthMcp();
    const oauth = manager();
    const server = remote(fake.mcpUrl);
    const first = await oauth.start("notes", server, { redirectUri: REDIRECT });
    // the person closed the provider's page, then pressed Test
    expect(await pressTest(oauth, fake.mcpUrl)).toMatchObject({ ok: false, auth: "required" });
    expect(oauth.pendingFor("notes")).toBe(true);

    clock += PENDING_FLOW_TTL_MS - 1_000;
    const resumed = await oauth.start("notes", server, { redirectUri: REDIRECT });
    expect(resumed.authorizationUrl).toBe(first.authorizationUrl);
    expect(fake.registrations).toHaveLength(1);

    const back = await fake.authorize(resumed.authorizationUrl);
    expect(await oauth.callback(back.searchParams)).toMatchObject({ ok: true, name: "notes" });
    expect(await pressTest(oauth, fake.mcpUrl)).toMatchObject({ ok: true, tools: [{ name: "read_notes" }] });
  });

  it("starts over after the provider refused the resumed sign-in", async () => {
    fake = await startFakeOAuthMcp();
    const oauth = manager();
    const server = remote(fake.mcpUrl);
    const first = await oauth.start("notes", server, { redirectUri: REDIRECT });
    const resumed = await oauth.start("notes", server, { redirectUri: REDIRECT });
    expect(resumed.authorizationUrl).toBe(first.authorizationUrl);
    const state = stateOf(resumed.authorizationUrl)!;

    expect(await oauth.callback(new URLSearchParams({ state, error: "access_denied" })))
      .toMatchObject({ ok: false, error: "The sign-in was cancelled." });
    expect(oauth.pendingFor("notes")).toBe(false);
    expect(fake.tokenRequests).toHaveLength(0);

    const again = await oauth.start("notes", server, { redirectUri: REDIRECT });
    expect(stateOf(again.authorizationUrl)).not.toBe(state);
  });

  it("starts over once the waiting sign-in has expired, and refuses its old link", async () => {
    fake = await startFakeOAuthMcp();
    const oauth = manager();
    const server = remote(fake.mcpUrl);
    const first = await oauth.start("notes", server, { redirectUri: REDIRECT });
    const late = await fake.authorize(first.authorizationUrl);

    clock += PENDING_FLOW_TTL_MS + 1;
    expect(oauth.pendingFor("notes")).toBe(false);
    const next = await oauth.start("notes", server, { redirectUri: REDIRECT });
    expect(stateOf(next.authorizationUrl)).not.toBe(stateOf(first.authorizationUrl));
    expect(await oauth.callback(late.searchParams)).toMatchObject({ ok: false });
    expect(fake.tokenRequests).toHaveLength(0);
  });

  it("starts over when the person names another app, or the return address changed", async () => {
    fake = await startFakeOAuthMcp();
    const oauth = manager();
    const server = remote(fake.mcpUrl);
    const first = stateOf((await oauth.start("notes", server, { redirectUri: REDIRECT })).authorizationUrl);
    const named = stateOf((await oauth.start("notes", server, { redirectUri: REDIRECT, clientId: "typed-client" })).authorizationUrl);
    expect(named).not.toBe(first);
    const moved = await oauth.start("notes", server, { redirectUri: "http://127.0.0.1:65001/api/mcp-oauth/callback" });
    expect(stateOf(moved.authorizationUrl)).not.toBe(named);
    expect(new URL(moved.authorizationUrl).searchParams.get("redirect_uri")).toBe("http://127.0.0.1:65001/api/mcp-oauth/callback");
  });
});

describe("while the code is being exchanged", () => {
  async function exchanging() {
    fake = await startFakeOAuthMcp();
    const held = holding("/as/token");
    const oauth = manager(held.fetcher);
    const server = remote(fake.mcpUrl);
    const first = await oauth.start("notes", server, { redirectUri: REDIRECT });
    const back = await fake.authorize(first.authorizationUrl);
    held.arm();
    const done = oauth.callback(back.searchParams);
    await held.reached;
    return { oauth, server, first, back, done, held };
  }

  it("still reports the sign-in as waiting, without redeeming or resuming its state again", async () => {
    const { oauth, server, first, back, done, held } = await exchanging();
    expect(oauth.pendingFor("notes")).toBe(true);
    expect(oauth.status("notes", server)).toMatchObject({ auth: "required" });
    expect(oauth.status("notes", server)).not.toHaveProperty("authError");
    expect(oauth.ownsState(stateOf(first.authorizationUrl)!)).toBe(false);
    expect(await oauth.callback(back.searchParams)).toMatchObject({ ok: false });
    const other = await oauth.start("notes", server, { redirectUri: REDIRECT });
    expect(stateOf(other.authorizationUrl)).not.toBe(stateOf(first.authorizationUrl));

    held.release();
    expect(await done).toMatchObject({ ok: true });
    expect(fake!.tokenRequests).toHaveLength(1);
    expect(oauth.status("notes", server)).toMatchObject({ auth: "connected" });
  });

  it("stops waiting when the exchange fails, and says why", async () => {
    const { oauth, server, done, held } = await exchanging();
    fake!.validAccess.clear();
    // the provider no longer knows the code
    await fetch(`${fake!.issuer}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code: "code-1" }) });
    held.release();
    expect(await done).toMatchObject({ ok: false });
    expect(oauth.pendingFor("notes")).toBe(false);
    expect(oauth.status("notes", server)?.authError).toBeTruthy();
  });

  it("keeps the new sign-in when a test asked the server before it landed", async () => {
    fake = await startFakeOAuthMcp();
    const held = holding("/mcp");
    const oauth = manager(held.fetcher);
    const server = remote(fake.mcpUrl);
    const first = await oauth.start("notes", server, { redirectUri: REDIRECT });
    const back = await fake.authorize(first.authorizationUrl);
    held.arm();
    // the Test's own look at the server, still unanswered when the tokens arrive
    const asked = oauth.probe("notes", server);
    await held.reached;
    expect(await oauth.callback(back.searchParams)).toMatchObject({ ok: true });
    held.release();
    expect(await asked).toMatchObject({ auth: "connected" });
    expect(oauth.status("notes", server)).toMatchObject({ auth: "connected" });
  });
});

describe("a test tells the panel which sign-in to follow", () => {
  it("says one is waiting, also after a reload that forgot it, and nothing once there is none", async () => {
    fake = await startFakeOAuthMcp();
    const oauth = manager();
    const server = remote(fake.mcpUrl);
    expect(await pressTest(oauth, fake.mcpUrl)).not.toHaveProperty("signInPending");
    await oauth.start("notes", server, { redirectUri: REDIRECT });
    expect(await pressTest(oauth, fake.mcpUrl)).toMatchObject({ auth: "required", signInPending: true });
    clock += PENDING_FLOW_TTL_MS + 1;
    expect(await pressTest(oauth, fake.mcpUrl)).not.toHaveProperty("signInPending");
  });
});

describe("what a test sends to the server", () => {
  it("reads the tool list and checks the sign-in, and never calls a tool that changes something", async () => {
    open = await startFakeHttpMcp({
      tools: [
        { name: "delete_note", annotations: { destructiveHint: true }, inputSchema: { required: ["id"] } },
        { name: "create_note", inputSchema: { required: ["text"] } },
        { name: "sync_notes" },
        { name: "read_note", annotations: { readOnlyHint: true }, inputSchema: { required: ["id"] } },
      ],
    });
    expect(await pressTest(manager(), open.url)).toMatchObject({ ok: true });
    expect([...new Set(open.methods)].sort()).toEqual(["initialize", "notifications/initialized", "tools/call", "tools/list"]);
    // the sign-in check: a name no server has, then a tool the server marks read-only, both without arguments
    expect(open.calls).toEqual([{ name: SIGN_IN_CHECK_TOOL, arguments: {} }, { name: "read_note", arguments: {} }]);
  });
});
