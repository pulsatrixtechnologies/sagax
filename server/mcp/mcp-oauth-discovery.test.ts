import { describe, expect, it } from "vitest";

import { discoverMcpAuth, isAllowedAuthUrl, resourceMetadataUrl } from "./mcp-oauth-discovery.ts";

const AS = {
  issuer: "https://auth.example.com",
  authorization_endpoint: "https://auth.example.com/authorize",
  token_endpoint: "https://auth.example.com/token",
  registration_endpoint: "https://auth.example.com/register",
  revocation_endpoint: "https://auth.example.com/revoke",
  code_challenge_methods_supported: ["S256"],
};

/** A fetch that answers JSON for known URLs and 404 for everything else,
 * and records what was asked. */
function stubFetch(routes: Record<string, unknown>) {
  const asked: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    asked.push(url);
    if (!(url in routes)) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(routes[url]), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { impl, asked };
}

describe("resourceMetadataUrl", () => {
  it("reads resource_metadata from a Bearer challenge", () => {
    expect(resourceMetadataUrl('Bearer error="invalid_token", resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"'))
      .toBe("https://mcp.example.com/.well-known/oauth-protected-resource");
  });
  it("returns null without the parameter", () => {
    expect(resourceMetadataUrl('Bearer realm="x"')).toBeNull();
    expect(resourceMetadataUrl(null)).toBeNull();
  });
});

describe("discoverMcpAuth", () => {
  // upstream #6053: offline access advertised by the authorization server is
  // asked for, so the sign-in can renew itself.
  it.each([
    [["read"], ["read", "offline_access"], ["read", "offline_access"]],
    [["read", "offline_access"], ["offline_access"], ["read", "offline_access"]],
    [["read"], ["read"], ["read"]],
    [[], ["offline_access"], undefined],
  ])("adds advertised offline access without changing unspecified or duplicate scopes", async (resourceScopes, authScopes, expected) => {
    const { impl } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource/mcp": { authorization_servers: ["https://auth.example.com"], scopes_supported: resourceScopes },
      "https://auth.example.com/.well-known/oauth-authorization-server": { ...AS, scopes_supported: authScopes },
    });
    expect((await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl }))?.scopes).toEqual(expected);
  });

  it("follows the header hint to the authorization server", async () => {
    const { impl } = stubFetch({
      "https://mcp.example.com/prm": { resource: "https://mcp.example.com/mcp", authorization_servers: ["https://auth.example.com"], scopes_supported: ["read", "write"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": AS,
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", 'Bearer resource_metadata="https://mcp.example.com/prm"', { fetch: impl });
    expect(meta).toEqual({
      issuer: "https://auth.example.com",
      authorizationEndpoint: "https://auth.example.com/authorize",
      tokenEndpoint: "https://auth.example.com/token",
      registrationEndpoint: "https://auth.example.com/register",
      revocationEndpoint: "https://auth.example.com/revoke",
      scopes: ["read", "write"],
      resource: "https://mcp.example.com/mcp",
      source: "protected-resource",
    });
  });

  it("falls back to the well-known protected-resource path, then the origin", async () => {
    const { impl, asked } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": AS,
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl });
    expect(meta?.issuer).toBe("https://auth.example.com");
    expect(meta?.source).toBe("protected-resource");
    expect(asked[0]).toBe("https://mcp.example.com/.well-known/oauth-protected-resource/mcp");
  });

  it.each([
    ["the path-specific address", "https://mcp.example.com/.well-known/oauth-protected-resource/mcp"],
    ["the root address", "https://mcp.example.com/.well-known/oauth-protected-resource"],
  ])("reports a protected-resource source when %s names the authorization server", async (_label, address) => {
    const { impl } = stubFetch({
      [address]: { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": AS,
    });
    expect((await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl }))?.source).toBe("protected-resource");
  });

  it("treats the MCP origin as the authorization server when there is no resource metadata", async () => {
    const { impl } = stubFetch({
      "https://mcp.example.com/.well-known/openid-configuration": { ...AS, issuer: "https://mcp.example.com" },
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl });
    expect(meta?.issuer).toBe("https://mcp.example.com");
    expect(meta?.source).toBe("origin");
  });

  it("reports an origin source when the resource document names no authorization server", async () => {
    const { impl } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource/mcp": { resource: "https://mcp.example.com/mcp" },
      "https://mcp.example.com/.well-known/openid-configuration": { ...AS, issuer: "https://mcp.example.com" },
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl });
    expect(meta?.issuer).toBe("https://mcp.example.com");
    expect(meta?.source).toBe("origin");
  });

  it("keeps the issuer from the authorization server metadata, not the listed spelling", async () => {
    const { impl } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["https://auth.example.com/"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": AS,
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl });
    expect(meta?.issuer).toBe("https://auth.example.com");
  });

  it("refuses an authorization server without PKCE S256", async () => {
    const { impl } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": { ...AS, code_challenge_methods_supported: ["plain"] },
    });
    expect(await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl })).toBeNull();
  });

  it("refuses plain-http endpoints on a non-loopback host", async () => {
    const { impl } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["http://auth.example.com"] },
    });
    expect(await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl })).toBeNull();
  });

  it("returns null when nothing answers", async () => {
    const { impl } = stubFetch({});
    expect(await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl })).toBeNull();
  });

  // A server may name metadata documents, an authorization server or an
  // endpoint on an address private to this machine; a checkAddress guard
  // vetoes every fetch before it happens.
  it.each([
    ["loopback", "http://localhost:9"],
    ["10.x private", "https://internal.example.com"],
    ["192.168.x private", "https://nas.example.com"],
    ["link-local", "https://169.254.169.254"],
    ["the metadata-service name", "https://metadata.google.internal"],
  ])("never fetches a refused address: %s", async (_label, address) => {
    const { impl, asked } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: [`${address}/`] },
      [`${address}/.well-known/oauth-authorization-server`]: { ...AS, issuer: address },
      [`${address}/authorize`]: {},
      [`${address}/token`]: {},
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, {
      fetch: impl,
      checkAddress: (url) => !url.startsWith(`${address}/`),
    });
    expect(meta).toBeNull();
    expect(asked).toEqual([
      "https://mcp.example.com/.well-known/oauth-protected-resource/mcp",
      "https://mcp.example.com/.well-known/oauth-protected-resource",
    ]);
  });

  it("refuses a private address the challenge hint names, without fetching it", async () => {
    const { impl, asked } = stubFetch({
      "http://localhost:9/prm": { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": AS,
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", 'Bearer resource_metadata="http://localhost:9/prm"', {
      fetch: impl,
      checkAddress: (url) => !url.startsWith("http://localhost:"),
    });
    expect(meta).toBeNull();
    expect(asked.every((url) => !url.startsWith("http://localhost:"))).toBe(true);
  });

  it("drops refused registration and revocation endpoints but keeps the rest", async () => {
    const { impl, asked } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": {
        ...AS,
        registration_endpoint: "http://localhost:9/register",
        revocation_endpoint: "http://localhost:9/revoke",
      },
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, {
      fetch: impl,
      checkAddress: (url) => !url.startsWith("http://localhost:"),
    });
    expect(meta?.registrationEndpoint).toBeUndefined();
    expect(meta?.revocationEndpoint).toBeUndefined();
    expect(meta?.authorizationEndpoint).toBe("https://auth.example.com/authorize");
    expect(meta?.tokenEndpoint).toBe("https://auth.example.com/token");
    expect(asked.some((url) => url.startsWith("http://localhost:"))).toBe(false);
  });

  it("refuses the whole sign-in when the authorization endpoint is refused", async () => {
    const { impl, asked } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": { ...AS, token_endpoint: "http://localhost:9/token" },
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, {
      fetch: impl,
      checkAddress: (url) => !url.startsWith("http://localhost:"),
    });
    expect(meta).toBeNull();
    expect(asked.some((url) => url.startsWith("http://localhost:"))).toBe(false);
  });

  it("refuses the whole sign-in when the token endpoint is refused", async () => {
    const { impl, asked } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": { ...AS, authorization_endpoint: "http://localhost:9/authorize" },
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, {
      fetch: impl,
      checkAddress: (url) => !url.startsWith("http://localhost:"),
    });
    expect(meta).toBeNull();
    expect(asked.some((url) => url.startsWith("http://localhost:"))).toBe(false);
  });

  it("lets discovery succeed unchanged when the guard accepts everything", async () => {
    const { impl, asked } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": AS,
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, { fetch: impl, checkAddress: () => true });
    expect(meta?.issuer).toBe("https://auth.example.com");
    expect(meta?.tokenEndpoint).toBe("https://auth.example.com/token");
    expect(asked.length).toBe(3);
  });

  it("accepts a guard that answers asynchronously", async () => {
    const { impl, asked } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": AS,
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, {
      fetch: impl,
      checkAddress: async (url) => !url.startsWith("http://localhost:"),
    });
    expect(meta?.issuer).toBe("https://auth.example.com");
    expect(asked.some((url) => url.startsWith("http://localhost:"))).toBe(false);
  });

  it("returns null when the guard throws", async () => {
    const { impl, asked } = stubFetch({
      "https://mcp.example.com/.well-known/oauth-protected-resource": { authorization_servers: ["https://auth.example.com"] },
      "https://auth.example.com/.well-known/oauth-authorization-server": AS,
    });
    const meta = await discoverMcpAuth("https://mcp.example.com/mcp", null, {
      fetch: impl,
      checkAddress: () => { throw new Error("resolver unavailable"); },
    });
    expect(meta).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe("isAllowedAuthUrl", () => {
  it("allows https anywhere and http only on loopback", () => {
    expect(isAllowedAuthUrl("https://auth.example.com/x")).toBe(true);
    expect(isAllowedAuthUrl("http://127.0.0.1:5000/x")).toBe(true);
    expect(isAllowedAuthUrl("http://localhost:5000/x")).toBe(true);
    expect(isAllowedAuthUrl("http://auth.example.com/x")).toBe(false);
    expect(isAllowedAuthUrl("https://user:pw@auth.example.com/x")).toBe(false);
    expect(isAllowedAuthUrl("javascript:alert(1)")).toBe(false);
  });
});
