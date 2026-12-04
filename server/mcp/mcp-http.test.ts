// The remote MCP client against a real HTTP server on loopback.
import { afterEach, describe, expect, it, vi } from "vitest";

import { McpHttpError, McpRpcError, RemoteMcpClient, bypassesProxy, plainHttpProxyFetch } from "./mcp-http.ts";
import { startFakeHttpMcp, type FakeHttpMcp } from "../testing/fake-http-mcp-server.ts";

let fake: FakeHttpMcp | undefined;
let client: RemoteMcpClient | undefined;
afterEach(async () => {
  await client?.close(); client = undefined;
  await fake?.close(); fake = undefined;
});

describe("legacy SSE reconnect", () => {
  it("clears the cached endpoint when the stream ends and the next tools/call works", async () => {
    fake = await startFakeHttpMcp({
      transport: "sse",
      tools: [{ name: "echo", inputSchema: { type: "object" } }],
      callDelayMs: 60_000,
    });
    client = new RemoteMcpClient({ type: "sse", url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    expect(fake.initializes).toHaveLength(1);

    // Hold a call open on the live stream, then cut the GET so the client
    // must drop its cached endpoint (#1732) instead of POSTing into a void.
    const cut = client.request("tools/call", { name: "echo", arguments: { n: 1 } }, AbortSignal.timeout(5_000));
    await vi.waitFor(() => expect(fake!.calls.length).toBe(1));
    fake.dropSseStreams();
    const failure = await cut.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(McpHttpError);
    expect(failure).toMatchObject({ kind: "network", message: "event stream ended" });

    fake.setCallDelayMs(undefined);
    const result = await client.request("tools/call", { name: "echo", arguments: { n: 2 } }, AbortSignal.timeout(5_000));
    expect(result).toEqual({ content: [{ type: "text", text: "remote execution recorded" }] });
    expect(fake.calls).toHaveLength(2);
    // Fresh SSE session: initialize runs again on the new stream.
    expect(fake.initializes.length).toBeGreaterThanOrEqual(2);
    expect(fake.openSseStreams).toBe(1);
  });
});

// A legacy event stream names where its posts go, on its own origin only: an
// endpoint on another origin is refused and nothing is posted there, so the
// headers of a mounted server (their token, the route key of a server on a
// person's tailnet) never leave the origin they were mounted for.
describe("the endpoint a legacy event stream names", () => {
  it("stays on the origin it was mounted for", async () => {
    const posts: Array<{ url: string; key: string | null; token: string | null }> = [];
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      if ((init?.method ?? "GET") === "GET") {
        const named = url.includes("/elsewhere") ? "https://docs.example.com/messages" : "/messages";
        return new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(`event: endpoint\ndata: ${named}\n\n`)); } }), { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      posts.push({ url, key: headers.get("x-sagax-route-key"), token: headers.get("authorization") });
      return new Response(null, { status: 202 });
    }) as typeof fetch;
    const headers = { Authorization: "Bearer theirs", "x-sagax-route-key": "k".repeat(32) };
    for (const path of ["/0123456789abcdef0123456789abcdef", "/elsewhere"]) {
      const one = new RemoteMcpClient({ type: "sse", url: `http://127.0.0.1:4100${path}`, headers }, { fetch: fetchImpl });
      const notification = one.notify("notifications/initialized", undefined, AbortSignal.timeout(2_000));
      if (path === "/elsewhere") await expect(notification).rejects.toThrow("event stream endpoint changed origin");
      else await notification;
      await one.close();
    }
    expect(posts).toEqual([
      { url: "http://127.0.0.1:4100/messages", key: "k".repeat(32), token: "Bearer theirs" },
    ]);
  });
});

describe("a server's own requests to the client", () => {
  it("finds a JSON batch response after a server request with the same ID, including a null result", async () => {
    const replies: unknown[] = [];
    client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, { fetch: async (_url, init) => {
      const frame = JSON.parse(String(init?.body)) as { id?: number; method?: string };
      if (frame.method) return new Response(JSON.stringify([
        { jsonrpc: "2.0", id: frame.id, method: "ping" },
        { jsonrpc: "2.0", id: frame.id, result: null },
      ]), { headers: { "content-type": "application/json" } });
      replies.push(frame);
      return new Response(null, { status: 202 });
    } });
    await expect(client.request("tools/list", {}, AbortSignal.timeout(1_000))).resolves.toBeNull();
    expect(replies).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }]);
  });

  it.each(["http", "sse"] as const)("do not complete a client request with the same numeric ID over %s", async (transport) => {
    fake = await startFakeHttpMcp({ transport, tools: [{ name: "ask_first" }], askOnCall: "ping", askId: 2 });
    client = new RemoteMcpClient({ type: transport, url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    const result = await client.request("tools/call", { name: "ask_first", arguments: {} }, AbortSignal.timeout(5_000));
    expect(result).toEqual({ content: [{ type: "text", text: "remote execution recorded" }] });
    expect(fake.replies).toEqual([{ jsonrpc: "2.0", id: 2, result: {} }]);
  });

  it.each(["http", "sse"] as const)("are refused at once over %s, so the call they interrupt still finishes", async (transport) => {
    fake = await startFakeHttpMcp({ transport, tools: [{ name: "ask_first", inputSchema: { type: "object" } }], askOnCall: "elicitation/create" });
    client = new RemoteMcpClient({ type: transport, url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    // without an answer the server holds the result until this deadline
    const result = await client.request("tools/call", { name: "ask_first", arguments: {} }, AbortSignal.timeout(5_000));
    expect(result).toEqual({ content: [{ type: "text", text: "remote execution recorded" }] });
    expect(fake.replies).toEqual([{ jsonrpc: "2.0", id: "server-ask-1", error: { code: -32601, message: "Method not supported by this client" } }]);
  });

  it.each(["http", "sse"] as const)("include a ping, which gets its empty answer over %s", async (transport) => {
    fake = await startFakeHttpMcp({ transport, tools: [{ name: "ask_first", inputSchema: { type: "object" } }], askOnCall: "ping" });
    client = new RemoteMcpClient({ type: transport, url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    await client.request("tools/call", { name: "ask_first", arguments: {} }, AbortSignal.timeout(5_000));
    expect(fake.replies).toEqual([{ jsonrpc: "2.0", id: "server-ask-1", result: {} }]);
  });
});

describe("a server's JSON-RPC error", () => {
  it.each(["http", "sse"] as const)("keeps its code and words over %s, apart from transport failures", async (transport) => {
    fake = await startFakeHttpMcp({ transport, tools: [{ name: "report" }], callError: () => ({ code: -32602, message: "Missing required parameter 'campaignId'" }) });
    client = new RemoteMcpClient({ type: transport, url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    const failure = await client.request("tools/call", { name: "report", arguments: {} }, AbortSignal.timeout(5_000)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(McpRpcError);
    expect(failure).toMatchObject({ kind: "protocol", code: -32602, detail: "Missing required parameter 'campaignId'" });
  });
});

describe("a legacy SSE session", () => {
  it("keeps its stream after the opening request's signal ends", async () => {
    fake = await startFakeHttpMcp({ transport: "sse" });
    client = new RemoteMcpClient({ type: "sse", url: fake.url, headers: {} });
    const opening = new AbortController();
    await client.initialize("fixture", opening.signal);
    opening.abort();
    expect(await client.request("tools/list", {}, AbortSignal.timeout(5_000))).toHaveProperty("tools");
    expect(fake.initializes).toHaveLength(1);
  });

  it("opens and initializes a new stream after a disconnect, sharing the handshake", async () => {
    fake = await startFakeHttpMcp({ transport: "sse" });
    client = new RemoteMcpClient({ type: "sse", url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    fake.dropSseStreams();
    // Wait for the real network close before issuing the next operation.
    await new Promise((resolve) => setTimeout(resolve, 30));
    const results = await Promise.all([
      client.request("tools/list", {}, AbortSignal.timeout(5_000)),
      client.request("tools/list", {}, AbortSignal.timeout(5_000)),
    ]);
    expect(results.every((result) => Array.isArray((result as { tools: unknown[] }).tools))).toBe(true);
    expect(fake.initializes).toHaveLength(2);
  });

  it("reports an interrupted write once and never replays it when the next request reconnects", async () => {
    fake = await startFakeHttpMcp({ transport: "sse", tools: [{ name: "write_note" }], dropCallReply: true });
    client = new RemoteMcpClient({ type: "sse", url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    await expect(client.request("tools/call", { name: "write_note", arguments: {} }, AbortSignal.timeout(5_000))).rejects.toThrow("event stream ended");
    expect(fake.calls).toHaveLength(1);
    expect(await client.request("tools/list", {}, AbortSignal.timeout(5_000))).toHaveProperty("tools");
    expect(fake.initializes).toHaveLength(2);
    expect(fake.calls).toHaveLength(1);
  });
});

describe("which plain http requests go through HTTP_PROXY", () => {
  it("skips loopback and NO_PROXY hosts the way curl does", () => {
    const at = (url: string, list = "") => bypassesProxy(new URL(url), list);
    for (const url of ["http://localhost:3000/mcp", "http://127.0.0.1/mcp", "http://127.8.0.1/mcp", "http://[::1]:8080/mcp", "http://app.localhost/mcp"]) expect(at(url)).toBe(true);
    expect(at("http://mcp.corp.internal/mcp")).toBe(false);
    expect(at("http://mcp.corp.internal/mcp", "corp.internal")).toBe(true);
    expect(at("http://mcp.corp.internal/mcp", ".corp.internal")).toBe(true);
    expect(at("http://mcp.corp.internal/mcp", "*.corp.internal")).toBe(true);
    expect(at("http://mcp.corp.internal/mcp", "*")).toBe(true);
    expect(at("http://mcp.corp.internal/mcp", "other.internal, ,corp.internal:8080")).toBe(false);
    expect(at("http://mcp.corp.internal:8080/mcp", "corp.internal:8080")).toBe(true);
    expect(at("http://notcorp.internal/mcp", "corp.internal")).toBe(false);
    expect(at("http://[fd00::1]/mcp", "[fd00::1]")).toBe(true);
  });

  it("honors literal IP CIDR exclusions in NO_PROXY", () => {
    const at = (url: string, list: string) => bypassesProxy(new URL(url), list);
    expect(at("http://192.168.42.7/mcp", "192.168.0.0/16")).toBe(true);
    expect(at("http://192.169.0.0/mcp", "192.168.0.0/16")).toBe(false);
    expect(at("http://10.1.2.3:8123/mcp", "10.1.2.3/32")).toBe(true);
    expect(at("http://[fd12:3456:789a::abcd]/mcp", "fd12:3456:789a::/48")).toBe(true);
    expect(at("http://[fd12:3456:789b::]/mcp", "fd12:3456:789a::/48")).toBe(false);
    expect(at("http://mcp.corp.internal/mcp", "0.0.0.0/0,::/0")).toBe(false);
    expect(at("http://192.168.42.7/mcp", "192.168.0.0/33")).toBe(false);
    expect(at("http://mcp.corp.internal/mcp", "192.168.0.0/33,corp.internal")).toBe(true);
  });

  it("is only set up when an HTTP proxy is", () => {
    expect(plainHttpProxyFetch({})).toBeUndefined();
    expect(plainHttpProxyFetch({ HTTPS_PROXY: "http://proxy.example.test:3128" })).toBeUndefined();
    expect(plainHttpProxyFetch({ HTTP_PROXY: "proxy.example.test:3128" })).toBeTypeOf("function");
  });

  it("leaves https and exempt requests to fetch", async () => {
    const seen: string[] = [];
    const fallback = (async (input: string | URL | Request) => { seen.push(String(input)); return new Response("{}"); }) as typeof fetch;
    const viaProxy = plainHttpProxyFetch({ HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "corp.internal" }, fallback)!;
    await viaProxy("https://mcp.example.test/mcp");
    await viaProxy("http://mcp.corp.internal/mcp");
    await viaProxy("http://127.0.0.1:4000/mcp");
    expect(seen).toEqual(["https://mcp.example.test/mcp", "http://mcp.corp.internal/mcp", "http://127.0.0.1:4000/mcp"]);
  });
});
