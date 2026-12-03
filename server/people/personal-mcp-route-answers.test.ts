// Whatever a server on a person's tailnet answers, the call ends on that call:
// with a reason while one can still be said, with a cut connection after the
// answer's headers went out, and never with an error nothing hears (which would
// stop this process, and every person's turns with it) or with a caller left
// waiting. The in-sandbox side is a local socket that writes the bytes of each
// case as they are. Every name and address is an example.
import { connect, createServer, type Socket } from "node:net";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MAX_REMOTE_MCP_BYTES } from "../mcp/mcp-http.ts";
import { attachTailnetRoute, closeTailnetRoute, mountTailnetUrl } from "./personal-mcp-route.ts";

const ADA = "http://workstation.example.ts.net:9001/mcp";
const GOOD = "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 2\r\n\r\n{}";
/** The budget of an answer in these tests (the real one is 30 s). */
const BUDGET_MS = 300;

/** What a server of theirs does with a connection once it has read a request. */
type Behave = (socket: Socket, request: string) => void;

interface Fake {
  behave: Behave;
  requests: string[];
  close(): Promise<void>;
}

const whole = (bytes: string | Buffer): Behave => (socket) => { socket.end(bytes); };
const leftOpen = (bytes: string): Behave => (socket) => { if (bytes) socket.write(bytes); };

let fake: Fake;
let mounted: { url: string; headers: Record<string, string> };
/** Errors nothing caught: one of these in the real server ends the process. */
let uncaught: unknown[] = [];
const onUncaught = (error: unknown): void => { uncaught.push(error); };

beforeEach(async () => {
  uncaught = [];
  process.on("uncaughtException", onUncaught);
  const sockets = new Set<Socket>();
  const requests: string[] = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    let read = "";
    let answered = false;
    socket.on("data", (chunk: Buffer) => {
      read += chunk.toString("latin1");
      if (answered || !read.includes("\r\n\r\n")) return;
      answered = true;
      requests.push(read);
      fake.behave(socket, read);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : 0;
  fake = {
    behave: whole(GOOD),
    requests,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
  attachTailnetRoute({
    dial: () => new Promise<Socket>((resolve, reject) => {
      const socket = connect(port, "127.0.0.1", () => resolve(socket));
      socket.once("error", reject);
    }),
    responseTimeoutMs: BUDGET_MS,
  });
  const route = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "c1" });
  if (!route) throw new Error("no route");
  mounted = route;
});

afterEach(async () => {
  process.off("uncaughtException", onUncaught);
  await closeTailnetRoute();
  await fake.close();
});

interface Outcome {
  /** null when the connection was cut before any answer */
  status: number | null;
  /** null when the answer was cut before its body ended */
  body: string | null;
  ms: number;
}

/** One call as an engine makes it, and how it ended for that caller. */
async function call(init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }): Promise<Outcome> {
  const started = Date.now();
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(mounted.headers)) headers.set(name, value);
  let answer: Response;
  try {
    answer = await fetch(mounted.url, { ...init, headers, signal: AbortSignal.timeout(8_000) });
  } catch {
    return { status: null, body: null, ms: Date.now() - started };
  }
  const body = await answer.text().catch(() => null);
  return { status: answer.status, body, ms: Date.now() - started };
}

/** Whether a call ended as one that did not work: a refusal with its reason, or
 * a connection cut before the body ended. Never a whole answer. */
function refusedOrCut(outcome: Outcome): boolean {
  return outcome.status === null || outcome.body === null || outcome.status >= 500;
}

/** Nothing was left for the process to throw. */
async function nothingThrown(): Promise<void> {
  // an error nothing hears is thrown a moment after the call that caused it
  await new Promise<void>((resolve) => setTimeout(resolve, 60));
  expect(uncaught).toEqual([]);
}

/** Nothing was left for the process to throw, and the route still answers. */
async function stillServing(): Promise<void> {
  await nothingThrown();
  fake.behave = whole(GOOD);
  const next = await call();
  expect(next).toMatchObject({ status: 200, body: "{}" });
  expect(uncaught).toEqual([]);
}

const head = (lines: string): string => `HTTP/1.1 200 OK\r\n${lines}\r\n\r\n`;

describe("the answers of a server on a person's tailnet", () => {
  it("speaks each call on a connection of its own, which no other call can take", async () => {
    expect(await call()).toMatchObject({ status: 200, body: "{}" });
    expect(fake.requests.at(-1)?.toLowerCase()).toContain("connection: close");
  });

  // The review's case first: one byte more than the answer declared stopped the
  // whole server (a write after the end, heard by nothing).
  it.each([
    ["one byte more than its content-length", `${head("content-type: application/json\r\ncontent-length: 2")}{}X`],
    ["junk after a complete answer", `${head("content-type: application/json\r\ncontent-length: 2")}{}\r\nGARBAGE GARBAGE\r\n\r\n`],
    ["an invalid chunk size", `${head("content-type: application/json\r\ntransfer-encoding: chunked")}2\r\n{}\r\nZZ\r\n`],
    ["a chunk longer than it declared", `${head("content-type: application/json\r\ntransfer-encoding: chunked")}2\r\n{}XX\r\n0\r\n\r\n`],
    ["a body shorter than its length, then the end of the connection", `${head("content-type: application/json\r\ncontent-length: 100")}{}`],
    ["a chunked body with no last chunk, then the end of the connection", `${head("content-type: application/json\r\ntransfer-encoding: chunked")}2\r\n{}\r\n`],
    ["a status line that is no HTTP", "NOT HTTP AT ALL\r\n\r\n{}"],
    ["a header block longer than a parser reads", `${head(`x-filler: ${"a".repeat(200_000)}`)}{}`],
    ["a header line with no name", `HTTP/1.1 200 OK\r\n: nothing\r\n\u0000bad\r\n\r\n{}`],
    ["an answer that switches protocols", "HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: upgrade\r\n\r\n"],
    ["an event stream with junk past its length", `${head("content-type: text/event-stream\r\ncontent-length: 25")}event: message\ndata: {}\n\nXXXX`],
    ["an event stream with an invalid chunk", `${head("content-type: text/event-stream\r\ntransfer-encoding: chunked")}4\r\ndata\r\nZZ\r\n`],
    ["an event stream cut in the middle of an event", `${head("content-type: text/event-stream\r\ncontent-length: 500")}event: message\ndata: {`],
    ["a redirect with junk after it", "HTTP/1.1 307 Temporary Redirect\r\nlocation: /mcp/\r\ncontent-length: 0\r\n\r\nX"],
  ])("ends the call alone for %s", async (_label, bytes) => {
    fake.behave = whole(bytes);
    const outcome = await call();
    await nothingThrown();
    // never the caller's own timeout: the call ended when their answer did
    expect(outcome.ms).toBeLessThan(4_000);
    // a whole answer is the one thing none of these may read as; the redirect
    // is one (its junk comes after it) and may arrive before the cut
    if (outcome.status !== 307) expect(refusedOrCut(outcome)).toBe(true);
    await stillServing();
  });

  it("ends the call alone when their server answers twice on one connection", async () => {
    fake.behave = whole(`${GOOD}${GOOD}`);
    const outcome = await call();
    // the first answer is whole: it is passed on, or the call is cut
    expect(outcome.status === 200 ? outcome.body === "{}" || outcome.body === null : refusedOrCut(outcome)).toBe(true);
    await stillServing();
  });

  it("passes an answer with no declared length, read to the end of the connection", async () => {
    fake.behave = whole(`${head("content-type: application/json")}{"ok":true}`);
    expect(await call()).toMatchObject({ status: 200, body: '{"ok":true}' });
    await stillServing();
  });

  it("cuts the call when their server resets in the middle of the body", async () => {
    fake.behave = (socket) => {
      socket.write(`${head("content-type: application/json\r\ncontent-length: 100")}{}`);
      setTimeout(() => socket.resetAndDestroy(), 30);
    };
    const outcome = await call();
    expect(outcome.body).toBeNull();
    expect(outcome.ms).toBeLessThan(4_000);
    await stillServing();
  });

  it("cuts the call when their server resets before any answer", async () => {
    fake.behave = (socket) => { socket.resetAndDestroy(); };
    const outcome = await call();
    expect(outcome).toMatchObject({ status: 502 });
    expect(outcome.body).toContain("interrupted");
    await stillServing();
  });

  it("answers for a server that never answers, once its budget is spent", async () => {
    fake.behave = leftOpen("");
    const outcome = await call();
    expect(outcome.status).toBe(504);
    expect(outcome.body).toContain("did not answer");
    expect(outcome.ms).toBeLessThan(4_000);
    await stillServing();
  });

  it("answers for a header block that never ends, once its budget is spent", async () => {
    fake.behave = (socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n");
      // a header line now and then, and never the empty line that ends them
      const drip = setInterval(() => { if (socket.destroyed) clearInterval(drip); else socket.write("x-more: 1\r\n"); }, 50);
      socket.on("close", () => clearInterval(drip));
    };
    const outcome = await call();
    expect(outcome.status).toBe(504);
    expect(outcome.ms).toBeLessThan(4_000);
    await stillServing();
  });

  it("cuts a plain answer whose body stops and whose connection stays open", async () => {
    fake.behave = leftOpen(`${head("content-type: application/json\r\ncontent-length: 100")}{}`);
    const outcome = await call();
    // the headers went out: the caller is cut, not left to its own timeout
    expect(outcome).toMatchObject({ status: 200, body: null });
    expect(outcome.ms).toBeLessThan(4_000);
    await stillServing();
  });

  it("keeps a streamed answer that is only quiet", async () => {
    fake.behave = (socket) => {
      socket.write(`${head("content-type: text/event-stream\r\ntransfer-encoding: chunked")}`);
      const event = "event: message\ndata: {}\n\n";
      // quiet for three budgets, then its event and its end
      setTimeout(() => socket.end(`${event.length.toString(16)}\r\n${event}\r\n0\r\n\r\n`), BUDGET_MS * 3);
    };
    expect(await call({ method: "GET", headers: { accept: "text/event-stream" } })).toMatchObject({ status: 200, body: "event: message\ndata: {}\n\n" });
    await stillServing();
  });

  it("refuses an answer that declares more than the limit, before any of it is passed on", async () => {
    fake.behave = leftOpen(head(`content-type: application/json\r\ncontent-length: ${MAX_REMOTE_MCP_BYTES + 1}`));
    const outcome = await call();
    expect(outcome.status).toBe(502);
    expect(outcome.body).toContain("larger than the limit");
    await stillServing();
  });

  it("cuts an answer that grows past the limit without declaring a length", async () => {
    const megabyte = Buffer.alloc(1024 * 1024, 0x61);
    fake.behave = (socket) => {
      socket.write(head("content-type: application/json\r\ntransfer-encoding: chunked"));
      let sent = 0;
      const more = (): void => {
        while (!socket.destroyed && sent < MAX_REMOTE_MCP_BYTES + 2 * megabyte.length) {
          sent += megabyte.length;
          socket.write(`${megabyte.length.toString(16)}\r\n`);
          socket.write(megabyte);
          if (!socket.write("\r\n")) { socket.once("drain", more); return; }
        }
        if (!socket.destroyed) socket.end("0\r\n\r\n");
      };
      more();
    };
    const started = Date.now();
    const headers = new Headers(mounted.headers);
    const answer = await fetch(mounted.url, { method: "POST", headers, body: "{}", signal: AbortSignal.timeout(30_000) });
    let received = 0;
    let cut = false;
    try {
      for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) received += chunk.byteLength;
    } catch {
      cut = true;
    }
    expect(cut).toBe(true);
    expect(received).toBeLessThanOrEqual(MAX_REMOTE_MCP_BYTES);
    expect(Date.now() - started).toBeLessThan(30_000);
    await stillServing();
  }, 40_000);

  it("ends the call alone when the caller leaves in the middle of an answer", async () => {
    fake.behave = leftOpen(`${head("content-type: text/event-stream\r\ntransfer-encoding: chunked")}3\r\none\r\n`);
    const leaving = new AbortController();
    const headers = new Headers(mounted.headers);
    const answer = await fetch(mounted.url, { headers, signal: leaving.signal });
    const reader = answer.body?.getReader();
    expect(new TextDecoder().decode((await reader?.read())?.value)).toBe("one");
    leaving.abort();
    await reader?.read().catch(() => undefined);
    await stillServing();
  });
});
