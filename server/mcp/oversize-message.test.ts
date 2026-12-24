// #9768: a message over the size limit is skipped whole, and only the request
// it answered fails, with a size error. The connection stays.
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";

import { RemoteMcpClient } from "./mcp-http.ts";
import { MessageEnvelope } from "./oversize-message.ts";
import { createStdioFrameReader } from "./stdio-frame-reader.ts";
import { StdioMcp } from "./stdio-mcp-client.ts";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("../process/spawn-helper.ts", () => ({ spawnChild: spawn }));

const read = (text: string, size = 3) => {
  const envelope = new MessageEnvelope();
  for (let at = 0; at < text.length; at += size) envelope.push(text.slice(at, at + size));
  return envelope.result();
};

it("reads the id and method of a message without keeping it, wherever they sit", () => {
  expect(read('{"jsonrpc":"2.0","id":7,"result":{"id":1,"method":"x"}}')).toEqual({ id: 7, method: false });
  expect(read('{"result":{"text":"\\"id\\": 3, }]"},"jsonrpc":"2.0","id":12}')).toEqual({ id: 12, method: false });
  expect(read('event: message\ndata: {"id":"a-1","method":"sampling/createMessage"}')).toEqual({ id: "a-1", method: true });
  expect(read('{"method":"notifications/message","params":{"id":4}}')).toEqual({ id: undefined, method: true });
  expect(read('[{"id":4,"result":{}}]')).toEqual({ id: undefined, method: false });
  // A text id stays text: as a number it would name one of this client's requests.
  expect(read('{"id":"1","method":"sampling/createMessage"}')).toEqual({ id: "1", method: true });
  expect(read('{"method":"ping","id":"2"}')).toEqual({ id: "2", method: true });
});

it("drops an oversized stdio frame and keeps delivering the next ones", () => {
  const frames: string[] = [];
  const dropped: unknown[] = [];
  const closed = vi.fn();
  const reader = createStdioFrameReader({
    onFrame: (frame) => { frames.push(frame); },
    onClose: closed,
    maxFrameBytes: 32,
    onOversizedFrame: (envelope) => { dropped.push(envelope); },
  });
  const big = `{"result":"${"é".repeat(100)}","id":2}\n`;
  const bytes = Buffer.from(`{"id":1}\n${big}{"id":3}\n`);
  for (let at = 0; at < bytes.length; at += 7) reader.write(bytes.subarray(at, at + 7));
  expect(frames).toEqual(['{"id":1}', '{"id":3}']);
  expect(dropped).toEqual([{ id: 2, method: false }]);
  expect(closed).not.toHaveBeenCalled();
});

function server(answer: (id: number) => string) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(), stdin: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
  });
  child.stdin.on("data", (chunk) => {
    const { id } = JSON.parse(chunk.toString()) as { id: number };
    const bytes = Buffer.from(`${answer(id)}\n`);
    for (let at = 0; at < bytes.length; at += 65_536) child.stdout.write(bytes.subarray(at, at + 65_536));
  });
  spawn.mockReturnValueOnce(child);
  return child;
}

it("rebuilds a large stdio object intact, and an over-limit one fails alone with a size error", async () => {
  const large = "é".repeat(200_000);
  const sizes = [large, "x".repeat(33 * 1024 * 1024), "small"];
  const child = server((id) => JSON.stringify({ result: { tools: [{ name: "t", description: sizes[id - 1] }] }, jsonrpc: "2.0", id }));
  const client = new StdioMcp({ command: "fixture", args: [], env: {} });
  try {
    expect((await client.listTools())[0]!.description).toBe(large);
    await expect(client.listTools()).rejects.toThrow("too large: over the 32 MiB limit");
    expect(child.kill).not.toHaveBeenCalled();
    expect((await client.listTools())[0]!.description).toBe("small");
  } finally {
    client.dispose();
  }
});

const oneLine = (fields: string) => `data: {${fields},"jsonrpc":"2.0","id":1}`;
// JSON laid out over several data lines, the id last.
const manyLines = (fields: string) => `data: {\ndata:   ${fields},\ndata:   "jsonrpc": "2.0",\ndata:   "id": 1\ndata: }`;

it.each([
  [64, "one line", oneLine], [100_000, "one line", oneLine],
  [7, "several lines", manyLines], [100_000, "several lines", manyLines],
])("on a shared event stream, fails only the over-limit request (reads of %i bytes, %s)", async (size, _layout, event) => {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  let opened = 0;
  const send = (text: string) => {
    const bytes = new TextEncoder().encode(text);
    for (let at = 0; at < bytes.length; at += size) stream.enqueue(bytes.subarray(at, at + size));
  };
  const asked: number[] = [];
  const client = new RemoteMcpClient({ type: "sse", url: "https://fixture.example/sse", headers: {} }, {
    maxBytes: 4096,
    fetch: async (_url, init) => {
      if (init?.method === "GET") {
        opened += 1;
        const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; send("event: endpoint\ndata: /post\n\n"); } });
        return new Response(body, { headers: { "content-type": "text/event-stream" } });
      }
      const { id } = JSON.parse(String(init?.body)) as { id: number };
      asked.push(id);
      return new Response(null, { status: 202 });
    },
  });
  try {
    const signal = new AbortController().signal;
    const big = client.request("tools/call", { name: "big" }, signal);
    const other = client.request("tools/call", { name: "other" }, signal);
    const refused = expect(big).rejects.toThrow("too large: over the 4096 byte limit");
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    send(`event: message\n${event(`"result":"${"x".repeat(9000)}"`)}\n\n`);
    send(`event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"text":"${"y".repeat(3000)}"}}\n\n`);
    await refused;
    await expect(other).resolves.toEqual({ text: "y".repeat(3000) });
    expect(opened).toBe(1);
  } finally { await client.close(); }
});
