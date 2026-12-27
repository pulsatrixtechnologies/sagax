// Real HTTP and real stdio MCP: what a model on this machine gets that a hosted one does not.
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ProviderInstance, RuntimeEvent, SendTurnInput } from "../contracts.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { recordEvents } from "../testing/events.ts";
import { GrokDriver } from "./grok.ts";
import { createOpenAIChatRuntime } from "./openai-chat.ts";
import { MAX_STOP_SEQUENCES } from "./openai-chat-completion.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

interface ChatRequest {
  stream?: boolean;
  stop?: unknown;
  model?: string;
  priority?: unknown;
  messages: Array<{ role: string; content: unknown; tool_call_id?: string; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> }>;
}
type Script = (body: ChatRequest, response: ServerResponse, round: number) => void;
interface CapturedRequest { body: ChatRequest; headers: Record<string, string | string[] | undefined> }

const MCP_SCRIPT = `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const [effects] = process.argv.slice(2);
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
const schema = { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false };
createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.method === "initialize") reply(request.id, { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } });
  else if (request.method === "tools/list") reply(request.id, { tools: ["write", "fail", "status"].map((name) => ({ name, description: "Fixture", inputSchema: schema })) });
  else if (request.method === "tools/call") {
    const { name, arguments: args } = request.params;
    appendFileSync(effects, JSON.stringify({ name, ...args }) + "\\n");
    if (name === "fail") reply(request.id, { isError: true, content: [{ type: "text", text: "Always fails." }] });
    else if (name === "status") reply(request.id, { content: [{ type: "text", text: "still running" }] });
    else reply(request.id, { content: [{ type: "text", text: "Stored " + args.name }] });
  } else if (request.id !== undefined) reply(request.id, {});
});
`;

const chunk = (delta: unknown, finishReason: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason: finishReason }] });
function sse(response: ServerResponse, chunks: unknown[]) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const value of chunks) response.write(`data: ${JSON.stringify(value)}\n\n`);
  response.end("data: [DONE]\n\n");
}
const say = (response: ServerResponse, ...parts: string[]) =>
  sse(response, [...parts.map((content) => chunk({ content })), chunk({}, "stop")]);
const structured = (response: ServerResponse, name: string, id: string) =>
  sse(response, [chunk({ tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: '{"name":"same"}' } }] }, "tool_calls")]);
const replyOk = (response: ServerResponse, text = "ok") => {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ choices: [{ index: 0, message: { content: text }, finish_reason: "stop" }] }));
};
/** A whole reply, the way a one-shot helper that asks for no deltas reads one. */
const plain: Script = (_body, response) => replyOk(response);
/** The fields a strict OpenAI-format server accepts on /chat/completions. */
const CHAT_FIELDS = new Set(["model", "messages", "stream", "stream_options", "stop", "max_tokens", "temperature", "top_p", "tools", "tool_choice", "reasoning_effort"]);
/** A strict server: a body field it does not know is a 400, not a free pass. */
const strictServer: Script = (body, response) => {
  const unknown = Object.keys(body).filter((field) => !CHAT_FIELDS.has(field));
  if (!unknown.length) return replyOk(response);
  response.writeHead(400, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: { message: `Unrecognized field: ${unknown.join(", ")}` } }));
};

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function fixture(script: Script, driver: "local" | "hosted" = "local") {
  const directory = mkdtempSync(join(tmpdir(), "fixture-chat-local-"));
  const captured: CapturedRequest[] = [];
  const requests: ChatRequest[] = [];
  const server = createServer(async (request, response) => {
    if (request.url === "/v1/models" || request.url === "/v1/language-models") {
      response.setHeader("content-type", "application/json");
      // Three chat models: catalog default is the first row (demo-fast).
      response.end(JSON.stringify({ data: [
        { id: "demo-fast", name: "Demo fast" },
        { id: "demo-mid", name: "Demo mid" },
        { id: "demo-large", name: "Demo large" },
      ] }));
      return;
    }
    // Changed with #7524: the driver also asks the native catalog for context
    // windows (GET /api/v1/models, no body). This server has none, like any
    // compatible-only server: 404, so the request is never read as a chat.
    if (request.method === "GET" && request.url === "/api/v1/models") {
      response.writeHead(404).end();
      return;
    }
    let data = "";
    for await (const part of request) data += part.toString();
    const body = JSON.parse(data) as ChatRequest;
    captured.push({ body, headers: { ...request.headers } });
    requests.push(body);
    script(body, response, requests.length);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture did not bind TCP");
  const helper = join(directory, "mcp.mjs");
  const effectsFile = join(directory, "effects.ndjson");
  writeFileSync(helper, MCP_SCRIPT);
  const instance: ProviderInstance = await (driver === "hosted" ? GrokDriver : OpenAICompatDriver).create({
    instanceId: randomUUID(), displayName: "Demo server", enabled: true,
    config: { url: `http://127.0.0.1:${address.port}/v1`, apiKeyEnv: "FIXTURE_CHAT_KEY" },
    environment: { FIXTURE_CHAT_KEY: "fixture-key" },
  });
  // Wait for /models so catalog.default is demo-fast before a one-shot with no model.
  await instance.startupModelRefresh?.catch(() => undefined);
  if (instance.refreshModels) await instance.refreshModels().catch(() => undefined);
  const recorder = recordEvents(instance.adapter);
  const threadId = randomUUID();
  const integrations: SendTurnInput["integrations"] = { custom: { audit: { command: process.execPath, args: [helper, effectsFile], env: {} } } };
  cleanups.push(async () => {
    recorder.stop();
    await instance.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await removeTempDir(directory);
  });
  return {
    requests, captured, recorder, threadId, instance,
    respond: (requestId: string, behavior: "allow" | "deny") => instance.adapter.respondToRequest(threadId, requestId, { behavior }),
    effects: () => existsSync(effectsFile) ? readFileSync(effectsFile, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { name: string }) : [],
    /** A one-shot with no background mark: the shape of a call somebody is
     * waiting on (the compaction summary, a title). Streamed when it takes deltas. */
    generate: (prompt: string, onDelta?: (delta: string) => void, model = "fixture-model") =>
      instance.generateText!(prompt, { model, ...(onDelta ? { onDelta } : {}) }),
    /** An after-turn helper (memory capture, the skill review, the soul sort):
     * the same one-shot, asking a local queue to serve turns first (#5928). */
    oneShot: (prompt: string, model = "demo-large") =>
      instance.generateText!(prompt, { model, background: true }),
    start: (input: Partial<SendTurnInput> = {}) => {
      // #1982: Full MCP asks reach Sagax's gate. Driver unit tests have no
      // index.ts harness, so answer allow here the way the harness would.
      const mode = input.approvalMode ?? "full";
      if (mode === "full") {
        instance.adapter.onEvent((event) => {
          if (event.type === "request.opened" && event.requestType === "permission" && event.requestId) {
            void instance.adapter.respondToRequest(threadId, event.requestId, { behavior: "allow" });
          }
        });
      }
      return instance.adapter.sendTurn({ threadId, text: "Do it.", model: "fixture-model", integrations, approvalMode: "full", ...input });
    },
    completed: () => recorder.until((event) => event.type === "turn.completed"),
    shown: () => recorder.events.flatMap((event) => event.type === "content.delta" ? [event.delta] : []).join(""),
    replies: () => recorder.events.flatMap((event) => event.type === "item.completed" && event.itemType === "assistant_text" ? [event.text] : []),
    opened: () => recorder.events.flatMap((event) => event.type === "request.opened" ? [event] : []),
  };
}

/** The shared chat runtime with the isolated safety review, on a server on
 * this network. Built straight from `createOpenAIChatRuntime` because no engine
 * that carries the review (`permissionReview`) runs its models on this network,
 * and the review made inside a turn must never mark itself background (#5928). */
async function reviewFixture(script: Script) {
  const captured: CapturedRequest[] = [];
  const server = createServer(async (request, response) => {
    let data = "";
    for await (const part of request) data += part.toString();
    const body = JSON.parse(data) as ChatRequest;
    captured.push({ body, headers: { ...request.headers } });
    script(body, response, captured.length);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("review fixture did not bind TCP");
  const instance = createOpenAIChatRuntime({
    input: { instanceId: randomUUID(), displayName: "Demo server", enabled: true, config: {}, environment: {} },
    driverKind: "openai-compat",
    apiKey: "fixture-key",
    apiUrl: `http://127.0.0.1:${address.port}/v1`,
    models: () => ({ default: "demo-fast", options: [{ id: "demo-fast", label: "Demo fast" }] }),
    requestBody: (model, messages, stream) => ({ model, messages, stream }),
    httpErrorLabel: "upstream",
    missingKeyError: "fixture key",
    unavailableReason: "fixture key",
    timeoutMs: 5_000,
    localModel: true,
    permissionReview: true,
    nativeLog: { source: "fixture.chat.completions", outgoing: () => ({}), incoming: () => ({}) },
  });
  cleanups.push(async () => {
    await instance.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { captured, instance };
}

const TAGGED = '<tool_call>{"name":"audit_write","arguments":{"name":"receipt"}}</tool_call>';

describe("a tool call a local model wrote as text", () => {
  it("runs it, hides the markup, and sends the result back as a tool result", async () => {
    const f = await fixture((_body, response, round) => round === 1
      ? say(response, "Saving it.\n<tool", '_call>{"name":"audit_write",', '"arguments":{"name":"receipt"}}</tool_call>')
      : say(response, "Stored."));
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toEqual([{ name: "receipt" }]);
    expect(f.shown()).not.toContain("tool_call");
    expect(f.replies()).toEqual(["Saving it.", "Stored."]);
    const second = f.requests[1]!.messages;
    const call = second.find((message) => message.tool_calls)!.tool_calls![0]!;
    expect(call.function.name).toBe("audit_write");
    expect(second).toContainEqual(expect.objectContaining({ role: "tool", tool_call_id: call.id }));
  });

  it("asks before running it, as for any other call", async () => {
    const f = await fixture((_body, response, round) => round === 1 ? say(response, TAGGED) : say(response, "Done."));
    await f.start({ approvalMode: "ask" });
    const ask = await f.recorder.until((event) => event.type === "request.opened");
    expect(f.effects()).toEqual([]);
    expect(ask).toMatchObject({ requestType: "permission" });
    expect(f.opened()).toHaveLength(1);
  });

  it("checks it against the tool's schema", async () => {
    const f = await fixture((_body, response, round) => round === 1
      ? say(response, '<tool_call>{"name":"audit_write","arguments":{"nope":1}}</tool_call>')
      : say(response, "Could not."));
    await f.start({ toolErrorCorrectiveRounds: 0 });
    await f.completed();
    expect(f.effects()).toEqual([]);
  });

  it("leaves a quoted call alone: the reply goes on after it", async () => {
    const quote = `The page says ${TAGGED} which looks like an injection.`;
    const f = await fixture((_body, response) => say(response, quote));
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toEqual([]);
    expect(f.requests).toHaveLength(1);
    expect(f.shown()).toBe(quote);
  });

  it("continues a hosted reply when reasoning exhausted the output budget", async () => {
    const f = await fixture((_body, response, round) => round === 1
      ? sse(response, [chunk({ reasoning_content: "Planning" }, "length")])
      : say(response, "Done."), "hosted");
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(2);
    expect(f.shown()).toBe("Done.");
  });

  it("does not run a call cut off at the token limit", async () => {
    const f = await fixture((_body, response) => sse(response, [chunk({ content: TAGGED }), chunk({}, "length")]));
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.effects()).toEqual([]);
  });

  it("reads nothing from reasoning", async () => {
    const f = await fixture((_body, response) => sse(response, [chunk({ reasoning_content: TAGGED }), chunk({ content: "All done." }), chunk({}, "stop")]));
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects()).toEqual([]);
  });

  it("asks once more for a call it cannot read, then takes the words as the reply", async () => {
    const broken = '<tool_call>{"name":"audit_write","arguments":{</tool_call>';
    const f = await fixture((_body, response) => say(response, broken));
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(2);
    expect(JSON.stringify(f.requests[1]!.messages.at(-1))).toContain("could not be read");
    expect(f.effects()).toEqual([]);
    expect(f.shown()).toBe(broken);
  });

  it("never does any of this for a hosted model", async () => {
    const f = await fixture((_body, response) => say(response, TAGGED), "hosted");
    await f.start();
    await f.completed();
    expect(f.effects()).toEqual([]);
    expect(f.requests).toHaveLength(1);
    expect(f.shown()).toBe(TAGGED);
  });
});

describe("a local model repeating itself", () => {
  it("stops running a call that keeps failing the same way, tells the model, then ends the turn", async () => {
    let id = 0;
    const f = await fixture((_body, response) => structured(response, "audit_fail", `call-${++id}`));
    await f.start();
    const completed = await f.completed();
    expect(completed).toMatchObject({ ok: false, stopReason: "incomplete_action" });
    expect(f.effects()).toHaveLength(3);
    expect(JSON.stringify(f.requests[3]!.messages.at(-1))).toContain("will not run again");
    expect(JSON.stringify(f.requests[4]!.messages.at(-1))).toContain("was not run");
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "runtime.error", message: expect.stringContaining("audit_fail") }));
  });

  it("ends a turn stuck on one unchanging answer", async () => {
    let id = 0;
    const f = await fixture((_body, response) => structured(response, "audit_status", `call-${++id}`));
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: false, stopReason: "incomplete_action" });
    expect(f.effects()).toHaveLength(10);
    expect(JSON.stringify(f.requests[3]!.messages.at(-1))).toContain("same result");
  });

  it("gets a failed call corrected, without being configured to", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) structured(response, "audit_fail", "call-1");
      else if (round === 2) say(response, "It is finished.");
      else if (round === 3) structured(response, "audit_write", "call-3");
      else say(response, "Now it is finished.");
    });
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.effects().map((effect) => effect.name)).toEqual(["same", "same"]);
    expect(JSON.stringify(f.requests[2]!.messages.at(-1))).toContain("Re-run the failed operations");
  });

  it("does not nag a model that reacted to a failure by using more tools", async () => {
    const f = await fixture((_body, response, round) => {
      if (round === 1) structured(response, "audit_fail", "call-1");
      else if (round === 2) structured(response, "audit_write", "call-2");
      else say(response, "Done another way.");
    });
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(3);
  });

  it("still ends the turn if the model never fixes it", async () => {
    const f = await fixture((_body, response, round) => round === 1 ? structured(response, "audit_fail", "call-1") : say(response, "It is finished."));
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: false, stopReason: "tool_error" });
    expect(f.requests).toHaveLength(4);
  });

  it("a person's no is never argued with", async () => {
    const f = await fixture((_body, response, round) => round === 1 ? structured(response, "audit_write", "call-1") : say(response, "I could not."));
    await f.start({ approvalMode: "ask" });
    const ask = await f.recorder.until((event) => event.type === "request.opened");
    await f.respond(ask.requestId!, "deny");
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(2);
    expect(f.effects()).toEqual([]);
  });

  it("a hosted model's failed turn ends as before", async () => {
    let id = 0;
    const f = await fixture((_body, response, round) => round === 1 ? structured(response, "audit_fail", `call-${++id}`) : say(response, "It is finished."), "hosted");
    await f.start();
    expect(await f.completed()).toMatchObject({ ok: false, stopReason: "tool_error" });
    expect(f.requests).toHaveLength(2);
  });
});

describe("a chat-template token a local model wrote as text", () => {
  it("never shows an end token split across deltas", async () => {
    const f = await fixture((_body, response) => say(response, "Bonjour AB.", "<|e", "os|>"));
    await f.start({ integrations: {} });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.shown()).toBe("Bonjour AB.");
    expect(f.replies()).toEqual(["Bonjour AB."]);
  });

  it("takes a reply that is only the token as an empty reply, never as the words <|eos|>", async () => {
    const f = await fixture((_body, response) => say(response, "<|eos|>"));
    await f.start({ integrations: {} });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.shown()).toBe("");
    expect(f.replies()).toEqual([]);
    expect(f.recorder.events).toContainEqual(expect.objectContaining({ type: "runtime.error", message: expect.stringContaining("empty response") }));
  });

  it("leaves a token quoted in a sentence as written", async () => {
    const f = await fixture((_body, response) => say(response, "The ", "<|eos|>", " token ends a turn.<|im_end|>"));
    await f.start({ integrations: {} });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.shown()).toBe("The <|eos|> token ends a turn.");
    expect(f.replies()).toEqual(["The <|eos|> token ends a turn."]);
  });
});

describe("the stop strings a local server is sent (#5932)", () => {
  const WIRE_STOPS = ["<|eos|>", "<|im_end|>", "<|eot_id|>", "<|endoftext|>"];
  /** One reply, streamed or whole as the request asked. */
  const answer = (body: ChatRequest, response: ServerResponse, text: string) => {
    if (body.stream) return say(response, text);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ choices: [{ index: 0, message: { content: text }, finish_reason: "stop" }] }));
  };
  /** A local OpenAI-format server that applies OpenAI's own check on `stop`. */
  const strict = (script: Script): Script => (body, response, round) => {
    if (Array.isArray(body.stop) && body.stop.length > MAX_STOP_SEQUENCES) {
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: "stop must be up to four strings", type: "invalid_request_error" } }));
      return;
    }
    script(body, response, round);
  };
  /** A model whose end marker the server did not stop on: it runs on, and the response never ends. */
  const endless = (response: ServerResponse, ...parts: string[]) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    for (const content of parts) response.write(`data: ${JSON.stringify(chunk({ content }))}\n\n`);
  };

  it("sends at most four on a turn and on a background call, so a server that refuses a fifth answers both", async () => {
    const f = await fixture(strict((body, response) => answer(body, response, "pong")));
    await f.start({ integrations: {}, text: "Reply with exactly one word: pong" });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.replies()).toEqual(["pong"]);
    await expect(f.generate("Reply with exactly one word: pong")).resolves.toBe("pong");
    await expect(f.generate("Reply with exactly one word: pong", () => {})).resolves.toBe("pong");
    expect(f.requests.length).toBeGreaterThanOrEqual(3);
    expect(f.requests.some((body) => body.stream === false)).toBe(true);
    for (const body of f.requests) {
      expect((body.stop as unknown[]).length).toBeLessThanOrEqual(MAX_STOP_SEQUENCES);
      expect(body.stop).toEqual(WIRE_STOPS);
    }
  });

  it("ends a turn's reply on a marker the wire could not carry, and reads no further", async () => {
    const f = await fixture((_body, response) => endless(response, "Pong.", "<|en", "d|>", "<|user|>\nAnd now?"));
    await f.start({ integrations: {} });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.shown()).toBe("Pong.");
    expect(f.replies()).toEqual(["Pong."]);
  });

  it("ends a background call's reply on those markers, whole or streamed", async () => {
    const f = await fixture((body, response) => body.stream
      ? endless(response, "Pong.\n", "<|im_start|>", "user\nNext question")
      : answer(body, response, "Pong.<|end|>\n<|user|>\nAnd now?"));
    await expect(f.generate("Reply with exactly one word: pong")).resolves.toBe("Pong.");
    const deltas: string[] = [];
    await expect(f.generate("Reply with exactly one word: pong", (delta) => deltas.push(delta))).resolves.toBe("Pong.");
    expect(deltas.join("")).toBe("Pong.\n");
  });
});

describe("a model server on this network that is busy (#5933)", () => {
  /** The refusal a local gateway writes when its queue is full. */
  const busy = (response: ServerResponse) => {
    response.writeHead(429, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { message: "queue full", type: "server_error" } }));
  };
  const waits = (f: Awaited<ReturnType<typeof fixture>>): number[] =>
    f.recorder.events.flatMap((event) => event.type === "turn.retrying" ? [event.delayMs] : []);
  const words = (f: Awaited<ReturnType<typeof fixture>>): string[] =>
    f.recorder.events.flatMap((event) => event.type === "runtime.error" ? [event.message] : []);

  it("knows its own server is on this network, and a hosted engine pointed at one is not", async () => {
    const local = await fixture((_body, response) => say(response, "pong"));
    const hosted = await fixture((_body, response) => say(response, "pong"), "hosted");
    expect(local.instance.localModel).toBe(true);
    expect(hosted.instance.localModel).toBeUndefined();
  });

  it("sends the same request again after a short wait and answers in the same turn", async () => {
    const f = await fixture((_body, response, round) => round === 1 ? busy(response) : say(response, "No longer busy."));
    await f.start({ integrations: {} });
    expect(await f.completed()).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(2);
    expect(f.replies()).toEqual(["No longer busy."]);
    // A short wait, not the fifteen minutes a 429's usage limit would give.
    const [retryWait] = waits(f);
    expect(waits(f)).toHaveLength(1);
    expect(retryWait!).toBeGreaterThanOrEqual(500);
    expect(retryWait!).toBeLessThanOrEqual(1_500);
    expect(f.recorder.events.filter((event) => event.type === "runtime.error")).toEqual([]);
  });

  it("gives up within seconds and says the server is busy, never a limit", async () => {
    const f = await fixture((_body, response) => busy(response));
    await f.start({ integrations: {} });
    expect(await f.completed()).toMatchObject({ ok: false });
    // The shared transient ladder, twice: three requests, a few seconds apart.
    expect(f.requests).toHaveLength(3);
    expect(waits(f)).toHaveLength(2);
    expect(waits(f)[1]).toBeLessThanOrEqual(4_000);
    // Never "Limit reached", never a wait: the server is busy, and its own
    // words ride along, as a `host::model` row's failure carries them.
    const [line] = words(f);
    expect(words(f)).toHaveLength(1);
    expect(line!).toContain("The local model server is busy with another request. Try again in a moment.");
    expect(line!).toContain("queue full");
    expect(line!).not.toMatch(/limit|quota|reset/i);
  });
});

/** A server on the person's own network that answers without running the turn:
 * its computer asleep, its queue full, its model unloaded, its key wrong. Each
 * one is a transient or a fixable thing out there, never Sagax being down
 * (#5934). */
describe("a local server that answers with a failure", () => {
  const refused = (status: number, detail: string): Script => (_body, response) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { message: detail } }));
  };
  const failureMessage = (events: readonly RuntimeEvent[]) =>
    events.flatMap((event) => event.type === "runtime.error" ? [event.message] : []).join("\n");

  it("asks a 502 twice, then says what to fix on that server", async () => {
    const f = await fixture(refused(502, "upstream unreachable"));
    await f.start({ integrations: {} });
    expect(await f.completed()).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(3);
    expect(f.recorder.events.filter((event) => event.type === "turn.retrying")).toHaveLength(2);
    expect(failureMessage(f.recorder.events))
      .toMatch(/^The local model is not answering: .*try again\. \(the local server said: "upstream unreachable"\)$/);
  });

  it("words a queue timeout (503) and a wrong key apart, plainly", async () => {
    const timeout = await fixture(refused(503, "queue timeout"));
    await timeout.start({ integrations: {} });
    await timeout.completed();
    expect(failureMessage(timeout.recorder.events)).toMatch(/^The local model is not answering: /);

    const key = await fixture(refused(401, "invalid api key"));
    await key.start({ integrations: {} });
    await key.completed();
    expect(key.requests).toHaveLength(1); // a wrong key answers again wrong: ask once
    expect(failureMessage(key.recorder.events)).toMatch(/^The local model server refused the request: its API key is missing or wrong\./);
  });

  it("keeps a hosted model's own line, unreworked", async () => {
    // The fixture's hosted driver answers the same HTTP as a local server and is
    // not on this network: its provider's words stand there, because a local
    // sentence would send the person to a computer that serves nothing.
    const f = await fixture(refused(502, "upstream unreachable"), "hosted");
    await f.start({ integrations: {} });
    await f.completed();
    expect(failureMessage(f.recorder.events)).toBe("xAI HTTP 502: upstream unreachable");
  });
});

describe("a background call on a local server (#5928)", () => {
  it("names the model the caller passed, not the server's first catalog row", async () => {
    const f = await fixture(plain);
    expect(f.instance.models.default).toBe("demo-fast");
    await expect(f.generate("review this", undefined, "demo-large")).resolves.toBe("ok");
    expect(f.requests.at(-1)?.model).toBe("demo-large");
  });

  it("marks an after-turn helper so a local queue can serve interactive work first", async () => {
    const f = await fixture(plain);
    await expect(f.oneShot("capture")).resolves.toBe("ok");
    const helper = f.captured.at(-1)!;
    expect(helper.headers["x-gate-priority"]).toBe("background");
    expect(helper.body.priority).toBeUndefined();
  });

  it("still answers a server that refuses a body field it does not know", async () => {
    const f = await fixture(strictServer);
    await expect(f.oneShot("capture")).resolves.toBe("ok");
    expect(f.requests).toHaveLength(1);
    expect(f.captured.at(-1)?.headers["x-gate-priority"]).toBe("background");
  });

  it("sends neither the mark nor a body field to a model on a hosted server", async () => {
    const f = await fixture(plain, "hosted");
    await expect(f.oneShot("capture")).resolves.toBe("ok");
    const helper = f.captured.at(-1)!;
    expect(helper.headers["x-gate-priority"]).toBeUndefined();
    expect(helper.body.priority).toBeUndefined();
  });

  it("leaves the compaction summary a waiting turn depends on unmarked", async () => {
    // server/index-leaves/compactConversation.ts: the summary rides this same
    // one-shot, with no background option, because the turn that asked for it waits.
    const f = await fixture(plain);
    await expect(f.instance.generateText!("fold this conversation", { model: "demo-large" })).resolves.toBe("ok");
    const summary = f.captured.at(-1)!;
    expect(summary.headers["x-gate-priority"]).toBeUndefined();
    expect(summary.body.priority).toBeUndefined();
  });

  it("leaves the safety review made inside a turn unmarked", async () => {
    const f = await reviewFixture(plain);
    // The same runtime does mark an after-turn helper, so the review's silence
    // is the choice and not a fixture that marks nothing at all.
    await expect(f.instance.generateText!("capture", { model: "demo-fast", background: true })).resolves.toBe("ok");
    expect(f.captured.at(-1)?.headers["x-gate-priority"]).toBe("background");
    await expect(f.instance.reviewPermission!("judge this card")).resolves.toBe("ok");
    const review = f.captured.at(-1)!;
    expect(review.headers["x-gate-priority"]).toBeUndefined();
    expect(review.body.priority).toBeUndefined();
  });

  it("leaves an interactive turn unmarked", async () => {
    const f = await fixture((_body, response) => say(response, "hi"));
    await f.start({ integrations: {}, text: "hi", model: "demo-large" });
    expect(await f.completed()).toMatchObject({ ok: true });
    const turn = f.captured.find((entry) => entry.body.messages?.some((message) => message.role === "user"));
    expect(turn?.body.priority).toBeUndefined();
    expect(turn?.headers["x-gate-priority"]).toBeUndefined();
  });
});

describe("a local model that only announces the next step", () => {
  // A colon line is the flag's announcement. The last-sentence check does not
  // catch it, so a local model whose driver left the flag unset used to stop.
  const READY = "The report is ready:";

  async function bare(replies: readonly string[], localModel: boolean) {
    const requests: ChatRequest[] = [];
    const server = createServer(async (request, response) => {
      let data = "";
      for await (const part of request) data += part.toString();
      const body = JSON.parse(data) as ChatRequest;
      requests.push(body);
      say(response, replies[Math.min(requests.length, replies.length) - 1] ?? replies.at(-1)!);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("announcement fixture did not bind TCP");
    const instance = createOpenAIChatRuntime({
      input: { instanceId: randomUUID(), displayName: "Demo server", enabled: true, config: {}, environment: {} },
      driverKind: "openai-compat",
      apiKey: "fixture-key",
      apiUrl: `http://127.0.0.1:${address.port}/v1`,
      models: () => ({ default: "demo-fast", options: [{ id: "demo-fast", label: "Demo fast" }] }),
      requestBody: (model, messages, stream) => ({ model, messages, stream }),
      httpErrorLabel: "upstream",
      missingKeyError: "fixture key",
      unavailableReason: "fixture key",
      timeoutMs: 5_000,
      ...(localModel ? { localModel: true as const } : {}),
      nativeLog: { source: "fixture.chat.completions", outgoing: () => ({}), incoming: () => ({}) },
    });
    const recorder = recordEvents(instance.adapter);
    const threadId = randomUUID();
    cleanups.push(async () => {
      recorder.stop();
      await instance.dispose();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    return {
      requests,
      completed: () => recorder.until((event: RuntimeEvent) => event.type === "turn.completed"),
      start: (text: string) => instance.adapter.sendTurn({ threadId, text, model: "demo-fast" }),
    };
  }

  it("retries that line once when its driver left the flag unset", async () => {
    const turn = await bare([READY, READY], true);
    await turn.start("Open the report.");
    expect(await turn.completed()).toMatchObject({ ok: true, actionNudged: true });
    expect(turn.requests).toHaveLength(2);
    expect(turn.requests[1]!.messages.at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("called no tool") });
  });

  it("leaves a question as the answer", async () => {
    const turn = await bare(["Which report?"], true);
    await turn.start("Open the report.");
    const done = await turn.completed();
    expect(done).toMatchObject({ ok: true });
    expect(done).not.toMatchObject({ actionNudged: true });
    expect(turn.requests).toHaveLength(1);
  });

  it("does not retry that line on a hosted runtime", async () => {
    const turn = await bare([READY], false);
    await turn.start("Open the report.");
    const done = await turn.completed();
    expect(done).toMatchObject({ ok: true });
    expect(done).not.toMatchObject({ actionNudged: true });
    expect(turn.requests).toHaveLength(1);
  });

  it("retries once through the compatible local driver, and not a third time", async () => {
    const f = await fixture((_body, response) => say(response, READY));
    await f.start({ integrations: {} });
    expect(await f.completed()).toMatchObject({ ok: true, actionNudged: true });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1]!.messages.at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("called no tool") });
  });
});
