// D-20261209-059 / M-20261209-045: a server that reads its prompt slowly is sent
// the short list (the chat-turn core and every tool the served prompt names,
// every other tool one search away); a provider that announces nothing and was
// never measured keeps the wide list it had. The list keeps one order for the
// whole conversation: a tool that arrives later goes after the ones listed.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { publicReceptionPrompt } from "../bots/public-reception.ts";
import { onDemandPromptText, systemPromptReference } from "../context/prompt-references.ts";
import type { CompactPromptInput, RuntimeEvent, SendTurnInput } from "../contracts.ts";
import * as systemPrompt from "../system-prompt.ts";
import { compactListed, compactToolsEnv, everyAgentToolName } from "./agents-catalog.ts";
import type { ChatToolDefinition } from "./chat-mcp-tools.ts";
import { forgetTightChatWindow } from "./chat-size-limit.ts";
import { createChatToolList, FAST_PROMPT_READ_TOKENS_PER_SECOND, MIN_READ_SAMPLE_TOKENS, READ_SAMPLES, shortToolList } from "./openai-chat-tool-list.ts";
import type { Completion } from "./openai-chat-types.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const wide: CompactPromptInput = { agents: { core: "default", pinned: [] }, pinned: {} };
const turn = (threadId: string, compactPrompt?: CompactPromptInput, model = "m"): SendTurnInput => ({ threadId, text: "hi", model, ...(compactPrompt ? { compactPrompt } : {}) });
const tool = (name: string): ChatToolDefinition => ({ type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } } });
const names = (tools: ChatToolDefinition[]) => tools.map((entry) => entry.function.name);
/** A reading at this many prompt tokens a second, with the cache figure a server gives. */
const reading = (rate: number) => ({ input: 16_000, cachedInput: 0, firstTokenMs: 16_000_000 / rate });
const SLOW = FAST_PROMPT_READ_TOKENS_PER_SECOND / 5;
const FAST = FAST_PROMPT_READ_TOKENS_PER_SECOND * 4;

describe("which list a compact turn gets", () => {
  it("keeps the wide list, the same turn as before, for a provider that announces nothing and was never measured", () => {
    const list = createChatToolList();
    const first = turn("a", wide);
    expect(list.forTurn(first)).toBe(first);
    const second = turn("b", wide);
    expect(list.forTurn(second)).toBe(second);
    expect(list.promptReadRate("m")).toBeUndefined();
  });

  it("lists the short list from the next conversation once the server is measured slow, and a conversation that started wide stays wide", () => {
    const list = createChatToolList();
    const started = turn("started-wide", wide);
    expect(list.forTurn(started)).toBe(started);
    // 4,000 tokens read (12,000 came from its cache) in 4 s: 1,000 tokens a second.
    list.noteRead("m", { input: 16_000, cachedInput: 12_000, firstTokenMs: 4_000 });
    expect(list.promptReadRate("m")).toBe(1_000);
    expect(list.forTurn(turn("next", wide)).compactPrompt).toEqual(shortToolList(wide));
    expect(list.forTurn(turn("next", wide)).compactPrompt?.agents.core).toBe("used");
    expect(list.forTurn(started)).toBe(started);
  });

  it("measures a server that gives no cache figure from the prompt tokens it read", () => {
    const list = createChatToolList();
    // 16,000 prompt tokens and 8 s before the first token: at most 2,000 tokens a second.
    list.noteRead("m", { input: 16_000, firstTokenMs: 8_000 });
    expect(list.promptReadRate("m")).toBe(2_000);
    expect(list.forTurn(turn("a", wide)).compactPrompt?.agents.core).toBe("used");
    // The same server looking fast proves nothing (its cache may have served the prompt): no measure, the wide list stays.
    const other = createChatToolList();
    other.noteRead("m", { input: 50_000, firstTokenMs: 1_000 });
    expect(other.promptReadRate("m")).toBeUndefined();
    const kept = turn("b", wide);
    expect(other.forTurn(kept)).toBe(kept);
  });

  it("leaves on the wide list a server whose every reading is unusable", () => {
    const list = createChatToolList();
    list.noteRead("m", { input: MIN_READ_SAMPLE_TOKENS - 1, cachedInput: 0, firstTokenMs: 60_000 });
    list.noteRead("m", { input: 50_000, cachedInput: 0, firstTokenMs: 0 });
    list.noteRead("m", { input: 50_000, cachedInput: 49_000, firstTokenMs: 60_000 });
    list.noteRead("m", { input: 50_000, firstTokenMs: 1 });
    expect(list.promptReadRate("m")).toBeUndefined();
    const kept = turn("a", wide);
    expect(list.forTurn(kept)).toBe(kept);
  });

  it("lists the short list from the first conversation of a provider that announces a model server of this machine or network", () => {
    const list = createChatToolList({ localModel: true });
    expect(list.forTurn(turn("early", wide)).compactPrompt).toEqual(shortToolList(wide));
    // Measured fast: a later conversation keeps the wide list, and the early one keeps the list it started with.
    list.noteRead("m", reading(FAST_PROMPT_READ_TOKENS_PER_SECOND));
    expect(list.promptReadRate("m")).toBe(FAST_PROMPT_READ_TOKENS_PER_SECOND);
    const later = turn("later", wide);
    expect(list.forTurn(later)).toBe(later);
    expect(list.forTurn(turn("early", wide)).compactPrompt?.agents.core).toBe("used");
    for (let index = 0; index < READ_SAMPLES; index++) list.noteRead("m", reading(SLOW));
    expect(list.forTurn(later)).toBe(later);
    // A reading with no cache figure that looks fast does not take the short list away from it.
    const quiet = createChatToolList({ localModel: true });
    quiet.noteRead("m", { input: 50_000, firstTokenMs: 1_000 });
    expect(quiet.forTurn(turn("a", wide)).compactPrompt?.agents.core).toBe("used");
  });

  it("keeps the measure per model, as the median of its last readings", () => {
    const list = createChatToolList({ defaultModel: () => "small" });
    for (let index = 0; index < READ_SAMPLES; index++) list.noteRead("small", reading(SLOW));
    // Another model of the same server was never measured: its conversations keep the wide list.
    expect(list.promptReadRate("large")).toBeUndefined();
    const large = turn("large-1", wide, "large");
    expect(list.forTurn(large)).toBe(large);
    // A turn that names no model runs on the provider's default one.
    expect(list.forTurn({ threadId: "default-1", text: "hi", compactPrompt: wide }).compactPrompt?.agents.core).toBe("used");
    // One fast reading among slow ones does not decide; the measure comes down again as the readings do.
    list.noteRead("small", reading(FAST));
    expect(list.promptReadRate("small")).toBe(SLOW);
    list.noteRead("small", reading(FAST));
    expect(list.promptReadRate("small")).toBe(SLOW);
    list.noteRead("small", reading(FAST));
    expect(list.promptReadRate("small")).toBe(FAST);
    const fast = turn("small-fast", wide, "small");
    expect(list.forTurn(fast)).toBe(fast);
    for (let index = 0; index < READ_SAMPLES; index++) list.noteRead("small", reading(SLOW));
    expect(list.promptReadRate("small")).toBe(SLOW);
    expect(list.forTurn(turn("small-slow", wide, "small")).compactPrompt?.agents.core).toBe("used");
  });

  it("leaves alone a turn that is not compact and a list already on the chat-turn core with its pins", () => {
    const list = createChatToolList({ localModel: true });
    const plain = turn("plain");
    expect(list.forTurn(plain)).toBe(plain);
    const used = turn("used", { agents: { core: "used", pinned: ["task_list"] }, pinned: { crm: ["find"] } });
    expect(list.forTurn(used)).toBe(used);
    // The bot's own pins ride the short list, with the tools the prompt names.
    const pinned = list.forTurn(turn("pins", { agents: { core: "default", pinned: ["task_list"] }, pinned: { crm: ["find"] } })).compactPrompt!;
    expect(pinned.pinned).toEqual({ crm: ["find"] });
    expect(pinned.agents.core).toBe("used");
    expect(pinned.agents.pinned).toEqual([...new Set(["task_list", ...shortToolList(wide).agents.pinned])].sort());
  });
});

describe("the tools the served prompt names", () => {
  const COMPUTERS = ["vm-private", "vm-shared", "box", "vps", "local"] as const;
  const REFERENCE_IDS = [
    "rich-output", "rich-output-no-email", "routine-execution", "recall", "credentials", "forms", "reactions", "memes", "threads",
    "routines", "profile", "profile-creator", "learn", "shell", "browser", "data", "peers", "peers-creator",
    ...COMPUTERS.filter((kind) => kind !== "local").map((kind) => `computer-${kind}`),
    "select-computer", "memory", "rea", "verify-first", "work-style",
    "approval-ask", "approval-edits", "approval-auto", "approval-full", "approval-custom", "connectors", "connectors-full",
  ];
  /** The texts a compact turn can be served, listed here on their own: every text of system-prompt.ts, whole and in the
   * short form a turn carries, every guide a `prompt:` route answers with, and the words of a public reception turn. */
  const servedTexts = (): Array<[string, string]> => {
    const texts: Array<[string, string]> = [];
    for (const [name, value] of Object.entries(systemPrompt)) {
      if (typeof value !== "string") continue;
      texts.push([name, value], [`${name} (brief)`, onDemandPromptText(value, true)]);
    }
    for (const kind of COMPUTERS) texts.push([`computerPrompt(${kind})`, systemPrompt.computerPrompt(kind)], [`longCommandsPrompt(${kind})`, systemPrompt.longCommandsPrompt(kind)]);
    for (const drafts of [true, false]) texts.push([`richOutputPrompt(${drafts})`, systemPrompt.richOutputPrompt(drafts)], [`cloudHomePrompt(${drafts})`, systemPrompt.cloudHomePrompt(drafts)]);
    for (const id of REFERENCE_IDS) texts.push([`prompt:${id}`, systemPromptReference(`prompt:${id}`) ?? ""]);
    for (const language of ["en", "fr"] as const) texts.push([`publicReceptionPrompt(${language})`, publicReceptionPrompt({ key: "k", data: "d", shown: "s", caller: "c", reason: "r" }, language)]);
    return texts;
  };
  const namesTool = (text: string, name: string) => new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`).test(text);

  it("reads real texts: the references answer and the prompts name tools", () => {
    const texts = servedTexts();
    expect(texts.filter(([, text]) => !text || text.startsWith("Unknown prompt reference")).map(([label]) => label)).toEqual([]);
    expect(texts.some(([, text]) => namesTool(text, "ask_choice"))).toBe(true);
  });

  it.each([[true], [false]])("lists in the short list every tool a served prompt names that the wide list lists (coordinating %s)", (coordinating) => {
    const env = { SAGAX_ROOM_TURN: coordinating ? "1" : "0" };
    const short = createChatToolList({ localModel: true }).forTurn({ ...turn("t", wide), integrations: { agents: { command: "node", args: [], env } } }).compactPrompt!.agents;
    const listed = (name: string, agents: CompactPromptInput["agents"]) => compactListed(name, { core: agents.core, pinned: new Set(agents.pinned), coordinating });
    const missing: string[] = [];
    // A one-word name (claim, identity) is also an ordinary word of these texts: only a name with an underscore is read as a tool.
    for (const name of [...everyAgentToolName()].filter((candidate) => candidate.includes("_"))) {
      if (!listed(name, wide.agents) || listed(name, short)) continue;
      for (const [label, text] of servedTexts()) if (namesTool(text, name)) missing.push(`${name} (${label})`);
    }
    expect(missing).toEqual([]);
    // The four a bot was told to call and did not see, and nothing the wide list leaves to a search.
    expect(short.pinned).toEqual(expect.arrayContaining(["ask_choice", "sagax_help", "sagax_approvals", "skills_list"]));
    expect(short.pinned.filter((name) => !listed(name, wide.agents))).toEqual([]);
    // start_thread is named by the threads guide; a coordinating turn's wide list leaves it to a search, so the short one does too.
    expect(short.pinned.includes("start_thread")).toBe(!coordinating);
  });

  it("still leaves to a search the tools no prompt names", () => {
    const short = shortToolList(wide).agents;
    for (const name of ["task_list", "send_status", "run_with_engine", "connect_github"]) {
      expect(compactListed(name, { core: "default", pinned: new Set(), coordinating: true })).toBe(true);
      expect(compactListed(name, { core: short.core, pinned: new Set(short.pinned), coordinating: true })).toBe(false);
    }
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
    const list = createChatToolList({ now: () => clock });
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
    expect(list.promptReadRate("m")).toBe(3_000);
    expect(list.promptReadRate("another")).toBeUndefined();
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

  const HOSTED = "https://models.example.test/v1";
  /** A model server of this machine: the provider announces it (`localModel`). */
  const LOCAL = "http://127.0.0.1:9/v1";
  /** A server that says it read `read` prompt tokens, none from its cache (`cacheFigure` false: it gives no cache
   * figure), and starts its answer after `waitMs`. */
  const fixture = async (read: number, { url = HOSTED, waitMs = 5, cacheFigure = true }: { url?: string; waitMs?: number; cacheFigure?: boolean } = {}) => {
    const bodies: Array<{ tools?: ChatToolDefinition[] }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input).endsWith("/chat/completions")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      bodies.push(JSON.parse(String(init?.body)));
      // No server answers in no time at all: a few milliseconds pass before its first token.
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      const frames = [
        { choices: [{ index: 0, delta: { content: "ok" } }] },
        { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
        { choices: [], usage: { prompt_tokens: read, completion_tokens: 1, ...(cacheFigure ? { prompt_tokens_details: { cached_tokens: 0 } } : {}) } },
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

  /** What the fixture agents server is asked to list: the wide core, or the short list of a turn with its (empty) agents env. */
  const WIDE = compactToolsEnv(wide.agents);
  const SHORT = compactToolsEnv(shortToolList(wide, {}).agents);

  it("mounts the short list for a compact turn on a model server of this machine, and the same list on every turn of the conversation", async () => {
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS - 1, { url: LOCAL });
    const agents = server("core");
    const first = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } });
    expect(agentsList(first)).toBe(SHORT);
    expect(JSON.parse(SHORT)).toMatchObject({ core: "used", pinned: expect.arrayContaining(["ask_choice", "sagax_help"]) });
    const second = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } });
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    // A turn that is not compact keeps the full list, as before.
    expect(agentsList(await chat.say({ threadId: "t2", integrations: { agents } }))).toBe("full list");
    await chat.done();
  }, 30_000);

  it("keeps the wide list on a hosted address, in every conversation, as before", async () => {
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS - 1);
    const agents = server("core");
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(WIDE);
    expect(agentsList(await chat.say({ threadId: "t2", compactPrompt: wide, integrations: { agents } }))).toBe(WIDE);
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(WIDE);
    await chat.done();
  }, 30_000);

  it("lists the short list from the next conversation of a server measured slow, with no cache figure, and keeps the first one wide", async () => {
    // 2,000 prompt tokens and more than 0.6 s before the first token: under 3,400 tokens a second.
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS, { waitMs: 600, cacheFigure: false });
    const agents = server("core");
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(WIDE);
    expect(agentsList(await chat.say({ threadId: "t2", compactPrompt: wide, integrations: { agents } }))).toBe(SHORT);
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(WIDE);
    await chat.done();
  }, 30_000);

  it("gives a later conversation the wide core once a server of this machine answered a large prompt at once", async () => {
    const chat = await fixture(1_000_000, { url: LOCAL });
    const agents = server("core");
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(SHORT);
    expect(agentsList(await chat.say({ threadId: "t2", compactPrompt: wide, integrations: { agents } }))).toBe(WIDE);
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(SHORT);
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
    const chat = await fixture(1_000_000, { url: LOCAL });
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
