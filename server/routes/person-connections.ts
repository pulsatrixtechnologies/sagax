// A person's own connections on an organization server (Settings > Mes
// connexions; server/people/person-connections.ts, server/github/github-connect.ts).
//
//   GET    /api/me/capabilities   (lot 5 canonical person store)
//   GET    /api/me/connections    (alias until 2027-11-01, Deprecation header)
//          { github: GithubStatus, servers: [listing + auth], sandbox: boolean }
//   POST   /api/me/github/device              start the device flow: { userCode, verificationUri, expiresAt }
//   POST   /api/me/github/token  { token }    connect with a pasted token
//   GET    /api/me/github                     { github: GithubStatus } (the device flow's poll)
//   DELETE /api/me/github                     forget it (here and in the server environment)
//   POST   /api/me/mcp/servers   { name, url, auth?, token?, headerName? } | { name, command, args?, env? }
//   POST   /api/me/mcp/servers/import { json }   a pasted config block, each server the person's own
//   PUT    /api/me/mcp/servers/:name  the add body: changes that server (a token or env left out is kept)
//   PATCH  /api/me/mcp/servers/:name { enabled }
//   DELETE /api/me/mcp/servers/:name
//   POST   /api/me/mcp/servers/:name/oauth/start      { authorizationUrl, redirectUri }
//   POST   /api/me/mcp/servers/:name/oauth/disconnect
//   GET    /api/me/tailnet    { tailnet: { phase, device, hint, error, proxied } }
//   POST   /api/me/tailnet  { authKey, hostname? }    join this person's tailnet (#5795)
//   DELETE /api/me/tailnet                            leave it and forget the key
//
// The tailnet row is the person's own node: their key, their node, their MCP
// servers only. An answer never carries the key (a hint of its last
// characters), and a failure is one plain reason, never Tailscale's line.
//
// A person without the Sagax permission `apps.ownIntegrations` gets that
// 403 on every change, except signing in again to a server they already
// have (`oauth/start`), so a token can be refreshed, and their own GitHub
// account (#2109: no admin door on a person's own GitHub).
//
// Only a signed-in person, only for themselves (the session's principal,
// never an id from the request), only on an organization server. Member
// scope (request-auth.ts CLIENT_ALLOW). No answer carries a token.
import type { IncomingMessage } from "node:http";

import { parseMcpServersImport } from "../mcp/mcp-registry.ts";
import { personalMcpInputFromAgent } from "../people/person-connections.ts";
import { setCapabilityDeprecationHeaders } from "../capabilities/capability-route-deprecation.ts";
import type { GithubStatus } from "../github/github-connect.ts";
import type { PersonalMcpListing } from "../people/person-connections.ts";
import type { PersonTailnetView } from "../../shared/person-tailnet.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface PersonalServerAuth {
  auth: string;
  authError?: string;
  authPending?: boolean;
}

export interface PersonConnectionRouteDeps {
  organization: () => boolean;
  /** The 403 body when this caller lacks `apps.ownIntegrations`, else null.
   * Absent: never refused. */
  ownIntegrationsRefusal?: (auth: RequestAuth) => Record<string, unknown> | null;
  sandboxConfigured: () => boolean;
  /** #5795 (D-20261130-005): this person's own tailnet, as their node answers
   * (server/people/person-tailnet.ts). Only ever about them. */
  tailnet: {
    status: (principalId: string) => PersonTailnetView;
    connect: (principalId: string, input: { authKey: string; hostname?: string }) => Promise<PersonTailnetView>;
    disconnect: (principalId: string) => Promise<PersonTailnetView>;
  };
  github: {
    /** May probe GitHub /user so a dead token is never listed as Connected. */
    status: (principalId: string) => GithubStatus | Promise<GithubStatus>;
    startDevice: (principalId: string) => Promise<unknown>;
    connectToken: (principalId: string, token: string) => Promise<GithubStatus>;
    disconnect: (principalId: string) => Promise<void>;
  };
  servers: {
    list: (principalId: string) => Promise<Array<PersonalMcpListing & Partial<PersonalServerAuth>>>;
    add: (principalId: string, body: unknown) => Promise<void>;
    /** Replaces one server with the add body; a token or env left out is kept. */
    update?: (principalId: string, name: string, body: unknown) => Promise<void>;
    setEnabled: (principalId: string, name: string, enabled: boolean) => Promise<void>;
    remove: (principalId: string, name: string) => Promise<void>;
    oauthStart: (principalId: string, name: string, req: IncomingMessage, body: unknown, auth: RequestAuth) => Promise<{ status: number; body: Record<string, unknown> }>;
    oauthDisconnect: (principalId: string, name: string) => Promise<void>;
  };
}

/** An error a handler throws for the person to read: `status` and `code`. */
function refusal(error: unknown): { status: number; body: Record<string, unknown> } | null {
  const status = (error as { status?: unknown })?.status;
  const code = (error as { code?: unknown })?.code;
  if (typeof status !== "number" || status < 400 || status > 599) return null;
  return { status, body: { error: error instanceof Error ? error.message : "refused", ...(typeof code === "string" ? { code } : {}) } };
}

export function sessionPrincipal(auth: RequestAuth): string | null {
  const id = auth.kind === "session" ? auth.session.principalId?.trim().toLowerCase() : undefined;
  return id || null;
}

const SERVER_ROUTE = /^\/api\/me\/mcp\/servers\/([a-z][a-z0-9_-]{0,31})(?:\/oauth\/(start|disconnect))?$/;

export function createPersonConnectionRoutes(deps: PersonConnectionRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    // the credential list has its own route (server/routes/github-credentials.ts)
    if (path === "/api/me/github/credentials") return PASS;
    // Lot 5: /api/me/capabilities is the canonical person store route;
    // /api/me/connections and the mcp/github fragments stay as aliases.
    const mine = path === "/api/me/capabilities" || path === "/api/me/connections" || path === "/api/me/github" || path.startsWith("/api/me/github/") || path === "/api/me/mcp/servers" || path.startsWith("/api/me/mcp/servers/") || path === "/api/me/tailnet";
    if (!mine) return PASS;
    res.setHeader("cache-control", "private, no-store");
    if (path !== "/api/me/capabilities") setCapabilityDeprecationHeaders(res, "/api/me/capabilities");
    const principalId = sessionPrincipal(auth);
    if (!deps.organization() || !principalId) {
      return json(res, 404, { error: "Your own connections are kept on an organization server, for a signed-in person.", code: "not_organization" });
    }
    const jsonBody = async (): Promise<unknown> => {
      if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) throw Object.assign(new Error("content-type must be application/json"), { status: 415 });
      return readBody(req);
    };
    try {
      if (path === "/api/me/connections" || path === "/api/me/capabilities") {
        if (method !== "GET") return json(res, 405, { error: "GET only" });
        return json(res, 200, {
          github: await deps.github.status(principalId),
          servers: await deps.servers.list(principalId),
          sandbox: deps.sandboxConfigured(),
          // #5795: the same screen shows their tailnet row; no other surface
          // (no banner, no second panel).
          tailnet: deps.tailnet.status(principalId),
        });
      }
      // Everything below changes the person's connections. Signing in again
      // to a server they already have keeps it working.
      const ownGithub = path === "/api/me/github" || path.startsWith("/api/me/github/");
      const integrationsRefusal = ownGithub ? null : deps.ownIntegrationsRefusal?.(auth) ?? null;
      if (integrationsRefusal && !(method === "POST" && path.endsWith("/oauth/start"))) return json(res, 403, integrationsRefusal);
      if (path === "/api/me/github/device") {
        if (method !== "POST") return json(res, 405, { error: "POST only" });
        return json(res, 200, await deps.github.startDevice(principalId) as Record<string, unknown>);
      }
      if (path === "/api/me/github/token") {
        if (method !== "POST") return json(res, 405, { error: "POST only" });
        const body = await jsonBody() as { token?: unknown } | null;
        if (typeof body?.token !== "string") return json(res, 400, { error: "send { token }", code: "invalid_token" });
        return json(res, 200, { github: await deps.github.connectToken(principalId, body.token) });
      }
      if (path === "/api/me/github") {
        if (method === "GET") return json(res, 200, { github: await deps.github.status(principalId) });
        if (method !== "DELETE") return json(res, 405, { error: "GET or DELETE" });
        await deps.github.disconnect(principalId);
        return json(res, 200, { github: await deps.github.status(principalId) });
      }
      if (path === "/api/me/mcp/servers") {
        if (method !== "POST") return json(res, 405, { error: "POST only" });
        await deps.servers.add(principalId, await jsonBody());
        return json(res, 201, { servers: await deps.servers.list(principalId) });
      }
      if (path === "/api/me/mcp/servers/import" && method === "POST") {
        // Paste config under Me: the same block the organization's import
        // reads (mcpServers, a bare map, one entry, an address or a command
        // line), every server added as the person's own.
        const body = await jsonBody() as { json?: unknown } | null;
        const text = typeof body?.json === "string" ? body.json : "";
        if (!text.trim()) return json(res, 400, { error: "Paste the JSON block first.", code: "empty_import" });
        const parsed = parseMcpServersImport(text);
        if (!parsed.ok) return json(res, 400, { error: parsed.error, code: "invalid_import" });
        const inputs: Array<{ name: string; input: unknown }> = [];
        for (const [name, server] of Object.entries(parsed.servers)) {
          const input = personalMcpInputFromAgent({ ...server, name });
          if (typeof input === "string") return json(res, 400, { error: `"${name}": ${input}`, code: "invalid_import" });
          inputs.push({ name, input });
        }
        const current = new Set((await deps.servers.list(principalId)).map((server) => server.name));
        const taken = inputs.map((entry) => entry.name).filter((name) => current.has(name));
        if (taken.length) return json(res, 409, { error: `Already added: ${taken.join(", ")}. Remove or rename ${taken.length === 1 ? "it" : "them"} first.`, code: "name_taken" });
        const added: string[] = [];
        for (const entry of inputs) {
          await deps.servers.add(principalId, entry.input);
          added.push(entry.name);
        }
        return json(res, 201, { servers: await deps.servers.list(principalId), added });
      }
      // #5795: the person's own tailnet. The key goes in, never out.
      if (path === "/api/me/tailnet") {
        if (method === "GET") return json(res, 200, { tailnet: deps.tailnet.status(principalId) });
        if (method === "DELETE") return json(res, 200, { tailnet: await deps.tailnet.disconnect(principalId) });
        if (method !== "POST") return json(res, 405, { error: "GET, POST or DELETE" });
        const body = await jsonBody() as { authKey?: unknown; hostname?: unknown } | null;
        if (typeof body?.authKey !== "string" || !body.authKey.trim()) return json(res, 400, { error: "send { authKey }", code: "invalid_key" });
        const hostname = typeof body.hostname === "string" && body.hostname.trim() ? body.hostname.trim() : undefined;
        return json(res, 200, { tailnet: await deps.tailnet.connect(principalId, { authKey: body.authKey, ...(hostname ? { hostname } : {}) }) });
      }
      const match = SERVER_ROUTE.exec(path);
      if (!match) return json(res, 404, { error: "not found" });
      const [, name, action] = match;
      if (action === "start" || action === "disconnect") {
        if (method !== "POST") return json(res, 405, { error: "POST only" });
        const body = await jsonBody();
        if (action === "disconnect") {
          await deps.servers.oauthDisconnect(principalId, name!);
          return json(res, 200, { servers: await deps.servers.list(principalId) });
        }
        const started = await deps.servers.oauthStart(principalId, name!, req, body, auth);
        return json(res, started.status, started.body);
      }
      if (method === "PUT") {
        if (!deps.servers.update) return json(res, 405, { error: "PATCH or DELETE" });
        await deps.servers.update(principalId, name!, await jsonBody());
        return json(res, 200, { servers: await deps.servers.list(principalId) });
      }
      if (method === "PATCH") {
        const body = await jsonBody() as { enabled?: unknown } | null;
        if (!body || typeof body.enabled !== "boolean" || Object.keys(body).length !== 1) return json(res, 400, { error: "Only { enabled } can be changed here." });
        await deps.servers.setEnabled(principalId, name!, body.enabled);
        return json(res, 200, { servers: await deps.servers.list(principalId) });
      }
      if (method === "DELETE") {
        await deps.servers.remove(principalId, name!);
        return json(res, 200, { servers: await deps.servers.list(principalId) });
      }
      return json(res, 405, { error: "PUT, PATCH or DELETE" });
    } catch (error) {
      const answer = refusal(error);
      if (answer) return json(res, answer.status, answer.body);
      throw error;
    }
  };
}
