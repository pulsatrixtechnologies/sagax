// This server's identity as an OAuth client: a Client ID Metadata Document
// (draft-ietf-oauth-client-id-metadata-document, MCP 2025-11-25). An MCP app
// whose authorization server registers no client reads it at the address the
// client id names. It holds public facts only, and it exists only when the
// server has a public HTTPS address of its own.
//
//   GET /.well-known/sagax/mcp-client   before sign-in, on that host alone
import type { IncomingMessage, ServerResponse } from "node:http";

import { normalizeCustomDomain } from "../custom-domain.ts";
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
    if (url.protocol !== "https:" || !bare) return null;
    normalizeCustomDomain(url.hostname); // throws for an address or a private name
    return url;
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

/** The saved client of a sign-in that uses the identity. */
export interface IdentityClient { id: string; kind: "dynamic"; redirectUri: string; authMethod: "none" }

/** Whether a saved client is an identity of this server, at its present
 * public address or at an earlier one. */
export function isIdentityClient(client: { id: string }): boolean {
  return client.id.startsWith("https://") && client.id.endsWith(MCP_CLIENT_IDENTITY_PATH);
}

/** The client this server signs in as where the app reads identities and
 * registers none. The app returns only to the address the document lists, so
 * that is the redirect whatever address the sign-in started from. Kept as
 * "dynamic": the person has no client ID to enter. */
export function identityClient(record: { clientIdMetadata?: boolean; registrationEndpoint?: string }, publicUrl: string | null | undefined): IdentityClient | undefined {
  const identity = record.clientIdMetadata && !record.registrationEndpoint ? mcpClientIdentity(publicUrl) : null;
  return identity ? { id: identity.client_id, kind: "dynamic", redirectUri: identity.redirect_uris[0], authMethod: "none" } : undefined;
}

/** Note on a server's default account which identity a sign-in just started
 * with, whichever account it is for; undefined once one completes. */
export function markIdentityTried<T extends { identityTried?: string }>(vault: { get(name: string): T | undefined; set(name: string, record: T | undefined): void }, name: string, tried: string | undefined): void {
  const base = vault.get(name);
  if (base && base.identityTried !== tried) vault.set(name, { ...base, identityTried: tried });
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
