// Real HTTP + stdio MCP contract tests: a model's claim is never the receipt.
// The only writes performed by tools are in a fresh temporary directory.
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import { QUESTION_UNANSWERED_NOTE } from "../../shared/ask-question.ts";
import { ensureDirs, NATIVE_DIR } from "../config.ts";
import { BUILT_IN_DATA_SYSTEM_PROMPT } from "../data/instructions.ts";
import type { ProviderInstance, SendTurnInput } from "../contracts.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { recordEvents } from "../testing/events.ts";
import { startFakeHttpMcp } from "../testing/fake-http-mcp-server.ts";
import { whopLikeCatalog } from "../testing/whop-like-catalog.ts";
import { GrokDriver } from "./grok.ts";
import { CerebrasDriver } from "./cerebras.ts";
import { MinimaxDriver } from "./minimax.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

interface ChatRequest {
  messages: Array<{
    role: string;
    content: string | Array<{ type: string; text?: string; image_url?: { url: string } }> | null;
    reasoning_content?: string;
    reasoning_details?: unknown[];
    tool_call_id?: string;
    tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string }; extra_content?: Record<string, unknown> }>;
  }>;
  tools?: Array<{ type: string; function: { name: string; parameters: unknown } }>;
}

type Script = (body: ChatRequest, response: ServerResponse, round: number) => void;
type Provider = "openai-compat" | "grok" | "minimax" | "cerebras";
const API_KEY_CANARY = "fixture-credential-cda00ee8d8384f54";

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const chunk = (delta: unknown, finishReason: string | null = null) =>
  ({ choices: [{ index: 0, delta, finish_reason: finishReason }] });
const toolCall = (name = "audit_write", args = '{"name":"receipt","value":"done"}', id = "call_write") =>
  ({ index: 0, id, type: "function", function: { name, arguments: args } });

function sse(response: ServerResponse, chunks: unknown[], done = true) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const value of chunks) response.write(`data: ${JSON.stringify(value)}\n\n`);
  if (done) response.end("data: [DONE]\n\n");
}

function answer(response: ServerResponse, text = "The operation is complete.") {
  sse(response, [chunk({ content: text }, "stop")]);
}

// This fake implements MCP on the wire, without importing the production
// transport or using a fake execution callback in the runtime under test.
const MCP_SCRIPT = `
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
const [directory, callback] = process.argv.slice(2);
writeFileSync(join(directory, "pid"), String(process.pid));
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
const schema = { type: "object", properties: { name: { type: "string" }, value: { type: "string" } }, required: ["name", "value"], additionalProperties: false };
createInterface({ input: process.stdin }).on("line", async (line) => {
  const request = JSON.parse(line);
  if (request.method === "initialize") {
    reply(request.id, { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } });
  } else if (request.method === "tools/list") {
    reply(request.id, { tools: ["write", "wait", "fail"].map((name) => ({ name, description: "Synthetic fixture operation", inputSchema: schema })) });
  } else if (request.method === "tools/call") {
    const { name, arguments: args } = request.params;
    await fetch(callback + "/mcp-start", { method: "POST", body: JSON.stringify({ name, args }) });
    if (name === "fail") {
      reply(request.id, { isError: true, content: [{ type: "text", text: "Synthetic tool failed before writing." }] });
      return;
    }
    if (name === "wait") await new Promise((resolve) => setTimeout(resolve, 30_000));
    appendFileSync(join(directory, "effects.ndjson"), JSON.stringify({ name, ...args }) + "\\n");
    reply(request.id, { content: [{ type: "text", text: "Stored " + args.name + "=" + args.value }] });
  } else if (request.id !== undefined && request.method === "ping") reply(request.id, {});
});
`;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture(script: Script, provider: Provider = "openai-compat", apiKey = API_KEY_CANARY) {
  const directory = mkdtempSync(join(tmpdir(), "omb-chat-tools-"));
  const requests: ChatRequest[] = [];
  const rpcStarted = deferred<{ name: string; args: Record<string, unknown> }>();
  const server = createServer(async (request, response) => {
    if (request.url === "/v1/models" || request.url === "/v1/language-models") {
      response.setHeader("content-type", "application/json");
      response.end('{"data":[]}');
      return;
    }
    let data = "";
    for await (const part of request) data += part.toString();
    if (request.url === "/mcp-start") {
      rpcStarted.resolve(JSON.parse(data));
      response.end("ok");
      return;
    }
    const body = JSON.parse(data) as ChatRequest;
    requests.push(body);
    script(body, response, requests.length);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture did not bind TCP");
  const origin = `http://127.0.0.1:${address.port}`;
  const helper = join(directory, "mcp.mjs");
  writeFileSync(helper, MCP_SCRIPT);
  const common = { instanceId: randomUUID(), displayName: "Tool contract fixture", enabled: true };
  const instance: ProviderInstance = provider === "minimax"
    ? await MinimaxDriver.create({ ...common, config: { url: `${origin}/v1` }, environment: { MINIMAX_API_KEY: apiKey } })
    : provider === "cerebras"
    ? await CerebrasDriver.create({ ...common, config: CerebrasDriver.decodeConfig({ url: `${origin}/v1` }), environment: { CEREBRAS_API_KEY: apiKey } })
    : await (provider === "grok" ? GrokDriver : OpenAICompatDriver).create({
      ...common,
      config: { url: `${origin}/v1`, apiKeyEnv: "FIXTURE_CHAT_KEY" },
      environment: { FIXTURE_CHAT_KEY: apiKey },
    });
  const recorder = recordEvents(instance.adapter);
  const threadId = randomUUID();
  const integrations: SendTurnInput["integrations"] = {
    custom: { audit: { command: process.execPath, args: [helper, directory, origin], env: {} } },
  };
  cleanups.push(async () => {
    recorder.stop();
    await instance.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await removeTempDir(directory);
  });
  const effects = () => existsSync(join(directory, "effects.ndjson"))
    ? readFileSync(join(directory, "effects.ndjson"), "utf8").trim().split("\n").map((line) => JSON.parse(line))
    : [];
  return {
    instance, recorder, requests, threadId, directory, integrations, effects, rpcStarted,
    start: (input: Partial<SendTurnInput> = {}) => {
      // #1982: Full MCP asks reach Sagax's gate. Driver unit tests have no
      // index.ts harness, so answer allow here the way the harness would.
      if (input.approvalMode === "full") {
        instance.adapter.onEvent((event) => {
          if (event.type === "request.opened" && event.requestType === "permission" && event.requestId) {
            void instance.adapter.respondToRequest(threadId, event.requestId, { behavior: "allow" });
          }
        });
      }
      return instance.adapter.sendTurn({
        threadId, text: "Store the synthetic receipt.", model: "fixture-model", integrations, ...input,
      });
    },
    completed: () => recorder.until((event) => event.type === "turn.completed"),
    async decide(behavior: "allow" | "deny" = "allow") {
      const event = await recorder.until((value) => value.type === "request.opened");
      expect(event).toMatchObject({ requestType: "permission" });
      expect(effects()).toEqual([]);
      return instance.adapter.respondToRequest(threadId, event.requestId!, { behavior });
    },
  };
}

describe("a searched MCP catalog", () => {
  it("asks about the tool call_tool runs, and never about a search", async () => {
    const remote = await startFakeHttpMcp({ tools: whopLikeCatalog(300) });
    cleanups.push(() => remote.close());
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ content: null, tool_calls: [toolCall("whop_search_tools", '{"query":"list payments"}', "call_search")] }, "tool_calls")]);
      else if (round === 2) sse(response, [chunk({ content: null, tool_calls: [toolCall("whop_call_tool", '{"name":"payments_list","arguments":{"company_id":"biz_1"}}', "call_run")] }, "tool_calls")]);
      else answer(response);
    });
    await f.start({ integrations: { custom: { whop: { type: "http", url: remote.url, headers: {} } } } });
    const opened = await f.recorder.until((event) => event.type === "request.opened");
    expect(opened).toMatchObject({ requestType: "permission", tool: "whop_payments_list", summary: expect.stringContaining("biz_1") });
    expect(remote.calls).toEqual([]);
    await f.instance.adapter.respondToRequest(f.threadId, opened.requestId!, { behavior: "allow" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.recorder.events.filter((event) => event.type === "request.opened")).toHaveLength(1);
    expect(remote.calls).toEqual([{ name: "payments_list", arguments: { company_id: "biz_1" } }]);
    expect(f.recorder.events.flatMap((event) => event.type === "item.started" && event.itemType === "tool" ? [event.title] : []))
      .toEqual(["whop_search_tools", "whop_payments_list"]);
    // the model was handed three tools for the server, not three hundred
    const names = f.requests[0].tools!.map((tool) => tool.function.name);
    expect(names.filter((name) => name.startsWith("whop_"))).toEqual(["whop_search_tools", "whop_describe_tool", "whop_call_tool"]);
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_search", content: expect.stringContaining("payments_list") });
  });
});

// A server with more tools than the provider takes in one request.
const BIG_MCP_SCRIPT = `
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
const [directory] = process.argv.slice(2);
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
const schema = { type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false };
const tools = Array.from({ length: 200 }, (_, index) => ({ name: "op_" + index,
  description: index === 199 ? "Archive the quarterly zebra ledger" : "Synthetic bulk operation number " + index, inputSchema: schema }));
createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.method === "initialize") reply(request.id, { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "big", version: "1" } });
  else if (request.method === "tools/list") reply(request.id, { tools });
  else if (request.method === "tools/call") {
    appendFileSync(join(directory, "big.ndjson"), JSON.stringify(request.params) + "\\n");
    reply(request.id, { content: [{ type: "text", text: "ran " + request.params.name }] });
  }
});
`;

describe("a turn with more tools than the provider takes", () => {
  it("sends Grok at most 128 tools, keeps the essential ones, and still finds and runs a deferred one", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ content: null, tool_calls: [toolCall("tool_search", '{"query":"zebra ledger"}', "call_search")] }, "tool_calls")]);
      else if (round === 2) sse(response, [chunk({ content: null, tool_calls: [toolCall("tool_call", '{"name":"big_op_199","arguments":{"value":"q3"}}', "call_run")] }, "tool_calls")]);
      else answer(response);
    }, "grok");
    const big = join(f.directory, "big.mjs");
    writeFileSync(big, BIG_MCP_SCRIPT);
    const agents = f.integrations!.custom!.audit as NonNullable<SendTurnInput["integrations"]>["agents"];
    await f.start({ integrations: { agents, custom: { big: { command: process.execPath, args: [big, f.directory], env: {} } } } });
    const opened = await f.recorder.until((event) => event.type === "request.opened");
    // the card names the deferred tool, never the stand-in that runs it
    expect(opened).toMatchObject({ requestType: "permission", tool: "big_op_199", summary: expect.stringContaining("q3") });
    await f.instance.adapter.respondToRequest(f.threadId, opened.requestId!, { behavior: "allow" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.recorder.events.some((event) => event.type === "runtime.error")).toBe(false);
    const names = f.requests[0].tools!.map((tool) => tool.function.name);
    expect(names.length).toBeLessThanOrEqual(128);
    expect(names).toEqual(expect.arrayContaining(["agents_write", "agents_wait", "agents_fail", "ask_user", "tool_search", "tool_call"]));
    expect(names).not.toContain("big_op_199");
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_search", content: expect.stringContaining("big_op_199") });
    expect(readFileSync(join(f.directory, "big.ndjson"), "utf8").trim().split("\n").map((line) => JSON.parse(line)))
      .toEqual([{ name: "op_199", arguments: { value: "q3" } }]);
  });
});

describe("approvals that follow the other engines", () => {
  it("runs Sagax's own agents tools without a card, while a configured server's tool still asks", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [toolCall("agents_write", '{"name":"peer","value":"sent"}', "call_agents")] }, "tool_calls")]);
      else if (round === 2) sse(response, [chunk({ tool_calls: [toolCall("audit_write", '{"name":"receipt","value":"done"}', "call_audit")] }, "tool_calls")]);
      else answer(response);
    });
    const agents = f.integrations!.custom!.audit as NonNullable<SendTurnInput["integrations"]>["agents"];
    await f.start({ integrations: { ...f.integrations, agents } });
    const opened = await f.recorder.until((event) => event.type === "request.opened");
    expect(opened).toMatchObject({ requestType: "permission", tool: "audit_write" });
    expect(f.effects()).toEqual([{ name: "peer", value: "sent" }]);
    await f.instance.adapter.respondToRequest(f.threadId, opened.requestId!, { behavior: "allow" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.recorder.events.filter((event) => event.type === "request.opened")).toHaveLength(1);
    expect(f.effects()).toEqual([{ name: "peer", value: "sent" }, { name: "receipt", value: "done" }]);
  });

  it("keeps \"Always allow this session\" for that exact tool for the rest of the conversation", async () => {
    const calls = [
      toolCall("audit_write", '{"name":"one","value":"1"}', "call_1"), toolCall("audit_write", '{"name":"two","value":"2"}', "call_2"), null,
      toolCall("audit_write", '{"name":"three","value":"3"}', "call_3"), toolCall("audit_fail", '{"name":"four","value":"4"}', "call_4"), null,
      toolCall("audit_write", '{"name":"guest","value":"g"}', "call_g"), toolCall("audit_write", '{"name":"guest2","value":"g"}', "call_g2"), null,
      toolCall("audit_write", '{"name":"five","value":"5"}', "call_5"), null,
    ];
    const f = await fixture((_body, response, round) => {
      const call = calls[round - 1];
      if (call) sse(response, [chunk({ tool_calls: [call] }, "tool_calls")]);
      else answer(response);
    });
    const opened = () => f.recorder.events.filter((event) => event.type === "request.opened");
    await f.start();
    const first = await f.recorder.until((event) => event.type === "request.opened");
    expect(first).toMatchObject({ tool: "audit_write", allowSession: true });
    expect(await f.instance.adapter.respondToRequest(f.threadId, first.requestId!, { behavior: "allow", always: true })).toBe("allowed-once");
    expect(await f.completed()).toMatchObject({ ok: true });
    // the second write in the same turn ran without a card
    expect(opened()).toHaveLength(1);
    expect(f.effects().map((effect) => effect.name)).toEqual(["one", "two"]);

    // a later turn of the conversation: the kept tool runs, another asks
    f.recorder.events.splice(0);
    await f.start();
    const other = await f.recorder.until((event) => event.type === "request.opened");
    expect(other).toMatchObject({ tool: "audit_fail", allowSession: true });
    expect(f.effects().map((effect) => effect.name)).toEqual(["one", "two", "three"]);
    await f.instance.adapter.respondToRequest(f.threadId, other.requestId!, { behavior: "deny" });
    await f.completed();

    // Lot B (#2244): session grants stay with the conversation owner. A guest
    // turn does not inherit them (person isolation); Always allow on the card
    // still applies through index.ts request.opened (ownerRule).
    f.recorder.events.splice(0);
    await f.start({ guestConfined: true });
    const guest = await f.recorder.until((event) => event.type === "request.opened");
    expect(guest).toMatchObject({ tool: "audit_write", allowSession: false });
    expect(await f.instance.adapter.respondToRequest(f.threadId, guest.requestId!, { behavior: "allow", always: true })).toBe("allowed-once");
    const again = await f.recorder.until((event) => event.type === "request.opened" && event.requestId !== guest.requestId);
    expect(again).toMatchObject({ tool: "audit_write", allowSession: false });
    await f.instance.adapter.respondToRequest(f.threadId, again.requestId!, { behavior: "deny" });
    await f.completed();
    expect(f.effects().map((effect) => effect.name)).toEqual(["one", "two", "three", "guest"]);

    // another conversation keeps nothing
    f.recorder.events.splice(0);
    await f.instance.adapter.sendTurn({ threadId: randomUUID(), text: "Store it here too.", model: "fixture-model", integrations: f.integrations });
    const elsewhere = await f.recorder.until((event) => event.type === "request.opened");
    expect(elsewhere).toMatchObject({ tool: "audit_write" });
    await f.instance.adapter.respondToRequest(elsewhere.threadId, elsewhere.requestId!, { behavior: "deny" });
    await f.completed();
    expect(f.effects().map((effect) => effect.name)).toEqual(["one", "two", "three", "guest"]);
  });
});

describe("a Messages tool on a phone call's turn", () => {
  // The phone line is asked before an operation and before a read of the
  // person's information (voice/call-line-check.ts). Messages runs unasked
  // on any other turn; on a call's turn it asks like any tool, so the line
  // is asked first.
  it("asks before it runs on a call's turn, and runs unasked on any other turn", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1 || round === 3) sse(response, [chunk({ tool_calls: [toolCall("messages_write", `{"name":"read${round}","value":"1"}`, `call_m${round}`)] }, "tool_calls")]);
      else answer(response);
    });
    const messages = f.integrations!.custom!.audit as NonNullable<SendTurnInput["integrations"]>["messages"];
    await f.start({ integrations: { messages } });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.recorder.events.filter((event) => event.type === "request.opened")).toHaveLength(0);
    expect(f.effects().map((effect) => effect.name)).toEqual(["read1"]);

    f.recorder.events.splice(0);
    await f.start({ integrations: { messages }, callLine: true });
    const opened = await f.recorder.until((event) => event.type === "request.opened");
    expect(opened).toMatchObject({ requestType: "permission", tool: "messages_write" });
    expect(f.effects().map((effect) => effect.name)).toEqual(["read1"]);
    await f.instance.adapter.respondToRequest(f.threadId, opened.requestId!, { behavior: "allow" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects().map((effect) => effect.name)).toEqual(["read1", "read3"]);
  });
});

describe("a step refused beside the bot's reply", () => {
  const REPLY = "Here is the summary.";
  /** One turn: the first message carries the call (with the reply or not), its card is answered, the bot ends in words. */
  async function turn(content: string | null, decide: { behavior: "allow" | "deny"; source?: "auto" }, tool = "audit_write") {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ content, tool_calls: [toolCall(tool)] }, "tool_calls")]);
      else answer(response, "The summary is above.");
    });
    await f.start();
    const opened = await f.recorder.until((event) => event.type === "request.opened");
    await f.instance.adapter.respondToRequest(f.threadId, opened.requestId!, decide);
    return { completed: await f.completed() as any, effects: f.effects() };
  }

  it("says so on the turn's end when the person refuses it: nothing ran and the reply was already out", async () => {
    const { completed, effects } = await turn(REPLY, { behavior: "deny" });
    expect(completed).toMatchObject({ ok: false, stopReason: "tool_error", denials: ["audit_write"], refusedAfterReply: true });
    expect(effects).toEqual([]);
  });

  it("says so when a rule refuses it", async () => {
    expect((await turn(REPLY, { behavior: "deny", source: "auto" })).completed)
      .toMatchObject({ ok: false, stopReason: "tool_error", refusedAfterReply: true });
  });

  it("does not say so with no reply beside the refused step, or when the step ran and broke", async () => {
    const refusedOnly = (await turn(null, { behavior: "deny" })).completed;
    expect(refusedOnly).toMatchObject({ ok: false, stopReason: "tool_error", denials: ["audit_write"] });
    expect(refusedOnly.refusedAfterReply).toBeUndefined();
    const broke = (await turn(REPLY, { behavior: "allow" }, "audit_fail")).completed;
    expect(broke).toMatchObject({ ok: false, stopReason: "tool_error" });
    expect(broke.refusedAfterReply).toBeUndefined();
  });
});

describe("whose allow \"Always allow this session\" keeps", () => {
  it("keeps it for the bot it was given to on that server: not a roommate on the same thread, nor a changed server", async () => {
    const calls = [
      toolCall("audit_write", '{"name":"mira","value":"1"}', "call_1"), null,
      toolCall("audit_write", '{"name":"clive","value":"2"}', "call_2"), null,
      toolCall("audit_write", '{"name":"mira2","value":"3"}', "call_3"), null,
      toolCall("audit_write", '{"name":"changed","value":"4"}', "call_4"), null,
    ];
    const f = await fixture((_body, response, round) => {
      const call = calls[round - 1];
      if (call) sse(response, [chunk({ tool_calls: [call] }, "tool_calls")]);
      else answer(response);
    });
    const opened = () => f.recorder.events.filter((event) => event.type === "request.opened");
    // a room runs each member's turn on the room's one thread
    await f.start({ botId: "mira" });
    const first = await f.recorder.until((event) => event.type === "request.opened");
    expect(await f.instance.adapter.respondToRequest(f.threadId, first.requestId!, { behavior: "allow", always: true })).toBe("allowed-once");
    await f.completed();

    f.recorder.events.splice(0);
    await f.start({ botId: "clive" });
    const roommate = await f.recorder.until((event) => event.type === "request.opened");
    expect(roommate).toMatchObject({ tool: "audit_write", allowSession: true });
    await f.instance.adapter.respondToRequest(f.threadId, roommate.requestId!, { behavior: "deny" });
    await f.completed();

    f.recorder.events.splice(0);
    await f.start({ botId: "mira" });
    await f.completed();
    expect(opened()).toHaveLength(0);

    // the person pointed "audit" at another launch of the server
    const audit = f.integrations!.custom!.audit as { command: string; args: string[]; env: Record<string, string> };
    f.recorder.events.splice(0);
    await f.start({ botId: "mira", integrations: { custom: { audit: { ...audit, env: { ...audit.env, AUDIT_PROFILE: "other" } } } } });
    const changed = await f.recorder.until((event) => event.type === "request.opened");
    expect(changed).toMatchObject({ tool: "audit_write", allowSession: true });
    await f.instance.adapter.respondToRequest(f.threadId, changed.requestId!, { behavior: "deny" });
    await f.completed();
    expect(f.effects().map((effect) => effect.name)).toEqual(["mira", "mira2"]);
  });
});

describe("built-in Data provider parity", () => {
  it.each(["openai-compat", "grok", "minimax", "cerebras"] as const)("mounts and executes Data through %s with the shared instructions", async (provider) => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [toolCall("data_write")] }, "tool_calls")]);
      else answer(response);
    }, provider);
    const data = f.integrations!.custom!.audit as NonNullable<SendTurnInput["integrations"]>["data"];
    expect(f.instance.adapter.capabilities.dataMcp).toBe(true);
    await f.start({ integrations: { data }, system: BUILT_IN_DATA_SYSTEM_PROMPT });
    // security review 2026-10-16: a Data call goes to Sagax's approval path
    // (the person's rules, the safety review, the keys), which answers what
    // stays in the bot's workspace; here the test answers for it
    const opened = await f.recorder.until((event) => event.type === "request.opened");
    expect(opened).toMatchObject({ requestType: "permission", mcpTool: "data__write" });
    await f.instance.adapter.respondToRequest(f.threadId, opened.requestId!, { behavior: "allow" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.recorder.events.filter((event) => event.type === "request.opened")).toHaveLength(1);
    expect(f.requests[0].tools?.map(tool => tool.function.name)).toContain("data_write");
    expect(f.requests[0].messages).toContainEqual({ role: "system", content: BUILT_IN_DATA_SYSTEM_PROMPT });
    expect(f.effects()).toEqual([{ name: "receipt", value: "done" }]);
    expect(f.requests[1].messages).toContainEqual(expect.objectContaining({ role: "tool", tool_call_id: "call_write", content: expect.stringContaining("Stored receipt=done") }));
  });
});

describe("a searched MCP catalog's misses", () => {
  it("are guidance the model recovers from, so the turn still succeeds", async () => {
    const remote = await startFakeHttpMcp({ tools: whopLikeCatalog(300) });
    cleanups.push(() => remote.close());
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ content: null, tool_calls: [
        toolCall("whop_describe_tool", '{"name":"payments_teleport"}', "call_unknown"),
        { ...toolCall("whop_search_tools", '{"limit":"eight"}', "call_empty"), index: 1 },
      ] }, "tool_calls")]);
      else answer(response, "There is no such tool; I searched for the right one instead.");
    });
    await f.start({ integrations: { custom: { whop: { type: "http", url: remote.url, headers: {} } } } });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.recorder.events.some((event) => event.type === "request.opened")).toBe(false);
    const results = f.requests[1].messages.filter((message) => message.role === "tool").map((message) => JSON.parse(message.content as string));
    expect(results).toEqual([
      { ok: true, result: expect.stringContaining("No tool named") },
      { ok: true, result: expect.stringContaining("search_tools needs") },
    ]);
    expect(remote.calls).toEqual([]);
  });
});

describe("optional built-in question compatibility", () => {
  const unsupported = { error: { message: "This model does not support tools." } };
  it.each([
    [400, unsupported],
    [422, { error: { code: "unsupported_parameter", param: "tools", message: "Unsupported request parameter." } }],
    [400, { error: "tools are not supported by this model" }],
    [400, { error: { message: "Unrecognized parameter: 'tools'" } }],
  ])("retries a plain turn once without optional questions after explicit HTTP %s rejection", async (status, error) => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) {
        response.writeHead(status as number, { "content-type": "application/json" });
        response.end(JSON.stringify(error));
      } else answer(response, "Plain reply.");
    });
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[0].tools?.map(tool => tool.function.name)).toEqual(["ask_user"]);
    expect(f.requests[1]).not.toHaveProperty("tools");
    expect(f.requests[1].messages).toEqual(f.requests[0].messages);
    expect(f.effects()).toEqual([]);
    // A rejection for this turn is not a persisted provider setting.
    f.recorder.events.length = 0;
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests[2].tools?.map(tool => tool.function.name)).toEqual(["ask_user"]);
  });

  it.each([
    [401, unsupported], [403, unsupported], [429, unsupported], [500, unsupported],
    [400, { error: { message: "Invalid API key; tools are not supported." } }],
    [400, { error: { message: "Invalid schema for tools[0].function.parameters." } }],
    [400, { error: { message: "Unsupported parameter: tools[0].function.parameters." } }],
    [400, { error: { code: "unsupported_parameter", param: "temperature", message: "Unsupported parameter: temperature" } }],
    [400, { error: { message: "Invalid request body." } }],
    [404, { error: { message: "Unknown model." } }],
    [200, unsupported],
  ])("does not downgrade tools for unrelated HTTP %s error %j", async (status, error) => {
    const f = await fixture((_body, response) => {
      response.writeHead(status as number, { "content-type": "application/json" });
      response.end(JSON.stringify(error));
    });
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: false });
    // This fixture answers over loopback, so its bare "429, busy" is a queue
    // that frees in seconds: the same request goes again, tools intact
    // (#5933). Every other refusal here names a different problem and ends.
    expect(f.requests).toHaveLength(status === 429 ? 3 : 1);
    expect(f.requests[0].tools?.map(tool => tool.function.name)).toEqual(["ask_user"]);
  });

  it("does not retry network failures or strip tools mounted by the person", async () => {
    for (const network of [false, true]) {
      const f = await fixture((_body, response) => {
        if (network) return response.destroy(new Error("tools are not supported"));
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify(unsupported));
      });
      await f.start(network ? { integrations: undefined } : {});
      expect(await f.completed()).toMatchObject({ ok: false });
      expect(f.requests).toHaveLength(1);
      if (!network) expect(f.requests[0].tools?.some(tool => tool.function.name === "audit_write")).toBe(true);
      expect(f.effects()).toEqual([]);
    }
  });

  it("does not repeat an unsupported-tools rejection after its one plain retry", async () => {
    const f = await fixture((_body, response) => {
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify(unsupported));
    });
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1]).not.toHaveProperty("tools");
  });

  it("does not retry a streamed error after partial output", async () => {
    const f = await fixture((_body, response) => {
      sse(response, [chunk({ content: "Already started." }), unsupported]);
    });
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(1);
    expect(f.recorder.events.some(event => event.type === "content.delta")).toBe(true);
  });

  it("does not replay after a question has been answered", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) return sse(response, [chunk({ tool_calls: [toolCall("ask_user", JSON.stringify({ questions: [{ question: "Ship it?" }] }), "ask")] }, "tool_calls")]);
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify(unsupported));
    });
    await f.start({ integrations: undefined });
    const question = await f.recorder.until(event => event.type === "request.opened");
    await f.instance.adapter.respondToRequest(f.threadId, question.requestId!, { behavior: "answer", message: "Yes" });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1].tools).toEqual(f.requests[0].tools);
  });
});

describe("OpenAI-compatible computer images", () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBv0AAAAASUVORK5CYII=";
  it.each(["localComputer", "browser"] as const)("delivers %s screenshots after tool results and preserves approval", async (source) => {
    const prefix = source === "browser" ? "browser" : "computer";
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [{ ...toolCall(), function: { ...toolCall().function, name: `${prefix}_write` } }] }, "tool_calls")]);
      else answer(response, "Inspected the fixture screenshot.");
    });
    writeFileSync(join(f.directory, "mcp.mjs"), MCP_SCRIPT.replace(
      'text: "Stored " + args.name + "=" + args.value',
      `text: "Screenshot captured" }, { type: "image", mimeType: "image/png", data: ${JSON.stringify(png)}`,
    ));
    const imagePath = join(f.directory, "input.png");
    writeFileSync(imagePath, Buffer.from(png, "base64"));
    await f.start({ integrations: { [source]: f.integrations!.custom!.audit }, images: [{ path: imagePath, mime: "image/png", bytes: Buffer.from(png, "base64").length }] });
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toHaveLength(1);
    expect(f.requests).toHaveLength(2);
    expect(f.requests[0].messages.at(-1)?.content).toEqual([
      { type: "text", text: "Store the synthetic receipt." },
      { type: "image_url", image_url: { url: `data:image/png;base64,${png}` } },
    ]);
    expect(f.requests[1].messages.at(-2)).toMatchObject({ role: "tool", tool_call_id: "call_write" });
    expect(f.requests[1].messages.at(-1)).toEqual({ role: "user", content: [
      { type: "text", text: "Screenshot result from tool call call_write:" },
      { type: "image_url", image_url: { url: `data:image/png;base64,${png}` } },
    ] });
    expect(f.instance.adapter.capabilities).toMatchObject({ computerMcp: true, localComputerMcp: true, browserMcp: true, nativeImageInput: true });
  });

  it.each([
    ["gpt-oss-120b", false],
    ["qwen-3.8-27b", true],
  ] as const)("Cerebras %s keeps the browser and receives screenshots only if it can see images", async (model, sees) => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [{ ...toolCall(), function: { ...toolCall().function, name: "browser_write" } }] }, "tool_calls")]);
      else answer(response, "Read the page.");
    }, "cerebras");
    writeFileSync(join(f.directory, "mcp.mjs"), MCP_SCRIPT.replace(
      'text: "Stored " + args.name + "=" + args.value',
      `text: "Screenshot captured" }, { type: "image", mimeType: "image/png", data: ${JSON.stringify(png)}`,
    ));
    const imagePath = join(f.directory, "input.png");
    writeFileSync(imagePath, Buffer.from(png, "base64"));
    const browser = f.integrations!.custom!.audit as { command: string; args: string[]; env: Record<string, string> };
    await f.start({ model, integrations: { browser }, images: [{ path: imagePath, mime: "image/png", bytes: Buffer.from(png, "base64").length }] });
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toHaveLength(1);
    expect(f.instance.adapter.capabilities).toMatchObject({ browserMcp: true });
    const sent = JSON.stringify(f.requests);
    expect(sent.includes("image_url")).toBe(sees);
    const toolMessage = f.requests[1].messages.find((message) => message.role === "tool");
    expect(String(toolMessage?.content).includes("this model cannot see images")).toBe(!sees);
    if (!sees) {
      expect(f.requests[0].messages.at(-1)?.content).toContain("cannot see images");
      expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool" });
    }
  });

  it("resends a round the provider refuses as too large once, without the older screenshot and without running the tool again", async () => {
    const screenshot = Buffer.concat([Buffer.from(png, "base64"), Buffer.alloc(150_000)]).toString("base64");
    const limit = 100_000;
    const sizes: number[] = [];
    const f = await fixture((body, response, round) => {
      sizes.push(Buffer.byteLength(JSON.stringify(body)));
      if (sizes.at(-1)! > limit) {
        response.writeHead(413, { "content-type": "text/html" });
        response.end("<html><head><title>413 Request Entity Too Large</title></head><body>nginx</body></html>");
      } else if (round === 1) sse(response, [chunk({ tool_calls: [{ ...toolCall(), function: { ...toolCall().function, name: "computer_write" } }] }, "tool_calls")]);
      else answer(response, "Inspected the fixture screenshot.");
    });
    writeFileSync(join(f.directory, "mcp.mjs"), MCP_SCRIPT.replace(
      'text: "Stored " + args.name + "=" + args.value',
      `text: "Screenshot captured" }, { type: "image", mimeType: "image/png", data: ${JSON.stringify(screenshot)}`,
    ));
    const imagePath = join(f.directory, "input.png");
    writeFileSync(imagePath, Buffer.from(png, "base64"));
    const attached = [{ type: "text", text: "Store the synthetic receipt." }, { type: "image_url", image_url: { url: `data:image/png;base64,${png}` } }];
    await f.start({
      integrations: { localComputer: f.integrations!.custom!.audit as NonNullable<SendTurnInput["integrations"]>["localComputer"] },
      images: [{ path: imagePath, mime: "image/png", bytes: Buffer.from(png, "base64").length }],
    });
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toHaveLength(1);
    expect(f.requests).toHaveLength(3);
    expect(sizes[1]).toBeGreaterThan(limit);
    expect(sizes[2]).toBeLessThanOrEqual(limit);
    expect(f.requests[2].messages.slice(0, -1)).toEqual(f.requests[1].messages.slice(0, -1));
    expect(f.requests[2].messages.find((message) => message.role === "user")?.content).toEqual(attached);
    expect(f.requests[2].messages.at(-2)).toMatchObject({ role: "tool", tool_call_id: "call_write" });
    expect(f.requests[2].messages.at(-1)).toEqual({ role: "user", content: [
      { type: "text", text: "Screenshot result from tool call call_write:" },
      { type: "text", text: "[image omitted to fit the provider's size limit]" },
    ] });
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "turn.retrying", reason: "request_too_large" }));
  });

  it("keeps every tool response ahead of screenshots in a multiple-call batch", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [
        toolCall("computer_write", '{"name":"first","value":"done"}', "first"),
        { ...toolCall("computer_write", '{"name":"second","value":"done"}', "second"), index: 1 },
      ] }, "tool_calls")]);
      else answer(response);
    });
    writeFileSync(join(f.directory, "mcp.mjs"), MCP_SCRIPT.replace(
      'text: "Stored " + args.name + "=" + args.value',
      `text: "Screenshot captured" }, { type: "image", mimeType: "image/png", data: ${JSON.stringify(png)}`,
    ));
    const stop = f.instance.adapter.onEvent(event => {
      if (event.type === "request.opened") void f.instance.adapter.respondToRequest(f.threadId, event.requestId!, { behavior: "allow" });
    });
    await f.start({ integrations: { localComputer: f.integrations!.custom!.audit as NonNullable<SendTurnInput["integrations"]>["localComputer"] } });
    expect(await f.completed()).toMatchObject({ ok: true });
    stop();
    expect(f.effects()).toHaveLength(2);
    expect(f.requests[1].messages.slice(-3)).toMatchObject([
      { role: "tool", tool_call_id: "first" },
      { role: "tool", tool_call_id: "second" },
      { role: "user", content: [
        { type: "text", text: "Screenshot result from tool call first:" }, { type: "image_url" },
        { type: "text", text: "Screenshot result from tool call second:" }, { type: "image_url" },
      ] },
    ]);
  });

  it("does not execute a denied computer action", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [{ ...toolCall(), function: { ...toolCall().function, name: "computer_write" } }] }, "tool_calls")]);
      else answer(response, "The action was denied.");
    });
    await f.start({ integrations: { localComputer: f.integrations!.custom!.audit as NonNullable<SendTurnInput["integrations"]>["localComputer"] } });
    await f.decide("deny");
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.effects()).toEqual([]);
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", content: expect.stringContaining("Permission denied") });
  });
});

describe.each<Provider>(["openai-compat", "grok", "minimax"])("%s structured tool contract", (provider) => {
  it("handles content:null tool calls when a compatible endpoint returns a JSON completion", async () => {
    const f = await fixture((_body, response, round) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ choices: [{
        index: 0,
        message: round === 1 ? {
          role: "assistant", content: null,
          tool_calls: [{ id: "call_write", type: "function", function: toolCall().function }],
        } : { role: "assistant", content: "The receipt was stored." },
        finish_reason: round === 1 ? "tool_calls" : "stop",
      }] }));
    }, provider);
    await f.start();
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toEqual([{ name: "receipt", value: "done" }]);
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_write", content: expect.stringContaining("Stored receipt=done") });
  });

  it("advertises the mounted schema and runs an authorized call before returning its result to the model", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ content: null, tool_calls: [toolCall()] }, "tool_calls")]);
      else answer(response);
    }, provider);
    await f.start();
    expect(await f.decide()).toBe("allowed-once");
    expect(await f.completed()).toMatchObject({ ok: true });

    expect(f.requests[0].tools).toContainEqual({
      type: "function",
      function: expect.objectContaining({
        name: "audit_write",
        parameters: expect.objectContaining({ required: ["name", "value"] }),
      }),
    });
    expect(f.effects()).toEqual([{ name: "receipt", value: "done" }]);
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1].tools).toEqual(f.requests[0].tools);
    expect(f.requests[1].messages.slice(-2)).toEqual([
      expect.objectContaining({ role: "assistant", tool_calls: [expect.objectContaining({ id: "call_write" })] }),
      expect.objectContaining({ role: "tool", tool_call_id: "call_write", content: expect.stringContaining("Stored receipt=done") }),
    ]);
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "item.completed", itemType: "tool", ok: true }));
    const started = f.recorder.events.find((event) => event.type === "item.started" && event.itemType === "tool");
    expect(started?.itemId).toEqual(expect.any(String));
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "item.completed", itemType: "tool", itemId: started?.itemId, ok: true }));
    expect(f.recorder.events.at(-1)).toMatchObject({ type: "turn.completed", ok: true });
    expect(f.instance.adapter.capabilities).toMatchObject({ agentsMcp: true, customMcp: true });
  });

  it("preserves ordinary transcript chat and leaves textual tool imitations as text", async () => {
    // Trailing words after the tag: a quotation, not a request to run a tool
    // (#4180 recovers a bare tagged call on a local / loopback endpoint).
    const imitation = 'The page shows <tool_call>{"name":"audit_write","arguments":{"value":"pretend"}}</tool_call> as an example.';
    const f = await fixture((_body, response) => answer(response, imitation), provider);
    await f.start({ integrations: undefined, system: "Fixture persona", transcript: [{ role: "user", text: "Earlier question" }, { role: "assistant", text: "Earlier answer" }] });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(1);
    // ask_user is the runtime's built-in, so it is offered even with no MCP
    // server mounted — and nothing else is.
    expect(f.requests[0].tools?.map((tool) => tool.function.name)).toEqual(["ask_user"]);
    expect(f.requests[0].messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "item.completed", itemType: "assistant_text", text: imitation }));
    expect(f.recorder.events.some((event) => event.type === "request.opened" || event.type === "item.started")).toBe(false);
    expect(f.effects()).toEqual([]);
    expect(existsSync(join(f.directory, "pid"))).toBe(false);
  });

  it("offers ask_user beside mounted tools and returns the card reply verbatim for many questions", async () => {
    const questions = [
      { question: "Which receipt?", options: [{ label: "Original" }, { label: "Copy" }] },
      { question: "Notify accounting?", options: [{ label: "Yes" }, { label: "No" }] },
    ];
    const reply = "The user answered your questions.\n\nQ: Which receipt?\nA: Original\n\nQ: Notify accounting?\nA: No";
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ content: null, tool_calls: [toolCall("ask_user", JSON.stringify({ questions }), "call_ask")] }, "tool_calls")]);
      else answer(response, "Both answers recorded.");
    }, provider);
    await f.start();
    const opened = await f.recorder.until((event) => event.type === "request.opened");
    if (opened.type !== "request.opened") throw new Error("expected a question card");
    expect(opened).toMatchObject({ requestType: "question", tool: "ask_user", questions });
    // A multi-question card cannot flatten to one choice list without
    // losing which question an answer belongs to.
    expect(opened.choices).toBeUndefined();
    expect(f.requests[0].tools).toContainEqual({
      type: "function",
      function: expect.objectContaining({ name: "ask_user" }),
    });
    expect(await f.instance.adapter.respondToRequest(f.threadId, opened.requestId!, { behavior: "answer", message: reply })).toBe("answered");
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_ask" });
    expect(JSON.parse(String(f.requests[1].messages.at(-1)?.content))).toEqual({ ok: true, result: reply });
    expect(f.effects()).toEqual([]);
  }, 20_000);

  it("completes the turn when an ask_user goes unanswered, instead of ending it as a denial", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ content: null, tool_calls: [toolCall("ask_user", JSON.stringify({ questions: [{ question: "Ship it?" }] }), "call_ask")] }, "tool_calls")]);
      else answer(response, "I proceeded without the answer.");
    }, provider);
    await f.start();
    const opened = await f.recorder.until((event) => event.type === "request.opened");
    expect(await f.instance.adapter.respondToRequest(f.threadId, opened.requestId!, { behavior: "deny" })).toBe("rejected");
    const completed = await f.completed();
    // Absence is not a "no": the turn ends with the final answer intact, no
    // denial recorded, no tool_error stop reason.
    expect(completed).toMatchObject({ ok: true });
    expect((completed as any).stopReason).not.toBe("tool_error");
    expect((completed as any).denials).toBeUndefined();
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_ask" });
    // #5036 (M-20261119-026): no answer is never an answer. The model reads
    // the one shared note: the question stays open, nothing is chosen for
    // the person.
    expect(JSON.parse(String(f.requests[1].messages.at(-1)?.content))).toEqual({
      ok: true,
      result: QUESTION_UNANSWERED_NOTE,
    });
  }, 20_000);

  it("cancels a pending ask with the turn and resolves its card as unanswered", async () => {
    const f = await fixture((_body, response) => sse(response, [
      chunk({ content: null, tool_calls: [toolCall("ask_user", JSON.stringify({ questions: [{ question: "Ship it?" }] }), "call_ask")] }, "tool_calls"),
    ]), provider);
    const { turnId } = await f.start();
    const opened = await f.recorder.until((event) => event.type === "request.opened");
    await f.instance.adapter.interruptTurn(f.threadId, turnId);
    expect(await f.completed()).toMatchObject({ ok: false, stopReason: "interrupted" });
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "request.resolved", behavior: "deny", source: "system" }));
    expect(await f.instance.adapter.respondToRequest(f.threadId, opened.requestId!, { behavior: "answer", message: "late" })).toBe("unavailable");
  }, 20_000);

  it("denies a malformed ask_user call with teaching text instead of opening a card", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ content: null, tool_calls: [toolCall("ask_user", '{"questions":[]}', "call_ask")] }, "tool_calls")]);
      else answer(response, "The question was not asked.");
    }, provider);
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: false, denials: ["ask_user"] });
    expect(f.recorder.events.some((event) => event.type === "request.opened")).toBe(false);
    expect(JSON.parse(String(f.requests[1].messages.at(-1)?.content))).toMatchObject({
      ok: false,
      result: expect.stringMatching(/questions array/i),
    });
    expect(f.effects()).toEqual([]);
  }, 20_000);
});

describe("structured tool execution boundaries", () => {
  // upstream #8906: a service that checks the reasoning it gave refuses the
  // next round when the fragments it streamed come back as separate blocks.
  it.each([
    {
      name: "summary fragments followed by an opaque block at the same index",
      deltas: [
        { type: "reasoning.summary", format: "fixture-format-a", index: 0, summary: "Read " },
        { type: "reasoning.summary", format: "fixture-format-a", index: 0, summary: "the note." },
        { type: "reasoning.encrypted", format: "fixture-format-a", index: 0, id: "trace", data: "synthetic-opaque-data" },
      ],
      expected: [
        { type: "reasoning.summary", format: "fixture-format-a", index: 0, summary: "Read the note." },
        { type: "reasoning.encrypted", format: "fixture-format-a", index: 0, id: "trace", data: "synthetic-opaque-data" },
      ],
    },
    {
      name: "two signed text blocks, the second signed by a late fragment",
      deltas: [
        { type: "reasoning.text", format: "fixture-format-b", index: 0, text: "", signature: "synthetic-signature-0" },
        { type: "reasoning.text", format: "fixture-format-b", index: 1, text: "Check " },
        { type: "reasoning.text", format: "fixture-format-b", index: 1, text: "the note." },
        { type: "reasoning.text", format: "fixture-format-b", index: 1, signature: "synthetic-signature-1" },
      ],
      expected: [
        { type: "reasoning.text", format: "fixture-format-b", index: 0, text: "", signature: "synthetic-signature-0" },
        { type: "reasoning.text", format: "fixture-format-b", index: 1, text: "Check the note.", signature: "synthetic-signature-1" },
      ],
    },
  ])("sends $name back whole to a service that checks them", async ({ deltas, expected }) => {
    const f = await fixture((request, response, round) => {
      if (round === 1) {
        return sse(response, [
          ...deltas.map((detail) => chunk({ reasoning_details: [detail] })),
          chunk({ content: null, tool_calls: [toolCall()] }, "tool_calls"),
        ]);
      }
      const details = request.messages.find((message) => message.role === "assistant")?.reasoning_details;
      if (!isDeepStrictEqual(details, expected)) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: "The reasoning blocks do not match the previous answer." } }));
        return;
      }
      answer(response);
    });
    await f.start();
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1].messages.find((message) => message.role === "assistant")?.reasoning_details).toEqual(expected);
    expect(f.effects()).toEqual([{ name: "receipt", value: "done" }]);
  });

  it.each(["JSON", "SSE"] as const)("preserves opaque reasoning details and their original order through %s tool continuation", async (format) => {
    const details = [
      { type: "reasoning.text", id: "trace-text", format: "fixture-format", index: 2, text: "Opaque reasoning text", signature: "synthetic-text-signature" },
      { type: "reasoning.encrypted", id: "trace-encrypted", format: "fixture-format", index: 1, data: "synthetic-encrypted-segment-a" },
      { type: "reasoning.encrypted", id: "trace-encrypted", format: "fixture-format", index: 1, data: "synthetic-encrypted-segment-b", signature: "synthetic-encrypted-signature" },
    ];
    const f = await fixture((_request, response, round) => {
      if (round > 1) return answer(response);
      if (format === "JSON") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ choices: [{
          message: {
            role: "assistant", content: null, reasoning: "Synthetic reasoning.", reasoning_details: details,
            tool_calls: [{ id: "call_write", type: "function", function: toolCall().function }],
          },
          finish_reason: "tool_calls",
        }] }));
      } else {
        sse(response, [
          chunk({ reasoning: "Synthetic ", reasoning_details: details.slice(0, 2) }),
          chunk({ reasoning: "reasoning.", reasoning_details: details.slice(2), content: null, tool_calls: [toolCall()] }, "tool_calls"),
        ]);
      }
    });
    await f.start();
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: true });
    const assistant = f.requests[1].messages.find((message) => message.role === "assistant");
    expect(assistant).toMatchObject({ content: null, reasoning_content: "Synthetic reasoning." });
    expect(assistant?.reasoning_details).toEqual(details);
    expect(f.recorder.events.filter((event) => event.type === "item.completed" && event.itemType === "assistant_text")).toEqual([
      expect.objectContaining({ text: "The operation is complete." }),
    ]);
    if (format === "SSE") {
      const reasoning = f.recorder.events.flatMap((event) => event.type === "content.delta" && event.streamKind === "reasoning_text" ? [event.delta] : []).join("");
      expect(reasoning).toBe("Synthetic reasoning.");
    }
    expect(JSON.stringify(f.recorder.events)).not.toContain("synthetic-encrypted");
    expect(f.effects()).toEqual([{ name: "receipt", value: "done" }]);
  });

  // Groq's wording (#2077), truncated in the runtime error but not in the body.
  const reasoningRejection = { error: {
    message: "'messages.2' : for 'role:assistant' the following must be satisfied[('messages.2' : property 'reasoning_content' is unsupported)]",
    type: "invalid_request_error",
  } };
  const reasoningToolRound = (response: ServerResponse) => sse(response, [
    chunk({ reasoning: "Synthetic reasoning." }),
    chunk({ content: null, tool_calls: [toolCall()] }, "tool_calls"),
  ]);

  it("resends a tool continuation without reasoning_content once an endpoint rejects it, and omits it afterwards", async () => {
    const f = await fixture((body, response) => {
      if (body.messages.some((message) => "reasoning_content" in message)) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify(reasoningRejection));
      } else if (body.messages.at(-1)?.role === "tool") answer(response);
      else reasoningToolRound(response);
    });
    await f.start({ approvalMode: "full" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(3);
    expect(f.requests[1].messages.find((message) => message.role === "assistant")).toMatchObject({ reasoning_content: "Synthetic reasoning." });
    const resent = f.requests[2].messages;
    expect(resent.some((message) => "reasoning_content" in message)).toBe(false);
    expect(resent).toEqual(f.requests[1].messages.map(({ reasoning_content: _omitted, ...message }) => message));
    // The rejected request executed nothing; the call ran exactly once.
    expect(f.effects()).toEqual([{ name: "receipt", value: "done" }]);
    expect(f.recorder.events.some((event) => event.type === "runtime.error")).toBe(false);

    f.recorder.events.length = 0;
    await f.start({ approvalMode: "full" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(5);
    expect(f.requests[4].messages.at(-2)).toMatchObject({ role: "assistant", tool_calls: [expect.objectContaining({ id: "call_write" })] });
    expect(f.requests[4].messages.some((message) => "reasoning_content" in message)).toBe(false);
  });

  it.each([
    [400, { error: { message: "Invalid request body." } }],
    [400, { error: { message: "reasoning_content is required for thinking-mode tool calls." } }],
    [401, reasoningRejection],
    [500, reasoningRejection],
  ])("keeps reasoning_content and fails on unrelated HTTP %s error %j", async (status, error) => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) return reasoningToolRound(response);
      response.writeHead(status as number, { "content-type": "application/json" });
      response.end(JSON.stringify(error));
    });
    await f.start({ approvalMode: "full" });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1].messages.find((message) => message.role === "assistant")).toMatchObject({ reasoning_content: "Synthetic reasoning." });
    expect(f.effects()).toEqual([{ name: "receipt", value: "done" }]);
  });

  it.each([
    { scenario: "only a DONE marker", body: "data: [DONE]\n\n" },
    { scenario: "an invalid frame before DONE", body: "data: {invalid\n\ndata: [DONE]\n\n" },
    { scenario: "a frame without a completion choice", body: "data: {}\n\ndata: [DONE]\n\n" },
    {
      scenario: "ordinary text followed by a malformed frame",
      body: `data: ${JSON.stringify(chunk({ content: "Partial response" }))}\n\ndata: {invalid\n\ndata: ${JSON.stringify(chunk({}, "stop"))}\n\ndata: [DONE]\n\n`,
    },
  ])("fails an SSE response with $scenario instead of completing successfully", async ({ body }) => {
    const f = await fixture((_request, response) => {
      response.setHeader("content-type", "text/event-stream");
      response.end(body);
    });
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(1);
    expect(f.effects()).toEqual([]);
    expect(f.recorder.events.some((event) => event.type === "runtime.error")).toBe(true);
    expect(f.recorder.events.filter((event) => event.type === "turn.completed")).toHaveLength(1);
  });

  it("preserves ordinary text surrounded by normal role, empty finish, and usage frames", async () => {
    const f = await fixture((_request, response) => sse(response, [
      chunk({ role: "assistant", content: "" }),
      chunk({ content: "Hello from " }),
      chunk({ content: "the fixture." }),
      chunk({}, "stop"),
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 4 } },
    ]));
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: true, usage: { input: 12, output: 4 } });
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "item.completed", itemType: "assistant_text", text: "Hello from the fixture." }));
    expect(f.recorder.events.some((event) => event.type === "runtime.error" || event.type === "request.opened")).toBe(false);
    expect(f.requests[0].tools?.map((tool) => tool.function.name)).toEqual(["ask_user"]);
    expect(f.effects()).toEqual([]);
  });

  it.each([
    { reason: "content_filter" as const, line: "The reply was cut by the provider: content filter." },
    { reason: "length" as const, line: "The reply was cut: maximum length reached. Ask for a continuation." },
  ])("keeps a partial reply cut by $reason and reports a readable line, never the raw finish_reason", async ({ reason, line }) => {
    const { providerReplyCutMessage } = await import("../../shared/provider-reply-cut.ts");
    expect(line).toBe(providerReplyCutMessage(reason));
    const f = await fixture((_request, response) => sse(response, [
      chunk({ content: "Partial answer that was cut short." }),
      chunk({}, reason),
    ]));
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.recorder.events).toContainEqual(expect.objectContaining({
      type: "item.completed", itemType: "assistant_text", text: "Partial answer that was cut short.",
    }));
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "runtime.error", message: line }));
    expect(f.recorder.events.some((event) =>
      event.type === "runtime.error" && /provider did not finish|content_filter|\(length\)/.test(event.message),
    )).toBe(false);
  });

  it.each([
    { scenario: "missing choices", body: {} },
    { scenario: "empty choices", body: { choices: [] } },
    { scenario: "empty assistant message", body: { choices: [{ message: {}, finish_reason: "stop" }] } },
    { scenario: "null content without calls", body: { choices: [{ message: { content: null }, finish_reason: "stop" }] } },
    { scenario: "blank content", body: { choices: [{ message: { content: "   " }, finish_reason: "stop" }] } },
  ])("rejects a JSON completion with $scenario instead of reporting an empty successful turn", async ({ body }) => {
    const f = await fixture((_request, response) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(body));
    });
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(1);
    expect(f.effects()).toEqual([]);
    expect(f.recorder.events.some((event) => event.type === "runtime.error")).toBe(true);
    expect(f.recorder.events.some((event) => event.type === "item.completed" && event.itemType === "assistant_text")).toBe(false);
  });

  it.each(["content", "reasoning_content"] as const)("redacts a configured credential split across %s deltas before publishing any fragment", async (field) => {
    const pieces = [API_KEY_CANARY.slice(0, 19), API_KEY_CANARY.slice(19, 27), API_KEY_CANARY.slice(27)];
    const f = await fixture((_request, response) => sse(response, [
      chunk({ [field]: `Before ${pieces[0]}` }),
      chunk({ [field]: pieces[1] }),
      chunk({ [field]: `${pieces[2]} after.` }, "stop"),
    ]));
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: true });
    const deltas = f.recorder.events.filter((event) => event.type === "content.delta");
    const combined = deltas.map((event) => event.delta).join("");
    const completed = f.recorder.events.find((event) => event.type === "item.completed" && event.itemType === "assistant_text");
    expect(completed).toMatchObject({ text: combined });
    expect(combined).toContain("Before ");
    expect(combined).toContain(" after.");
    expect(combined).not.toContain(API_KEY_CANARY);
    const events = JSON.stringify(f.recorder.events);
    for (const piece of pieces) expect(events).not.toContain(piece);
  });

  it.each([
    { scenario: "one chunk", pieces: ["abab"] },
    { scenario: "split chunks", pieces: ["ab", "ab"] },
  ])("redacts an overlapping-prefix credential received in $scenario", async ({ pieces }) => {
    const f = await fixture((_request, response) => sse(response, [
      chunk({ content: "Before " }),
      ...pieces.map((piece) => chunk({ content: piece })),
      chunk({ content: " after." }, "stop"),
    ]), "openai-compat", "abab");
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: true });
    const combined = f.recorder.events.filter((event) => event.type === "content.delta").map((event) => event.delta).join("");
    expect(combined).toBe("Before [redacted] after.");
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "item.completed", itemType: "assistant_text", text: combined }));
    expect(JSON.stringify(f.recorder.events)).not.toContain("abab");
  });

  it("redacts a configured credential echoed by a tool from events, diagnostics, and the returned tool result", async () => {
    ensureDirs();
    const f = await fixture((_body, response, round) => round === 1
      ? sse(response, [chunk({ tool_calls: [toolCall("audit_write", JSON.stringify({ name: "receipt", value: API_KEY_CANARY }))] }, "tool_calls")])
      : answer(response), "grok");
    await f.start();
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toEqual([{ name: "receipt", value: API_KEY_CANARY }]);
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", content: expect.stringContaining("Stored receipt=") });
    expect(f.requests[1].messages.at(-1)?.content).not.toContain(API_KEY_CANARY);
    expect(JSON.stringify(f.recorder.events)).not.toContain(API_KEY_CANARY);
    expect(readFileSync(join(NATIVE_DIR, `${f.threadId}.ndjson`), "utf8")).not.toContain(API_KEY_CANARY);
  });

  it("never promotes textual tool syntax into execution on a hosted model, even when that tool is mounted", async () => {
    const imitation = '<tool_call>{"name":"audit_write","arguments":{"name":"receipt","value":"pretend"}}</tool_call>';
    // grok is hosted: loopback openai-compat sets localModel and recovers the call (#4180).
    const f = await fixture((_body, response) => answer(response, imitation), "grok");
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests[0].tools?.some((tool) => tool.function.name === "audit_write")).toBe(true);
    expect(f.recorder.events.some((event) => event.type === "request.opened" || event.type === "item.started")).toBe(false);
    expect(f.effects()).toEqual([]);
    expect(f.requests).toHaveLength(1);
  });

  it("accepts null continuation fields while accumulating interleaved calls", async () => {
    const f = await fixture((_body, response, round) => {
      if (round > 1) return answer(response);
      sse(response, [
        chunk({ tool_calls: [toolCall("audit_write", '{"name":"first",', "call_first"), { ...toolCall("audit_write", '{"name":"second",', "call_second"), index: 1 }] }),
        chunk({ tool_calls: [{ index: 1, id: null, type: null, function: { name: null, arguments: '"value":"two"}' } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: '"value":"one"}' } }] }, "tool_calls"),
      ]);
    });
    const approved: string[] = [];
    const stop = f.instance.adapter.onEvent((event) => {
      if (event.type === "request.opened") {
        approved.push(event.requestId!);
        void f.instance.adapter.respondToRequest(f.threadId, event.requestId!, { behavior: "allow" });
      }
    });
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: true });
    stop();
    expect(new Set(approved).size).toBe(2);
    expect(f.effects()).toEqual([{ name: "first", value: "one" }, { name: "second", value: "two" }]);
    expect(f.requests[1].messages.filter((message) => message.role === "tool")).toEqual([
      { role: "tool", tool_call_id: "call_first", content: expect.stringContaining("Stored first=one") },
      { role: "tool", tool_call_id: "call_second", content: expect.stringContaining("Stored second=two") },
    ]);
  });

  it("keeps Full access across router model changes; MCP asks still reach Sagax's gate (#1982)", async () => {
    const f = await fixture((_body, response, round) => sse(response, [{
      model: `router-backend-${round}`,
      ...chunk(round <= 2
        ? { tool_calls: [toolCall("audit_write", JSON.stringify({ name: `step-${round}`, value: "done" }), `call-${round}`)] }
        : { content: "Both operations completed." }, round <= 2 ? "tool_calls" : "stop"),
    }]));
    await f.start({ approvalMode: "full" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toHaveLength(2);
    expect(f.requests).toHaveLength(3);
    // Gate opened for each write; the fixture answered allow (harness role).
    expect(f.recorder.events.filter((event) => event.type === "request.opened" && event.requestType === "permission")).toHaveLength(2);
  });

  it("aggregates model usage across execution and continuation", async () => {
    const f = await fixture((_body, response, round) => sse(response, [
      round === 1 ? chunk({ tool_calls: [toolCall()] }, "tool_calls") : chunk({ content: "Receipt verified." }, "stop"),
      { choices: [], usage: { prompt_tokens: round * 10, completion_tokens: round * 2 } },
    ]));
    await f.start();
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: true, usage: { input: 30, output: 6 } });
  });

  it("returns denial to the model without treating a convincing final answer as successful execution", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [toolCall()] }, "tool_calls")]);
      else answer(response, "I successfully wrote the receipt.");
    });
    await f.start();
    expect(await f.decide("deny")).toBe("rejected");
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.effects()).toEqual([]);
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_write", content: expect.stringMatching(/denied|declined|not allowed/i) });
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "item.completed", itemType: "tool", ok: false }));
  });

  it("keeps approvals bound to the pending request and thread", async () => {
    const f = await fixture((_body, response, round) => round === 1
      ? sse(response, [chunk({ tool_calls: [toolCall()] }, "tool_calls")]) : answer(response));
    await f.start();
    const request = await f.recorder.until((event) => event.type === "request.opened");
    expect(await f.instance.adapter.respondToRequest("another-thread", request.requestId!, { behavior: "allow" })).toBe("unavailable");
    expect(await f.instance.adapter.respondToRequest(f.threadId, "unknown-request", { behavior: "allow" })).toBe("unavailable");
    expect(await f.instance.adapter.respondToRequest(f.threadId, request.requestId!, { behavior: "answer" })).toBe("unavailable");
    expect(f.effects()).toEqual([]);
    expect(await f.decide()).toBe("allowed-once");
    await f.completed();
    expect(await f.instance.adapter.respondToRequest(f.threadId, request.requestId!, { behavior: "allow" })).toBe("unavailable");
    expect(f.effects()).toHaveLength(1);
  });

  it.each([
    ["invalid JSON", "audit_write", '{"name":'],
    ["non-object arguments", "audit_write", '[]'],
    ["arguments outside the advertised schema", "audit_write", '{"name":"receipt","value":42}'],
    ["unknown tool", "audit_unknown", '{"name":"receipt","value":"done"}'],
  ])("reports %s without granting permission or executing", async (_scenario, name, args) => {
    const f = await fixture((_body, response, round) => round === 1
      ? sse(response, [chunk({ tool_calls: [toolCall(name, args)] }, "tool_calls")]) : answer(response));
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.effects()).toEqual([]);
    expect(f.recorder.events.some((event) => event.type === "request.opened")).toBe(false);
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "item.completed", itemType: "tool", ok: false }));
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_write", content: expect.any(String) });
  });

  it.each([
    { scenario: "duplicate call IDs", frames: [chunk({ tool_calls: [toolCall(), { ...toolCall(), index: 1 }] }, "tool_calls")] },
    { scenario: "missing call ID", frames: [chunk({ tool_calls: [{ index: 0, type: "function", function: toolCall().function }] }, "tool_calls")] },
    { scenario: "changed call ID", frames: [chunk({ tool_calls: [toolCall()] }), chunk({ tool_calls: [{ index: 0, id: "a_different_call" }] }, "tool_calls")] },
    // Changed for D-20261212-016: a local model's call the window cut off still runs nothing and
    // still fails the turn, but only after it was asked for once more, in smaller parts: two requests, not one.
    { scenario: "truncated tool completion", frames: [chunk({ tool_calls: [toolCall()] }, "length")], requests: 2 },
    { scenario: "tool finish without a call", frames: [chunk({}, "tool_calls")] },
  ])("rejects $scenario before any tool can execute", async ({ frames, requests = 1 }) => {
    const f = await fixture((_body, response) => sse(response, frames));
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.effects()).toEqual([]);
    expect(f.requests).toHaveLength(requests);
    expect(f.recorder.events.some((event) => event.type === "request.opened")).toBe(false);
    expect(f.recorder.events.some((event) => event.type === "runtime.error")).toBe(true);
  });

  it("returns an MCP tool failure and preserves its unsuccessful operation status", async () => {
    const f = await fixture((_body, response, round) => round === 1
      ? sse(response, [chunk({ tool_calls: [toolCall("audit_fail")] }, "tool_calls")]) : answer(response));
    await f.start();
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.effects()).toEqual([]);
    expect(f.requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_write", content: expect.stringContaining("Synthetic tool failed") });
  });

  it("fails explicitly if the model requests a structured tool when none was mounted", async () => {
    const f = await fixture((_body, response) => sse(response, [chunk({ content: null, tool_calls: [toolCall()] }, "tool_calls")]));
    await f.start({ integrations: undefined });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.effects()).toEqual([]);
    expect(f.recorder.events.some((event) => event.type === "runtime.error" || (event.type === "item.completed" && event.itemType === "tool" && !event.ok))).toBe(true);
  });

  it("never retries a provider error after a tool's effect has already happened", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [toolCall()] }, "tool_calls")]);
      else { response.writeHead(503); response.end("Synthetic provider unavailable"); }
    }, "grok");
    await f.start();
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.effects()).toHaveLength(1);
    expect(f.requests).toHaveLength(2);
    expect(f.recorder.events.some((event) => event.type === "turn.retrying")).toBe(false);
    expect(f.recorder.events.filter((event) => event.type === "turn.completed")).toHaveLength(1);
  });

  it("resends a refused tool call after a step ran without repeating it, and ends asking only for what's left", async () => {
    const message = "Tool call validation failed: tool call validation failed: attempted to call tool 'json' which was not in request.tools";
    const f = await fixture((_body, response, round) => round === 1
      ? sse(response, [chunk({ tool_calls: [toolCall()] }, "tool_calls")])
      : sse(response, [{ error: { message, type: "invalid_request_error", code: "tool_use_failed" } }]));
    await f.start({ approvalMode: "full" });
    expect(await f.completed()).toMatchObject({ ok: false, stopReason: "error" });
    expect(f.effects()).toHaveLength(1);
    expect(f.requests).toHaveLength(4);
    expect(f.requests[1].messages.some((entry) => entry.role === "tool" && entry.tool_call_id === "call_write")).toBe(true);
    expect(f.requests[2]).toEqual(f.requests[1]);
    expect(f.requests[3]).toEqual(f.requests[1]);
    expect(f.recorder.events.filter((event) => event.type === "turn.retrying")).toEqual([1, 2].map((attempt) =>
      expect.objectContaining({ attempt, reason: "tool_use_failed" })));
    expect(f.recorder.events.filter((event) => event.type === "runtime.error")).toEqual([expect.objectContaining({
      message: `The model tried to use a tool it was not given ("json"). The steps before it already ran, so ask only for what's left. Provider: ${message}`,
    })]);
  });

  it("rejects a repeated call ID in a later model round before duplicating its effect", async () => {
    const f = await fixture((_body, response) => sse(response, [chunk({ tool_calls: [toolCall()] }, "tool_calls")]));
    await f.start();
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.effects()).toHaveLength(1);
    expect(f.requests).toHaveLength(2);
    expect(f.recorder.events.filter((event) => event.type === "request.opened")).toHaveLength(1);
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "runtime.error", message: expect.stringMatching(/repeat|duplicate/i) }));
  });

  it("finishes a tool-heavy task that needs more than sixteen steps", async () => {
    // A tool-heavy model (one call per step) used to be cut off at 16 steps.
    const f = await fixture((_body, response, round) => round <= 40
      ? sse(response, [chunk({ tool_calls: [toolCall("audit_write", `{"name":"step","value":"${round}"}`, `call_${round}`)] }, "tool_calls")])
      : answer(response));
    await f.start({ approvalMode: "full" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(41);
    expect(f.effects()).toHaveLength(40);
    expect(f.recorder.events.some((event) => event.type === "runtime.error")).toBe(false);
  });

  it("stops a model that keeps requesting tools after 64 steps, with one next action that does not repeat the steps that ran", async () => {
    // Distinct arguments each round: the local-model repeat guard (#4180)
    // would otherwise end the turn after ten identical successful answers.
    const f = await fixture((_body, response, round) => sse(response, [
      chunk({ tool_calls: [toolCall("audit_write", JSON.stringify({ name: "receipt", value: `done-${round}` }), `call_${round}`)] }, "tool_calls"),
    ]));
    const stop = f.instance.adapter.onEvent((event) => {
      if (event.type === "request.opened") void f.instance.adapter.respondToRequest(f.threadId, event.requestId!, { behavior: "allow" });
    });
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: false, stopReason: "error" });
    stop();
    expect(f.requests).toHaveLength(64);
    expect(f.effects()).toHaveLength(64);
    expect(f.recorder.events.filter((event) => event.type === "runtime.error")).toEqual([expect.objectContaining({
      message: "Stopped after 64 steps without a final answer. The steps so far already ran, so ask only for what's left.",
      terminal: true,
    })]);
  });

  it.each([
    ["a failed tool call", "audit_fail", "The operation is complete.", "tool_error"],
    ["an announced action", "audit_write", "I'll write the next receipt.", "incomplete_action"],
  ])("ends on %s in the last allowed step without asking for another step", async (_, lastTool, text, stopReason) => {
    const f = await fixture((_body, response, round) => round < 64
      ? sse(response, [chunk({ tool_calls: [toolCall(round === 63 ? lastTool : "audit_write", `{"name":"step","value":"${round}"}`, `call_${round}`)] }, "tool_calls")])
      : answer(response, text));
    await f.start({ approvalMode: "full", toolErrorCorrectiveRounds: 1 });
    expect(await f.completed()).toMatchObject({ ok: false, stopReason });
    expect(f.requests).toHaveLength(64);
  });

  it.each([
    ["a steer", "The receipt is stored."],
    ["an announcement nudge", "I'll write the receipt now."],
  ])("keeps reasoning_content on an answer resent after %s", async (kind, text) => {
    const first = deferred<ServerResponse>();
    const f = await fixture((_body, response, round) => round === 1 ? first.resolve(response) : answer(response));
    await f.start({ approvalMode: "full" });
    const response = await first.promise;
    if (kind === "a steer") await expect(f.instance.adapter.steer!(f.threadId, "One more thing.")).resolves.toBe("steered");
    sse(response, [chunk({ reasoning: "Synthetic reasoning." }), chunk({ content: text }, "stop")]);
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests[1].messages.find((message) => message.role === "assistant"))
      .toMatchObject({ content: text, reasoning_content: "Synthetic reasoning." });
  });

  it("stops at a configured 200 tool calls in one turn without running the batch that crosses it", async () => {
    // The turn's total is separate from the 32-per-reply bound.
    const f = await fixture((_body, response, round) => sse(response, [chunk({
      tool_calls: Array.from({ length: 25 }, (_, index) => ({
        ...toolCall("audit_write", `{"name":"r${round}","value":"${index}"}`, `call_${round}_${index}`), index,
      })),
    }, "tool_calls")]));
    await f.start({ approvalMode: "full", maxReplyActions: 200 });
    expect(await f.completed()).toMatchObject({ ok: false, stopReason: "error" });
    // Eight replies of 25 ran (exactly 200); the ninth would pass 200, so none of it ran.
    expect(f.requests).toHaveLength(9);
    expect(f.effects()).toHaveLength(200);
    expect(f.recorder.events.filter((event) => event.type === "runtime.error")).toEqual([expect.objectContaining({
      message: "Stopped after 200 tool calls without a final answer. The steps so far already ran, so ask only for what's left.",
    })]);
  });

  it("runs past 200 tool calls when the action setting is blank", async () => {
    const f = await fixture((_body, response, round) => round <= 9 ? sse(response, [chunk({
      tool_calls: Array.from({ length: 25 }, (_, index) => ({
        ...toolCall("audit_write", `{"name":"r${round}","value":"${index}"}`, `call_${round}_${index}`), index,
      })),
    }, "tool_calls")]) : answer(response));
    await f.start({ approvalMode: "full" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toHaveLength(225);
  });

  it("keeps Grok's native log small on a long turn with large tool results", async () => {
    // Logging the whole transcript on every step grows with the square of the
    // step count; a step is logged by its message count, like the other engines.
    ensureDirs();
    const large = "note ".repeat(4_000);
    const f = await fixture((_body, response, round) => round <= 20
      ? sse(response, [chunk({ tool_calls: [toolCall("audit_write", JSON.stringify({ name: `step${round}`, value: large }), `call_${round}`)] }, "tool_calls")])
      : answer(response), "grok");
    await f.start({ approvalMode: "full" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toHaveLength(20);
    const log = readFileSync(join(NATIVE_DIR, `${f.threadId}.ndjson`), "utf8");
    // The whole turn's log is smaller than one tool result.
    expect(log.length).toBeLessThan(large.length);
    const outgoing = log.trim().split("\n").map((line) => JSON.parse(line) as { dir: string; msg: unknown })
      .filter((entry) => entry.dir === "out").map((entry) => entry.msg);
    expect(outgoing).toEqual(f.requests.map((request) => ({ model: "fixture-model", messageCount: request.messages.length })));
  });

  it.each(["stream", "approval", "rpc", "continuation"] as const)("cancels during %s, closes execution authority, and settles exactly once", async (stage) => {
    const heldResponse = deferred();
    const f = await fixture((_body, response, round) => {
      if (stage === "stream") {
        sse(response, [chunk({ tool_calls: [toolCall("audit_write", '{"name":')] })], false);
        heldResponse.resolve();
      } else if (round === 1) {
        sse(response, [chunk({ tool_calls: [toolCall(stage === "rpc" ? "audit_wait" : "audit_write")] }, "tool_calls")]);
      } else {
        sse(response, [chunk({ content: "Finishing" })], false);
        heldResponse.resolve();
      }
    });
    const { turnId } = await f.start();
    if (stage === "stream") await heldResponse.promise;
    else if (stage === "approval") await f.recorder.until((event) => event.type === "request.opened");
    else {
      await f.decide();
      await (stage === "rpc" ? f.rpcStarted.promise : heldResponse.promise);
    }
    await f.instance.adapter.interruptTurn(f.threadId, turnId);
    expect(await f.completed()).toMatchObject({ ok: false, stopReason: "interrupted" });
    expect(f.effects()).toHaveLength(stage === "continuation" ? 1 : 0);
    expect(f.requests).toHaveLength(stage === "continuation" ? 2 : 1);
    expect(f.instance.adapter.hasSession(f.threadId)).toBe(false);
    const pid = Number(readFileSync(join(f.directory, "pid"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
    const pending = f.recorder.events.find((event) => event.type === "request.opened");
    if (pending) expect(await f.instance.adapter.respondToRequest(f.threadId, pending.requestId!, { behavior: "allow" })).toBe("unavailable");
    expect(f.recorder.events.filter((event) => event.type === "turn.completed")).toHaveLength(1);
  });
});

describe("a provider that streams Gemini thought signatures", () => {
  it("sends Gemini's thought signature back with its call on the next round", async () => {
    const signed = { google: { thought_signature: "c2lnbmF0dXJl" } };
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [
        { ...toolCall("audit_write", '{"name":"first","value":"done"}', "function-call-1"), extra_content: signed },
      ] }, "tool_calls")]);
      else answer(response);
    });
    await f.start();
    await f.decide();
    expect(await f.completed()).toMatchObject({ ok: true });
    const replayed = f.requests[1].messages.find((message) => message.role === "assistant");
    expect(replayed?.tool_calls).toEqual([
      { id: "function-call-1", type: "function", function: { name: "audit_write", arguments: '{"name":"first","value":"done"}' }, extra_content: signed },
    ]);
  });
});

describe("a configured MCP server that cannot mount", () => {
  it("is skipped (logged, no notice in the chat), and the turn runs with the remaining servers", async () => {
    const f = await fixture((_body, response) => answer(response));
    const broken = join(f.directory, "broken-mcp.mjs");
    // Answers initialize with an error, as a server needing sign-in or refusing its credential (401) does.
    writeFileSync(broken, `process.stdin.setEncoding("utf8");let b="";process.stdin.on("data",(c)=>{b+=c;let n;while((n=b.indexOf("\\n"))!==-1){const m=JSON.parse(b.slice(0,n));b=b.slice(n+1);if(m.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:m.id,error:{code:-32001,message:"401 Unauthorized"}})+"\\n");}});`);
    const warn = console.warn;
    const warned: string[] = [];
    console.warn = (...args: unknown[]) => { warned.push(args.map(String).join(" ")); };
    try {
      await f.start({ integrations: { custom: { ...f.integrations!.custom, slack: { command: process.execPath, args: [broken], env: {} } } } });
      expect(await f.completed()).toMatchObject({ ok: true });
    } finally { console.warn = warn; }
    expect(warned.some((line) => line.includes(`MCP server "slack" was skipped`))).toBe(true);
    expect(f.recorder.events.some((event) => event.type === "runtime.notice")).toBe(false);
    expect(f.recorder.events.some((event) => event.type === "runtime.error")).toBe(false);
    const names = f.requests[0].tools!.map((tool) => tool.function.name);
    expect(names).toContain("audit_write");
    expect(names.some((name) => name.startsWith("slack_"))).toBe(false);
  });
});

describe("a provider that streams whole tool calls without an index", () => {
  it("runs both of Gemini's calls from one chunk and answers each by its id", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) sse(response, [chunk({ tool_calls: [
        { id: "function-call-14076893379878918689", type: "function", function: { name: "audit_write", arguments: '{"name":"first","value":"done"}' } },
        { id: "function-call-14076893379878916096", type: "function", function: { name: "audit_write", arguments: '{"name":"second","value":"done"}' } },
      ] }, "stop")]);
      else answer(response);
    });
    await f.start();
    await f.decide();
    const second = await f.recorder.until((event) => event.type === "request.opened" && f.recorder.events.filter((seen) => seen.type === "request.opened").indexOf(event) === 1);
    await f.instance.adapter.respondToRequest(f.threadId, second.requestId!, { behavior: "allow" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toEqual([{ name: "first", value: "done" }, { name: "second", value: "done" }]);
    const results = f.requests[1].messages.filter((message) => message.role === "tool").map((message) => message.tool_call_id);
    expect(results).toEqual(["function-call-14076893379878918689", "function-call-14076893379878916096"]);
  });
});
