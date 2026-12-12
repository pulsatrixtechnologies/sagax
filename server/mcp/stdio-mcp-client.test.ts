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

// #7429: an MCP server pi starts is spawned without the sign-ins. This test
// reads the spawn options the client builds and fails if the stdio client
// starts importing the pi extension for the sign-in list again.
it("spawns an MCP server without the sign-ins", () => {
  const original = process.env.ANTHROPIC_OAUTH_TOKEN;
  process.env.ANTHROPIC_OAUTH_TOKEN = "sk-ant-oat01-fake-sign-in-value-000000000000000003";
  try {
    server();
    new StdioMcp({ command: "fixture", args: [], env: { OTHER: "kept" } });
    const options = spawn.mock.calls.at(-1)?.[2] as { env: Record<string, string | undefined> };
    // Not only dropped: the sign-in list must come from a module below the
    // client, not from the pi extension, which would close a cycle (#7429).
    expect(options.env).not.toHaveProperty("ANTHROPIC_OAUTH_TOKEN");
    expect(options.env.OTHER).toBe("kept");
  } finally {
    if (original === undefined) delete process.env.ANTHROPIC_OAUTH_TOKEN;
    else process.env.ANTHROPIC_OAUTH_TOKEN = original;
  }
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
