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

const manager = () => new McpOAuthManager({
  vault: new McpOAuthVault(dir, () => ({ kind: "key", key: Buffer.alloc(32, 7) })),
  now: () => clock,
  timeoutMs: 5_000,
});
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
  return body as { ok: boolean; auth?: string; tools?: Array<{ name: string }> };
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
