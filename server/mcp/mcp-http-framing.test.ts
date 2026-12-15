// How the remote MCP client reads a streamable HTTP reply sent as an event
// stream: line endings split across chunks (upstream #5086), a last event
// without its closing blank line (upstream #5251) and an empty event type
// (upstream #5860). Cancel and unlock the body on every exit (upstream #5389).
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { RemoteMcpClient, readSse, type SseEvent } from "./mcp-http.ts";

function clientAnswering(text: string, split: boolean | readonly number[]): RemoteMcpClient {
  const bytes = new TextEncoder().encode(text);
  const chunks: Uint8Array[] = [];
  if (typeof split === "boolean") {
    chunks.push(...(split ? Array.from(bytes, (byte) => Uint8Array.of(byte)) : [bytes]));
  } else {
    let offset = 0;
    for (const size of split) {
      chunks.push(bytes.subarray(offset, offset + size));
      offset += size;
    }
    chunks.push(bytes.subarray(offset));
  }
  return new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, {
    fetch: async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } }),
  });
}

async function answer(text: string, split: boolean | readonly number[]): Promise<unknown> {
  const client = clientAnswering(text, split);
  try {
    return await client.request("tools/call", { name: "read" }, new AbortController().signal);
  } finally {
    await client.close();
  }
}

describe("MCP event stream framing", () => {
  it("cancels and unlocks an event stream rejected for exceeding the byte limit", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode(":".repeat(129))); },
      cancel() { cancelled = true; },
    });
    const client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, {
      maxBytes: 128,
      fetch: async () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
    });
    try {
      await expect(client.request("tools/list", {}, new AbortController().signal)).rejects.toThrow("event stream too large");
      expect(cancelled).toBe(true);
      expect(body.locked).toBe(false);
    } finally { await client.close(); }
  });

  it("releases a completed JSON response's reader", async () => {
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}'));
      controller.close();
    } });
    const client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, {
      fetch: async () => new Response(body, { headers: { "content-type": "application/json" } }),
    });
    try {
      await expect(client.request("tools/list", {}, new AbortController().signal)).resolves.toEqual({ tools: [] });
      expect(body.locked).toBe(false);
    } finally { await client.close(); }
  });

  it.each([
    ["CRLF split across chunks", "\r\n", true],
    ["CRLF in one chunk", "\r\n", false],
    ["LF split across chunks", "\n", true],
    ["CR split across chunks", "\r", true],
  ] as const)("reads multiline data with %s", async (_label, newline, split) => {
    const text = ["event: message", 'data: {"jsonrpc":"2.0",', 'data: "id":1,"result":{"text":"日本語"}}', "", ""].join(newline);
    await expect(answer(text, split)).resolves.toEqual({ text: "日本語" });
  });
});

describe("the last event of a streamable HTTP reply", () => {
  // A stateless server (one reply, then it hangs up) may close the stream
  // without the blank line after its last event.
  it.each([
    ["LF", "\n", false],
    ["CRLF", "\r\n", false],
    ["LF split across chunks", "\n", true],
    ["no newline at all", "", false],
  ] as const)("is read when the server closed without a blank line (%s)", async (_label, newline, split) => {
    const text = ["event: message", 'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"get_quote"}]}}'].join(newline || "\n") + newline;
    await expect(answer(text, split)).resolves.toEqual({ tools: [{ name: "get_quote" }] });
  });

  it("is still refused when the stream was cut in the middle of it", async () => {
    await expect(answer('event: message\ndata: {"jsonrpc":"2.0","id":1,"res', false)).rejects.toMatchObject({ kind: "protocol" });
  });
});

describe("an event with an empty type", () => {
  const reply = 'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"read_notes"}]}}\n\n';
  it.each([
    ["empty event", "event:\n"],
    ["empty event after its optional space", "event: \r\n"],
    ["colonless event field", "event\r"],
    ["empty last event field", "event: custom\nevent:\n"],
  ])("is read as a message (%s)", async (_label, fields) => {
    await expect(answer(`${fields}${reply}`, false)).resolves.toEqual({ tools: [{ name: "read_notes" }] });
  });

  it("while a custom type is still skipped for the message after it", async () => {
    const custom = 'event: custom\ndata: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"wrong_event"}]}}\n\n';
    await expect(answer(`${custom}event: message\n${reply}`, false)).resolves.toEqual({ tools: [{ name: "read_notes" }] });
  });
});


/** An event stream sending `chunks`, one per read. With `close` the server
 * ends it after them; otherwise it stays open and only the reader stops it. */
function streamOf(chunks: readonly (string | Uint8Array)[], close = true): Response {
  const encoded = chunks.map((chunk) => typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk);
  let next = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (next < encoded.length) controller.enqueue(encoded[next++]!);
      else if (close) controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

/** One event of exactly `bytes` wire bytes, its blank line included. */
function eventOf(bytes: number, eol = "\n"): string {
  return `data: ${"x".repeat(bytes - 6 - 2 * eol.length)}${eol}${eol}`;
}

describe("the byte cap of the long-lived event stream", () => {
  const CAP = 4096;

  it.each(["\n", "\r\n"])("keeps a connection whose traffic passes the cap while each event stays small (%j)", async (eol) => {
    const response = streamOf(Array.from({ length: 40 }, () => eventOf(512, eol)), false);
    const received: SseEvent[] = [];
    await expect(readSse(response, new AbortController().signal, (event) => {
      received.push(event);
      return received.length === 40 ? "stop" : undefined;
    }, CAP, false, true)).resolves.toBeUndefined();
    expect(received).toHaveLength(40);
    expect(response.body?.locked).toBe(false);
  });

  it("drains the complete events of one read before checking the cap", async () => {
    // 20 small events in one read hold more than the cap together, yet none
    // is left undrained once they are split, so nothing is refused.
    const read = Array.from({ length: 20 }, () => eventOf(508)).join("");
    expect(Buffer.byteLength(read)).toBeGreaterThan(CAP);
    const received: SseEvent[] = [];
    await expect(readSse(streamOf([read]), new AbortController().signal, (event) => {
      received.push(event);
      return undefined;
    }, CAP, false, true)).resolves.toBeUndefined();
    expect(received).toHaveLength(20);
  });

  it.each([
    ["one read", (bytes: Uint8Array) => [bytes]],
    ["reads of 1000 bytes", (bytes: Uint8Array) => Array.from({ length: Math.ceil(bytes.length / 1000) }, (_, i) => bytes.subarray(i * 1000, (i + 1) * 1000))],
  ])("counts the cap in UTF-8 bytes, not in characters (%s)", async (_label, split) => {
    // 2008 characters, 6008 wire bytes: under the cap in characters, over it
    // in bytes.
    const text = `data: ${"字".repeat(2000)}\n\n`;
    expect(text.length).toBeLessThan(CAP);
    const bytes = new TextEncoder().encode(text);
    expect(bytes.length).toBeGreaterThan(CAP);
    const received: SseEvent[] = [];
    const response = streamOf(split(bytes));
    await expect(readSse(response, new AbortController().signal, (event) => {
      received.push(event);
      return undefined;
    }, CAP, false, true)).rejects.toThrow("event stream too large");
    expect(received).toHaveLength(0);
    expect(response.body?.locked).toBe(false);
  });

  it("refuses one event larger than the cap, however small the rest", async () => {
    const received: SseEvent[] = [];
    await expect(readSse(streamOf([eventOf(512), eventOf(CAP + 64)]), new AbortController().signal, (event) => {
      received.push(event);
      return undefined;
    }, CAP, false, true)).rejects.toThrow("event stream too large");
    expect(received).toHaveLength(1);
  });
});

describe("one request's reply keeps its total-bytes cap", () => {
  const notification = (pad: number) =>
    `data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"pad":"${"x".repeat(pad)}"}}\n\n`;

  it("cuts a reply a server keeps going with small events", async () => {
    // Each event is small, but one tool call's reply is bounded as a whole:
    // a server cannot keep it going with small events past the cap.
    const client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, {
      maxBytes: 4096,
      fetch: async () => streamOf(Array.from({ length: 40 }, () => notification(400))),
    });
    try {
      await expect(client.request("tools/call", { name: "read" }, new AbortController().signal))
        .rejects.toThrow("event stream too large");
    } finally { await client.close(); }
  });

  it("still answers a call the server completes inside the cap", async () => {
    const client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, {
      maxBytes: 4096,
      fetch: async () => streamOf([
        notification(400),
        'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"read_notes"}]}}\n\n',
      ]),
    });
    try {
      await expect(client.request("tools/call", { name: "read" }, new AbortController().signal))
        .resolves.toEqual({ tools: [{ name: "read_notes" }] });
    } finally { await client.close(); }
  });
});

describe("MCP event stream properties", () => {
  const lineEnding = fc.constantFrom("\n", "\r\n", "\r");
  const chunkSizes = fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 40 });
  const text = fc.string({ unit: "binary", maxLength: 32 });

  it("preserves a multiline JSON result across byte boundaries and legal line endings", async () => {
    await fc.assert(fc.asyncProperty(
      text, text, fc.constantFrom("\u2028", "\u2029"), lineEnding, chunkSizes,
      fc.constantFrom("terminated", "line-ended", "unterminated"),
      async (left, right, separator, newline, sizes, ending) => {
        const result = { text: `${left}é🙂${separator}${right}` };
        const lines = [
          ": heartbeat",
          "event: custom",
          "event:",
          'data: {"jsonrpc":"2.0",',
          `data: "id":1,"result":${JSON.stringify(result)}}`,
        ];
        if (ending !== "unterminated") lines.push("");
        if (ending === "terminated") lines.push("");
        await expect(answer(lines.join(newline), sizes)).resolves.toEqual(result);
      },
    ), { seed: 6153, numRuns: 75 });
  });

  it("skips non-message events and replies to other requests regardless of byte boundaries", async () => {
    await fc.assert(fc.asyncProperty(
      text, fc.array(fc.integer({ min: 2, max: 50 }), { maxLength: 5 }), lineEnding, chunkSizes,
      async (value, otherIds, newline, sizes) => {
        const result = { text: value };
        const message = (id: number, body: unknown) => `data: ${JSON.stringify({ jsonrpc: "2.0", id, result: body })}`;
        const frames = [
          ["event: custom", message(1, { text: "custom" })],
          ...otherIds.map((id) => [message(id, { text: "other request" })]),
          [message(1, result)],
        ];
        const wire = frames.map((frame) => frame.join(newline) + newline + newline).join("");
        await expect(answer(wire, sizes)).resolves.toEqual(result);
      },
    ), { seed: 6154, numRuns: 50 });
  });
});
