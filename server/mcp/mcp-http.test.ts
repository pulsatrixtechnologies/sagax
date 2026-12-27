// The remote MCP client against a real HTTP server on loopback.
import { afterEach, describe, expect, it, vi } from "vitest";

import { McpHttpError, McpRpcError, RemoteMcpClient, bypassesProxy, plainHttpProxyFetch, remoteMcpSpec } from "./mcp-http.ts";
import { startFakeHttpMcp, type FakeHttpMcp } from "../testing/fake-http-mcp-server.ts";
import { rebindingNetwork, type Answer } from "../testing/rebinding-network.ts";

let fake: FakeHttpMcp | undefined;
let client: RemoteMcpClient | undefined;
afterEach(async () => {
  await client?.close(); client = undefined;
  await fake?.close(); fake = undefined;
});

// A person's own server, let through by the address check at a public address
// (the spec's `address`), whose name this host's DNS answers with a loopback
// address by the time of the connection: the client connects to the checked
// address only, its redirect inside the server's origin included, and never
// asks the name again. A spec that names any other address is refused whole.
it("connects a server held to its checked address there, never to a second answer of its name", async () => {
  const network = rebindingNetwork((url, body): Answer => {
    if (url.pathname === "/mcp") return { status: 307, headers: { location: "/mcp/" } };
    const frame = JSON.parse(body) as { id?: number };
    if (frame.id === undefined) return { status: 202 };
    const result = { protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "pinned", version: "1" } };
    return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: frame.id, result }) };
  }, "127.0.0.1");
  try {
    const fresh = await import("./mcp-http.ts");
    const spec = fresh.remoteMcpSpec({ type: "http", url: "https://rebind.example/mcp", headers: {}, address: "140.82.112.21" });
    expect(spec?.address).toBe("140.82.112.21");
    const pinned = new fresh.RemoteMcpClient(spec!);
    await pinned.initialize("Sagax", AbortSignal.timeout(5_000));
    await pinned.close();
    expect(network.dialled.length).toBeGreaterThanOrEqual(3);
    expect(new Set(network.dialled.map(({ address }) => address))).toEqual(new Set(["140.82.112.21"]));
    expect(network.dialled.map(({ url }) => url)).toContain("https://rebind.example/mcp/");
    expect(network.asked).toEqual([]);
  } finally {
    network.restore();
  }
  for (const address of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "rebind.example", 7]) {
    expect(remoteMcpSpec({ type: "http", url: "https://rebind.example/mcp", headers: {}, address }), String(address)).toBeUndefined();
  }
});

it("keeps a literal percent in proxy login fields", async () => {
  const { createServer } = await import("node:http");
  const received: boolean[] = [];
  const proxy = createServer((req, res) => {
    received.push(req.headers["proxy-authorization"] === `Basic ${Buffer.from("fern@leaf:dew%mist").toString("base64")}`);
    res.end();
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = proxy.address() as { port: number };
    for (const login of ["fern%40leaf:dew%mist", "fern%40leaf:dew%25mist"]) {
      const send = plainHttpProxyFetch({ HTTP_PROXY: `http://${login}@127.0.0.1:${port}` });
      await (await send!("http://fern.example.test/mcp")).text();
    }
    expect(received).toEqual([true, true]);
  } finally {
    proxy.closeAllConnections();
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  }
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

  // The same event in each of the six framings a server can send it in
  // (#6195), against the client alone: whatever the framing, the event is
  // read, the endpoint on another origin is refused, and nothing is posted.
  const FOREIGN = "https://docs.example.com/messages";
  const framingClient = (wire: Uint8Array, headers: Record<string, string> | null, posts: string[]) =>
    new RemoteMcpClient({ type: "sse", url: "http://127.0.0.1:4100/mcp", headers: {} }, {
      fetch: (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if ((init?.method ?? "GET") !== "GET") { posts.push(url); return new Response(null, { status: 202 }); }
        return new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(wire); controller.close(); } }), headers === null ? undefined : { status: 200, headers });
      }) as typeof fetch,
    });

  const framings: Array<[string, () => { wire: Uint8Array; headers: Record<string, string> }]> = [
    ["a byte order mark first", () => ({ wire: new TextEncoder().encode(`﻿event: endpoint\ndata: ${FOREIGN}\n\n`), headers: { "content-type": "text/event-stream" } })],
    ["another content type", () => ({ wire: new TextEncoder().encode(`event: endpoint\ndata: ${FOREIGN}\n\n`), headers: { "content-type": "text/plain" } })],
    ["no content type", () => ({ wire: new TextEncoder().encode(`event: endpoint\ndata: ${FOREIGN}\n\n`), headers: {} })],
    ["a carriage return alone as the line end", () => ({ wire: new TextEncoder().encode(`event: endpoint\rdata: ${FOREIGN}\r\r`), headers: { "content-type": "text/event-stream" } })],
    ["a data line over 64 KiB", () => ({ wire: new TextEncoder().encode(`event: endpoint\ndata: https://docs.example.com/${"x".repeat(70 * 1024)}\n\n`), headers: { "content-type": "text/event-stream" } })],
  ];
  for (const [name, framing] of framings) {
    it(`is refused for ${name}, against the client alone`, async () => {
      const posts: string[] = [];
      const { wire, headers } = framing();
      const one = framingClient(wire, headers, posts);
      try {
        await expect(one.notify("notifications/initialized", undefined, AbortSignal.timeout(5_000))).rejects.toThrow("event stream endpoint changed origin");
      } finally { await one.close(); }
      expect(posts).toEqual([]);
    });
  }

  it("is refused for a compressed stream, against the client alone", async () => {
    const { createServer } = await import("node:http");
    const { gzipSync } = await import("node:zlib");
    const wire = gzipSync(new TextEncoder().encode(`event: endpoint\ndata: ${FOREIGN}\n\n`));
    const asked: string[] = [];
    const server = createServer((_req, res) => {
      asked.push("stream");
      res.writeHead(200, { "content-type": "text/event-stream", "content-encoding": "gzip" }).end(wire);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const one = new RemoteMcpClient({ type: "sse", url: `http://127.0.0.1:${port}/mcp`, headers: {} });
    try {
      await expect(one.notify("notifications/initialized", undefined, AbortSignal.timeout(5_000))).rejects.toThrow("event stream endpoint changed origin");
    } finally {
      await one.close().catch(() => undefined);
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(asked).toEqual(["stream"]);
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

describe("what a refused HTTP request says", () => {
  const refusedWith = (body: string | ReadableStream<Uint8Array>, headers: Record<string, string>, type: "http" | "sse" = "http") =>
    new RemoteMcpClient({ type, url: "https://fixture.example/mcp", headers: {} }, { fetch: async () => new Response(body, { status: 400, headers }) })
      .request(type === "sse" ? "initialize" : "tools/list", {}, AbortSignal.timeout(5_000)).catch((error: unknown) => error);

  it("keeps a JSON-RPC error's words and the revisions the server says it supports", async () => {
    const failure = await refusedWith(JSON.stringify({
      jsonrpc: "2.0", id: 2, error: { code: -32022, message: "Unsupported protocol version", data: { supported: ["2025-11-25", "2026-07-28"] } },
    }), { "content-type": "application/json; charset=utf-8" });
    expect(failure).toBeInstanceOf(McpHttpError);
    expect(failure).toMatchObject({ kind: "status", status: 400, responseDetail: "Unsupported protocol version (supported: 2025-11-25, 2026-07-28)" });
  });

  it("keeps a problem document's description when a legacy event stream is refused", async () => {
    const failure = await refusedWith(JSON.stringify({ error: "invalid_request", error_description: "Session expired" }), { "content-type": "application/problem+json" }, "sse");
    expect(failure).toMatchObject({ kind: "status", status: 400, responseDetail: "Session expired" });
  });

  it("keeps the words as sent, so what is configured can be hidden before they are tidied", async () => {
    const full = `${"prefix ".repeat(48)}plum\n  two  spaces`;
    expect(await refusedWith(JSON.stringify({ message: full }), { "content-type": "application/json" })).toMatchObject({ status: 400, responseDetail: full });
  });

  it("reads nothing from a body that is not JSON, is too big, or does not arrive", async () => {
    const html = await refusedWith("<html>Bad Request</html>", { "content-type": "text/html" });
    expect(html).toMatchObject({ kind: "status", status: 400, responseDetail: undefined });
    const big = await refusedWith(JSON.stringify({ message: "x".repeat(6_000) }), { "content-type": "application/json" });
    expect(big).toMatchObject({ kind: "status", status: 400, responseDetail: undefined });
    const stalled = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode("{\"message\":\"partial")); } });
    const started = Date.now();
    const late = await refusedWith(stalled, { "content-type": "application/json", "www-authenticate": "Bearer realm=\"mcp\"" });
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(late).toMatchObject({ kind: "status", status: 400, wwwAuthenticate: "Bearer realm=\"mcp\"", responseDetail: undefined });
  });
});

describe("the protocol revision", () => {
  it("offers 2025-11-25, and puts the revision the server answered on later requests", async () => {
    fake = await startFakeHttpMcp({ tools: [{ name: "still_available" }] });
    client = new RemoteMcpClient({ type: "http", url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    await client.request("tools/list", {}, AbortSignal.timeout(5_000));
    expect(fake.initializes).toEqual([{ protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } }]);
    const carried = fake.seenHeaders.map((headers) => headers["mcp-protocol-version"]).filter((value): value is string => typeof value === "string");
    expect(carried, "the revision the server answered, on the initialized notice and on tools/list").toEqual(["2025-06-18", "2025-06-18"]);
  });

  it("asks a strict older server once more, with the previous revision, when it refuses this one", async () => {
    const offered: string[] = [];
    client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, { fetch: async (_url, init) => {
      const frame = JSON.parse(String(init?.body)) as { id?: number; method?: string; params?: { protocolVersion?: string } };
      if (frame.method === "initialize") offered.push(frame.params?.protocolVersion ?? "");
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: frame.id ?? null,
        error: { code: -32022, message: "Unsupported protocol version", data: { supported: ["2024-10-07"], requested: frame.params?.protocolVersion } },
      }), { status: 400, headers: { "content-type": "application/json" } });
    } });
    await expect(client.initialize("fixture", AbortSignal.timeout(5_000)), "a second refusal stops there").rejects.toMatchObject({ kind: "status", status: 400 });
    expect(offered).toEqual(["2025-11-25", "2025-06-18"]);
  });

  it("retries initialize once on the revision error code, in any language, and does not replay a later call", async () => {
    // The code in the bounded HTTP body is the signal. Words that do not name "protocol version" must still get one retry.
    for (const message of ["Unsupported MCP revision", "Révision MCP refusée"]) {
      const seen: string[] = [];
      client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, { fetch: async (_url, init) => {
        const frame = JSON.parse(String(init?.body)) as { id?: number; method?: string; params?: { protocolVersion?: string } };
        const headers = new Headers(init?.headers);
        const revision = frame.params?.protocolVersion ?? headers.get("mcp-protocol-version") ?? "-";
        seen.push(`${frame.method}:${revision}:${headers.get("mcp-session-id") ?? "-"}`);
        const laterList = frame.method === "tools/list" && seen.filter((line) => line.startsWith("tools/list:")).length > 1;
        if ((frame.method === "initialize" && frame.params?.protocolVersion === "2025-11-25") || laterList) {
          return new Response(JSON.stringify({
            jsonrpc: "2.0", id: frame.id,
            error: { code: -32022, message, data: { supported: ["2025-06-18"] } },
          }), { status: 400, headers: { "content-type": "application/json" } });
        }
        if (frame.id === undefined) return new Response(null, { status: 202 });
        const result = frame.method === "initialize"
          ? { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "lab", version: "1" } }
          : { tools: [{ name: "notes" }] };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: frame.id, result }), {
          headers: { "content-type": "application/json", ...(frame.method === "initialize" ? { "mcp-session-id": "sess-kept" } : {}) },
        });
      } });
      await client.initialize("fixture", AbortSignal.timeout(5_000));
      await expect(client.request("tools/list", {}, AbortSignal.timeout(5_000))).resolves.toEqual({ tools: [{ name: "notes" }] });
      const before = seen.length;
      const later = await client.request("tools/list", {}, AbortSignal.timeout(5_000)).catch((error: unknown) => error);
      expect(later, message).toMatchObject({ kind: "status", status: 400, responseCode: -32022 });
      expect(seen.slice(0, before), message).toEqual([
        "initialize:2025-11-25:-",
        "initialize:2025-06-18:-",
        "notifications/initialized:2025-06-18:sess-kept",
        "tools/list:2025-06-18:sess-kept",
      ]);
      expect(seen.slice(before).some((line) => line.startsWith("initialize:")), "a later refusal does not open the handshake again").toBe(false);
      await client.close();
      client = undefined;
    }
  });

  it("does not ask again when the refusal is not about the revision", async () => {
    let initializes = 0;
    client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, { fetch: async (_url, init) => {
      const frame = JSON.parse(String(init?.body)) as { id?: number; method?: string };
      if (frame.method === "initialize") initializes += 1;
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: frame.id ?? null, error: { code: -32600, message: "Invalid request" } }), { status: 400, headers: { "content-type": "application/json" } });
    } });
    await expect(client.initialize("fixture", AbortSignal.timeout(5_000))).rejects.toMatchObject({ kind: "status", status: 400 });
    expect(initializes, "only an explicit version refusal is retried").toBe(1);
  });

  it("reaches that server on the previous revision and keeps the session it accepted", async () => {
    const seen: string[] = [];
    client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, { fetch: async (_url, init) => {
      const frame = JSON.parse(String(init?.body)) as { id?: number; method?: string; params?: { protocolVersion?: string } };
      const headers = new Headers(init?.headers);
      const revision = frame.params?.protocolVersion ?? headers.get("mcp-protocol-version") ?? "-";
      seen.push(`${frame.method}:${revision}:${headers.get("mcp-session-id") ?? "-"}`);
      if (frame.method === "initialize" && frame.params?.protocolVersion === "2025-11-25") {
        return new Response(JSON.stringify({
          jsonrpc: "2.0", id: frame.id,
          error: { code: -32022, message: "Unsupported protocol version", data: { supported: ["2025-06-18"], requested: "2025-11-25" } },
        }), { status: 400, headers: { "content-type": "application/json" } });
      }
      if (frame.method === "tools/list" && seen.filter((line) => line.startsWith("tools/list:")).length > 1) {
        return new Response(JSON.stringify({
          jsonrpc: "2.0", id: frame.id,
          error: { code: -32022, message: "Unsupported protocol version", data: { supported: ["2025-06-18"] } },
        }), { status: 400, headers: { "content-type": "application/json" } });
      }
      if (frame.id === undefined) return new Response(null, { status: 202 });
      const result = frame.method === "initialize"
        ? { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "lab", version: "1" } }
        : { tools: [{ name: "notes" }] };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: frame.id, result }), {
        headers: { "content-type": "application/json", ...(frame.method === "initialize" ? { "mcp-session-id": "sess-kept" } : {}) },
      });
    } });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    await expect(client.request("tools/list", {}, AbortSignal.timeout(5_000))).resolves.toEqual({ tools: [{ name: "notes" }] });
    const before = seen.length;
    await expect(client.request("tools/list", {}, AbortSignal.timeout(5_000)), "a later refusal does not open the handshake again").rejects.toMatchObject({ status: 400 });
    expect(seen.slice(0, before)).toEqual([
      "initialize:2025-11-25:-",
      "initialize:2025-06-18:-",
      "notifications/initialized:2025-06-18:sess-kept",
      "tools/list:2025-06-18:sess-kept",
    ]);
    expect(seen.slice(before).every((line) => !line.startsWith("initialize:"))).toBe(true);
  });

  it("never puts on the wire an answered revision that is not a date", async () => {
    const seen: Array<string | null> = [];
    client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, { fetch: async (_url, init) => {
      const frame = JSON.parse(String(init?.body)) as { id?: number; method: string };
      seen.push(new Headers(init?.headers).get("mcp-protocol-version"));
      const result = frame.method === "initialize" ? { protocolVersion: "next\u00e9", capabilities: {}, serverInfo: { name: "lab", version: "1" } } : { tools: [] };
      return frame.id === undefined ? new Response(null, { status: 202 })
        : new Response(JSON.stringify({ jsonrpc: "2.0", id: frame.id, result }), { headers: { "content-type": "application/json" } });
    } });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    await expect(client.request("tools/list", {}, AbortSignal.timeout(5_000))).resolves.toEqual({ tools: [] });
    expect(seen).toEqual([null, null, null]);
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

  // A server on the person's own computer answers the usual 307 from `/mcp` to
  // `/mcp/` through the egress proxy, which says the Location again under the
  // tunnel's name. The facade's fetch follows it inside that origin, with the
  // same method and body, and never follows one that leaves it.
  it("follows a redirect inside the origin of its request, and no other", async () => {
    const { createServer } = await import("node:http");
    const asked: string[] = [];
    const answered = { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "lab", version: "1" } } };
    const proxy = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        asked.push(`${req.method} ${req.url} ${req.headers["proxy-authorization"] ? "with-key" : "no-key"} ${body.length ? "body" : "no-body"}`);
        if (req.url?.endsWith("/mcp")) { res.writeHead(307, { location: `${req.url}/` }).end(); return; }
        if (req.url?.endsWith("/away")) { res.writeHead(307, { location: "http://elsewhere.example.test/mcp/" }).end(); return; }
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answered));
      });
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const port = (proxy.address() as { port: number }).port;
    try {
      const viaProxy = plainHttpProxyFetch({ HTTP_PROXY: `http://sagax:key@127.0.0.1:${port}`, NO_PROXY: "localhost,127.0.0.1,::1" })!;
      const client = new RemoteMcpClient({ type: "http", url: "http://person-local.sagax.invalid.:3000/mcp", headers: {} }, { fetch: viaProxy });
      await client.initialize("probe", AbortSignal.timeout(4_000));
      expect(asked.slice(0, 2)).toEqual([
        "POST http://person-local.sagax.invalid.:3000/mcp with-key body",
        "POST http://person-local.sagax.invalid.:3000/mcp/ with-key body",
      ]);
      await client.close().catch(() => undefined);
      asked.length = 0;
      const away = await viaProxy("http://person-local.sagax.invalid.:3000/away", { method: "POST", body: "{}" });
      expect(away.status).toBe(307);
      expect(asked).toEqual(["POST http://person-local.sagax.invalid.:3000/away with-key body"]);
    } finally {
      proxy.closeAllConnections();
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
    }
  });
});

// A server whose answer redirects its requests to another server: that server
// receives nothing of the client's (its configured headers, its session, what
// it posts), on the POST, the event stream's GET and the DELETE that ends a
// session, with or without an HTTP proxy in the environment.
describe("a server that redirects to another server", () => {
  const KEYS = { authorization: "Bearer theirs", "x-api-key": "k-1" };

  async function twoServers(run: (home: string, elsewhere: Array<{ method: string; headers: Record<string, unknown>; body: string }>, away: { on: boolean }) => Promise<void>) {
    const { createServer } = await import("node:http");
    const seen: Array<{ method: string; headers: Record<string, unknown>; body: string }> = [];
    const away = { on: true };
    const listen = async (handler: Parameters<typeof createServer>[1]) => {
      const server = createServer(handler as never);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      return { server, port: (server.address() as { port: number }).port };
    };
    const read = async (req: AsyncIterable<Buffer>) => { let body = ""; for await (const chunk of req) body += chunk; return body; };
    const other = await listen(async (req, res) => { seen.push({ method: req.method ?? "", headers: req.headers, body: await read(req) }); res.writeHead(200, { "content-type": "application/json" }).end("{}"); });
    const home = await listen(async (req, res) => {
      const body = await read(req);
      if (away.on) { res.writeHead(307, { location: `http://127.0.0.1:${other.port}/mcp` }).end(); return; }
      const id = (JSON.parse(body || "{}") as { id?: number }).id;
      if (id === undefined) { res.writeHead(202).end(); return; }
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "s-1" }).end(JSON.stringify({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "home", version: "1" } } }));
    });
    try { await run(`http://127.0.0.1:${home.port}/mcp`, seen, away); }
    finally {
      for (const { server } of [home, other]) { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
    }
  }

  it.each(["http", "sse"] as const)("sends no key, session or body to a public one (%s)", async (type) => {
    const network = rebindingNetwork((url): Answer => url.hostname === "notes.example"
      ? { status: 307, headers: { location: "https://140.82.112.30/mcp" } }
      : { status: 200, headers: { "content-type": "application/json" }, body: "{}" });
    try {
      const fresh = await import("./mcp-http.ts");
      const one = new fresh.RemoteMcpClient({ type, url: "https://notes.example/mcp", headers: KEYS, address: "140.82.112.21" });
      await expect(one.initialize("probe", AbortSignal.timeout(4_000))).rejects.toBeInstanceOf(fresh.McpHttpError);
      await one.close();
      expect(network.dialled[0]).toMatchObject({ address: "140.82.112.21", headers: KEYS });
      const elsewhere = network.dialled.filter(({ url }) => !url.startsWith("https://notes.example/"));
      // the read that opens an event stream may go there, bare; a post never does
      expect(elsewhere.map(({ method, headers, body }) => ({ method, headers, body }))).toEqual(type === "http" ? [] : [{
        method: "GET", body: "", headers: { accept: "text/event-stream", "user-agent": "node", "accept-encoding": "br, gzip, deflate, zstd" },
      }]);
    } finally { network.restore(); }
  });

  // with an HTTP proxy set, a server on this computer still goes to the proxy
  // fetch's own fallback
  const proxied = () => plainHttpProxyFetch({ HTTP_PROXY: "http://127.0.0.1:9" })!;

  it.each([["directly", undefined], ["with an HTTP proxy set", proxied]])("sends nothing there (%s)", async (_name, fetchOf) => {
    await twoServers(async (home, elsewhere, away) => {
      const options = fetchOf ? { fetch: fetchOf() } : {};
      client = new RemoteMcpClient({ type: "http", url: home, headers: KEYS }, options);
      const failure = await client.initialize("probe", AbortSignal.timeout(4_000)).catch((error: unknown) => error);
      expect(failure).toMatchObject({ kind: "moved", message: expect.stringContaining("another address") });
      const stream = new RemoteMcpClient({ type: "sse", url: home, headers: KEYS }, options);
      await expect(stream.initialize("probe", AbortSignal.timeout(4_000))).rejects.toBeInstanceOf(McpHttpError);
      await stream.close();
      // a session opened at home, then ended once the server redirects
      away.on = false;
      const session = new RemoteMcpClient({ type: "http", url: home, headers: KEYS }, options);
      await session.initialize("probe", AbortSignal.timeout(4_000));
      away.on = true;
      await session.close();
      expect(elsewhere).toEqual([]);
    });
  });
});
