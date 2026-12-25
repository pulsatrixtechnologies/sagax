// @vitest-environment happy-dom
// The panel polls the real sign-in manager while its token request is held:
// no error, and the interrupted test runs once the sign-in lands.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { McpOAuthManager, McpOAuthVault } from "../../server/mcp/mcp-oauth.ts";
import { useMcpServers, type McpServers } from "./useMcpServers";
import { SIGN_IN_POLL_MS } from "./mcpServersModel";

// Only used after a vault key reset; this environment cannot load its sqlite.
vi.mock("../../server/vault/vault-key-reset.ts", () => ({ setAsideStoresSealedBeforeReset: () => {} }));

// A provider in memory, on an address nothing has to listen on.
const BASE = "http://127.0.0.1:9";
const server = { type: "http" as const, url: `${BASE}/mcp`, headers: {} };
let releaseToken: () => void;
let tokenAsked: boolean;
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const provider: typeof fetch = async (input) => {
  const path = new URL(String(input)).pathname;
  if (path === "/mcp") return answer({}, 401, { "www-authenticate": "Bearer" });
  if (path === "/.well-known/oauth-authorization-server") {
    return answer({ issuer: BASE, authorization_endpoint: `${BASE}/authorize`, token_endpoint: `${BASE}/token`, registration_endpoint: `${BASE}/register`, code_challenge_methods_supported: ["S256"] });
  }
  if (path === "/register") return answer({ client_id: "client-1" }, 201);
  if (path === "/token") {
    tokenAsked = true;
    await new Promise<void>((resolve) => { releaseToken = resolve; });
    return answer({ access_token: "fake-access", token_type: "Bearer", expires_in: 3600 });
  }
  return answer({}, 404);
};

let dir: string;
let oauth: McpOAuthManager;
let authorizationUrl: string;
let tests: number;
const connected = () => oauth.status("notes", server)?.auth === "connected";

vi.mock("@/state/store", () => ({
  // the shared routes' answers, from the real manager
  api: async (path: string) => {
    if (path.endsWith("/test")) {
      tests += 1;
      return connected() ? { ok: true, tools: [] } : { ok: false, auth: "required", error: "This server needs you to sign in." };
    }
    if (path.endsWith("/oauth/start")) {
      ({ authorizationUrl } = await oauth.start("notes", server, { redirectUri: `${BASE}/callback` }));
      return { authorizationUrl };
    }
    if (path.includes("/oauth/status")) return { ...oauth.status("notes", server), pending: oauth.pendingFor("notes") };
    return { servers: [{ name: "notes", ...server, headerKeys: [], enabled: true, ...oauth.status("notes", server), ...(oauth.pendingFor("notes") && !connected() ? { authPending: true } : {}) }] };
  },
  useStore: () => ({ state: {}, dispatch: () => {} }),
}));

let root: Root;
let mcp: McpServers;
function Probe() {
  mcp = useMcpServers();
  return null;
}
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(SIGN_IN_POLL_MS); });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "mcp-exchange-"));
  oauth = new McpOAuthManager({ vault: new McpOAuthVault(dir, () => ({ kind: "key", key: Buffer.alloc(32, 7) })), fetch: provider });
  tests = 0;
  tokenAsked = false;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  (window as unknown as { ogb: unknown }).ogb = { openExternal: async () => {} };
  root = createRoot(document.createElement("div"));
  await act(async () => { root.render(createElement(Probe)); });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe("a slow token exchange", () => {
  it("shows no error while it runs, then runs the interrupted test", async () => {
    await oauth.probe("notes", server);
    await act(async () => { await mcp.signIn({ name: "notes", ...server } as never); });
    await act(async () => { await mcp.test({ name: "notes" } as never); });
    expect(tests).toBe(1);

    const state = new URL(authorizationUrl).searchParams.get("state")!;
    const done = oauth.callback(new URLSearchParams({ state, code: "code-1" }));
    await poll();
    await poll();
    expect(tokenAsked).toBe(true);
    expect(mcp.oauthError.notes).toBeUndefined();
    expect(mcp.waiting.notes).toBe(true);
    expect(tests).toBe(1);

    releaseToken();
    expect(await done).toMatchObject({ ok: true });
    await poll();
    expect(mcp.oauthError.notes).toBeUndefined();
    expect(mcp.waiting.notes).toBeUndefined();
    expect(tests).toBe(2);
    expect(mcp.probe.notes).toMatchObject({ ok: true });
  });
});
