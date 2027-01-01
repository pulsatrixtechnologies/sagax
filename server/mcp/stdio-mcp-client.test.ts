import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";

import { StdioMcp } from "./stdio-mcp-client.ts";
import { probeMcpServer } from "./mcp-probe.ts";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("../process/spawn-helper.ts", () => ({ spawnChild: spawn }));
vi.mock("../procs.ts", () => ({ spawnCli: spawn, killCliTree: vi.fn() }));
vi.mock("./mcp-http.ts", async (original) => ({
  ...await original<typeof import("./mcp-http.ts")>(),
  MAX_REMOTE_MCP_BYTES: 128,
}));

function server() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(), stdin: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
  });
  spawn.mockReturnValueOnce(child);
  return child;
}

const spec = { command: "fixture", args: [], env: {}, enabled: false };
const reply = '{"id":1,"result":{"tools":[]}}';

it("recovers discovery after a failed reconnect and ignores late close events", async () => {
  const original = server();
  const failed = server();
  const replacement = server();
  const client = new StdioMcp(spec);
  try {
    const init = client.init();
    original.stdout.write('{"id":1,"result":{}}\n');
    await init;
    original.emit("close", 1);

    const listing = client.listTools();
    failed.stdout.write('{"id":2,"error":{"message":"unavailable"}}\n');
    await expect(listing).rejects.toThrow("unavailable");
    expect(failed.kill).toHaveBeenCalledOnce();

    const retry = client.listTools();
    failed.emit("close", 1);
    replacement.stdin.on("data", (chunk) => {
      const { method, id } = JSON.parse(chunk.toString());
      if (method === "tools/list") replacement.stdout.write(JSON.stringify({ id, result: { tools: [] } }) + "\n");
    });
    replacement.stdout.write('{"id":3,"result":{}}\n');
    await expect(retry).resolves.toEqual([]);
    expect(client.toolsVersion()).toBe(1);
  } finally {
    client.dispose();
  }
});

it.each(["exit", "end"])("drains the last Pi response with %s first", async (first) => {
  const child = server();
  const client = new StdioMcp(spec);
  const pending = client.listTools();
  child.stdout.write(reply.slice(0, 10));
  if (first === "exit") child.emit("exit", 0);
  child.stdout.write(reply.slice(10));
  child.stdout.emit("end");
  if (first === "end") child.emit("exit", 0);
  child.emit("close", 0);
  await expect(pending).resolves.toEqual([]);
});

it("rejects unanswered Pi calls when the child closes", async () => {
  const child = server();
  const pending = new StdioMcp(spec).listTools();
  child.emit("exit", 1);
  child.emit("close", 1);
  await expect(pending).rejects.toThrow("exited (code 1)");
});

it.each(["\n", ""])("rejects excess probe output before delivery or flush (ending %j)", async (ending) => {
  const child = server();
  const pending = probeMcpServer(spec);
  child.stdout.write('{"id":1,"result":{}}\n');
  child.stdout.write('{"id":2,"result":{"tools":[]}}' + " ".repeat(90) + ending);
  child.stdout.emit("end");
  await expect(pending).resolves.toEqual({ ok: false, error: "The command did not return a valid MCP tools list." });
});

it("does not flush an earlier partial reply when the next chunk exceeds the probe cap", async () => {
  const child = server();
  const pending = probeMcpServer(spec);
  child.stdout.write('{"id":1,"result":{}}\n{"id":2,"result":{"tools":[]}}');
  child.stdout.write(" ".repeat(90));
  await expect(pending).resolves.toEqual({ ok: false, error: "The command did not return a valid MCP tools list." });
});

/** What `callTool` hands the model for the tools/call `result` a server answered. */
async function called(result: unknown) {
  const child = server();
  const pending = new StdioMcp(spec).callTool("show", {});
  child.stdout.write(`${JSON.stringify({ id: 1, result })}\n`);
  return pending;
}

it("keeps every block of a tool result readable, in the order the server sent them", async () => {
  const page = { type: "image", data: "cGFnZQ==", mimeType: "image/png" };
  const result = await called({ content: [
    { type: "text", text: "First page" },
    page,
    { type: "text", text: "Second page" },
    { type: "resource", resource: { uri: "memo://notes", mimeType: "text/plain", text: "notes body" } },
    { type: "resource", resource: { uri: "memo://scan", mimeType: "image/jpeg", blob: "c2Nhbg==" } },
    { type: "resource", resource: { uri: "memo://plan.pdf", mimeType: "application/pdf", blob: "cGxhbg==" } },
    { type: "resource_link", name: "plan", uri: "memo://plan" },
    { type: "audio", data: "dm9pY2U=", mimeType: "audio/mpeg" },
    { type: "sketch", strokes: 3 },
    { type: "image", data: 5, mimeType: "image/png" },
    "nonsense",
  ] });
  expect(result).toEqual({ isError: false, content: [
    { type: "text", text: "First page" },
    page,
    { type: "text", text: "Second page\nnotes body" },
    { type: "image", data: "c2Nhbg==", mimeType: "image/jpeg" },
    { type: "text", text: [
      "[binary resource memo://plan.pdf (application/pdf) omitted]",
      "plan: memo://plan",
      "[audio audio/mpeg omitted]",
      "[unsupported MCP content sketch]",
      "[unsupported MCP content image]",
      "[unsupported MCP content]",
    ].join("\n") },
  ] });
});

it("cuts text over its bound once, with the images after it", async () => {
  const page = { type: "image", data: "cGFnZQ==", mimeType: "image/png" };
  const result = await called({ content: [{ type: "text", text: "intro" }, page, { type: "text", text: "x".repeat(60 * 1024) }] });
  expect(result.content).toEqual([{ type: "text", text: expect.stringMatching(/^intro\nx+\n\n\[MCP output truncated: 50KB limit/) }, page]);
});

it("shows a structured result that has no content blocks as its JSON, and says when a result is empty", async () => {
  expect((await called({ structuredContent: { total: 2 } })).content).toEqual([{ type: "text", text: '{\n  "total": 2\n}' }]);
  expect((await called({ content: [] })).content).toEqual([{ type: "text", text: "(empty result)" }]);
  expect((await called({ content: [{ type: "image", data: "cGFnZQ==", mimeType: "image/png" }] })).content).toEqual([{ type: "image", data: "cGFnZQ==", mimeType: "image/png" }]);
});

it("reports the saved binary resource to Pi", async () => {
  const folder = mkdtempSync(join(tmpdir(), "mcp-file-"));
  try {
    const child = server();
    const pending = new StdioMcp(spec).callTool("show", {}, undefined, folder);
    const content = [{ type: "resource", resource: { uri: "memo://plan.pdf", blob: "cGxhbg==" } }];
    child.stdout.write(JSON.stringify({ id: 1, result: { content } }) + "\n");
    const result = await pending;
    const dir = join(folder, "mcp-results");
    const path = join(dir, readdirSync(dir)[0]);
    expect(readFileSync(path, "utf8")).toBe("plan");
    expect(result.content).toEqual([{ type: "text", text: expect.stringContaining(path) }]);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

it("accepts a desktop write reply after ten minutes of sleep", async () => {
  vi.useFakeTimers();
  try {
    const child = server();
    const client = new StdioMcp({ ...spec, env: { SAGAX_TOOL_SERVER: "sagax-desktop" } });
    const pending = client.callTool("write_file", {}).catch(error => String(error));
    await vi.advanceTimersByTimeAsync(721_000);
    child.stdout.write('{"id":1,"result":{"content":[{"type":"text","text":"returned"}]}}\n');
    expect(await pending).toMatchObject({ content: [{ text: "returned" }] });
  } finally { vi.useRealTimers(); }
});

it.each([["sagax-desktop", "read_file"], ["other", "write_file"]])("keeps the ordinary timeout for %s %s", async (name, tool) => {
  vi.useFakeTimers();
  try {
    server();
    const client = new StdioMcp({ ...spec, env: { SAGAX_TOOL_SERVER: name } });
    const pending = client.callTool(tool, {}).catch(error => String(error));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(await pending).toContain("timed out");
  } finally { vi.useRealTimers(); }
});
