// What one event stream of a person's server costs the shared server, whatever
// the size of the parts it arrives in. Their server may send its stream one
// byte per chunk: the reader must then read each byte a bounded number of
// times (a one-byte part costs no more than a large one), and it must let the
// event loop take its turn between shares of work, so that no stream holds the
// process every other person's turns run in. A refused answer is refused once,
// whatever is queued behind its refusal. Counted, not timed: the bytes the
// reader joins or decodes, the parts it reads in one turn of the event loop,
// and the errors it raises. Example addresses only.
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import { createServer as createTcp, type Server as TcpServer } from "node:net";
import type { Transform, TransformCallback } from "node:stream";

import { afterEach, describe, expect, it } from "vitest";

import { MAX_REMOTE_MCP_BYTES } from "../mcp/mcp-http.ts";
import { boundedPlainAnswer, pipePersonalMcpResponse } from "./personal-mcp-response.ts";
import { sseEndpointRewriter } from "./sse-endpoint-rewriter.ts";

/** A line of 60 KiB: under the bound the reader holds, so it is held whole. */
const LINE = 60 * 1024;
/** The most parts one stream may read in one turn of the event loop here. */
const PARTS_PER_TURN = 4096;

/** `run`, and the bytes Buffer joined (`Buffer.concat`) and decoded
 * (`toString`) while it ran: the reader's work, whatever the load. */
async function counted<T>(run: (sofar: () => number) => Promise<T>): Promise<{ result: T; work: number }> {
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
    return { result: await run(() => work), work };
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

/** `head` written to `stream`, then `queued` parts of one byte, all at once, as
 * a pipe writes what their server sent while the stream was busy; its reader
 * comes after. Answers the errors the stream raised, the bytes queued behind
 * its refusal, the bytes it joined or decoded once it had refused, and the
 * bytes it passed on. */
async function refusedWithQueue(stream: Transform, head: Buffer[], queued: number): Promise<{ errors: number; queuedAtRefusal: number; workAfter: number; out: number }> {
  let errors = 0;
  let out = 0;
  let queuedAtRefusal = -1;
  let workAtRefusal = 0;
  const transform = stream._transform.bind(stream);
  const { result } = await counted(async (sofar) => {
    stream._transform = (chunk: Buffer, encoding: BufferEncoding, callback: TransformCallback): void => {
      transform(chunk, encoding, (error, data) => {
        if (error) {
          errors += 1;
          if (queuedAtRefusal < 0) [queuedAtRefusal, workAtRefusal] = [stream.writableLength, sofar()];
        }
        callback(error, data);
      });
    };
    const ended = new Promise<void>((resolve) => { stream.on("error", () => resolve()); stream.on("finish", () => resolve()); });
    for (const part of head) stream.write(part, () => {});
    for (let part = 0; part < queued; part += 1) stream.write(Buffer.from(" "), () => {});
    stream.end();
    stream.on("data", (chunk: Buffer) => { out += chunk.length; });
    await ended;
    // what is handed over behind a refusal comes before the next turn
    await new Promise((resolve) => setImmediate(resolve));
    return { errors, queuedAtRefusal, workAfter: sofar() - workAtRefusal, out };
  });
  return result;
}

describe("what a refused answer costs", () => {
  /** Parts of one byte: as many as the stream's queue keeps (its bound counts bytes). */
  const QUEUE = 64 * 1024;
  // A refusal answered in its part's own turn is handled by the stream a tick
  // later, and meanwhile it hands over every part queued behind it: the reader
  // read each one again and raised an error for each, about 1 s of the shared
  // process for each refused stream (65,549 errors for one stream).
  it.each([
    // the line still may name a field when it passes the bound: nothing went out
    ["a line past the bound", "event", " ", ""],
    // the event line went out before its data passed the bound
    ["an endpoint event whose data passes the bound", "event: endpoint\ndata: ", "a", "event: endpoint\n"],
  ])("raises one error for %s, and reads nothing queued behind it", async (_label, lead, fill, passed) => {
    const head = [Buffer.from(lead), ...cut(Buffer.alloc(QUEUE + 8, fill), 1)];
    const { errors, queuedAtRefusal, workAfter, out } = await refusedWithQueue(sseEndpointRewriter(async () => "/m"), head, QUEUE);
    expect(queuedAtRefusal).toBeGreaterThanOrEqual(QUEUE);
    expect(errors).toBe(1);
    expect(workAfter).toBe(0);
    // only what was read before the refusal went out
    expect(out).toBe(passed.length);
  });

  it("raises one error for a plain answer past its size bound, whatever is queued behind it", async () => {
    let heard = 0;
    const { errors, queuedAtRefusal, out } = await refusedWithQueue(boundedPlainAnswer(() => { heard += 1; }), [Buffer.alloc(MAX_REMOTE_MCP_BYTES)], QUEUE);
    expect(queuedAtRefusal).toBeGreaterThanOrEqual(QUEUE);
    expect(errors).toBe(1);
    expect(heard).toBe(1);
    expect(out).toBe(MAX_REMOTE_MCP_BYTES);
  });
});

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
