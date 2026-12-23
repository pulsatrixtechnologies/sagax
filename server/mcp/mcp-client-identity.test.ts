import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { RemoteMcpSpec } from "../contracts.ts";
import { createPersonOAuth, personalRemoteSpec } from "../index-leaves/personOAuth.ts";
import { principalDir } from "../people/person-connections.ts";
import { startFakeOAuthMcp, type FakeOAuthMcp } from "../testing/fake-oauth-mcp-server.ts";
import { handleMcpClientIdentity, MCP_CLIENT_IDENTITY_PATH, mcpClientIdentity } from "./mcp-client-identity.ts";
import { McpOAuthManager, McpOAuthVault } from "./mcp-oauth.ts";

const PUBLIC = "https://bots.example.com";
const CLIENT_ID = `${PUBLIC}${MCP_CLIENT_IDENTITY_PATH}`;
const CALLBACK = `${PUBLIC}/api/mcp-oauth/callback`;
const LOOPBACK = "http://127.0.0.1:65000/api/mcp-oauth/callback";

/** What the route answers, or null when it leaves the request alone. */
function ask(options: { publicUrl?: string | null; host?: string; method?: string; path?: string; headers?: Record<string, string> } = {}) {
  const answer = { status: 0, headers: {} as Record<string, string>, body: undefined as unknown };
  const res = {
    writeHead(status: number, headers: Record<string, string>) { Object.assign(answer, { status, headers }); return this; },
    end(text: string) { answer.body = JSON.parse(text); },
  };
  const req = { headers: { ...(options.host === undefined ? {} : { host: options.host }), ...options.headers } };
  const handled = handleMcpClientIdentity(
    () => options.publicUrl === undefined ? PUBLIC : options.publicUrl,
    req as unknown as IncomingMessage, res as unknown as ServerResponse,
    options.path ?? MCP_CLIENT_IDENTITY_PATH, options.method ?? "GET",
  );
  return handled ? answer : null;
}

describe("the client identity document", () => {
  it("names its own address, this server's callback and a public client", () => {
    expect(mcpClientIdentity(PUBLIC)).toEqual({
      client_id: CLIENT_ID,
      client_name: "Sagax",
      redirect_uris: [CALLBACK],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
    expect(mcpClientIdentity("https://Bots.Example.com:8443/")?.client_id).toBe(`https://bots.example.com:8443${MCP_CLIENT_IDENTITY_PATH}`);
  });

  it.each([null, undefined, "", "not a url", "http://bots.example.com", "https://localhost", "https://127.0.0.1:8443", "https://[::1]", "https://10.0.0.5", "https://sagax", "https://sagax.local", "https://sagax.internal:8443", "https://bots.example.com/app", "https://ada:pw@bots.example.com", "https://bots.example.com/?a=1"])(
    "does not exist for the address %s", (address) => {
      expect(mcpClientIdentity(address)).toBeNull();
      expect(ask({ publicUrl: address ?? null, host: "bots.example.com" })?.status).toBe(404);
    });

  it.each(["bots.example.com", "BOTS.example.com", "bots.example.com:443"])("is served under the public host %s", (host) => {
    const answer = ask({ host })!;
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual(mcpClientIdentity(PUBLIC));
    expect(answer.headers).toMatchObject({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  });

  it.each([undefined, "", "127.0.0.1:8799", "localhost", "other.example.com", "bots.example.com.other.example", "sub.bots.example.com", "bots.example.com:8443", "x@bots.example.com", "bots.example.com/", "bots.example.com, other.example.com"])(
    "is not served under the host %s", (host) => {
      const answer = ask({ host })!;
      expect(answer.status).toBe(404);
      expect(JSON.stringify(answer.body)).not.toContain("bots.example.com");
    });

  it("takes no other header for the host", () => {
    expect(ask({ host: "other.example.com", headers: { "x-forwarded-host": "bots.example.com", forwarded: "host=bots.example.com" } })?.status).toBe(404);
  });

  it("leaves every other path and method alone", () => {
    expect(ask({ host: "bots.example.com", path: `${MCP_CLIENT_IDENTITY_PATH}/` })).toBeNull();
    expect(ask({ host: "bots.example.com", method: "POST" })).toBeNull();
  });
});

describe("signing in with the client identity", () => {
  let dir: string;
  let fake: FakeOAuthMcp | undefined;
  let publicUrl: string | null;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "mcp-identity-"));
    publicUrl = PUBLIC;
  });
  afterEach(async () => {
    await fake?.close();
    fake = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  const manager = (folder = "one") => new McpOAuthManager({
    vault: new McpOAuthVault(join(dir, folder), () => ({ kind: "key", key: Buffer.alloc(32, 7) })),
    publicUrl: () => publicUrl,
  });
  const spec = (): RemoteMcpSpec => ({ type: "http", url: fake!.mcpUrl, headers: {} });
  /** An authorization server that reads the document where the client id says. */
  const document = async (clientId: string) => {
    const url = new URL(clientId);
    const answer = ask({ host: url.host, path: url.pathname });
    return answer?.status === 200 ? answer.body as Record<string, unknown> : null;
  };

  it.each([CALLBACK, LOOPBACK])("connects an app that requires it when the sign-in starts with %s", async (redirectUri) => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = manager();
    expect(await oauth.probe("notes", spec())).toMatchObject({ auth: "required", authClient: "dynamic" });
    const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri });
    const params = new URL(authorizationUrl).searchParams;
    expect(params.get("client_id")).toBe(CLIENT_ID);
    expect(params.get("redirect_uri")).toBe(CALLBACK);
    const back = await fake.authorize(authorizationUrl);
    expect(await oauth.callback(back.searchParams)).toEqual({ ok: true, name: "notes" });
    expect(oauth.status("notes", spec())).toMatchObject({ auth: "connected" });
    expect(fake.tokenRequests[0]).toMatchObject({ client_id: CLIENT_ID, redirect_uri: CALLBACK });
    expect(fake.tokenRequests[0]).not.toHaveProperty("client_secret");
    expect(await oauth.refresh("notes", spec(), true)).toBe(true);
    expect(fake.tokenRequests[1]).toMatchObject({ grant_type: "refresh_token", client_id: CLIENT_ID });
    // the same redirect a second time redeems nothing
    expect(await oauth.callback(back.searchParams)).toMatchObject({ ok: false });
  });

  it("keeps each person's sign-in to the person who started it", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const ada = manager("ada");
    const grace = manager("grace");
    await ada.probe("notes", spec());
    await grace.probe("notes", spec());
    const { authorizationUrl } = await ada.start("notes", spec(), { redirectUri: CALLBACK });
    await grace.start("notes", spec(), { redirectUri: CALLBACK });
    const back = await fake.authorize(authorizationUrl);
    expect(grace.ownsState(back.searchParams.get("state")!)).toBe(false);
    expect(await grace.callback(back.searchParams)).toMatchObject({ ok: false });
    expect(await grace.callback(new URLSearchParams({ code: back.searchParams.get("code")!, state: "guessed" }))).toMatchObject({ ok: false });
    expect(await ada.callback(back.searchParams)).toEqual({ ok: true, name: "notes" });
    expect(grace.status("notes", spec())?.auth).toBe("required");
  });

  it("still registers where the app offers registration", async () => {
    fake = await startFakeOAuthMcp({ clientIdDocument: async (id) => ({ client_id: id, redirect_uris: [LOOPBACK] }) });
    const oauth = manager();
    await oauth.probe("notes", spec());
    const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri: LOOPBACK });
    expect(new URL(authorizationUrl).searchParams.get("client_id")).toBe("client-1");
    expect(fake.registrations).toHaveLength(1);
  });

  it("uses the client ID the person entered before its own identity", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = manager();
    await oauth.probe("notes", spec());
    for (const extra of [{ clientId: "entered-client" }, {}]) {
      const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri: LOOPBACK, ...extra });
      expect(new URL(authorizationUrl).searchParams.get("client_id")).toBe("entered-client");
      expect(new URL(authorizationUrl).searchParams.get("redirect_uri")).toBe(LOOPBACK);
    }
  });

  it("asks for a client ID with no public address, or when the app does not read identities", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    publicUrl = null;
    const oauth = manager();
    expect(await oauth.probe("notes", spec())).toMatchObject({ authClient: "needed" });
    await expect(oauth.start("notes", spec(), { redirectUri: LOOPBACK })).rejects.toMatchObject({ code: "client_required" });
    await fake.close();
    publicUrl = PUBLIC;
    fake = await startFakeOAuthMcp({ registration: false });
    expect(await oauth.probe("plain", spec())).toMatchObject({ authClient: "needed" });
    await expect(oauth.start("plain", spec(), { redirectUri: CALLBACK })).rejects.toMatchObject({ code: "client_required" });
  });

  it("follows a change of public address at the next sign-in", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = manager();
    await oauth.probe("notes", spec());
    await oauth.start("notes", spec(), { redirectUri: CALLBACK });
    publicUrl = "https://new.example.com";
    const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri: CALLBACK });
    expect(new URL(authorizationUrl).searchParams.get("client_id")).toBe(`https://new.example.com${MCP_CLIENT_IDENTITY_PATH}`);
  });

  it("drops an identity whose public address is gone, whatever return address is asked", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = manager();
    await oauth.probe("notes", spec());
    await oauth.start("notes", spec(), { redirectUri: CALLBACK });
    publicUrl = null;
    await expect(oauth.start("notes", spec(), { redirectUri: CALLBACK })).rejects.toMatchObject({ code: "client_required" });
  });

  it("offers the client ID after an identity the app cannot read, then connects with it", async () => {
    let readable = false;
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: async (id) => readable ? { client_id: id, redirect_uris: [LOOPBACK] } : null });
    publicUrl = "https://box.example.ts.net";
    const oauth = manager();
    await oauth.probe("notes", spec());
    const first = await oauth.start("notes", spec(), { redirectUri: LOOPBACK });
    // the app refuses it on its own page: nothing comes back here
    await expect(fake.authorize(first.authorizationUrl)).rejects.toThrow("400");
    // a restart in between forgets nothing
    const later = manager();
    await expect(later.start("notes", spec(), { redirectUri: LOOPBACK })).rejects.toMatchObject({ code: "client_required" });
    const { authorizationUrl } = await later.start("notes", spec(), { redirectUri: LOOPBACK, clientId: "https://entered.example.com/client" });
    readable = true;
    const back = await fake.authorize(authorizationUrl);
    expect(await later.callback(back.searchParams)).toEqual({ ok: true, name: "notes" });
    expect(later.status("notes", spec())).toMatchObject({ auth: "connected", authClient: "manual" });
  });

  it("tries the identity again when the person enters no client ID, and lets the first page finish", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = manager();
    await oauth.probe("notes", spec());
    const first = await oauth.start("notes", spec(), { redirectUri: CALLBACK });
    await expect(oauth.start("notes", spec(), { redirectUri: CALLBACK })).rejects.toMatchObject({ code: "client_required" });
    // the page of the first attempt was only slow
    const back = await fake.authorize(first.authorizationUrl);
    expect(await oauth.callback(back.searchParams)).toEqual({ ok: true, name: "notes" });
    // signed in once, so signing in again goes straight to the identity
    await oauth.disconnect("notes", spec());
    const again = await oauth.start("notes", spec(), { redirectUri: CALLBACK });
    expect(new URL(again.authorizationUrl).searchParams.get("client_id")).toBe(CLIENT_ID);
    await expect(oauth.start("notes", spec(), { redirectUri: CALLBACK })).rejects.toMatchObject({ code: "client_required" });
    const third = await oauth.start("notes", spec(), { redirectUri: CALLBACK });
    expect(new URL(third.authorizationUrl).searchParams.get("client_id")).toBe(CLIENT_ID);
  });

  it("offers the client ID for another account too, without saving an empty one", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: async () => null });
    const oauth = manager();
    await oauth.probe("notes", spec());
    await oauth.start("notes", spec(), { redirectUri: CALLBACK, account: "acct-aaaaaa", label: "Ada" });
    // each attempt to add an account carries a new id
    await expect(oauth.start("notes", spec(), { redirectUri: CALLBACK, account: "acct-bbbbbb", label: "Ada" })).rejects.toMatchObject({ code: "client_required" });
    expect(oauth.vault.accounts("notes")).not.toContain("acct-bbbbbb");
    const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri: CALLBACK, account: "acct-cccccc", label: "Ada", clientId: "entered-client" });
    expect(new URL(authorizationUrl).searchParams.get("client_id")).toBe("entered-client");
  });

  it("goes straight back to the identity after the person refused, or after a first sign-in ended", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = manager();
    await oauth.probe("notes", spec());
    const attempt = async (account?: string) => {
      const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri: CALLBACK, ...(account ? { account } : {}) });
      expect(new URL(authorizationUrl).searchParams.get("client_id")).toBe(CLIENT_ID);
      return fake!.authorize(authorizationUrl);
    };
    for (const account of [undefined, "acct-aaaaaa"]) {
      const refused = await attempt(account);
      refused.searchParams.delete("code");
      refused.searchParams.set("error", "access_denied");
      expect(await oauth.callback(refused.searchParams)).toMatchObject({ ok: false, error: "The sign-in was cancelled." });
    }
    // a code the token endpoint does not take: the app had read the identity all the same
    const spent = await attempt();
    spent.searchParams.set("code", "spent");
    expect(await oauth.callback(spent.searchParams)).toMatchObject({ ok: false });
    expect(await oauth.callback((await attempt()).searchParams)).toEqual({ ok: true, name: "notes" });
    await oauth.disconnect("notes", spec());
    await attempt();
  });

  it("still offers the client ID when the app sends back that it does not know the client", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = manager();
    await oauth.probe("notes", spec());
    const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri: CALLBACK });
    const state = new URL(authorizationUrl).searchParams.get("state")!;
    // a guessed state says nothing about this sign-in
    await oauth.callback(new URLSearchParams({ state: "guessed", error: "access_denied" }));
    await oauth.callback(new URLSearchParams({ state, error: "unauthorized_client" }));
    await expect(oauth.start("notes", spec(), { redirectUri: CALLBACK })).rejects.toMatchObject({ code: "client_required" });
  });

  it("offers it as well when the token endpoint does not know the client", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = new McpOAuthManager({
      vault: new McpOAuthVault(join(dir, "token"), () => ({ kind: "key", key: Buffer.alloc(32, 7) })), publicUrl: () => publicUrl,
      fetch: (async (input: string | URL, init?: RequestInit) => String(input).endsWith("/as/token")
        ? new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 }) : fetch(input, init)) as typeof fetch,
    });
    await oauth.probe("notes", spec());
    const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri: CALLBACK });
    expect(await oauth.callback((await fake.authorize(authorizationUrl)).searchParams)).toMatchObject({ ok: false });
    await expect(oauth.start("notes", spec(), { redirectUri: CALLBACK })).rejects.toMatchObject({ code: "client_required" });
  });

  it("never asks a phone's sign-in for a client ID it has no field for", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = manager();
    await oauth.probe("notes", spec());
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri: CALLBACK, returnTo: "sagax://oauth-done" });
      expect(new URL(authorizationUrl).searchParams.get("client_id")).toBe(CLIENT_ID);
    }
  });

  it("connects each person's own server, through that person's manager", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const host = {
      McpOAuthManager, McpOAuthVault, principalDir, IDENTITY: { kind: "solo" }, DATA_DIR: dir, publicUrl: () => publicUrl,
      vaultKeySource: () => ({ kind: "key", key: Buffer.alloc(32, 7) }), personOAuthManagers: new Map<string, McpOAuthManager>(),
    };
    const personOAuth = createPersonOAuth(() => host) as (person: string) => McpOAuthManager;
    const own = personalRemoteSpec({ type: "http", url: fake.mcpUrl });
    const [ada, grace] = [personOAuth("pr_ada"), personOAuth("pr_grace")];
    expect(await ada.probe("notes", own)).toMatchObject({ auth: "required", authClient: "dynamic" });
    await grace.probe("notes", own);
    // their screens have no client ID field: a page closed twice is no reason to ask for one
    await ada.start("notes", own, { redirectUri: LOOPBACK });
    await ada.start("notes", own, { redirectUri: LOOPBACK });
    const { authorizationUrl } = await ada.start("notes", own, { redirectUri: LOOPBACK });
    expect(new URL(authorizationUrl).searchParams.get("client_id")).toBe(CLIENT_ID);
    const back = await fake.authorize(authorizationUrl);
    expect(await grace.callback(back.searchParams)).toMatchObject({ ok: false });
    expect(await ada.callback(back.searchParams)).toEqual({ ok: true, name: "notes" });
    expect(ada.status("notes", own)?.auth).toBe("connected");
    expect(grace.status("notes", own)?.auth).toBe("required");
  });

  it("asks a server found before identities were read once more", async () => {
    fake = await startFakeOAuthMcp({ registration: false, clientIdDocument: document });
    const oauth = manager();
    await oauth.probe("notes", spec());
    const { clientIdMetadata: _unknown, ...earlier } = oauth.vault.get("notes")!;
    oauth.vault.set("notes", earlier);
    const { authorizationUrl } = await oauth.start("notes", spec(), { redirectUri: CALLBACK });
    expect(new URL(authorizationUrl).searchParams.get("client_id")).toBe(CLIENT_ID);
  });
});
