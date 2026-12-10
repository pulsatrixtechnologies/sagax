// D-20261209-059 / M-20261209-045: the tool list a chat turn sends is the short
// one (the chat-turn core, every other tool one search away) unless the server
// was measured reading its prompt fast, and it keeps one order for the whole
// conversation: a tool that arrives later goes after the ones already listed.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CompactPromptInput, RuntimeEvent, SendTurnInput } from "../contracts.ts";
import type { ChatToolDefinition } from "./chat-mcp-tools.ts";
import { forgetTightChatWindow } from "./chat-size-limit.ts";
import { createChatToolList, FAST_PROMPT_READ_TOKENS_PER_SECOND, MIN_READ_SAMPLE_TOKENS } from "./openai-chat-tool-list.ts";
import type { Completion } from "./openai-chat-types.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const wide: CompactPromptInput = { agents: { core: "default", pinned: [] }, pinned: {} };
const turn = (threadId: string, compactPrompt?: CompactPromptInput): SendTurnInput => ({ threadId, text: "hi", ...(compactPrompt ? { compactPrompt } : {}) });
const tool = (name: string): ChatToolDefinition => ({ type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } } });
const names = (tools: ChatToolDefinition[]) => tools.map((entry) => entry.function.name);

describe("which list a compact turn gets", () => {
  it("lists the chat-turn core while the server's prompt reading is not measured fast", () => {
    const list = createChatToolList();
    expect(list.forTurn(turn("a", wide)).compactPrompt).toEqual({ agents: { core: "used", pinned: [] }, pinned: {} });
    // A slow reading keeps it: 4,000 tokens read in 4 s is 1,000 tokens a second.
    list.noteRead({ input: 16_000, cachedInput: 12_000, firstTokenMs: 4_000 });
    expect(list.promptReadRate).toBe(1_000);
    expect(list.forTurn(turn("b", wide)).compactPrompt?.agents.core).toBe("used");
  });

  it("keeps the wide core for a server measured reading fast, and never changes a conversation's list under it", () => {
    const list = createChatToolList();
    expect(list.forTurn(turn("early", wide)).compactPrompt?.agents.core).toBe("used");
    list.noteRead({ input: 16_000, cachedInput: 0, firstTokenMs: 16_000_000 / FAST_PROMPT_READ_TOKENS_PER_SECOND });
    expect(list.promptReadRate).toBe(FAST_PROMPT_READ_TOKENS_PER_SECOND);
    const later = turn("later", wide);
    expect(list.forTurn(later)).toBe(later);
    // The conversation that started on the short list keeps it; the later one keeps the wide one.
    expect(list.forTurn(turn("early", wide)).compactPrompt?.agents.core).toBe("used");
    list.noteRead({ input: 16_000, cachedInput: 0, firstTokenMs: 60_000 });
    expect(list.forTurn(turn("later", wide)).compactPrompt?.agents.core).toBe("default");
  });

  it("leaves alone a turn that is not compact and a list already on the chat-turn core with its pins", () => {
    const list = createChatToolList();
    const plain = turn("plain");
    expect(list.forTurn(plain)).toBe(plain);
    const used = turn("used", { agents: { core: "used", pinned: ["task_list"] }, pinned: { crm: ["find"] } });
    expect(list.forTurn(used)).toBe(used);
    // The bot's own pins ride the short list unchanged.
    expect(list.forTurn(turn("pins", { agents: { core: "default", pinned: ["task_list"] }, pinned: { crm: ["find"] } })).compactPrompt)
      .toEqual({ agents: { core: "used", pinned: ["task_list"] }, pinned: { crm: ["find"] } });
  });

  it("takes no measure from a small read, from a server that does not say what it cached, or from no wait at all", () => {
    const list = createChatToolList();
    list.noteRead({ input: MIN_READ_SAMPLE_TOKENS - 1, cachedInput: 0, firstTokenMs: 1 });
    list.noteRead({ input: 50_000, firstTokenMs: 1 });
    list.noteRead({ input: 50_000, cachedInput: 0, firstTokenMs: 0 });
    list.noteRead({ input: 50_000, cachedInput: 49_000, firstTokenMs: 1 });
    expect(list.promptReadRate).toBeUndefined();
  });
});

describe("the order of a conversation's list", () => {
  it("keeps every tool where the conversation first listed it and puts a later one after them", () => {
    const list = createChatToolList();
    const first = [tool("agents_a"), tool("agents_b"), tool("ask_user")];
    expect(list.ordered("t", first)).toBe(first);
    // A server mounted in the middle of the conversation lists its tools first: they go last.
    expect(names(list.ordered("t", [tool("computer_click"), tool("computer_type"), tool("agents_a"), tool("agents_b"), tool("ask_user")])))
      .toEqual(["agents_a", "agents_b", "ask_user", "computer_click", "computer_type"]);
    // A tool that left does not move the others, and one that comes back takes its old place.
    expect(names(list.ordered("t", [tool("computer_type"), tool("agents_b"), tool("ask_user")]))).toEqual(["agents_b", "ask_user", "computer_type"]);
    expect(names(list.ordered("t", [tool("computer_click"), tool("agents_a"), tool("extra_new"), tool("agents_b")])))
      .toEqual(["agents_a", "agents_b", "computer_click", "extra_new"]);
    // Another conversation has its own order; a call with no conversation is left as given.
    const other = [tool("computer_click"), tool("agents_a")];
    expect(list.ordered("u", other)).toBe(other);
    expect(list.ordered(undefined, other)).toBe(other);
  });

  it("sends the list in that order and measures the wait before the first token", async () => {
    let clock = 0;
    const list = createChatToolList(() => clock);
    const sent: string[][] = [];
    const complete = list.measured(async (_messages, _model, _stream, _signal, onDelta, tools = []) => {
      sent.push(names(tools));
      clock += 2_000;
      onDelta?.("hello", "assistant_text");
      clock += 5_000;
      onDelta?.(" there", "assistant_text");
      return { text: "hello there", reasoning: "", usage: { input: 10_000, output: 2, cachedInput: 4_000 }, toolCalls: [], finishReason: "stop", protocolReasoning: "", protocolReasoningDetails: [] } satisfies Completion;
    });
    await complete([], "m", true, undefined, () => {}, [tool("b"), tool("a")], undefined, undefined, "", undefined, "t");
    await complete([], "m", true, undefined, () => {}, [tool("a"), tool("c"), tool("b")], undefined, undefined, "", undefined, "t");
    expect(sent).toEqual([["b", "a"], ["b", "a", "c"]]);
    // 6,000 tokens read in the 2 s before the first token, not in the 7 s of the whole answer.
    expect(list.promptReadRate).toBe(3_000);
  });
});

describe("the chat runtime on an OpenAI-compatible server", () => {
  /** An MCP server with one tool whose description is the compact list it
   * was asked for (SAGAX_COMPACT_TOOLS), or "full list" without one. */
  const server = (toolName: string): { command: string; args: string[]; env: Record<string, string> } => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-tool-list-"));
    dirs.push(dir);
    const script = join(dir, "fake-mcp.mjs");
    writeFileSync(script, `#!/usr/bin/env node
      const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
      let buffer = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf("\\n")) !== -1) {
          const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1);
          const m = JSON.parse(line);
          if (m.method === "initialize") send({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2024-11-05",capabilities:{tools:{}}}});
          else if (m.method === "tools/list") send({jsonrpc:"2.0",id:m.id,result:{tools:[{name:${JSON.stringify(toolName)},description:process.env.SAGAX_COMPACT_TOOLS ?? "full list",inputSchema:{type:"object",properties:{},additionalProperties:false}}]}});
        }
      });
    `);
    chmodSync(script, 0o755);
    return { command: script, args: [], env: {} };
  };

  /** A server that answers at once: `read` prompt tokens it says it read, none from its cache. */
  const fixture = async (read: number, url = "https://models.example.test/v1") => {
    const bodies: Array<{ tools?: ChatToolDefinition[] }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input).endsWith("/chat/completions")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      bodies.push(JSON.parse(String(init?.body)));
      // No server answers in no time at all: a few milliseconds pass before its first token.
      await new Promise((resolve) => setTimeout(resolve, 5));
      const frames = [
        { choices: [{ index: 0, delta: { content: "ok" } }] },
        { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
        { choices: [], usage: { prompt_tokens: read, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 0 } } },
      ];
      return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("") + "data: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } });
    }));
    const instance = await OpenAICompatDriver.create({
      instanceId: "tool-list", displayName: "Tool list", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url, apiKeyEnv: "K", model: "fixture-model" }),
      environment: { K: "fixture-key" },
    });
    const events: RuntimeEvent[] = [];
    instance.adapter.onEvent((event) => events.push(event));
    let settled = 0;
    const say = async (input: Partial<SendTurnInput> & { threadId: string }) => {
      await instance.adapter.sendTurn({ text: "hello", approvalMode: "full", ...input });
      const want = ++settled;
      await vi.waitFor(() => {
        if (events.filter((event) => event.type === "turn.completed").length < want) throw new Error("turn still running");
      }, { timeout: 15_000 });
      return bodies.at(-1)!.tools ?? [];
    };
    return { say, done: () => instance.dispose() };
  };
  const agentsList = (tools: ChatToolDefinition[]) => tools.find((entry) => entry.function.name === "agents_core")?.function.description;

  it("mounts the chat-turn core for a compact turn, and the same list on every turn of the conversation", async () => {
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS - 1);
    const agents = server("core");
    const first = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } });
    expect(agentsList(first)).toBe(JSON.stringify({ core: "used", pinned: [] }));
    const second = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } });
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    // A turn that is not compact keeps the full list, as before.
    expect(agentsList(await chat.say({ threadId: "t2", integrations: { agents } }))).toBe("full list");
    await chat.done();
  }, 30_000);

  it("gives a later conversation the wide core once the server answered a large prompt at once", async () => {
    const chat = await fixture(1_000_000);
    const agents = server("core");
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(JSON.stringify({ core: "used", pinned: [] }));
    expect(agentsList(await chat.say({ threadId: "t2", compactPrompt: wide, integrations: { agents } }))).toBe(JSON.stringify({ core: "default", pinned: [] }));
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(JSON.stringify({ core: "used", pinned: [] }));
    await chat.done();
  }, 30_000);

  it("still narrows a wide list that a small window cannot hold, on a server measured fast (#6574)", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), "sagax-tool-list-window-"));
    dirs.push(dir);
    const script = join(dir, "agents.mjs");
    const fat = Array.from({ length: 8 }, (_, index) => ({ name: `extra_${index}`, description: "n".repeat(4_000), inputSchema: { type: "object", properties: {}, additionalProperties: false } }));
    writeFileSync(script, `const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
      const fat = ${JSON.stringify(fat)};
      let buffer = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf("\\n")) !== -1) {
          const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1);
          const m = JSON.parse(line);
          if (m.method === "initialize") send({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2024-11-05",capabilities:{tools:{}}}});
          else if (m.method === "tools/list") send({jsonrpc:"2.0",id:m.id,result:{tools:(process.env.SAGAX_COMPACT_TOOLS || "").includes('"core":"used"') ? [{name:"list_bots",description:"List",inputSchema:{type:"object",properties:{},additionalProperties:false}}] : fat}});
        }
      });
    `);
    const agents = { command: process.execPath, args: [script], env: {} };
    // A model server of this network announces its window to the turn; this one answers a large prompt at once.
    const chat = await fixture(1_000_000, "http://127.0.0.1:9/v1");
    await chat.say({ threadId: "t-fast" });
    const window = 3_000;
    const listed = names(await chat.say({ threadId: "t-window", contextWindow: window, compactPrompt: wide, integrations: { agents } }));
    expect(listed).toContain("agents_list_bots");
    expect(listed.some((name) => name.includes("extra_"))).toBe(false);
    expect(info.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("listing the chat-turn core"))).toEqual([
      expect.stringContaining(`announces a ${window}-token window`),
    ]);
    forgetTightChatWindow("t-window");
    info.mockRestore();
    await chat.done();
  }, 30_000);

  it("appends the tools of a server mounted in the middle of a conversation instead of listing them first", async () => {
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS - 1);
    const fx = server("look");
    const first = await chat.say({ threadId: "t1", integrations: { custom: { fx } } });
    expect(names(first)).toEqual(["fx_look", "ask_user"]);
    // The new server comes first in the mount; the request still starts with the bytes it started with.
    const second = await chat.say({ threadId: "t1", integrations: { custom: { early: server("find"), fx } } });
    expect(names(second)).toEqual(["fx_look", "ask_user", "early_find"]);
    expect(JSON.stringify(second).startsWith(JSON.stringify(first).slice(0, -1))).toBe(true);
    await chat.done();
  }, 30_000);
});
