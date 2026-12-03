// Whatever a personal MCP server on the person's own computer answers, through
// the egress proxy and the REAL desktop side of the tunnel
// (electron/desktop-tunnel.mjs), the call ends on that call: with a reason
// while one can still be said, with a cut connection after the answer's
// headers went out, and never with an error nothing hears (which would stop
// this process, and every person's turns with it) or a caller left waiting.
// The person's server is a local socket that writes the bytes of each case as
// they are. Every port is one this test opened on this machine's loopback.
import { createServer, request, type Server } from "node:http";
import { createServer as createTcp, type AddressInfo, type Server as TcpServer, type Socket } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { openDesktopTunnel, OWN_MCP_HEADER, OWN_PERSONAL_MCP } from "../../electron/desktop-tunnel.mjs";
import { MAX_REMOTE_MCP_BYTES } from "../mcp/mcp-http.ts";
import { DesktopTunnels, startEgressProxy, type EgressProxy } from "./desktop-egress.ts";

const ADA = "pr_11111111-1111-4111-8111-111111111111";
const NAME = "person-local.sagax.invalid.";
const GOOD = "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 2\r\n\r\n{}";
/** The budget of an answer in these tests (the real one is 30 s). */
const BUDGET_MS = 300;

type Behave = (socket: Socket) => void;
const whole = (bytes: string | Buffer): Behave => (socket) => { socket.end(bytes); };
const leftOpen = (bytes: string): Behave => (socket) => { if (bytes) socket.write(bytes); };
const head = (lines: string): string => `HTTP/1.1 200 OK\r\n${lines}\r\n\r\n`;

let behave: Behave = whole(GOOD);
let local: TcpServer;
let localPort = 0;
const sockets = new Set<Socket>();
let server: Server;
let proxy: EgressProxy;
let tunnel: { close(): void };
const tunnels = new DesktopTunnels((session) => (session === "ada-session" ? ADA : null));
let proxyUrl: URL;
/** Errors nothing caught: one of these in the real server ends the process. */
let uncaught: unknown[] = [];
const onUncaught = (error: unknown): void => { uncaught.push(error); };

beforeAll(async () => {
  local = createTcp((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    let read = "";
    let answered = false;
    socket.on("data", (chunk: Buffer) => {
      read += chunk.toString("latin1");
      if (answered || !read.includes("\r\n\r\n")) return;
      answered = true;
      behave(socket);
    });
  });
  await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", resolve));
  localPort = (local.address() as AddressInfo).port;
  server = createServer((_req, res) => res.writeHead(404).end());
  server.on("upgrade", (req, socket, upgradeHead) => tunnels.accept(socket, upgradeHead, String(req.headers["sec-websocket-key"]), {
    person: ADA, session: "ada-session", bridgeId: "desk", ownMcp: String(req.headers[OWN_MCP_HEADER] ?? "") === OWN_PERSONAL_MCP,
  }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  proxy = await startEgressProxy({ tunnels, audit: () => {}, responseTimeoutMs: BUDGET_MS });
  const opened = openDesktopTunnel({ url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/t`, headers: {}, network: () => "all" });
  await opened.ready;
  tunnel = opened;
  for (let tries = 0; tries < 100 && !tunnels.connected(ADA); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
  expect(tunnels.connected(ADA)).toBe(true);
  proxy.ownComputerPorts("t1", ADA, "bot1", [localPort]);
  proxyUrl = new URL(proxy.urlFor({ person: ADA, botId: "bot1", threadId: "t1", active: () => true, network: () => "all" }));
});

beforeEach(() => {
  uncaught = [];
  behave = whole(GOOD);
  process.on("uncaughtException", onUncaught);
});

afterEach(() => {
  process.off("uncaughtException", onUncaught);
  for (const socket of sockets) socket.destroy();
});

afterAll(async () => {
  tunnel?.close();
  tunnels.close();
  await proxy?.close();
  await new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  await new Promise<void>((resolve) => local.close(() => resolve()));
});

interface Outcome {
  /** null when the connection was cut before any answer */
  status: number | null;
  /** null when the answer was cut before its body ended */
  body: string | null;
  ms: number;
}

/** One call of the engine, as a proxied request for their server's address. */
function call(options: { accept?: string; leaveAfterFirstBytes?: boolean } = {}): Promise<Outcome> {
  const started = Date.now();
  const target = `http://${NAME}:${localPort}/mcp`;
  return new Promise((resolve) => {
    const done = (outcome: Omit<Outcome, "ms">) => resolve({ ...outcome, ms: Date.now() - started });
    const req = request({
      host: proxyUrl.hostname, port: proxyUrl.port, path: target, method: "POST",
      headers: {
        host: new URL(target).host, "content-type": "application/json", accept: options.accept ?? "application/json",
        "proxy-authorization": `Basic ${Buffer.from(`sagax:${proxyUrl.password}`).toString("base64")}`,
      },
      timeout: 8_000,
    }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
        if (options.leaveAfterFirstBytes) { req.destroy(); done({ status: res.statusCode ?? 0, body }); }
      });
      res.on("end", () => done({ status: res.statusCode ?? 0, body }));
      res.on("error", () => done({ status: res.statusCode ?? 0, body: null }));
      res.on("aborted", () => done({ status: res.statusCode ?? 0, body: null }));
    });
    req.on("timeout", () => req.destroy(new Error("the caller's own timeout")));
    req.on("error", () => done({ status: null, body: null }));
    req.end("{}");
  });
}

const refusedOrCut = (outcome: Outcome): boolean => outcome.status === null || outcome.body === null || outcome.status >= 500;

async function stillServing(): Promise<void> {
  // an error nothing hears is thrown a moment after the call that caused it
  await new Promise<void>((resolve) => setTimeout(resolve, 60));
  expect(uncaught).toEqual([]);
  behave = whole(GOOD);
  expect(await call()).toMatchObject({ status: 200, body: "{}" });
  expect(uncaught).toEqual([]);
}

describe("the answers of a personal MCP server on the person's own computer", () => {
  it.each([
    ["one byte more than its content-length", `${head("content-type: application/json\r\ncontent-length: 2")}{}X`],
    ["junk after a complete answer", `${head("content-type: application/json\r\ncontent-length: 2")}{}\r\nGARBAGE GARBAGE\r\n\r\n`],
    ["an invalid chunk size", `${head("content-type: application/json\r\ntransfer-encoding: chunked")}2\r\n{}\r\nZZ\r\n`],
    ["a body shorter than its length, then the end of the connection", `${head("content-type: application/json\r\ncontent-length: 100")}{}`],
    ["a status line that is no HTTP", "NOT HTTP AT ALL\r\n\r\n{}"],
    ["a header block longer than a parser reads", `${head(`x-filler: ${"a".repeat(200_000)}`)}{}`],
    ["an event stream with junk past its length", `${head("content-type: text/event-stream\r\ncontent-length: 25")}event: message\ndata: {}\n\nXXXX`],
    ["an event stream with an invalid chunk", `${head("content-type: text/event-stream\r\ntransfer-encoding: chunked")}4\r\ndata\r\nZZ\r\n`],
    ["an event stream naming its endpoint on two lines", `${head("content-type: text/event-stream")}event: endpoint\ndata: /a\ndata: /b\n\n`],
  ])("ends the call alone for %s", async (_label, bytes) => {
    behave = whole(bytes);
    const outcome = await call({ accept: bytes.includes("event-stream") ? "text/event-stream" : "application/json" });
    expect(outcome.ms).toBeLessThan(4_000);
    expect(refusedOrCut(outcome)).toBe(true);
    await stillServing();
  });

  it("passes an answer with no declared length, read to the end of the connection", async () => {
    behave = whole(`${head("content-type: application/json")}{"ok":true}`);
    expect(await call()).toMatchObject({ status: 200, body: '{"ok":true}' });
    await stillServing();
  });

  it("cuts the call when their server resets in the middle of the body", async () => {
    behave = (socket) => {
      socket.write(`${head("content-type: application/json\r\ncontent-length: 100")}{}`);
      setTimeout(() => socket.resetAndDestroy(), 30);
    };
    const outcome = await call();
    expect(refusedOrCut(outcome)).toBe(true);
    expect(outcome.ms).toBeLessThan(4_000);
    await stillServing();
  });

  it("answers for a server that never answers, once its budget is spent", async () => {
    behave = leftOpen("");
    const outcome = await call();
    expect(outcome.status).toBe(504);
    expect(outcome.body).toContain("did not answer");
    expect(outcome.ms).toBeLessThan(4_000);
    await stillServing();
  });

  it("answers for a header block that never ends, once its budget is spent", async () => {
    behave = (socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n");
      const drip = setInterval(() => { if (socket.destroyed) clearInterval(drip); else socket.write("x-more: 1\r\n"); }, 50);
      socket.on("close", () => clearInterval(drip));
    };
    const outcome = await call();
    expect(outcome.status).toBe(504);
    expect(outcome.ms).toBeLessThan(4_000);
    await stillServing();
  });

  it("cuts a plain answer whose body stops and whose connection stays open", async () => {
    behave = leftOpen(`${head("content-type: application/json\r\ncontent-length: 100")}{}`);
    const outcome = await call();
    expect(outcome).toMatchObject({ status: 200, body: null });
    expect(outcome.ms).toBeLessThan(4_000);
    await stillServing();
  });

  it("keeps a streamed answer that is only quiet", async () => {
    behave = (socket) => {
      socket.write(head("content-type: text/event-stream\r\ntransfer-encoding: chunked"));
      const event = "event: message\ndata: {}\n\n";
      setTimeout(() => socket.end(`${event.length.toString(16)}\r\n${event}\r\n0\r\n\r\n`), BUDGET_MS * 3);
    };
    expect(await call({ accept: "text/event-stream" })).toMatchObject({ status: 200, body: "event: message\ndata: {}\n\n" });
    await stillServing();
  });

  it("refuses an answer that declares more than the limit, before any of it is passed on", async () => {
    behave = leftOpen(head(`content-type: application/json\r\ncontent-length: ${MAX_REMOTE_MCP_BYTES + 1}`));
    const outcome = await call();
    expect(outcome.status).toBe(502);
    expect(outcome.body).toContain("larger than the limit");
    await stillServing();
  });

  it("ends the call alone when the caller leaves in the middle of an answer", async () => {
    behave = leftOpen(`${head("content-type: text/event-stream\r\ntransfer-encoding: chunked")}3\r\none\r\n`);
    const outcome = await call({ accept: "text/event-stream", leaveAfterFirstBytes: true });
    expect(outcome.body).toBe("one");
    await stillServing();
  });
});
