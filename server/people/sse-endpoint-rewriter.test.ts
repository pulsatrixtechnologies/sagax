// The one line of a streamed answer that names an address is read however its
// server frames its event, or the stream ends: never passed unread. An event is
// judged whole, as a client reads it. Example addresses only.
import { describe, expect, it } from "vitest";

import { sseEndpointRewriter } from "./sse-endpoint-rewriter.ts";

/** What comes out for the parts that went in, and whether the stream failed.
 * `rewrite` says every address again under a prefix, and refuses loopback. */
async function through(parts: Array<string | Buffer>): Promise<{ out: string; failed: string | null; asked: string[] }> {
  const asked: string[] = [];
  const rewriter = sseEndpointRewriter(async (data) => {
    asked.push(data);
    if (data.includes("127.0.0.1")) throw new Error("refused");
    return data.startsWith("https://") ? null : `/mount${data}`;
  });
  const chunks: Buffer[] = [];
  rewriter.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<string | null>((resolve) => {
    rewriter.on("end", () => resolve(null));
    rewriter.on("error", (error: Error) => resolve(error.message));
  });
  for (const part of parts) {
    if (rewriter.destroyed) break;
    await new Promise<void>((resolve) => { rewriter.write(part, () => resolve()); });
  }
  if (!rewriter.destroyed) rewriter.end();
  const failed = await done;
  return { out: Buffer.concat(chunks).toString("utf8"), failed, asked };
}

/** The same bytes, one byte per part: how a server may cut its stream. */
function oneByteAtATime(parts: Array<string | Buffer>): Buffer[] {
  const bytes = Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))));
  return Array.from(bytes, (byte) => Buffer.from([byte]));
}

/** Every way a server may frame an endpoint event a client reads, here with an
 * address `rewrite` refuses. */
const REFUSED_FRAMINGS: Array<[string, Array<string | Buffer>]> = [
  ["CRLF line ends", ["event: endpoint\r\ndata: http://127.0.0.1:9/messages\r\n\r\n"]],
  ["a byte order mark first", [Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("event: endpoint\ndata: http://127.0.0.1:9/messages\n\n")])]],
  ["a byte order mark split across two parts", [Buffer.from([0xef, 0xbb]), Buffer.concat([Buffer.from([0xbf]), Buffer.from("event: endpoint\ndata: http://127.0.0.1:9/messages\n\n")])]],
  ["CR alone as the line end", ["event: endpoint\rdata: http://127.0.0.1:9/messages\r\r"]],
  ["CR alone, then 64 KiB of comment", [`event: endpoint\rdata: http://127.0.0.1:9/messages\r\r:${"c".repeat(70_000)}`]],
  ["a line cut between two parts", ["event: endp", "oint\nda", "ta: http://127.0.0.1:9/messages\n\n"]],
  ["a CR that closes its part, the LF in the next", ["event: endpoint\r", "\ndata: http://127.0.0.1:9/messages\r", "\n\r\n"]],
  ["a data line over 64 KiB whose end comes later", ["event: endpoint\n", `data: http://127.0.0.1:9/${"a".repeat(70_000)}`, "\n\n"]],
  ["a stream that ends in the middle of the line", ["event: endpoint\ndata: http://127.0.0.1:9/messages"]],
  ["no space after the colon", ["event:endpoint\ndata:http://127.0.0.1:9/messages\n\n"]],
];

/** The same, framed so a client reads the event whole whatever its lines say. */
const REFUSED_EVENTS: Array<[string, Array<string | Buffer>]> = [
  ["the data line before the event line", ["data: http://127.0.0.1:9/messages\nevent: endpoint\n\n"]],
  ["the data line first, the event line in a later part", ["data: http://127.0.0.1:9/messages\n", "event: endpoint\n", "\n"]],
  ["a line holding only a space between the two", ["event: endpoint\n \ndata: http://127.0.0.1:9/messages\n\n"]],
  ["a line holding only a tab between the two", ["data: http://127.0.0.1:9/messages\n\t\nevent: endpoint\n\n"]],
  ["a line separator inside the address", ["event: endpoint\ndata: http://127.0.0.1:9/mess ages\n\n"]],
  ["a second event line that says another type", ["event: endpoint\ndata: http://127.0.0.1:9/messages\nevent: message\n\n"]],
  ["field names in capitals", ["EVENT: endpoint\nDATA: http://127.0.0.1:9/messages\n\n"]],
  ["data too long to hold, then the event line", [`data: http://127.0.0.1:9/${"a".repeat(70_000)}\n`, "event: endpoint\n\n"]],
  ["the event line, then data too long to hold", ["event: endpoint\n", `data: ${"a".repeat(70_000)}`, "\ndata: http://127.0.0.1:9/messages\n\n"]],
];

describe("sseEndpointRewriter", () => {
  it("says an endpoint again, and lets every other byte through as it arrived", async () => {
    const result = await through(["event: endpoint\ndata: /messages?session=1\n\nevent: message\ndata: {\"a\":1}\n\n: keep-alive\n\n"]);
    expect(result.failed).toBeNull();
    expect(result.out).toBe("event: endpoint\ndata: /mount/messages?session=1\n\nevent: message\ndata: {\"a\":1}\n\n: keep-alive\n\n");
    expect(result.asked).toEqual(["/messages?session=1"]);
  });

  it("keeps the words of an address its caller keeps, and ends the stream on one it refuses", async () => {
    expect((await through(["event: endpoint\ndata: https://docs.example.com/messages\n\n"])).out).toContain("data: https://docs.example.com/messages");
    const refused = await through(["event: endpoint\ndata: http://127.0.0.1:9/messages\n\n"]);
    expect(refused.failed).toBe("refused");
    expect(refused.out).not.toContain("127.0.0.1");
  });

  // Every way a server may frame the same event: a client reads all of them as
  // an endpoint, so this does too, or it ends the stream.
  it.each(REFUSED_FRAMINGS)("never passes a refused endpoint, framed with %s", async (_label, parts) => {
    const result = await through(parts);
    expect(result.failed).not.toBeNull();
    expect(result.out).not.toContain("127.0.0.1");
  });

  // A client decides per event: the order of its lines, a line that holds only
  // a space, or a character a pattern stops at change nothing for it.
  it.each(REFUSED_EVENTS)("never lets a client read a refused endpoint, framed with %s", async (_label, parts) => {
    const result = await through(parts);
    expect(result.failed).not.toBeNull();
    // whatever went out before the stream failed, no client reads an event in
    // it that holds both the word and the address
    expect(/endpoint/i.test(result.out) && result.out.includes("127.0.0.1")).toBe(false);
  });

  // A server chooses how its stream is cut: one byte per part reads the same.
  it.each([...REFUSED_FRAMINGS, ...REFUSED_EVENTS])("never lets a refused endpoint through one byte at a time, framed with %s", async (_label, parts) => {
    const result = await through(oneByteAtATime(parts));
    expect(result.failed).not.toBeNull();
    expect(/endpoint/i.test(result.out) && result.out.includes("127.0.0.1")).toBe(false);
  });

  it.each([
    ["LF line ends", "event: endpoint\ndata: /messages?session=1\n\n"],
    ["CRLF line ends", "event: endpoint\r\ndata: /messages?session=1\r\n\r\n"],
    ["CR alone", "event: endpoint\rdata: /messages?session=1\r\r"],
    ["a byte order mark first", "\ufeffevent: endpoint\ndata: /messages?session=1\n\n"],
    ["the data line first, in capitals, with tabs", "DATA:\t/messages?session=1\t\nEvent\t:endpoint\n\n"],
  ])("says an endpoint again whose event came one byte at a time, with %s", async (_label, stream) => {
    const whole = await through([stream]);
    const split = await through(oneByteAtATime([stream]));
    expect(whole.failed).toBeNull();
    expect(split).toEqual(whole);
    expect(split.asked).toEqual(["/messages?session=1"]);
    expect(split.out).toContain("/mount/messages?session=1");
  });

  // A line is told by its first bytes; while it may still name a field it is
  // kept, and past the bound the stream ends: that stream only.
  it.each([
    ["an event line", `event: ${"a".repeat(70_000)}`],
    ["a field name followed by spaces", `event${" ".repeat(70_000)}`],
  ])("ends a stream whose unfinished line may name a field past the bound, one byte at a time: %s", async (_label, line) => {
    const result = await through(oneByteAtATime([line]));
    expect(result.failed).toMatch(/line of its stream too long/);
  });

  it("ends only the stream whose line passed the bound, while another is read beside it", async () => {
    const [refused, kept] = await Promise.all([
      through(oneByteAtATime([`event: ${"a".repeat(70_000)}`, "\n\n"])),
      through(oneByteAtATime(["event: endpoint\ndata: /messages\n\n", `data: ${"b".repeat(70_000)}\n\n`])),
    ]);
    expect(refused.failed).toMatch(/line of its stream too long/);
    expect(kept.failed).toBeNull();
    expect(kept.out).toBe(`event: endpoint\ndata: /mount/messages\n\ndata: ${"b".repeat(70_000)}\n\n`);
  });

  it("lets a data line through past the bound one byte at a time, when its event names no endpoint", async () => {
    const big = `data: ${"x".repeat(100_000)}`;
    const result = await through(oneByteAtATime([`event: message\n${big}\n\nevent: endpoint\ndata: /next\n\n`]));
    expect(result.failed).toBeNull();
    expect(result.out).toBe(`event: message\n${big}\n\nevent: endpoint\ndata: /mount/next\n\n`);
  });

  it("hands the check an address whose spaces around it are trimmed, and keeps the ones inside", async () => {
    const result = await through([`event: endpoint\ndata: \t /a${" ".repeat(5_000)}b \t\n\n`]);
    expect(result.failed).toBeNull();
    expect(result.asked).toEqual([`/a${" ".repeat(5_000)}b`]);
  });

  it.each([" ", "\t"])("keeps a line holding only white space inside its event", async (space) => {
    const result = await through(["data: /messages\n", space, "\nevent: endpoint\n\n"]);
    expect(result.failed).toBeNull();
    expect(result.asked).toEqual(["/messages"]);
    expect(result.out).toBe(`data: /mount/messages\n${space}\nevent: endpoint\n\n`);
  });

  it("hands the whole address to the check, across a character a line pattern stops at", async () => {
    const address = "/messages?label=one\u2028two";
    const result = await through([`data: ${address}\nevent: endpoint\n\n`]);
    expect(result.failed).toBeNull();
    expect(result.asked).toEqual([address]);
    expect(result.out).toBe(`data: /mount${address}\nevent: endpoint\n\n`);
  });

  it("writes the colon of a data line that had none", async () => {
    const result = await through(["event: endpoint\ndata\n\n"]);
    expect(result.failed).toBeNull();
    expect(result.asked).toEqual([""]);
    expect(result.out).toBe("event: endpoint\ndata: /mount\n\n");
  });

  // What is held is bounded: an event with more data than the bound goes out
  // as it arrives, and only an event that is no endpoint may do so.
  it("lets a message with more data than it holds through, before the event ends", async () => {
    const big = `data: ${"x".repeat(200_000)}`;
    const seen: string[] = [];
    const rewriter = sseEndpointRewriter(async () => null);
    rewriter.on("data", (chunk: Buffer) => seen.push(chunk.toString("utf8")));
    await new Promise<void>((resolve) => { rewriter.write(`event: message\n${big}`, () => resolve()); });
    // the event has not ended and its data is already out
    expect(seen.join("")).toBe(`event: message\n${big}`);
    await new Promise<void>((resolve) => { rewriter.write("\n\nevent: endpoint\ndata: /next\n\n", () => resolve()); });
    rewriter.end();
    expect(seen.join("")).toBe(`event: message\n${big}\n\nevent: endpoint\ndata: /next\n\n`);
  });

  it("lets a part through that ends no line and names no field, as it arrives", async () => {
    const seen: string[] = [];
    const rewriter = sseEndpointRewriter(async () => null);
    rewriter.on("data", (chunk: Buffer) => seen.push(chunk.toString("utf8")));
    await new Promise<void>((resolve) => { rewriter.write("one", () => resolve()); });
    expect(seen).toEqual(["one"]);
    rewriter.destroy();
  });

  it("reads a CR that closes its part without inventing a blank line", async () => {
    const result = await through(["event: endpoint\r", "\ndata: /messages\r", "\n\r\n"]);
    expect(result.failed).toBeNull();
    expect(result.out).toBe("event: endpoint\r\ndata: /mount/messages\r\n\r\n");
  });

  it("skips a byte order mark and still says the endpoint again", async () => {
    const result = await through([Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("event: endpoint\ndata: /messages\n\n")])]);
    expect(result.failed).toBeNull();
    expect(result.out).toBe("﻿event: endpoint\ndata: /mount/messages\n\n");
  });

  // An endpoint is one address on one line. A client joins several data lines
  // into one value, which no line-by-line check can judge: refused.
  it("refuses an endpoint named on more than one line", async () => {
    const result = await through(["event: endpoint\ndata: /a\ndata: //127.0.0.2/b\n\n"]);
    expect(result.failed).toMatch(/more than one line/);
  });

  it("lets a long line through that names no field, without holding the stream", async () => {
    const long = `: ${"x".repeat(200_000)}\n\n`;
    const result = await through([long.slice(0, 100_000), long.slice(100_000), "event: endpoint\ndata: /messages\n\n"]);
    expect(result.failed).toBeNull();
    expect(result.out).toBe(`${long}event: endpoint\ndata: /mount/messages\n\n`);
  });
});
