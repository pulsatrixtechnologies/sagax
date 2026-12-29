import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SendTurnInput } from "../contracts.ts";
import { recordEvents } from "../testing/events.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { requestTooLargeMessage } from "../../shared/request-too-large.ts";
import { LOCAL_MODEL_FAILURE_EN, localModelFailureWords } from "../../shared/local-model-failure-words.ts";
import { IMAGE_OMITTED, fixedPartPastFold, forgetTightChatWindow, narrowCompactForWindow, refusesRequestSize, shareThatFits, rememberTightChatWindow, smallerResend, tightChatWindow, TOOL_OUTPUT_SHORTENED } from "./chat-size-limit.ts";
import { replyRoom } from "./chat-reply-room.ts";
import type { OpenAIChatMessage } from "./openai-chat.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

const NGINX_413 = "<html>\r\n<head><title>413 Request Entity Too Large</title></head>\r\n<body>\r\n<center><h1>413 Request Entity Too Large</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBv0AAAAASUVORK5CYII=";
const image = (bytes: number) => ({ type: "image_url" as const, image_url: { url: `data:image/png;base64,${"A".repeat(bytes)}` } });
const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

describe("refusesRequestSize", () => {
  it.each([
    [413, ""],
    [413, NGINX_413],
    [400, '{"error":{"message":"request entity too large","type":"entity.too.large"}}'],
    [400, '{"error":{"message":"Payload Too Large"}}'],
    [429, '{"error":{"message":"Request too large for gpt-4o in organization org-fixture on tokens per min (TPM): Limit 30000, Requested 45000."}}'],
    // upstream #4548: the structured context length code on HTTP 400
    [400, '{"error":{"code":"context_length_exceeded","message":"This model\'s maximum context length is 262142 tokens. Your messages resulted in 555619 tokens."}}'],
    [400, '{"error":{"type":"context_length_exceeded","message":"prompt is too long: 300000 tokens > 262144 maximum"}}'],
    // llama.cpp's server (tools/server: format_error_response, server_task_result_error::to_json)
    [400, '{"error":{"code":400,"message":"request (40123 tokens) exceeds the available context size (32768 tokens), try increasing it","type":"exceed_context_size_error","n_prompt_tokens":40123,"n_ctx":32768}}'],
    [400, '{"error":{"code":400,"message":"input (40123 tokens) is larger than the max context size (32768 tokens). skipping","type":"exceed_context_size_error","n_prompt_tokens":40123,"n_ctx":32768}}'],
    // llama.cpp's server, older builds (b6000: no type of its own yet)
    [400, '{"error":{"code":400,"message":"the request exceeds the available context size. try increasing the context size or enable context shift","type":"invalid_request_error"}}'],
    // vLLM 0.10.1 and later (ErrorResponse wraps ErrorInfo; renderers/params.py words)
    [400, '{"error":{"message":"This model\'s maximum context length is 32768 tokens. However, your prompt contains 40123 input tokens, which exceeds this limit even without any output tokens. Please reduce the length of the input prompt.","type":"BadRequestError","param":"input_tokens","code":400}}'],
    // vLLM up to 0.9 (ErrorResponse at the top level, serving_engine.py words)
    [400, '{"object":"error","message":"This model\'s maximum context length is 32768 tokens. However, you requested 41147 tokens (40123 in the messages, 1024 in the completion). Please reduce the length of the messages or completion.","type":"BadRequestError","param":null,"code":400}'],
  ])("reads HTTP %i %j as a size refusal", (status, body) => {
    expect(refusesRequestSize(status, body)).toBe(true);
  });

  it.each([
    [400, '{"error":{"message":"invalid model"}}'],
    [400, '{"error":{"code":"invalid_api_key","message":"Invalid API key provided"}}'],
    [400, "context_length_exceeded"],
    [400, '{"code":"context_length_exceeded"}'],
    [400, '{"error":[{"code":"context_length_exceeded"}]}'],
    [400, '{"error":{"code":"context_length_exceeded_extra"}}'],
    [400, '{"error":{"code":400,"message":"tools param requires --jinja flag","type":"invalid_request_error"}}'],
    [400, '{"error":{"message":"The model `small` does not exist.","type":"NotFoundError","param":null,"code":404}}'],
    [400, '{"object":"error","message":"\\"auto\\" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set","type":"BadRequestError","param":null,"code":400}'],
    [400, '{"message":"This model\'s maximum context length is 32768 tokens."}'],
    [500, '{"error":{"code":500,"message":"request (40123 tokens) exceeds the available context size (32768 tokens), try increasing it","type":"exceed_context_size_error"}}'],
    [400, "null"],
    [400, '{"error":'],
    [401, '{"error":{"code":"context_length_exceeded"}}'],
    [500, '{"error":{"code":"context_length_exceeded"}}'],
    [412, "Precondition Failed"],
    [429, '{"error":{"message":"Rate limit reached for requests"}}'],
    [500, "Internal Server Error"],
    [502, NGINX_413.replaceAll("413 Request Entity Too Large", "502 Bad Gateway")],
    // Counts in the message of a 500 are a server failure, not a size refusal.
    [500, '{"error":{"type":"invalid_request_error","message":"request exceeds the context window: prompt (8000 tokens) leaves no room to answer in the context (2000); requests are never truncated"}}'],
  ])("leaves HTTP %i %j alone", (status, body) => {
    expect(refusesRequestSize(status, body)).toBe(false);
  });
});

describe("shareThatFits", () => {
  const strata = (prompt: number, context: number) =>
    `{"error":{"type":"invalid_request_error","message":"request exceeds the context window: prompt (${prompt} tokens) leaves no room to answer in the context (${context}); requests are never truncated"}}`;

  it("reads the prompt and window counts out of the refusal message", () => {
    expect(refusesRequestSize(400, strata(8000, 2000))).toBe(true);
    expect(shareThatFits(strata(8000, 2000))).toBeCloseTo(2000 / 8000 * 0.8);
    expect(shareThatFits(strata(2000, 2000))).toBeCloseTo(0.8);
    // A prompt already under the window is not a share the next send should chase.
    expect(shareThatFits(strata(1500, 2000))).toBeUndefined();
    expect(shareThatFits('{"error":{"type":"invalid_request_error","message":"invalid model: nope"}}')).toBeUndefined();
    expect(shareThatFits('{"error":{"type":"exceed_context_size_error","n_prompt_tokens":400,"n_ctx":100}}')).toBeCloseTo(0.2);
    expect(shareThatFits('{"error":{"type":"exceed_context_size_error","n_prompt_tokens":"400","n_ctx":"100"}}')).toBeUndefined();
  });

  it("reads the window and the counted prompt from a maximum-context refusal", () => {
    const promptContains = '{"error":{"message":"This model\'s maximum context length is 32768 tokens. However, your prompt contains 40210 input tokens, which exceeds this limit even without any output tokens. Please reduce the length of the input prompt.","type":"BadRequestError","param":null,"code":400}}';
    const requested = '{"error":{"message":"This model\'s maximum context length is 131072 tokens. However, you requested 140000 tokens (140000 in the messages, 0 in the completion). Please reduce the length of the messages or completion.","type":"invalid_request_error","param":null,"code":"invalid_request_error"}}';
    const about = '{"error":{"message":"This endpoint\u2019s maximum context length is 262144 tokens. However, you requested about 504212 tokens (504212 of text input). Please reduce the length of either one.","code":400}}';
    // More than twice the window: keeping half the bytes is still over, so the next send needs this share.
    const twice = '{"error":{"message":"This model\'s maximum context length is 32768 tokens. However, you requested 100000 tokens (100000 in the messages, 0 in the completion). Please reduce the length of the messages or completion.","type":"invalid_request_error","param":null,"code":"invalid_request_error"}}';
    expect(shareThatFits(promptContains)).toBeCloseTo(32768 / 40210 * 0.8, 4);
    expect(shareThatFits(requested)).toBeCloseTo(131072 / 140000 * 0.8, 4);
    expect(shareThatFits(about)).toBeCloseTo(262144 / 504212 * 0.8, 4);
    expect(shareThatFits(twice)).toBeCloseTo(32768 / 100000 * 0.8, 4);
    expect(shareThatFits(twice)!).toBeLessThan(0.5);
    // "at least N" means the count stopped. A max_tokens complaint names the window without a prompt count.
    const atLeast = '{"error":{"message":"This model\'s maximum context length is 32768 tokens. However, you requested 1000 output tokens and your prompt contains at least 31769 input tokens, for a total of at least 32769 tokens. Please reduce the length of the input prompt or the number of requested output tokens.","type":"BadRequestError","param":null,"code":400}}';
    const maxTokens = '{"error":{"message":"\'max_tokens\' or \'max_completion_tokens\' is too large: 99999. This model\'s maximum context length is 32768 tokens and your request has 12 input tokens (99999 > 32768 - 12).","type":"BadRequestError","param":null,"code":400}}';
    expect(shareThatFits(atLeast)).toBeUndefined();
    expect(shareThatFits(maxTokens)).toBeUndefined();
    // Structured counts still win when the sentence names different numbers.
    expect(shareThatFits('{"error":{"n_prompt_tokens":400,"n_ctx":100,"message":"This model\'s maximum context length is 32768 tokens. However, you requested 100000 tokens."}}')).toBeCloseTo(0.2);
  });
});

describe("smallerResend", () => {
  const history = (count: number, bytes: number): OpenAIChatMessage[] => Array.from({ length: count }, (_, index) =>
    ({ role: index % 2 ? "assistant" : "user", content: `history ${index} ${"h".repeat(bytes)}` }));
  const turn = (earlier: OpenAIChatMessage[], after: OpenAIChatMessage[] = []) => {
    const system: OpenAIChatMessage = { role: "system", content: `system ${"s".repeat(2_000)}` };
    const request: OpenAIChatMessage = { role: "user", content: [{ type: "text", text: "Compare the attached screenshot." }, image(40_000)] };
    const messages = [system, ...earlier, request, ...after];
    return { system, request, messages, refused: bytesOf(messages) + 3_000 };
  };
  const toolRound = (id: string, output: number, screenshot: number): OpenAIChatMessage[] => [
    { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "computer_screenshot", arguments: "{}" } }] },
    { role: "tool", tool_call_id: id, content: JSON.stringify({ ok: true, result: `output ${id} ${"o".repeat(output)}` }) },
    { role: "user", content: [{ type: "text", text: `Screenshot result from tool call ${id}:` }, image(screenshot)] },
  ];

  it("strips this turn's older screenshots first and never touches the system prompt or the request's attachment", () => {
    const { system, request, messages, refused } = turn(history(4, 500), [...toolRound("first", 100, 100_000), ...toolRound("second", 100, 20_000)]);
    const resend = smallerResend(messages, request, refused)!;
    expect(resend.messages[0]).toBe(system);
    expect(resend.messages).toContain(request);
    expect(request.content).toEqual([{ type: "text", text: "Compare the attached screenshot." }, image(40_000)]);
    expect(resend.messages.slice(1, 5)).toEqual(messages.slice(1, 5));
    const screenshots = resend.messages.filter((message) => Array.isArray(message.content) && message !== request);
    expect(screenshots[0]!.content).toEqual([{ type: "text", text: "Screenshot result from tool call first:" }, { type: "text", text: IMAGE_OMITTED }]);
    expect(screenshots[1]).toBe(messages.at(-1));
    expect(resend.before).toMatchObject({ bytes: refused, messages: 12, images: 3 });
    expect(resend.after).toMatchObject({ messages: 12, images: 2 });
    expect(resend.after.bytes).toBeLessThanOrEqual(refused / 2);
  });

  it("drops the oldest earlier messages when the images are not enough, keeping the newest and every tool pairing", () => {
    const { request, messages, refused } = turn(history(10, 4_000), toolRound("only", 20_000, 1_000));
    const resend = smallerResend(messages, request, refused)!;
    const requestAt = resend.messages.indexOf(request);
    const earlier = resend.messages.slice(1, requestAt);
    const dropped = 10 - (earlier.length - 1);
    expect(earlier[0]).toEqual({ role: "assistant", content: `[${dropped} earlier messages omitted to fit the provider's size limit; full history remains in the app.]` });
    expect(earlier.slice(1)).toEqual(messages.slice(1 + dropped, 11));
    expect(dropped).toBeGreaterThan(0);
    expect(dropped).toBeLessThan(10);
    expect(resend.messages.slice(requestAt + 1).map((message) => message.role)).toEqual(["assistant", "tool", "user"]);
    const tool = JSON.parse(String(resend.messages[requestAt + 2]!.content)) as { ok: boolean; result: string };
    expect(tool.ok).toBe(true);
    expect(tool.result.startsWith("output only ")).toBe(true);
    expect(tool.result.endsWith(TOOL_OUTPUT_SHORTENED)).toBe(true);
    expect(resend.after.bytes).toBeLessThanOrEqual(refused / 2);
  });

  it("aims at a target of its caller instead of half of the refused size", () => {
    const { request, messages, refused } = turn(history(8, 5_000));
    const resend = smallerResend(messages, request, refused, refused - 12_000);
    expect(resend).not.toBeNull();
    expect(resend!.after.bytes).toBeLessThanOrEqual(refused - 12_000);
    expect(resend!.after.bytes).toBeGreaterThan(refused / 2);
  });

  it("offers nothing to resend when only the system prompt and the request are left", () => {
    const { request, messages, refused } = turn([]);
    expect(smallerResend(messages, request, refused)).toBeNull();
  });
});

describe("the announced window sizes the compact list", () => {
  const wide = { agents: { core: "default" as const, pinned: ["ask_bot"] }, pinned: {} };

  it("uses the chat-turn core when the fixed part is past the fold, and keeps the pins", () => {
    const tight = narrowCompactForWindow(wide, 100_000, 3_000);
    expect(tight).not.toBe(wide);
    expect(tight.agents).toEqual({ core: "used", pinned: ["ask_bot"] });
    expect(tight.pinned).toBe(wide.pinned);
  });

  it("leaves a list that fits, a list already on the core, and an unknown window as they are", () => {
    expect(narrowCompactForWindow(wide, 100, 3_000)).toBe(wide);
    const used = { agents: { core: "used" as const, pinned: ["ask_bot"] }, pinned: {} };
    expect(narrowCompactForWindow(used, 100_000, 3_000)).toBe(used);
    expect(narrowCompactForWindow(wide, 100_000, undefined)).toBe(wide);
    expect(fixedPartPastFold(100_000, undefined)).toBe(false);
  });

  it("remembers a window that could not hold the wide list, and measures a larger window again", () => {
    forgetTightChatWindow("tight-window");
    expect(tightChatWindow("tight-window", 3_000)).toBe(false);
    rememberTightChatWindow("tight-window", 3_000);
    expect(tightChatWindow("tight-window", 3_000)).toBe(true);
    expect(tightChatWindow("tight-window", 2_000)).toBe(true);
    expect(tightChatWindow("tight-window", 4_000)).toBe(false);
    expect(tightChatWindow("tight-window", undefined)).toBe(false);
    forgetTightChatWindow("tight-window");
    expect(tightChatWindow("tight-window", 3_000)).toBe(false);
  });
});

describe("an OpenAI-compatible provider that refuses large requests", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    vi.restoreAllMocks();
  });

  async function provider(refuse: (bytes: number) => { status: number; body: string } | null, announce: { row?: object; props?: object } = {}) {
    const requests: Array<{ bytes: number; messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function?: { name?: string } }> }> = [];
    const server = createServer(async (req, res) => {
      if (req.url === "/v1/models") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ data: [{ id: "fixture/flash", name: "Fixture Flash", ...announce.row }] }));
        return;
      }
      if (req.url === "/props") {
        res.writeHead(announce.props ? 200 : 404, { "content-type": "application/json" });
        res.end(JSON.stringify(announce.props ?? { error: { code: 404, message: "File Not Found", type: "not_found_error" } }));
        return;
      }
      // The local refresh also reads the native catalog. This fixture has none, so a 404
      // leaves the published window in place. The empty GET must not be parsed as a chat body.
      if (req.url === "/api/v1/models") {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: 404, message: "File Not Found", type: "not_found_error" } }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const raw = Buffer.concat(chunks);
      const body = JSON.parse(raw.toString("utf8")) as { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function?: { name?: string } }> };
      requests.push({ bytes: raw.length, messages: body.messages, tools: body.tools });
      const refusal = refuse(raw.length);
      if (refusal) {
        res.writeHead(refusal.status, { "content-type": "text/html" });
        res.end(refusal.body);
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "Done." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("fixture did not bind TCP");
    const instance = await OpenAICompatDriver.create({
      instanceId: "size-limit", displayName: "Size limit fixture", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: `http://127.0.0.1:${address.port}/v1`, apiKeyEnv: "FIXTURE_KEY", model: "fixture/flash" }),
      environment: { FIXTURE_KEY: "synthetic-fixture-key" },
    });
    await instance.refreshModels?.();
    const recorder = recordEvents(instance.adapter);
    const directory = mkdtempSync(join(tmpdir(), "omb-size-limit-"));
    cleanups.push(async () => {
      recorder.stop();
      await instance.dispose();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await removeTempDir(directory);
    });
    const attachment = join(directory, "attached.png");
    writeFileSync(attachment, Buffer.from(PNG, "base64"));
    return {
      requests, recorder,
      run: async (input: Partial<SendTurnInput>) => {
        await instance.adapter.sendTurn({
          threadId: "size-limit", text: "Summarize our conversation.",
          images: [{ path: attachment, mime: "image/png", bytes: Buffer.from(PNG, "base64").length }], ...input,
        });
        return recorder.until((event) => event.type === "turn.completed");
      },
      errors: () => recorder.events.flatMap((event) => event.type === "runtime.error" ? [event.message] : []),
      retries: () => recorder.events.flatMap((event) => event.type === "turn.retrying" ? [event] : []),
    };
  }

  const transcript = (count: number, bytes: number) => Array.from({ length: count }, (_, index) =>
    ({ role: index % 2 ? "assistant" as const : "user" as const, text: `earlier ${index} ${"x".repeat(bytes)}` }));
  const above = (limit: number) => (bytes: number) => bytes > limit ? { status: 413, body: NGINX_413 } : null;

  it("sizes the next send from the prompt and window counts in the refusal text", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const body = '{"error":{"type":"invalid_request_error","message":"request exceeds the context window: prompt (8000 tokens) leaves no room to answer in the context (2000); requests are never truncated"}}';
    const share = 2000 / 8000 * 0.8;
    let refusedBytes: number | undefined;
    const f = await provider((bytes) => {
      if (refusedBytes === undefined) {
        refusedBytes = bytes;
        return { status: 400, body };
      }
      return bytes > Math.floor(refusedBytes * share) ? { status: 400, body } : null;
    });
    const done = await f.run({ system: "Fixture system prompt.", transcript: transcript(20, 3_000) });
    expect(done).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1]!.bytes).toBeLessThanOrEqual(Math.floor(f.requests[0]!.bytes * share));
  });

  it("resends once with the oldest history dropped on a structured HTTP 400 context length refusal", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const limit = 40_000;
    const body = '{"error":{"code":"context_length_exceeded","message":"This model\'s maximum context length is 262142 tokens."}}';
    const f = await provider((bytes) => bytes > limit ? { status: 400, body } : null);
    const done = await f.run({ system: "Fixture system prompt.", transcript: transcript(20, 3_000) });
    expect(done).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1]!.bytes).toBeLessThanOrEqual(limit);
    expect(f.retries()).toEqual([expect.objectContaining({ attempt: 1, delayMs: 0, reason: "request_too_large" })]);
  });

  it("resends once with the oldest history dropped and finishes the turn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const limit = 40_000;
    const f = await provider(above(limit));
    const done = await f.run({ system: "Fixture system prompt.", transcript: transcript(20, 3_000) });
    expect(done).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(2);
    const [refused, resent] = f.requests;
    expect(refused!.bytes).toBeGreaterThan(limit);
    expect(resent!.bytes).toBeLessThanOrEqual(limit);
    expect(resent!.messages[0]).toEqual(refused!.messages[0]);
    expect(resent!.messages.at(-1)).toEqual(refused!.messages.at(-1));
    expect(resent!.messages.at(-1)).toMatchObject({ role: "user", content: [{ type: "text" }, { type: "image_url" }] });
    const kept = resent!.messages.slice(2, -1);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept).toEqual(refused!.messages.slice(-1 - kept.length, -1));
    expect(resent!.messages[1]).toMatchObject({ role: "assistant", content: expect.stringContaining("omitted to fit the provider's size limit") });
    expect(f.retries()).toEqual([expect.objectContaining({ attempt: 1, delayMs: 0, reason: "request_too_large" })]);
    expect(f.errors()).toEqual([]);
    const logged = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("too large"));
    expect(logged).toEqual([expect.stringContaining(`refused a ${refused!.bytes}-byte request`)]);
    expect(logged[0]).toContain(`→ ${resent!.bytes} bytes, 22 → `);
    expect(logged[0]).not.toMatch(/earlier \d|Summarize|Fixture system/);
  });

  // #6574: a local server that announces its window (vLLM's max_model_len on its model row, llama.cpp's meta.n_ctx or
  // its /props) and refuses past it: the first request is cut to the window's fold point, so it is taken at once.
  const windowTokens = 10_000;
  const pastWindow = (bytes: number) => bytes > windowTokens * 4 ? { status: 400, body: '{"error":{"code":"context_length_exceeded","message":"past the window"}}' } : null;
  it.each([
    ["its model row", { row: { max_model_len: windowTokens } }],
    ["llama.cpp's model row", { row: { meta: { n_ctx: windowTokens, n_ctx_train: 262_144 } } }],
    ["llama.cpp's properties", { row: { meta: { n_ctx_train: 262_144 } }, props: { default_generation_settings: { n_ctx: windowTokens }, total_slots: 1 } }],
  ])("sizes the first request to the window %s announces", async (_where, announce) => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = await provider(pastWindow, announce);
    const done = await f.run({ system: "Fixture system prompt.", transcript: transcript(20, 3_000) });
    expect(done).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.bytes).toBeLessThanOrEqual(windowTokens * 4);
    expect(f.requests[0]!.messages[1]).toMatchObject({ role: "assistant", content: expect.stringContaining("omitted to fit the provider's size limit") });
    expect(f.requests[0]!.messages.at(-1)).toMatchObject({ role: "user", content: [{ type: "text" }, { type: "image_url" }] });
    expect(f.retries()).toEqual([]);
    expect(info.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("window"))).toEqual([
      expect.stringContaining(`announces a ${windowTokens}-token window; sending smaller`),
    ]);
  });

  it("lists the chat-turn core when the fixed part alone is past the fold of the announced window", async () => {
    forgetTightChatWindow("window-core");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), "window-core-"));
    cleanups.push(async () => { await removeTempDir(dir); });
    const seen = join(dir, "seen.txt");
    writeFileSync(seen, "");
    const script = join(dir, "agents.mjs");
    const slim = [{ name: "list_bots", description: "List", inputSchema: { type: "object", properties: {}, additionalProperties: false } }];
    const fat = Array.from({ length: 8 }, (_, index) => ({
      name: `extra_${index}`,
      description: "n".repeat(4_000),
      inputSchema: { type: "object", properties: { note: { type: "string" } }, additionalProperties: false },
    }));
    writeFileSync(script, `import { appendFileSync } from "node:fs";
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const slim = ${JSON.stringify(slim)};
const fat = ${JSON.stringify(fat)};
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\\n")) !== -1) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.method === "initialize") send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "agents-fixture", version: "0" } } });
    else if (message.method === "tools/list") {
      appendFileSync(process.env.SEEN, (process.env.SAGAX_COMPACT_TOOLS || "") + "\\n");
      const used = (process.env.SAGAX_COMPACT_TOOLS || "").includes('"core":"used"');
      send({ jsonrpc: "2.0", id: message.id, result: { tools: used ? slim : fat } });
    } else if (message.id !== undefined && message.method === "tools/call") {
      send({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: "ok" }] } });
    }
  }
});
`);
    const announced = 3_000;
    const f = await provider(
      (bytes) => bytes > announced * 4 ? { status: 400, body: '{"error":{"code":"context_length_exceeded","message":"past the window"}}' } : null,
      { row: { max_model_len: announced } },
    );
    const done = await f.run({
      threadId: "window-core",
      text: "Reply with one word.",
      images: [],
      system: "Fixture system prompt.",
      contextWindow: announced,
      compactPrompt: { agents: { core: "default", pinned: [] }, pinned: {} },
      integrations: { agents: { command: process.execPath, args: [script], env: { SEEN: seen, SAGAX_BOT_ID: "bot-fresh" } } },
    });
    expect(done).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(1);
    const names = (f.requests[0]!.tools ?? []).map((tool) => tool.function?.name ?? "");
    expect(names).toContain("agents_list_bots");
    expect(names.some((name) => name.includes("extra_"))).toBe(false);
    expect(f.retries()).toEqual([]);
    const recorded = readFileSync(seen, "utf8");
    // D-20261209-059: a model server of this machine or network (what the provider announces) is listed the short list
    // from the first mount (openai-chat-tool-list.ts), so the wide list this test used to see mounted first, then
    // narrowed with a log line, is never mounted here. The mount-wide-then-narrow path stays for a server measured
    // fast and is covered in openai-chat-tool-list.test.ts.
    expect(recorded).toContain('"core":"used"');
    expect(recorded).not.toContain('"core":"default"');
    expect(info.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("listing the chat-turn core"))).toEqual([]);
    forgetTightChatWindow("window-core");
  });

  // D-20261206-089: since D-20261212-010 a local turn searches for guide-only tools.
  // Name both tools in the prompt so the first list still exceeds the fold
  // and the fallback has to restore the original pins.
  it("keeps the original pins when the tight window falls back from a short list wider than the fold", async () => {
    forgetTightChatWindow("window-pins");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), "window-pins-"));
    cleanups.push(async () => { await removeTempDir(dir); });
    const seen = join(dir, "seen.txt");
    writeFileSync(seen, "");
    const script = join(dir, "agents.mjs");
    // The old 1 kB description fit easily and the empty history hid any trimming.
    // This description alone crosses the fold, and adding history would exceed the window.
    const catalog = (names: string[]) => names.map((name) => ({
      name, description: "d".repeat(name === "run_with_engine" ? 20_000 : 1_000), inputSchema: { type: "object", properties: {}, additionalProperties: false },
    }));
    const slim = catalog(["list_bots"]);
    const fat = catalog(["send_status", "task_list", "connect_github", "run_with_engine"]);
    writeFileSync(script, `import { appendFileSync } from "node:fs";
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const slim = ${JSON.stringify(slim)};
const fat = ${JSON.stringify(fat)};
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\\n")) !== -1) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.method === "initialize") send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "agents-fixture", version: "0" } } });
    else if (message.method === "tools/list") {
      appendFileSync(process.env.SEEN, (process.env.SAGAX_COMPACT_TOOLS || "") + "\\n");
      const compact = JSON.parse(process.env.SAGAX_COMPACT_TOOLS || "{}");
      send({ jsonrpc: "2.0", id: message.id, result: { tools: compact.core === "used" ? [...slim, ...fat.filter((tool) => (compact.pinned || []).includes(tool.name))] : [...slim, ...fat] } });
    } else if (message.id !== undefined && message.method === "tools/call") {
      send({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: "ok" }] } });
    }
  }
});
`);
    // A window that cannot hold the short list (run_with_engine alone pushes it past the fold) but holds the original pins.
    const announced = 6_000;
    const f = await provider(
      (bytes) => bytes > announced * 4 ? { status: 400, body: '{"error":{"code":"context_length_exceeded","message":"past the window"}}' } : null,
      { row: { max_model_len: announced } },
    );
    const history = transcript(6, 1_000);
    const done = await f.run({
      transcript: history,
      threadId: "window-pins",
      text: "Reply with one word.",
      images: [],
      system: "Use run_with_engine and start_thread when needed.",
      contextWindow: announced,
      compactPrompt: { agents: { core: "default", pinned: ["send_status", "task_list"] }, pinned: {} },
      integrations: { agents: { command: process.execPath, args: [script], env: { SEEN: seen, SAGAX_BOT_ID: "bot-fresh" } } },
    });
    expect(done).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(1);
    const names = (f.requests[0]!.tools ?? []).map((tool) => tool.function?.name ?? "");
    expect(names.filter((name) => name.startsWith("agents_")).sort()).toEqual(["agents_list_bots", "agents_send_status", "agents_task_list"]);
    const sent = f.requests[0]!;
    expect(fixedPartPastFold(sent.bytes, announced)).toBe(false);
    expect(fixedPartPastFold(bytesOf(fat.find((tool) => tool.name === "run_with_engine")!.description), announced)).toBe(true);
    expect(sent.messages.slice(1, -1)).toEqual(history.map(({ role, text }) => ({ role, content: text })));
    expect(f.retries()).toEqual([]);
    const recorded = readFileSync(seen, "utf8").trim().split("\n").filter(Boolean);
    expect(recorded).toHaveLength(2);
    expect(JSON.parse(recorded[0]!)).toMatchObject({ core: "used", pinned: expect.arrayContaining(["send_status", "task_list", "run_with_engine", "start_thread"]) });
    expect(JSON.parse(recorded[1]!)).toMatchObject({ core: "used", pinned: ["send_status", "task_list"] });
    expect(info.mock.calls.filter(([line]) => String(line).includes("listing the chat-turn core"))).toHaveLength(1);
    forgetTightChatWindow("window-pins");
  });

  // Changed for D-20261212-016: a local model's window keeps room for the reply (replyRoom: 2,500 of
  // these 10,000 tokens), so the largest request that goes whole is one under the window minus that room, no longer
  // one under the window. The second case was 10 messages of 3,300 bytes, past 80% of the window: it is the next test
  // now, trimmed before it leaves. What this test guards is unchanged: a request with room left is never cut.
  it.each([[4, 1_000], [10, 1_500]])("sends a request that fits the announced window whole (%i messages of %i bytes)", async (count, bytes) => {
    const f = await provider(pastWindow, { row: { max_model_len: windowTokens } });
    const done = await f.run({ system: "Fixture system prompt.", transcript: transcript(count, bytes) });
    expect(done).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.messages).toHaveLength(count + 2);
    expect(f.requests[0]!.bytes).toBeLessThanOrEqual(windowTokens * 4);
  });

  // The first send stops at the budget (7,500 of these 10,000), not at 70% of it. Aiming there left six messages
  // from these ten 3,300-character entries before any refusal. Whole messages still round, so the kept count is a bound.
  it("trims a request that fits the announced window but leaves the reply less than its room", async () => {
    const f = await provider(pastWindow, { row: { max_model_len: windowTokens } });
    const done = await f.run({ system: "Fixture system prompt.", transcript: transcript(10, 3_300) });
    expect(done).toMatchObject({ ok: true });
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.messages.length).toBeGreaterThan(6);
    expect(f.requests[0]!.messages.length).toBeLessThan(12);
    expect(f.requests[0]!.messages[1]).toMatchObject({ role: "assistant", content: expect.stringContaining("omitted to fit the provider's size limit") });
    expect(f.requests[0]!.messages.at(-1)).toMatchObject({ role: "user", content: [{ type: "text" }, { type: "image_url" }] });
    expect(f.requests[0]!.bytes).toBeLessThanOrEqual((windowTokens - replyRoom(windowTokens)) * 4);
    expect(f.retries()).toEqual([]);
  });

  it("fails with one plain message when the smaller resend is still too large", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = await provider(above(10_000));
    const done = await f.run({ system: `Fixture system prompt. ${"s".repeat(12_000)}`, transcript: transcript(6, 2_000) });
    expect(done).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1]!.bytes).toBeLessThan(f.requests[0]!.bytes);
    expect(f.errors()).toEqual([requestTooLargeMessage("Fixture Flash")]);
  });

  it("does not resend when nothing but the system prompt and the message could shrink", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = await provider(above(10_000));
    const done = await f.run({ system: `Fixture system prompt. ${"s".repeat(12_000)}` });
    expect(done).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(1);
    expect(f.retries()).toEqual([]);
    expect(f.errors()).toEqual([requestTooLargeMessage("Fixture Flash")]);
  });

  // This fixture answers over loopback, so the driver reads it as a server on
  // this network: its 500 and 429 are that server being down or busy, said in the
  // shared words for what to fix there (shared/local-model-failure-words.ts), and
  // a busy one is asked again after a few seconds. None of them is ever read as a
  // refused size, which is what this file is about: no smaller copy goes, and no
  // size message appears.
  const refused: Array<[status: number, body: string, message: string, retryReasons: string[]]> = [
    [400, '{"error":{"message":"invalid model"}}', "upstream HTTP 400: invalid model", []],
    [500, "Internal Server Error", LOCAL_MODEL_FAILURE_EN.down, []],
    [429, '{"error":{"message":"Rate limit reached for requests"}}',
      localModelFailureWords("busy", "Rate limit reached for requests"), ["rate_limited", "rate_limited"]],
  ];
  it.each(refused)("resends no smaller copy for an HTTP %i failure", async (status, body, message, retryReasons) => {
    const f = await provider(() => ({ status, body }));
    const done = await f.run({ transcript: transcript(20, 3_000) });
    expect(done).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(1 + retryReasons.length);
    expect(f.retries().map((event) => event.reason)).toEqual(retryReasons);
    expect(f.errors()).toEqual([message]);
  });
});
