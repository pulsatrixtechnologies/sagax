// What one event stream of a person's server costs the shared server, whatever
// the size of the parts it arrives in. Their server may send its stream one
// byte per chunk: the reader must then read each byte a bounded number of
// times (a one-byte part costs no more than a large one), and it must let the
// event loop take its turn between shares of work, so that no stream holds the
// process every other person's turns run in. Counted, not timed: the bytes the
// reader joins or decodes, and the parts it reads in one turn of the event
// loop. Example addresses only.
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import { createServer as createTcp, type Server as TcpServer } from "node:net";
import type { Transform, TransformCallback } from "node:stream";

import { afterEach, describe, expect, it } from "vitest";

import { pipePersonalMcpResponse } from "./personal-mcp-response.ts";
import { sseEndpointRewriter } from "./sse-endpoint-rewriter.ts";

/** A line of 60 KiB: under the bound the reader holds, so it is held whole. */
const LINE = 60 * 1024;
/** The most parts one stream may read in one turn of the event loop here. */
const PARTS_PER_TURN = 4096;

/** `run`, and the bytes Buffer joined (`Buffer.concat`) and decoded
 * (`toString`) while it ran: the reader's work, whatever the load. */
async function counted<T>(run: () => Promise<T>): Promise<{ result: T; work: number }> {
  let work = 0;
  const concat = Buffer.concat;
  const decode = Buffer.prototype.toString;
  Buffer.concat = ((list: readonly Uint8Array[], length?: number) => {
    const all = concat.call(Buffer, list, length);
    work += all.length;
    return all;
  }) as typeof Buffer.concat;
  Buffer.prototype.toString = function toString(this: Buffer, ...args: Parameters<Buffer["toString"]>): string {
    work += this.length;
    return decode.apply(this, args);
  };
  try {
    return { result: await run(), work };
  } finally {
    Buffer.concat = concat;
    Buffer.prototype.toString = decode;
  }
}

/** `bytes` cut into parts of `size`. */
function cut(bytes: Buffer, size: number): Buffer[] {
  const parts: Buffer[] = [];
  for (let at = 0; at < bytes.length; at += size) parts.push(bytes.subarray(at, at + size));
  return parts;
}

/** The reader alone: each part written once the one before was read. Answers
 * how many bytes came out. */
async function readAll(parts: Buffer[], rewrite: (data: string) => Promise<string | null> = async () => null): Promise<number> {
  const reader = sseEndpointRewriter(rewrite);
  let out = 0;
  reader.on("data", (chunk: Buffer) => { out += chunk.length; });
  const done = new Promise<void>((resolve, reject) => { reader.on("end", resolve); reader.on("error", reject); });
  for (const part of parts) await new Promise<void>((resolve) => { reader.write(part, () => resolve()); });
  reader.end();
  await done;
  return out;
}

/** Counts turns of the event loop, from now until `stop`. */
function turns(): { now: () => number; stop: () => void } {
  let turn = 0;
  let going = true;
  const tick = (): void => {
    turn += 1;
    if (going) setImmediate(tick);
  };
  setImmediate(tick);
  return { now: () => turn, stop: () => { going = false; } };
}

/** The most parts `reader` read in one turn of the event loop, as they are read. */
function partsPerTurn(reader: Transform, now: () => number): () => number {
  const seen = new Map<number, number>();
  const transform = reader._transform.bind(reader);
  reader._transform = (chunk: Buffer, encoding: BufferEncoding, callback: TransformCallback): void => {
    seen.set(now(), (seen.get(now()) ?? 0) + 1);
    transform(chunk, encoding, callback);
  };
  return () => Math.max(0, ...seen.values());
}

describe("sseEndpointRewriter, what a stream costs", () => {
  // The reader once joined and decoded the whole unfinished line again at every
  // part: a 60 KiB line in one-byte parts cost the square of its length.
  it.each([
    ["a data line", "data: "],
    ["an event line", "event: "],
    ["a line that names no field", "x"],
    ["a comment", ": "],
  ])("reads %s sent one byte at a time with work linear in its length", async (_label, head) => {
    const bytes = Buffer.from(`${head}${"a".repeat(LINE)}\n\n`);
    const small = await counted(() => readAll(cut(bytes, 1)));
    const large = await counted(() => readAll(cut(bytes, 1024)));
    expect(small.result).toBe(bytes.length);
    expect(large.result).toBe(bytes.length);
    // linear: a small multiple of the same line in 1 KiB parts, and of its length
    expect(small.work).toBeLessThanOrEqual(2 * large.work + 4096);
    expect(small.work).toBeLessThanOrEqual(8 * bytes.length);
  });

  it("says an endpoint again whose event came one byte at a time, with work linear in its length", async () => {
    const asked: string[] = [];
    const address = `/messages?session=${"s".repeat(LINE)}`;
    const bytes = Buffer.from(`event: endpoint\ndata: ${address}\n\n`);
    const { result, work } = await counted(() => readAll(cut(bytes, 1), async (data) => { asked.push(data); return `/mount${data}`; }));
    expect(asked).toEqual([address]);
    expect(result).toBe(bytes.length + "/mount".length);
    expect(work).toBeLessThanOrEqual(8 * bytes.length);
  });

  // A pattern that trims the spaces after a value tried every space of a long
  // run again from each of them: one held line of spaces between two words
  // cost the square of its length in a single part.
  it("reads a data line holding a long run of spaces in a time close to one holding letters", async () => {
    const time = async (inner: string): Promise<number> => {
      const bytes = Buffer.from(`event: endpoint\ndata: /a${inner}b\n\n`);
      const started = performance.now();
      await readAll([bytes], async () => null);
      return performance.now() - started;
    };
    await time("x".repeat(1024));
    const letters = await time("x".repeat(LINE));
    const spaces = await time(" ".repeat(LINE));
    expect(spaces).toBeLessThanOrEqual(10 * letters + 200);
  });

  it("lets the event loop take its turn while a stream of one-byte parts is read", async () => {
    const reader = sseEndpointRewriter(async () => null);
    reader.resume();
    const clock = turns();
    const most = partsPerTurn(reader, clock.now);
    const bytes = Buffer.from(`data: ${"a".repeat(LINE)}\n\n: ${"b".repeat(LINE)}\n\n`);
    const started = clock.now();
    // every part is handed over at once, as a socket read of one-byte chunks is
    const written = cut(bytes, 1).map((part) => new Promise<void>((resolve) => { reader.write(part, () => resolve()); }));
    await Promise.all(written);
    const spent = clock.now() - started;
    clock.stop();
    reader.destroy();
    expect(most()).toBeLessThanOrEqual(PARTS_PER_TURN);
    expect(spent).toBeGreaterThanOrEqual(Math.floor(bytes.length / PARTS_PER_TURN));
  });
});

describe("a stream of one-byte chunks through the pipe of a person's server", () => {
  const closing: Array<Server | TcpServer> = [];
  afterEach(async () => {
    await Promise.all(closing.splice(0).map((server) => new Promise<void>((resolve) => { server.close(() => resolve()); })));
  });

  /** Their server: one answer whose body is `lines` data lines of `LINE`
   * bytes, one byte per chunk. */
  async function theirServer(lines: number): Promise<{ port: number; body: number }> {
    const pieces = [Buffer.from("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n")];
    for (let line = 0; line < lines; line += 1) {
      pieces.push(Buffer.from("6\r\ndata: \r\n"), Buffer.from("1\r\na\r\n".repeat(LINE)), Buffer.from("1\r\n\n\r\n1\r\n\n\r\n"));
    }
    pieces.push(Buffer.from("0\r\n\r\n"));
    const answer = Buffer.concat(pieces);
    const server = createTcp((socket) => {
      socket.on("error", () => {});
      socket.once("data", () => socket.end(answer));
    });
    closing.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    return { port: address && typeof address === "object" ? address.port : 0, body: lines * (LINE + "data: ".length + 2) };
  }

  /** The shared server: it asks their server and pipes the answer through
   * `reader` to its caller, as the tailnet route and the desktop path do. */
  async function sharedServer(their: number, reader: Transform): Promise<number> {
    const server = createServer((_req, res) => {
      const upstream = request({ host: "127.0.0.1", port: their, path: "/mcp", headers: { accept: "text/event-stream" } }, (answer: IncomingMessage) => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        pipePersonalMcpResponse(answer, res, reader);
      });
      upstream.on("error", () => res.destroy());
      upstream.end();
    });
    closing.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    return address && typeof address === "object" ? address.port : 0;
  }

  /** The bytes the caller got. */
  function call(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/", headers: { accept: "text/event-stream" } }, (res) => {
        let bytes = 0;
        res.on("data", (chunk: Buffer) => { bytes += chunk.length; });
        res.on("end", () => resolve(bytes));
        res.on("error", reject);
      });
      req.on("error", reject);
      req.end();
    });
  }

  it("keeps the event loop turning and the work linear while it passes", async () => {
    const their = await theirServer(3);
    const reader = sseEndpointRewriter(async () => null);
    const clock = turns();
    const most = partsPerTurn(reader, clock.now);
    const shared = await sharedServer(their.port, reader);
    const { result, work } = await counted(() => call(shared));
    clock.stop();
    expect(result).toBe(their.body);
    expect(most()).toBeLessThanOrEqual(PARTS_PER_TURN);
    expect(work).toBeLessThanOrEqual(8 * their.body);
  });
});
