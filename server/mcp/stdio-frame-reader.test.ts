// #6093: one reader for the stdio MCP framing. node:readline cuts at
// U+2028/U+2029 too, which breaks a pasted line inside a tool call; this
// module splits on "\n" only and keeps every frame whole.
import { describe, expect, it } from "vitest";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";

import { createStdioFrameReader } from "./stdio-frame-reader.ts";

const LS = " "; // U+2028 LINE SEPARATOR
const PS = " "; // U+2029 PARAGRAPH SEPARATOR

/** Feeds the chunks through the reader in order and collects what arrives. */
function collect(chunks: (string | Buffer)[], end = true) {
  const frames: string[] = [];
  let closes = 0;
  const reader = createStdioFrameReader({
    onFrame: (frame) => { frames.push(frame); },
    onClose: () => { closes++; },
  });
  for (const chunk of chunks) reader.write(chunk);
  if (end) reader.end();
  return { frames, closes: () => closes };
}

describe("createStdioFrameReader", () => {
  it("keeps whole the frame node:readline cuts in three", async () => {
    // One JSON-RPC line holding both separators: readline yields three
    // "lines" for it and drops the separators, so the joined frame parses
    // but the raw cuts prove the point.
    const frame = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "note", arguments: { text: `first${LS}second${PS}third` } } });
    const source = new PassThrough();
    source.end(`${frame}\n`);
    const viaReadline: string[] = [];
    for await (const line of createInterface({ input: source, terminal: false })) viaReadline.push(line);
    expect(viaReadline).toHaveLength(3);

    const { frames } = collect([`${frame}\n`]);
    expect(frames).toEqual([frame]);
    expect(JSON.parse(frames[0]!).params.arguments.text).toBe(`first${LS}second${PS}third`);
  });

  it("answers a real tools/call carrying both separators as one frame, raw", () => {
    // The separator bytes stay raw inside the frame: not escaped, not
    // treated as line breaks.
    const frame = `{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"search","arguments":{"query":"café${LS} et thé${PS}"}}}`;
    // Cut the wire data at odd byte offsets, inside strings and inside the
    // separators themselves.
    const bytes = Buffer.from(`${frame}\n`, "utf8");
    const chunks: Buffer[] = [];
    let at = 0;
    for (const step of [3, 1, 6, 2, 9, 12]) { chunks.push(bytes.subarray(at, at + step)); at += step; }
    chunks.push(bytes.subarray(at));
    const { frames, closes } = collect(chunks);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toBe(frame);
    const answer = JSON.parse(frames[0]!) as { params: { arguments: { query: string } } };
    expect(answer.params.arguments.query).toBe(`café${LS} et thé${PS}`);
    expect(frames[0]).toContain(LS);
    expect(frames[0]).toContain(PS);
    expect(closes()).toBe(1);
  });

  it("delivers a frame cut across two chunks", () => {
    const { frames } = collect(['{"jsonrpc":"2.0","id":1,"met', 'hod":"ping"}\n']);
    expect(frames).toEqual(['{"jsonrpc":"2.0","id":1,"method":"ping"}']);
  });

  it("carries a four byte character cut across two chunks", () => {
    // U+1F600 is four UTF-8 bytes; feed it one byte per write.
    const frame = JSON.stringify({ jsonrpc: "2.0", method: "notifications/message",
      params: { text: "\u{1F600}" } });
    const bytes = Buffer.from(`${frame}\n`, "utf8");
    const chunks: Buffer[] = [];
    for (const byte of bytes) chunks.push(Buffer.from([byte]));
    const { frames } = collect(chunks);
    expect(frames).toEqual([frame]);
    expect(frames[0]).toContain("\u{1F600}");
  });

  it("drops a trailing carriage return and empty lines", () => {
    const { frames } = collect(['{"id":1}\r\n', "\n", "   \n", '{"id":2}\n']);
    expect(frames).toEqual(['{"id":1}', '{"id":2}']);
  });

  it("delivers a last frame with no trailing newline at end of input", () => {
    const { frames, closes } = collect(['{"id":1}\n', '{"id":2}']);
    expect(frames).toEqual(['{"id":1}', '{"id":2}']);
    expect(closes()).toBe(1);
  });

  it("reports the close once, and end() after end() stays quiet", () => {
    const reader = createStdioFrameReader({
      onFrame: () => undefined,
      onClose: () => { throws = true; },
    });
    let throws = false;
    reader.write('{"id":1}\n');
    reader.end();
    reader.end();
    expect(throws).toBe(true);

    const mid = collect(['{"id":1}\n'], false);
    expect(mid.frames).toEqual(['{"id":1}']);
    expect(mid.closes()).toBe(0);
  });

  it("keeps delivering after a handler throws and never delivers a frame twice", () => {
    // Documented shape: a throwing onFrame is reported through onError({
    // frame, error }) and delivery continues with the next frames. The
    // error is never swallowed in silence.
    const seen: string[] = [];
    const errors: Array<{ frame: string; message: string }> = [];
    const reader = createStdioFrameReader({
      onFrame: (frame) => {
        seen.push(frame);
        if (frame === '{"id":2}') throw new Error("handler down");
      },
      onError: (info) => { errors.push({ frame: info.frame, message: info.error.message }); },
      onClose: () => undefined,
    });
    reader.write('{"id":1}\n{"id":2}\n{"id":3}\n{"id":3}\n');
    expect(seen).toEqual(['{"id":1}', '{"id":2}', '{"id":3}', '{"id":3}']);
    expect(errors).toEqual([{ frame: '{"id":2}', message: "handler down" }]);
  });

  it("refuses a frame past the byte cap and delivers nothing after it", () => {
    const frames: string[] = [];
    let tooBig = 0;
    const reader = createStdioFrameReader({
      onFrame: (frame) => { frames.push(frame); },
      onClose: () => undefined,
      maxFrameBytes: 8,
      onFrameTooLarge: () => { tooBig += 1; },
    });
    reader.write('{"id":1}\n');
    reader.write('{"id":999999}\n{"id":2}\n');
    expect(frames).toEqual(['{"id":1}']);
    expect(tooBig).toBe(1);
    reader.write('{"id":3}\n');
    expect(frames).toEqual(['{"id":1}']);
  });

  it("counts the cap on raw wire bytes, not decoded characters", () => {
    // The first chunk fills exactly 10 bytes. The third é alone must
    // cross the cap before the closing quote or newline arrives.
    const frames: string[] = [];
    let tooBig = 0;
    const reader = createStdioFrameReader({
      onFrame: (frame) => { frames.push(frame); },
      onClose: () => undefined,
      maxFrameBytes: 10,
      onFrameTooLarge: () => { tooBig += 1; },
    });
    reader.write('{"t":"éé');
    expect(tooBig).toBe(0);
    reader.write("é");
    expect(tooBig).toBe(1);
    reader.write('"}\n');
    expect(tooBig).toBe(1);
    expect(frames).toEqual([]);
  });

  it("halts on a multi byte character cut across the cap boundary", () => {
    // Byte 9 was past the character. Split after byte 7 and send only
    // the first excess byte to prove refusal does not wait for LF.
    const frames: string[] = [];
    let tooBig = 0;
    const reader = createStdioFrameReader({
      onFrame: (frame) => { frames.push(frame); },
      onClose: () => undefined,
      maxFrameBytes: 7,
      onFrameTooLarge: () => { tooBig += 1; },
    });
    const bytes = Buffer.from('{"t":"é"}\n', "utf8");
    reader.write(bytes.subarray(0, 7));
    expect(tooBig).toBe(0);
    reader.write(bytes.subarray(7, 8));
    expect(tooBig).toBe(1);
    expect(frames).toEqual([]);
  });

  it.each([
    Buffer.from("\uFEFF{}\n"),
    Buffer.from([123, 125, 0xc3]),
  ])("charges even bytes hidden by the decoder and closes once", (bytes) => {
    const events: string[] = [];
    const reader = createStdioFrameReader({
      onFrame: (line) => events.push(line),
      onFrameTooLarge: () => events.push("overflow"),
      onClose: () => events.push("close"),
      maxFrameBytes: 2,
    });
    reader.write(bytes);
    expect(events).toEqual(["overflow", "close"]);
    reader.write("{}\n");
    reader.end();
    expect(events).toEqual(["overflow", "close"]);
  });

  it("includes the decoder flush in an unterminated frame", () => {
    expect(collect([Buffer.from([123, 125, 0xc3])]).frames).toEqual(["{}\uFFFD"]);
  });

  it("reports a throwing handler through onError even at the very end", () => {
    const errors: string[] = [];
    const reader = createStdioFrameReader({
      onFrame: () => { throw new Error("handler down"); },
      onError: (info) => { errors.push(info.error.message); },
      onClose: () => undefined,
    });
    reader.write('{"id":1}');
    reader.end();
    expect(errors).toEqual(["handler down"]);
  });
});
