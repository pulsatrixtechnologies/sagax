// This server's identity as an OAuth client: a Client ID Metadata Document
// (draft-ietf-oauth-client-id-metadata-document, MCP 2025-11-25). An MCP app
// whose authorization server registers no client reads it at the address the
// client id names. It holds public facts only, and it exists only when the
// server has a public HTTPS address of its own.
//
//   GET /.well-known/sagax/mcp-client   before sign-in, on that host alone
import type { IncomingMessage, ServerResponse } from "node:http";

import { isLoopbackHost } from "../auth/request-auth.ts";
import type { McpOAuthRecord } from "./mcp-oauth.ts";
import { MCP_OAUTH_CALLBACK_PATH } from "./mcp-oauth-path.ts";

export const MCP_CLIENT_IDENTITY_PATH = "/.well-known/sagax/mcp-client";

export interface McpClientIdentity {
  client_id: string;
  client_name: string;
  redirect_uris: [string];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: "none";
}

function publicHttps(address: string | null | undefined): URL | null {
  try {
    const url = new URL(address ?? "");
    const bare = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
    return url.protocol === "https:" && bare && !isLoopbackHost(url.host) ? url : null;
  } catch {
    return null;
  }
}

/** The document for this public address, or null when it is not an https
 * origin an authorization server could read. */
export function mcpClientIdentity(publicUrl: string | null | undefined): McpClientIdentity | null {
  const origin = publicHttps(publicUrl)?.origin;
  if (!origin) return null;
  return {
    client_id: `${origin}${MCP_CLIENT_IDENTITY_PATH}`,
    client_name: "Sagax",
    redirect_uris: [`${origin}${MCP_OAUTH_CALLBACK_PATH}`],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

/** The client this server signs in as where the app reads identities and
 * registers none. The app returns only to the address the document lists, so
 * that is the redirect whatever address the sign-in started from. Kept as
 * "dynamic": the person has no client ID to enter. */
export function identityClient(record: McpOAuthRecord, publicUrl: string | null | undefined): McpOAuthRecord["client"] {
  const identity = record.clientIdMetadata && !record.registrationEndpoint ? mcpClientIdentity(publicUrl) : null;
  return identity ? { id: identity.client_id, kind: "dynamic", redirectUri: identity.redirect_uris[0], authMethod: "none" } : undefined;
}

/** Answer the document's address: the document under the configured public
 * host, a 404 under any other. False for every other request. */
export function handleMcpClientIdentity(publicUrl: () => string | null, req: IncomingMessage, res: ServerResponse, path: string, method: string): boolean {
  if (method !== "GET" || path !== MCP_CLIENT_IDENTITY_PATH) return false;
  const address = publicUrl();
  const expected = publicHttps(address);
  const host = req.headers.host?.toLowerCase();
  const served = expected && (host === expected.host || (!expected.port && host === `${expected.host}:443`));
  res.writeHead(served ? 200 : 404, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(served ? mcpClientIdentity(address) : { error: "Not found." }));
  return true;
}
