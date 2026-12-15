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


describe("the byte limit of a long-lived event stream", () => {
  /** A stream that yields `events` events of `dataLength` data bytes each,
   * then stays open (the connector's long-lived stream does not end). */
  function openStream(events: number, dataLength: number): Response {
    const unit = new TextEncoder().encode(`data: ${"x".repeat(dataLength - 6)}\n\n`);
    let emitted = 0;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        while (emitted < events) {
          if (emitted * unit.byteLength > 4096) return;
          controller.enqueue(unit);
          emitted += 1;
        }
      },
      pull(controller) {
        // Never close and never end the stream on its own: a live connector
        // keeps its stream open, so only the reader stops it.
        if (emitted < events) {
          controller.enqueue(unit);
          emitted += 1;
        }
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  }

  it("keeps a connection whose total traffic passes the cap while each event stays small", async () => {
    // The cap bounds one event's memory, not the connection's whole life: a
    // busy long-lived connector is never cut once its total passes the cap,
    // as long as no single event grows near it.
    // Reason for the changed call: the long-lived stream is a mode now,
    // passed as perEventLimit.
    const response = openStream(500, 512);
    const received: SseEvent[] = [];
    const stop = new AbortController();
    const reading = readSse(response, stop.signal, (event) => {
      received.push(event);
      return received.length === 20 ? "stop" : undefined;
    }, 4096, false, true);
    await expect(reading).resolves.toBeUndefined();
    expect(received).toHaveLength(20);
    // The reader stopped the stream itself.
    expect(response.body?.locked).toBe(false);
  });

  it("still refuses one event larger than the cap, however small the rest", async () => {
    const response = openStream(2, 4096 + 64);
    const received: SseEvent[] = [];
    // Reason for the changed call: the long-lived stream is a mode now,
    // passed as perEventLimit.
    await expect(readSse(response, new AbortController().signal, (event) => {
      received.push(event);
      return undefined;
    }, 4096, false, true)).rejects.toThrow("event stream too large");
    expect(received).toHaveLength(0);
    expect(response.body?.locked).toBe(false);
  });
});

describe("the cap counts wire bytes of the undrained tail", () => {
  /** A GET whose event stream starts with its endpoint event (an absolute
   * URL, so it stays on the fixture's origin), then yields `events`
   * complete events of `dataBytes` data bytes each. With `close`, the
   * stream closes after them, so the reader returns by itself; without it
   * the stream stays open, and only the reader stops it. */
  function sharedStream(endpoint: string, events: number, dataBytes: number, wide: boolean, close = false): ReadableStream<Uint8Array> {
    let left = events + 1;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (left === 0) { if (close) controller.close(); return; }
        left -= 1;
        controller.enqueue(new TextEncoder().encode(
          left === events
            ? `event: endpoint\ndata: ${endpoint}\n\n`
            : `data: ${(wide ? "字".repeat(dataBytes) : "x".repeat(dataBytes))}\n\n`,
        ));
      },
    });
  }

  it("measures the cap in UTF-8 bytes, not in code units", async () => {
    // A code unit is at most 3 bytes in UTF-8: an event of 3072 two-byte
    // characters passes a 4096 cap counted in code units, yet holds 6158
    // wire bytes, more than the cap allows.
    const events = 3;
    const response = new Response(sharedStream("https://fixture.example/messages", events, 3072, true), {
      headers: { "content-type": "text/event-stream" },
    });
    const eventWireBytes = Buffer.byteLength(`data: ${"字".repeat(3072)}\n\n`, "utf8");
    // Each event really stays under the cap in code units and passes it in
    // wire bytes.
    expect(6 + 3072).toBeLessThanOrEqual(4096);
    expect(eventWireBytes).toBeGreaterThan(4096);
    await expect(readSse(response, new AbortController().signal, () => undefined, 4096))
      .rejects.toThrow("event stream too large");
    expect(response.body?.locked).toBe(false);
  });

  it("keeps events already read from counting against the cap", async () => {
    // The check runs on the undrained tail only: many small complete
    // events, drained as they arrive, never count against the cap, so the
    // reader keeps going to the end of the stream.
    // Reason for the changed call: the cap is per event now for the
    // long-lived stream, so this call passes that mode.
    const events = 40;
    const response = new Response(sharedStream("https://fixture.example/messages", events, 512, false, true), {
      headers: { "content-type": "text/event-stream" },
    });
    const received: SseEvent[] = [];
    await expect(readSse(response, new AbortController().signal, (event) => {
      received.push(event);
      return undefined;
    }, 4096, false, true)).resolves.toBeUndefined();
    expect(received).toHaveLength(events + 1);
    expect(response.body?.locked).toBe(false);
  });
});

describe("one request's reply stays bounded", () => {
  /** A POST whose reply is an event stream of `events` complete events,
   * each of `dataBytes` data bytes; the stream never ends on its own. */
  function replyStream(events: number, dataBytes: number): ReadableStream<Uint8Array> {
    let left = events;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        // Never close and never end the stream on its own: only the reader
        // stops it, as a server keeping one tool call's reply open does.
        if (left-- > 0) controller.enqueue(new TextEncoder().encode(`data: ${"x".repeat(dataBytes)}\n\n`));
      },
    });
  }

  it("cuts a reply a hostile server holds open with small events", async () => {
    // A server may keep one tool call's reply open forever with small
    // events, each passed on and written while the call runs: once the
    // stream's traffic passes the cap, the reply is cut.
    const client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, {
      maxBytes: 4096,
      fetch: async () => new Response(replyStream(40, 512), { headers: { "content-type": "text/event-stream" } }),
    });
    try {
      await expect(client.request("tools/call", { name: "read" }, new AbortController().signal))
        .rejects.toThrow("event stream too large");
    } finally { await client.close(); }
  });

  it("still answers a call the server completes inside the cap", async () => {
    // The cut must not fall on a reply that finishes under the cap: the
    // total is a memory bound, not the connection's whole life.
    const text = 'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"read_notes"}]}}\n\n';
    const client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, {
      maxBytes: 4096,
      fetch: async () => new Response(replyStream(0, 512).pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.terminate(); },
        }),
      ), { headers: { "content-type": "text/event-stream" } }),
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
