// The one line of a streamed answer that names an address is read however its
// server frames it, or the stream ends: never passed unread. Example addresses
// only.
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
  it.each([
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
  ])("never passes a refused endpoint, framed with %s", async (_label, parts) => {
    const result = await through(parts as Array<string | Buffer>);
    expect(result.failed).not.toBeNull();
    expect(result.out).not.toContain("127.0.0.1");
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
