import { afterEach, expect, it, vi } from "vitest";

import { callTool } from "./agents-call.ts";
import { createHarnessClient } from "./agents-client.ts";

afterEach(() => vi.unstubAllGlobals());

const context = { botId: "b", threadId: "t", depth: 0, externalRuntime: false, coordinating: false, client: createHarnessClient("http://127.0.0.1:1", "token") } as never;

it.each([
  ["memory_update", { action: "append", text: "x" }],
  ["memory_log", { text: "x" }],
  ["memory_record_add", { id: "r", text: "x" }],
  ["rules_update", { action: "append", text: "x" }],
  ["docs_update", { action: "write", path: "docs/a.md", text: "x" }],
  ["save_team_memory", { kind: "term", name: "n", detail: "d" }],
  ["group_memory_update", { action: "append", text: "x" }],
  ["rename_thread", { title: "x" }],
  ["add_mcp_server", { action: "from_spec", name: "x", spec: "{}" }],
  ["add_mcp_server", { name: "x", url: "https://x.example.test" }],
])("%s answers that the person decides, not that it was done nor that it failed", async (name, args) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ waiting: true, code: "waits_for_person", text: "Not done yet." }), { status: 202 })));
  expect(await callTool(name, args, context)).toEqual({ text: "Not done yet." });
});
