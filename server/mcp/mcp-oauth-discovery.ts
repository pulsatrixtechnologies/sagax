// Find where a URL MCP server wants its users to sign in. MCP servers that
// require OAuth answer 401 and point at their protected-resource metadata
// (RFC 9728), which names an authorization server whose own metadata
// (RFC 8414, or OpenID discovery) lists the endpoints a client needs.
// Nothing here follows a redirect or accepts a plain-http endpoint off
// this machine: a token endpoint is where a sign-in code is spent.

export interface McpAuthMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  revocationEndpoint?: string;
  scopes?: string[];
  /** RFC 8414 `token_endpoint_auth_methods_supported`; absent means
   * client_secret_basic for a client that has a secret. */
  tokenEndpointAuthMethods?: string[];
  /** The MCP URL, sent as the RFC 8707 `resource` so tokens are audience-bound. */
  resource: string;
  /** How the authorization server was found. `protected-resource`: an RFC 9728
   * document (the 401's `resource_metadata` hint, or a well-known address for
   * this URL or its origin) named it. `origin`: none did, and the MCP server's
   * own origin was assumed to be the issuer, as MCP 2025-03-26 clients do. */
  source: "protected-resource" | "origin";
}

const FETCH_TIMEOUT_MS = 5_000;
const MAX_METADATA_BYTES = 65_536;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** https anywhere; http only to this machine (local test servers). */
export function isAllowedAuthUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

/** The `resource_metadata` parameter of a `WWW-Authenticate: Bearer …` challenge. */
export function resourceMetadataUrl(wwwAuthenticate: string | null): string | null {
  if (!wwwAuthenticate) return null;
  const match = /resource_metadata\s*=\s*(?:"([^"]*)"|([^\s,]+))/i.exec(wwwAuthenticate);
  const value = match?.[1] ?? match?.[2];
  return value || null;
}

interface DiscoverOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** Vetoes any address the caller considers unreachable from this machine
   * (a personal address check). When it refuses a URL nothing is fetched
   * there; when it throws, discovery gives up. Absent: no check. */
  checkAddress?: (url: string) => boolean | Promise<boolean>;
}

async function guardAccepts(url: string, options: DiscoverOptions): Promise<boolean | undefined> {
  if (!options.checkAddress) return true;
  try {
    return (await options.checkAddress(url)) === true;
  } catch {
    return undefined;
  }
}

async function getJson(url: string, options: DiscoverOptions): Promise<Record<string, unknown> | null> {
  if (!isAllowedAuthUrl(url)) return null;
  if (await guardAccepts(url, options) === false) return null;
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  try {
    const response = await (options.fetch ?? fetch)(url, { headers: { accept: "application/json" }, redirect: "error", signal });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return null;
    }
    const text = await response.text();
    if (text.length > MAX_METADATA_BYTES) return null;
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string") ? value as string[] : undefined;
}

async function protectedResource(mcpUrl: URL, hint: string | null, options: DiscoverOptions) {
  const path = mcpUrl.pathname === "/" ? "" : mcpUrl.pathname;
  const candidates = [
    ...(hint ? [hint] : []),
    `${mcpUrl.origin}/.well-known/oauth-protected-resource${path}`,
    `${mcpUrl.origin}/.well-known/oauth-protected-resource`,
  ];
  for (const candidate of new Set(candidates)) {
    const document = await getJson(candidate, options);
    if (document) return document;
  }
  return null;
}

async function authorizationServer(issuer: string, options: DiscoverOptions) {
  const base = issuer.replace(/\/+$/, "");
  const url = new URL(base);
  const suffix = url.pathname === "/" ? "" : url.pathname;
  const candidates = [
    `${url.origin}/.well-known/oauth-authorization-server${suffix}`,
    `${url.origin}/.well-known/openid-configuration${suffix}`,
    ...(suffix ? [`${base}/.well-known/openid-configuration`] : []),
  ];
  for (const candidate of candidates) {
    const document = await getJson(candidate, options);
    if (document) return document;
  }
  return null;
}

/** The resource's scopes, plus offline access when the authorization server
 * offers it, so the sign-in gets a refresh token and renews itself instead
 * of expiring. A resource that names no scope stays unspecified. */
export function withOfflineAccess(resourceScopes: string[] | undefined, authorizationScopes: unknown): string[] | undefined {
  if (!resourceScopes?.length || resourceScopes.includes("offline_access")) return resourceScopes;
  return stringList(authorizationScopes)?.includes("offline_access") ? [...resourceScopes, "offline_access"] : resourceScopes;
}

/** The sign-in endpoints for an MCP server, or null when it does not
 * describe a usable OAuth sign-in (no metadata, no PKCE S256, or an
 * endpoint that is not https). `options.checkAddress` refuses addresses
 * the caller considers unreachable from this machine: the saved MCP URL,
 * the issuer, the authorization and the token endpoint veto the whole
 * sign-in; refused registration and revocation endpoints are dropped. */
export async function discoverMcpAuth(
  mcpUrl: string,
  wwwAuthenticate: string | null,
  options: DiscoverOptions = {},
): Promise<McpAuthMetadata | null> {
  let target: URL;
  try {
    target = new URL(mcpUrl);
  } catch {
    return null;
  }
  if (await guardAccepts(target.toString(), options) !== true) return null;
  const resource = await protectedResource(target, resourceMetadataUrl(wwwAuthenticate), options);
  const servers = stringList(resource?.authorization_servers);
  const named = servers?.[0];
  const issuer = named ?? target.origin;
  if (!isAllowedAuthUrl(issuer)) return null;
  if (await guardAccepts(issuer, options) !== true) return null;
  const metadata = await authorizationServer(issuer, options);
  if (!metadata) return null;

  const authorizationEndpoint = metadata.authorization_endpoint;
  const tokenEndpoint = metadata.token_endpoint;
  if (typeof authorizationEndpoint !== "string" || !isAllowedAuthUrl(authorizationEndpoint)) return null;
  if (typeof tokenEndpoint !== "string" || !isAllowedAuthUrl(tokenEndpoint)) return null;
  if (await guardAccepts(authorizationEndpoint, options) !== true) return null;
  if (await guardAccepts(tokenEndpoint, options) !== true) return null;
  if (!stringList(metadata.code_challenge_methods_supported)?.includes("S256")) return null;

  // RFC 8414 §3.3: the metadata must be for the issuer it was fetched for.
  if (typeof metadata.issuer === "string" && metadata.issuer.replace(/\/+$/, "") !== issuer.replace(/\/+$/, "")) return null;
  const optionalEndpoint = async (value: unknown) =>
    typeof value === "string" && isAllowedAuthUrl(value) && await guardAccepts(value, options) === true ? value : undefined;
  const registrationEndpoint = await optionalEndpoint(metadata.registration_endpoint);
  const revocationEndpoint = await optionalEndpoint(metadata.revocation_endpoint);
  const scopes = withOfflineAccess(stringList(resource?.scopes_supported), metadata.scopes_supported);
  const tokenEndpointAuthMethods = stringList(metadata.token_endpoint_auth_methods_supported);
  target.hash = "";
  return {
    // RFC 9207: a callback's iss is compared with the metadata's issuer,
    // which may differ from the listed one by a trailing slash (Google).
    issuer: typeof metadata.issuer === "string" ? metadata.issuer : issuer,
    authorizationEndpoint,
    tokenEndpoint,
    ...(registrationEndpoint ? { registrationEndpoint } : {}),
    ...(revocationEndpoint ? { revocationEndpoint } : {}),
    ...(scopes?.length ? { scopes } : {}),
    ...(tokenEndpointAuthMethods?.length ? { tokenEndpointAuthMethods } : {}),
    resource: target.toString(),
    source: named === undefined ? "origin" : "protected-resource",
  };
}
