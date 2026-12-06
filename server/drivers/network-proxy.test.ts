// A personal MCP server on the person's own computer is mounted under a name
// only the turn's egress proxy answers. Every engine family whose URL servers
// ride a Sagax facade gives that facade the proxy, through one function, and
// gives it to nothing else: the engine itself and every other server keep the
// network they had. Every address and key here is an example.
import { describe, expect, it } from "vitest";

import type { SendTurnInput } from "../contracts.ts";
import { createAcpMcp } from "./acp/instance-mcp.ts";
import { facadeNetworkEnv } from "./network-proxy.ts";
import { buildMcpServers } from "./pi.ts";
import { turnStdioMcpServers } from "./turn-mcp.ts";

const PROXY = { url: "http://sagax:0123abcd@127.0.0.1:41000", noProxy: ["models.example.test"] };
const ON_COMPUTER = { type: "http" as const, url: "http://person-local.sagax.invalid.:3000/mcp", headers: { authorization: "Bearer their-own-token" } };
const PUBLIC = { type: "http" as const, url: "http://docs.example.com/mcp", headers: {} };

function turn(networkProxy?: typeof PROXY): SendTurnInput {
  return {
    threadId: "t1",
    botId: "b1",
    text: "go",
    integrations: { custom: { desk: ON_COMPUTER, docs: PUBLIC } },
    ...(networkProxy ? { networkProxy } : {}),
  } as unknown as SendTurnInput;
}

/** The proxy variables one facade's environment holds. */
function proxyOf(env: Record<string, string> | Array<{ name: string; value: string }> | undefined): string | undefined {
  const entries = Array.isArray(env) ? Object.fromEntries(env.map(({ name, value }) => [name, value])) : env ?? {};
  return entries.HTTP_PROXY ?? entries.http_proxy;
}

describe("facadeNetworkEnv", () => {
  it("gives the turn's proxy to the facade of a server on their own computer, and to nothing else", () => {
    expect(facadeNetworkEnv(turn(PROXY), ON_COMPUTER)).toMatchObject({ HTTP_PROXY: PROXY.url, HTTPS_PROXY: PROXY.url });
    expect(facadeNetworkEnv(turn(PROXY), ON_COMPUTER)?.NO_PROXY).toContain("models.example.test");
    expect(facadeNetworkEnv(turn(PROXY), PUBLIC)).toBeUndefined();
    expect(facadeNetworkEnv(turn(PROXY), { command: "npx", args: [] })).toBeUndefined();
    // a turn without the proxy (not on their computer, or an Auto turn) gives none
    expect(facadeNetworkEnv(turn(), ON_COMPUTER)).toBeUndefined();
  });
});

describe("each engine family that rides a facade reaches a server on their own computer", () => {
  it("Muse Code (turnStdioMcpServers)", () => {
    const servers = turnStdioMcpServers(turn(PROXY));
    expect(proxyOf(servers.find((server) => server.name === "desk")?.env)).toBe(PROXY.url);
    expect(proxyOf(servers.find((server) => server.name === "docs")?.env)).not.toBe(PROXY.url);
    expect(proxyOf(turnStdioMcpServers(turn()).find((server) => server.name === "desk")?.env)).not.toBe(PROXY.url);
  });

  it("Pi (buildMcpServers)", () => {
    const servers = buildMcpServers(turn(PROXY)) as Record<string, { env?: Record<string, string> }>;
    // Pi searches a URL server's catalog: the facade sits inside its gate
    const facade = (name: string) => {
      const env = servers[name]?.env ?? {};
      const upstream = env.SAGAX_GATE_UPSTREAM ? (JSON.parse(env.SAGAX_GATE_UPSTREAM) as { env: Record<string, string> }).env : env;
      return proxyOf(upstream);
    };
    expect(facade("desk")).toBe(PROXY.url);
    expect(facade("docs")).not.toBe(PROXY.url);
  });

  it("an ACP engine (acpMcpServers)", () => {
    const acp = createAcpMcp({
      support: { driverKind: "acp-example", displayName: "Example" } as never,
      DENY_TIMEOUT_NOTE: "",
      sessions: new Map(),
      emit: () => undefined,
      base: () => ({}),
    });
    const servers = acp.acpMcpServers(turn(PROXY));
    expect(proxyOf(servers.find((server) => server.name === "desk")?.env)).toBe(PROXY.url);
    expect(proxyOf(servers.find((server) => server.name === "docs")?.env)).not.toBe(PROXY.url);
  });
});
