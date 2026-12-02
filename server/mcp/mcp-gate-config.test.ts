import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";

import {
  customServerGate, gateQueryTools, gateServer, hasOwnResultBudget, limitUngatedOutput, mcpStdioServer, resultBudget, serverResultBudget,
  tailnetProxyFor, UNGATED_MCP_OUTPUT_TOKENS,
} from "./mcp-gate-config.ts";

const server = { command: "example-mcp", args: ["--stdio"], env: { TOKEN: "disposable-test-token" } };
const input = { name: "notes", server, threadId: "disposable-thread", budget: 0 };
const remote = { type: "http" as const, url: "https://mcp.example.test/mcp", headers: { Authorization: "Bearer disposable-remote-token" } };

describe("MCP scope configuration", () => {
  it("preserves the legacy budget-zero escape hatch only when selection is absent", () => {
    expect(gateServer(input)).toBeNull();
    const gated = gateServer({ ...input, toolScope: { allow: [] } });
    expect(gated).not.toBeNull();
    expect(JSON.parse(gated!.env.SAGAX_GATE_TOOL_SCOPE)).toEqual({ allow: [] });
    expect(gated!.env.SAGAX_GATE_BUDGET).toBe("0");
    expect(JSON.parse(gated!.env.SAGAX_GATE_UPSTREAM)).toEqual(server);
    expect(gated!.args.join(" ")).not.toContain("disposable-test-token");
  });

  it("rejects malformed scopes and unmountable scoped servers instead of returning a bypass", () => {
    expect(() => gateServer({ ...input, toolScope: { allow: null } as never })).toThrow(/tool selection/i);
    expect(() => gateServer({ ...input, server: {}, toolScope: { allow: [] } })).toThrow(/MCP server/i);
  });

  it("starts every gate on the server's compile cache, outside its private record (#3561)", () => {
    const cache = join(DATA_DIR, "cache", "node-compile");
    expect(gateServer({ ...input, toolScope: { allow: [] } })!.env.NODE_COMPILE_CACHE).toBe(cache);
    const record = `SAGAX_GATE_CONFIG_${"b".repeat(64)}`;
    const shared = gateServer({ ...input, toolScope: { allow: [] }, configEnvName: record })!;
    expect(shared.env.NODE_COMPILE_CACHE).toBe(cache);
    expect(JSON.parse(shared.env[record]!).NODE_COMPILE_CACHE).toBeUndefined();
  });

  it("mounts a withhold list for agents-preferred names without adding __ (#2189)", () => {
    const gated = gateServer({ ...input, withhold: ["send_prompt", "api_search", "send_prompt", "cw__x"] });
    expect(gated).not.toBeNull();
    expect(JSON.parse(gated!.env.SAGAX_GATE_WITHHOLD)).toEqual(["api_search", "send_prompt"]);
    expect(gateServer({ ...input, name: "agents", withhold: ["send_prompt"] })).toBeNull();
  });
});

describe("tool directory configuration", () => {
  it("keeps an unscoped searched command server in one private gate record", () => {
    const record = `SAGAX_GATE_CONFIG_${"a".repeat(64)}`;
    const searched = gateServer({ ...input, search: { pinned: ["identity_switch"] }, configEnvName: record })!;
    expect(searched.args.slice(1)).toEqual(["--config-env", record]);
    expect(Object.keys(searched.env).sort()).toEqual(["NODE_COMPILE_CACHE", record]);
    const settings = JSON.parse(searched.env[record]!);
    expect(JSON.parse(settings.SAGAX_GATE_SEARCH).pinned).toEqual(["identity_switch"]);
    expect(JSON.parse(settings.SAGAX_GATE_UPSTREAM)).toEqual(server);
    expect(searched.args.join(" ")).not.toContain("disposable-test-token");
  });

  it("#4527 lot D: a kept listing keeps the proxy's directory over a big URL catalog, and the offered note rides the gate", () => {
    const kept = gateServer({ ...input, server: remote, name: "whop", search: { leftOut: ["old_report"] }, directory: true, offered: "/data/offered/whop.json" })!;
    expect(JSON.parse(kept.env.SAGAX_GATE_SEARCH!)).toEqual({ pinned: [], leftOut: ["old_report"] });
    expect(kept.env.SAGAX_GATE_OFFERED).toBe("/data/offered/whop.json");
    expect(kept.env.SAGAX_GATE_DIRECTORY).toBe("1");
    expect(JSON.parse(kept.env.SAGAX_GATE_UPSTREAM!).env.SAGAX_REMOTE_MCP_DIRECTORY).toBeDefined();
    // a compact search replaces the proxy's directory, as before
    const compact = gateServer({ ...input, server: remote, name: "whop", search: { pinned: ["read"] }, directory: true })!;
    expect(compact.env.SAGAX_GATE_DIRECTORY).toBeUndefined();
    expect(JSON.parse(compact.env.SAGAX_GATE_UPSTREAM!).env.SAGAX_REMOTE_MCP_DIRECTORY).toBeUndefined();
    // an offered note alone never mounts a gate
    expect(gateServer({ ...input, budget: 0, offered: "/data/offered/notes.json" })).toBeNull();
  });

  it("asks the remote proxy for a directory only when the caller does", () => {
    expect(mcpStdioServer(remote)!.env).not.toHaveProperty("SAGAX_REMOTE_MCP_DIRECTORY");
    const scope = { allow: ["mcp:whop:*"], deny: ["mcp:whop:payments_create"] };
    const searched = mcpStdioServer(remote, { directory: { name: "whop", toolScope: scope } })!;
    expect(searched.args).toHaveLength(1);
    expect(searched.args![0]).toContain("mcp-remote-proxy");
    expect(JSON.parse(searched.env!.SAGAX_REMOTE_MCP_DIRECTORY)).toEqual({ name: "whop", toolScope: scope });
    expect(JSON.parse(mcpStdioServer(remote, { directory: { name: "whop" } })!.env!.SAGAX_REMOTE_MCP_DIRECTORY)).toEqual({ name: "whop" });
    // a command server is mounted as it is
    expect(mcpStdioServer(server, { directory: { name: "notes" } })).toBe(server);
  });

  it("keeps a shared environment's settings in one private record", () => {
    const record = `SAGAX_REMOTE_MCP_CONFIG_${"0".repeat(64)}`;
    const proxy = mcpStdioServer(remote, { nodeEnv: { ELECTRON_RUN_AS_NODE: "1" }, directory: { name: "whop" }, configEnvName: record })!;
    expect(proxy.args!.slice(1)).toEqual(["--config-env", record]);
    expect(Object.keys(proxy.env!).sort()).toEqual(["ELECTRON_RUN_AS_NODE", record]);
    const settings = JSON.parse(proxy.env![record]);
    expect(JSON.parse(settings.SAGAX_REMOTE_MCP_SERVER)).toEqual(remote);
    expect(JSON.parse(settings.SAGAX_REMOTE_MCP_DIRECTORY)).toEqual({ name: "whop" });
    expect(proxy.args!.join(" ")).not.toContain("disposable-remote-token");
  });

  it("hands the proxy the network settings its engine might strip, and makes fetch use them", () => {
    const sourceEnv = { HTTPS_PROXY: "http://proxy.example.test:3128", no_proxy: "localhost", NODE_EXTRA_CA_CERTS: "/etc/corp-ca.pem",
      SSL_CERT_FILE: "/etc/ssl/cert.pem", PATH: "/usr/bin", UNRELATED_SECRET: "not-for-the-proxy" };
    const proxy = mcpStdioServer(remote, { sourceEnv })!;
    expect(proxy.env).toMatchObject({ HTTPS_PROXY: "http://proxy.example.test:3128", NODE_EXTRA_CA_CERTS: "/etc/corp-ca.pem", SSL_CERT_FILE: "/etc/ssl/cert.pem", NODE_USE_ENV_PROXY: "1" });
    // this computer never goes through the proxy, under either spelling, the person's own list kept
    expect(proxy.env!.NO_PROXY).toBe("localhost,127.0.0.1,::1,[::1]");
    expect(proxy.env!.no_proxy).toBe("localhost,127.0.0.1,::1,[::1]");
    const merged = mcpStdioServer(remote, { sourceEnv: { HTTP_PROXY: "http://proxy.example.test:3128", NO_PROXY: "corp.internal, .example.org", no_proxy: "build.local" } })!;
    expect(merged.env!.NO_PROXY).toBe("build.local,corp.internal,.example.org,localhost,127.0.0.1,::1,[::1]");
    expect(merged.env!.no_proxy).toBe(merged.env!.NO_PROXY);
    expect(proxy.env).not.toHaveProperty("UNRELATED_SECRET");
    expect(proxy.env).not.toHaveProperty("PATH");
    // certificates alone need no proxy switch
    expect(mcpStdioServer(remote, { sourceEnv: { NODE_EXTRA_CA_CERTS: "/etc/corp-ca.pem" } })!.env).toEqual({ NODE_EXTRA_CA_CERTS: "/etc/corp-ca.pem", SAGAX_REMOTE_MCP_SERVER: JSON.stringify(remote) });
    // beside a private record they stay plain names, which a shared environment can pass on
    const record = `SAGAX_REMOTE_MCP_CONFIG_${"0".repeat(64)}`;
    expect(Object.keys(mcpStdioServer(remote, { sourceEnv, configEnvName: record })!.env!).sort()).toEqual(
      ["HTTPS_PROXY", "NODE_EXTRA_CA_CERTS", "NODE_USE_ENV_PROXY", "NO_PROXY", "SSL_CERT_FILE", "no_proxy", record].sort());
    // and a gated proxy carries them in its upstream descriptor
    const gated = gateServer({ name: "whop", server: remote, threadId: "disposable-thread", budget: 0, toolScope: { allow: [] }, sourceEnv })!;
    expect(JSON.parse(gated.env.SAGAX_GATE_UPSTREAM).env).toMatchObject({ HTTPS_PROXY: "http://proxy.example.test:3128", NODE_USE_ENV_PROXY: "1" });
  });

  // #5795 (D-20261130-005): a personal MCP server on the person's own
  // Tailscale tailnet, reached through the node that runs for them alone.
  it("dials a tailnet server through that person's node, and nothing else through it", () => {
    const node = "http://127.0.0.1:1054";
    const onTailnet = { type: "http" as const, url: "http://study-nas.tail12345.ts.net:8301/mcp", headers: {}, tailnetProxy: node };
    const viaProxy = mcpStdioServer(onTailnet, { sourceEnv: {} })!;
    // Only the node's proxy: this child dials nothing but that server, so a
    // corporate proxy or the plain internet never answers for it.
    expect(viaProxy.env).toMatchObject({ HTTP_PROXY: node, HTTPS_PROXY: node, http_proxy: node, https_proxy: node });
    // plain http through a proxy is the proxy's own job (mcp-http.ts), not
    // Node 24's env-proxy mode, which hangs there
    expect(viaProxy.env!.NODE_USE_ENV_PROXY).toBe("0");
    expect(viaProxy.env!.NO_PROXY).toBe("localhost,127.0.0.1,::1,[::1]");
    // the address the bridge dials is unchanged, and the node's address is
    // not part of what it sends
    expect(JSON.parse(viaProxy.env!.SAGAX_REMOTE_MCP_SERVER)).toEqual({ type: "http", url: onTailnet.url, headers: {} });

    // https on the tailnet goes through CONNECT, like any https server
    const secure = mcpStdioServer({ ...onTailnet, url: "https://study-nas.tail12345.ts.net/mcp" }, { sourceEnv: {} })!.env!;
    expect(secure.HTTPS_PROXY).toBe(node);
    expect(secure.NODE_USE_ENV_PROXY).toBe("1");

    // Their node is never used for an address that is not on a tailnet, and
    // never for a mount that carries none.
    for (const url of ["https://mcp.example.test/mcp", "http://10.0.0.5:8080/mcp", "http://127.0.0.1:3000/mcp"]) {
      const plain = mcpStdioServer({ ...onTailnet, url }, { sourceEnv: {} })!;
      expect(plain.env).not.toHaveProperty("HTTP_PROXY");
      expect(plain.env).not.toHaveProperty("HTTPS_PROXY");
      expect(plain.env).not.toHaveProperty("NODE_USE_ENV_PROXY");
    }
    const noNode = mcpStdioServer({ ...onTailnet, tailnetProxy: undefined }, { sourceEnv: {} })!;
    expect(noNode.env).not.toHaveProperty("HTTP_PROXY");
    expect(tailnetProxyFor(onTailnet, onTailnet.url)).toBe(node);
    expect(tailnetProxyFor(onTailnet, "https://mcp.example.test/mcp")).toBeUndefined();
    expect(tailnetProxyFor({ ...onTailnet, tailnetProxy: "not a url" }, onTailnet.url)).toBeUndefined();

    // An engine that dials URLs itself must not get this server: the node's
    // address lives in the proxy's environment, so the mount is wrapped.
    expect(gateServer({ name: "plex", server: remote, threadId: "disposable-thread", budget: 0 })).toBeNull();
    const wrapped = gateServer({ name: "plex", server: onTailnet, threadId: "disposable-thread", budget: 0 })!;
    expect(JSON.parse(wrapped.env.SAGAX_GATE_UPSTREAM).env).toMatchObject({ HTTP_PROXY: node, SAGAX_REMOTE_MCP_SERVER: JSON.stringify({ type: "http", url: onTailnet.url, headers: {} }) });
  });

  // Node 24's fetch hangs on a plain http:// request through an env proxy;
  // https:// goes through CONNECT and works (mcpStdioServer's networkEnv).
  it("switches the proxy on for an https server only; an http server is reached directly", () => {
    const http = { ...remote, url: "http://mcp.example.test/mcp" };
    for (const sourceEnv of [{ HTTP_PROXY: "http://proxy.example.test:3128" }, { HTTPS_PROXY: "http://proxy.example.test:3128", no_proxy: "corp.internal" }]) {
      const secure = mcpStdioServer(remote, { sourceEnv })!.env!;
      expect(secure.NODE_USE_ENV_PROXY).toBe("1");
      // Node matches an IPv6 host bracketed: only "[::1]" exempts https://[::1]
      expect(secure.NO_PROXY!.split(",")).toEqual(expect.arrayContaining(["localhost", "127.0.0.1", "::1", "[::1]"]));
      expect(secure.no_proxy).toBe(secure.NO_PROXY);
      const plain = mcpStdioServer(http, { sourceEnv })!.env!;
      // explicitly off, so an inherited switch cannot turn it back on
      expect(plain.NODE_USE_ENV_PROXY).toBe("0");
      // the person's own list passes on as it was, nothing added
      expect(plain.NO_PROXY).toBeUndefined();
      expect(plain.no_proxy).toBe(sourceEnv.no_proxy);
      for (const descriptor of [
        gateServer({ name: "whop", server: http, threadId: "disposable-thread", budget: 0, toolScope: { allow: [] }, sourceEnv })!,
        gateServer({ name: "whop", server: http, threadId: "disposable-thread", budget: 0, toolScope: { allow: [] }, directory: true, sourceEnv })!,
      ]) expect(JSON.parse(descriptor.env.SAGAX_GATE_UPSTREAM).env.NODE_USE_ENV_PROXY).toBe("0");
      expect(JSON.parse(gateServer({ name: "whop", server: remote, threadId: "disposable-thread", budget: 0, toolScope: { allow: [] }, sourceEnv })!.env.SAGAX_GATE_UPSTREAM).env.NODE_USE_ENV_PROXY).toBe("1");
    }
    // the switch alone, inherited from this process, is turned off too
    expect(mcpStdioServer(http, { sourceEnv: { NODE_USE_ENV_PROXY: "1" } })!.env!.NODE_USE_ENV_PROXY).toBe("0");
    // with neither a proxy nor the switch, nothing is said about it
    expect(mcpStdioServer(http, { sourceEnv: {} })!.env).not.toHaveProperty("NODE_USE_ENV_PROXY");
    // an SSE server follows its own URL's scheme too
    expect(mcpStdioServer({ ...remote, type: "sse", url: "http://mcp.example.test/sse" }, { sourceEnv: { HTTPS_PROXY: "http://p:1" } })!.env!.NODE_USE_ENV_PROXY).toBe("0");
    expect(mcpStdioServer({ ...remote, type: "sse", url: "https://mcp.example.test/sse" }, { sourceEnv: { HTTPS_PROXY: "http://p:1" } })!.env!.NODE_USE_ENV_PROXY).toBe("1");
  });

  it("refuses settings the proxy could not read", () => {
    expect(() => mcpStdioServer(remote, { configEnvName: "SAGAX_REMOTE_MCP_SERVER" })).toThrow(/private MCP proxy/);
    expect(() => mcpStdioServer(remote, { directory: { name: "Not A Name" } })).toThrow(/tool search/);
    expect(() => mcpStdioServer(remote, { directory: { name: "whop", toolScope: { allow: null } as never } })).toThrow(/tool search/);
  });

  it("puts a scoped directory inside the gate, which looks through call_tool", () => {
    const scope = { allow: ["mcp:whop:payments_list"] };
    const gated = gateServer({ name: "whop", server: remote, threadId: "disposable-thread", budget: 0, toolScope: scope, directory: true })!;
    expect(gated.args[0]).toContain("mcp-gate");
    expect(gated.env.SAGAX_GATE_DIRECTORY).toBe("1");
    const upstream = JSON.parse(gated.env.SAGAX_GATE_UPSTREAM);
    expect(upstream.args[0]).toContain("mcp-remote-proxy");
    expect(JSON.parse(upstream.env.SAGAX_REMOTE_MCP_DIRECTORY)).toEqual({ name: "whop", toolScope: scope });
    // engines that search tools themselves keep the plain proxy
    const plain = gateServer({ name: "whop", server: remote, threadId: "disposable-thread", budget: 0, toolScope: scope })!;
    expect(plain.env).not.toHaveProperty("SAGAX_GATE_DIRECTORY");
    expect(JSON.parse(plain.env.SAGAX_GATE_UPSTREAM).env).not.toHaveProperty("SAGAX_REMOTE_MCP_DIRECTORY");
    // a command server has no directory to look through
    expect(gateServer({ ...input, toolScope: { allow: [] }, directory: true })!.env).not.toHaveProperty("SAGAX_GATE_DIRECTORY");
    // an unselected URL server is not gated at all; its caller mounts the proxy
    expect(gateServer({ name: "whop", server: remote, threadId: "disposable-thread", budget: 8_000, directory: true })).toBeNull();
  });
});

describe("per-server result budget", () => {
  const env = { SAGAX_MCP_RESULT_BUDGET: "12000" } as NodeJS.ProcessEnv;

  it("orders server, then env, then default", () => {
    expect(serverResultBudget("fx", { fx: 40_000 }, env)).toBe(40_000);
    expect(serverResultBudget("fx", { other: 1 }, env)).toBe(12_000);
    expect(serverResultBudget("fx", undefined, env)).toBe(12_000);
    expect(serverResultBudget("fx", undefined, {} as NodeJS.ProcessEnv)).toBe(8_000);
    expect(resultBudget({} as NodeJS.ProcessEnv)).toBe(8_000);
  });

  it("honours 0 as never trim, even over the env", () => {
    expect(serverResultBudget("fx", { fx: 0 }, env)).toBe(0);
    expect(gateServer({ ...input, budget: 0 })).toBeNull();
  });

  it("gates a URL server unselected only for a positive limit of its own", () => {
    expect(hasOwnResultBudget("fx", { fx: 5 })).toBe(true);
    expect(hasOwnResultBudget("fx", { fx: 0 })).toBe(false);
    expect(hasOwnResultBudget("fx", {})).toBe(false);
    expect(customServerGate("fx", true, { fx: 40_000 }, env)).toEqual({ budget: 40_000, gateRemote: true });
    expect(customServerGate("fx", true, undefined, env)).toEqual({ budget: 12_000, gateRemote: false });
    expect(customServerGate("fx", false, { fx: 40_000 }, env)).toEqual({ budget: 0, gateRemote: false });
    // without a limit of its own a URL server keeps its native transport
    expect(gateServer({ ...input, server: remote, budget: 12_000 })).toBeNull();
    const gated = gateServer({ ...input, server: remote, ...customServerGate("fx", true, { fx: 40_000 }, env) });
    expect(gated?.env.SAGAX_GATE_BUDGET).toBe("40000");
  });
});

describe("the gate's own query tool", () => {
  const server = { command: "npx", args: ["shop"] };
  const configEnvName = `SAGAX_GATE_CONFIG_${"a".repeat(64)}`;

  it("is named for each mount that is a trimming gate, whatever carries its configuration", () => {
    const trimming = gateServer({ name: "shop", server, threadId: "t", budget: 8_000 })!;
    const scopedOnly = gateServer({ name: "notes", server, threadId: "t", budget: 0, toolScope: { allow: ["mcp:notes:*"] } })!;
    const private_ = gateServer({ name: "files", server, threadId: "t", budget: 0, toolScope: { allow: ["mcp:files:*"] }, configEnvName })!;
    const privateTrimming = { ...private_, env: { [configEnvName]: JSON.stringify({ ...JSON.parse(private_.env[configEnvName]!), SAGAX_GATE_BUDGET: "500" }) } };
    expect(gateQueryTools({ shop: trimming, notes: scopedOnly, files: private_, docs: server, ogb: { command: "node", args: ["perm-proxy.js"] },
      lookalike: { ...server, env: { SAGAX_GATE_BUDGET: "8000" } } }))
      .toEqual(["mcp__shop__query_result"]);
    expect(gateQueryTools({ files: privateTrimming, broken: { args: trimming.args, env: {} } })).toEqual(["mcp__files__query_result"]);
  });
});

// upstream #5817
describe("untrimmed bot servers", () => {
  const gated = { command: "node", args: ["gate"], env: { SAGAX_GATE_BUDGET: "8000" } };
  const limit = (env: NodeJS.ProcessEnv, mounted: Record<string, unknown>, perServer?: Record<string, number>) => {
    limitUngatedOutput(env, mounted, Object.keys(mounted), perServer);
    return env.MAX_MCP_OUTPUT_TOKENS;
  };

  it("has the CLI save big results to a file only when a bot server reaches it untrimmed", () => {
    expect(limit({}, { docs: remote })).toBe(String(UNGATED_MCP_OUTPUT_TOKENS));
    expect(limit({}, { docs: gated })).toBeUndefined();
    expect(limit({}, {})).toBeUndefined();
    expect(limit({}, { docs: remote }, { docs: 0 })).toBeUndefined();
    expect(limit({ SAGAX_MCP_RESULT_BUDGET: "0" }, { docs: remote })).toBeUndefined();
    expect(limit({ MAX_MCP_OUTPUT_TOKENS: "40000" }, { docs: remote })).toBe("40000");
  });

  it("keeps a limit the turn's folder settings set", () => {
    const env: NodeJS.ProcessEnv = {};
    limitUngatedOutput(env, { docs: remote }, ["docs"], undefined, "40000");
    expect(env.MAX_MCP_OUTPUT_TOKENS).toBeUndefined();
  });

  it("leaves the process-wide limit unset when another untrimmed server asks for whole payloads", () => {
    expect(limit({}, { whole: remote, docs: remote }, { whole: 0 })).toBeUndefined();
    expect(limit({}, { docs: remote, whole: remote }, { whole: 0 })).toBeUndefined();
    expect(limit({}, { whole: gated, docs: remote }, { whole: 0 })).toBe(String(UNGATED_MCP_OUTPUT_TOKENS));
  });

  it("leaves it unset when a gate passes whole payloads through (a budget of 0)", () => {
    const whole = { ...gated, env: { SAGAX_GATE_BUDGET: "0" } };
    expect(limit({}, { whole, docs: remote })).toBeUndefined();
    expect(limit({}, { docs: remote, whole })).toBeUndefined();
  });
});
