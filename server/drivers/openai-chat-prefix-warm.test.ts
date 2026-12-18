// D-20261210-013: a server on this network reads the stable prefix once, ahead of the first turn. Real HTTP, real stdio MCP.
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ProviderInstance, SendTurnInput } from "../contracts.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { recordEvents } from "../testing/events.ts";
import { GrokDriver } from "./grok.ts";
import { createOpenAIChatRuntime } from "./openai-chat.ts";
import { PREFIX_READ_USER, sharedPromptHead } from "./openai-chat-prefix-warm.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

interface ChatRequest {
  model?: string;
  stream?: boolean;
  stop?: unknown;
  max_tokens?: number;
  tools?: Array<{ function: { name: string } }>;
  messages: Array<{ role: string; content: string }>;
}
interface Captured { body: ChatRequest; headers: Record<string, string | string[] | undefined>; at: number; closedAt?: number; answeredAt?: number }
type Script = (seen: Captured, response: ServerResponse) => void;

const MCP_SCRIPT = `
import { createInterface } from "node:readline";
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
const schema = { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false };
createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.method === "initialize") reply(request.id, { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } });
  else if (request.method === "tools/list") reply(request.id, { tools: ["write", "status"].map((name) => ({ name, description: "Fixture " + name, inputSchema: schema })) });
  else if (request.id !== undefined) reply(request.id, {});
});
`;

/** A streamed reply; `cached` is the count of prompt tokens the server says it served from its cache (undefined: it says nothing); `cost`, a price it puts on the answer. */
function answer(seen: Captured, response: ServerResponse, cached: number | undefined, text = "ok", cost?: number) {
  seen.answeredAt = Date.now();
  response.writeHead(200, { "content-type": "text/event-stream" });
  const usage = { prompt_tokens: 1200, completion_tokens: 1, ...(cached === undefined ? {} : { prompt_tokens_details: { cached_tokens: cached } }), ...(cost === undefined ? {} : { cost }) };
  for (const value of [
    { choices: [{ index: 0, delta: { content: text }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: seen.body.max_tokens === 1 ? "length" : "stop" }] },
    { choices: [], usage },
  ]) response.write(`data: ${JSON.stringify(value)}\n\n`);
  response.end("data: [DONE]\n\n");
}
const withCache: Script = (seen, response) => answer(seen, response, 900);

const SECTIONS = [
  { id: "misuse-policy", text: "\n\nSecurity policy: the same words for every bot of the server." },
  { id: "run-yourself", text: "\n\nDo the work yourself." },
  { id: "persona", text: "You are Fixture Bot, a personal bot." },
  { id: "soul", text: "\n\nStanding instructions: answer in one line." },
  { id: "work-style", text: "\n\nWork style: short sentences." },
];
const SYSTEM: Pick<SendTurnInput, "system" | "systemStable" | "systemVolatile" | "systemStableSections" | "systemVolatileSections"> = {
  systemStable: SECTIONS.map((section) => section.text).join(""),
  systemVolatile: "\nThis conversation runs on the model fixture-model.\nYour recent work: nothing yet.",
  systemStableSections: SECTIONS,
  systemVolatileSections: [{ id: "model", text: "\nThis conversation runs on the model fixture-model." }, { id: "recent", text: "\nYour recent work: nothing yet." }],
  system: "unused: the halves are sent",
};

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function fixture(script: Script, kind: "this-network" | "hosted" | "hosted-runtime" = "this-network") {
  const directory = mkdtempSync(join(tmpdir(), "fixture-prefix-read-"));
  const chats: Captured[] = [];
  const server = createServer(async (request, response) => {
    if (request.method === "GET") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "fixture-model", name: "Fixture model" }] }));
      return;
    }
    let data = "";
    for await (const part of request) data += part.toString();
    const seen: Captured = { body: JSON.parse(data) as ChatRequest, headers: { ...request.headers }, at: Date.now() };
    response.on("close", () => { if (!response.writableFinished) seen.closedAt = Date.now(); });
    chats.push(seen);
    script(seen, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture did not bind TCP");
  const url = `http://127.0.0.1:${address.port}/v1`;
  const helper = join(directory, "mcp.mjs");
  writeFileSync(helper, MCP_SCRIPT);
  const create = { instanceId: randomUUID(), displayName: "Demo server", enabled: true };
  const instance: ProviderInstance = kind === "hosted-runtime"
    // The shared chat runtime as a hosted provider builds it: nothing says its server is on this network.
    ? createOpenAIChatRuntime({
      input: { ...create, config: {}, environment: {} }, driverKind: "openai-compat", apiKey: "fixture-key", apiUrl: url,
      models: () => ({ default: "fixture-model", options: [{ id: "fixture-model", label: "Fixture model" }] }),
      requestBody: (model, messages, stream) => ({ model, messages, stream }),
      httpErrorLabel: "upstream", missingKeyError: "no key", unavailableReason: "no key", timeoutMs: 10_000,
      warmSession: true, billing: "metered", includeUsageInCompleted: true,
      nativeLog: { source: "fixture", outgoing: () => ({}), incoming: () => ({}) },
    })
    : await (kind === "hosted" ? GrokDriver : OpenAICompatDriver).create({
      ...create, config: { url, apiKeyEnv: "FIXTURE_CHAT_KEY" }, environment: { FIXTURE_CHAT_KEY: "fixture-key" },
    });
  await instance.startupModelRefresh?.catch(() => undefined);
  if (instance.refreshModels) await instance.refreshModels().catch(() => undefined);
  const recorder = recordEvents(instance.adapter);
  const integrations: SendTurnInput["integrations"] = { custom: { audit: { command: process.execPath, args: [helper], env: {} } } };
  cleanups.push(async () => {
    recorder.stop();
    await instance.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await removeTempDir(directory);
  });
  const turn = (threadId: string, input: Partial<SendTurnInput> = {}): SendTurnInput =>
    ({ threadId, botId: "bot-a", text: "", model: "fixture-model", integrations, approvalMode: "full", ...SYSTEM, ...input });
  return {
    chats, instance, recorder,
    /** A warm that asks for the read, then the end of every read it queued. */
    warm: async (threadId: string, input: Partial<SendTurnInput> = {}) => {
      await instance.adapter.sendTurn(turn(threadId, { warmOnly: true, cachePrime: true, ...input }));
      return instance.adapter.prefixRead?.();
    },
    send: async (threadId: string, text: string, input: Partial<SendTurnInput> = {}) => {
      await instance.adapter.sendTurn(turn(threadId, { text, ...input }));
      return recorder.until((event) => event.type === "turn.completed" && event.threadId === threadId);
    },
    turn,
  };
}

/** What the server reads, in order: the tool list, then the messages (the bytes a prefix cache is keyed on). */
const rendered = (body: ChatRequest) => JSON.stringify(body.tools ?? []) + JSON.stringify(body.messages);
const reads = (chats: Captured[]) => chats.filter((seen) => seen.body.max_tokens === 1);

describe("reading the stable prefix ahead of the first turn (D-20261210-013)", () => {
  it("sends what a first turn of the bot starts with: the same tools, the same system message, the head of its user message", async () => {
    const { chats, warm, send, recorder } = await fixture(withCache);
    const threadId = randomUUID();
    expect(await warm(threadId)).toBe("read");
    // Two requests, one after the other: the part every bot shares, then this bot's whole stable prefix.
    expect(chats).toHaveLength(2);
    const [shared, bot] = chats;
    expect(shared!.answeredAt).toBeLessThanOrEqual(bot!.at);
    // Nothing left the runtime: no turn, no usage, no text.
    expect(recorder.events).toEqual([]);

    await send(threadId, "What is a snapshot backup?");
    const real = chats[2]!;
    for (const read of [shared!, bot!]) {
      expect(read.body.max_tokens).toBe(1);
      expect(read.headers["x-gate-priority"]).toBe("background");
      expect(read.body.model).toBe(real.body.model);
      expect(read.body.stop).toEqual(real.body.stop);
      expect(JSON.stringify(read.body.tools)).toBe(JSON.stringify(real.body.tools));
    }
    expect(real.body.tools!.map((tool) => tool.function.name)).toContain("ask_user");
    expect(real.body.max_tokens).toBeUndefined();
    expect(real.headers["x-gate-priority"]).toBeUndefined();
    // The bot's read: every byte the server reads before the person's own words, but the closing of the last message.
    expect(bot!.body.messages[0]).toEqual(real.body.messages[0]);
    expect(bot!.body.messages).toHaveLength(2);
    expect(real.body.messages[1]!.content.startsWith(bot!.body.messages[1]!.content)).toBe(true);
    expect(real.body.messages[1]!.content.endsWith("What is a snapshot backup?")).toBe(true);
    const botBytes = rendered(bot!.body);
    expect(rendered(real.body).startsWith(botBytes.slice(0, -'"}]'.length))).toBe(true);
    // The shared read stops where the bot's own text starts: its only other byte is the placeholder message.
    const head = sharedPromptHead(SYSTEM)!;
    expect(head).toBe(SECTIONS[0]!.text + SECTIONS[1]!.text);
    expect(shared!.body.messages).toEqual([{ role: "system", content: head }, { role: "user", content: PREFIX_READ_USER }]);
    expect(rendered(real.body).startsWith(JSON.stringify(shared!.body.tools) + JSON.stringify([{ role: "system", content: head }]).slice(0, -'"}]'.length))).toBe(true);
  });

  it("asks a background read of the bot's stable prefix after a turn, so a later conversation without typing finds a state", async () => {
    const { chats, instance, send, warm } = await fixture(withCache);
    const threadId = randomUUID();
    expect(await send(threadId, "What is a snapshot backup?")).toMatchObject({ type: "turn.completed", ok: true });
    expect(await instance.adapter.prefixRead?.()).toBe("read");
    // Two reads behind the turn, as a warm queues them: the shared part, then the bot's whole prefix.
    const queued = reads(chats);
    expect(queued).toHaveLength(2);
    const real = chats[0]!;
    for (const read of queued) {
      expect(read.body.max_tokens).toBe(1);
      expect(read.headers["x-gate-priority"]).toBe("background");
      expect(read.body.model).toBe(real.body.model);
      expect(JSON.stringify(read.body.tools)).toBe(JSON.stringify(real.body.tools));
    }
    // The bot's read is what a first turn of this bot with nothing typed starts with.
    expect(queued[1]!.body.messages[0]).toEqual(real.body.messages[0]);
    // A warm of another conversation of the same bot finds the state: no request goes out.
    expect(await warm(randomUUID())).toBe("read");
    expect(chats).toHaveLength(3);
  });

  it("asks a turn's background read the tool list exactly as the turn listed it, when a later turn remounts in another order", async () => {
    // A conversation keeps one order for its list (openai-chat-tool-list.ts `ordered`). A later turn mounts a server
    // that lists the same tools the other way around: the turn's request keeps the head and appends, and the read the
    // turn asks behind itself must send the very bytes of that request, not the fresh mount's order (#8286).
    const directory = mkdtempSync(join(tmpdir(), "fixture-prefix-order-"));
    try {
      const helper = join(directory, "mcp.mjs");
      writeFileSync(helper, `
        import { createInterface } from "node:readline";
        const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
        const schema = { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false };
        createInterface({ input: process.stdin }).on("line", (line) => {
          const request = JSON.parse(line);
          if (request.method === "initialize") reply(request.id, { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } });
          else if (request.method === "tools/list") reply(request.id, { tools: ["status", "write"].map((name) => ({ name, description: "Fixture " + name, inputSchema: schema })) });
          else if (request.id !== undefined) reply(request.id, {});
        });
      `);
      const { chats, send } = await fixture(withCache);
      const flipped: SendTurnInput["integrations"] = { custom: { audit: { command: process.execPath, args: [helper], env: {} } } };
      const threadId = randomUUID();
      expect(await send(threadId, "One")).toMatchObject({ type: "turn.completed", ok: true });
      expect(await send(threadId, "Two", { integrations: flipped })).toMatchObject({ type: "turn.completed", ok: true });
      // Turn 1's read is dropped when turn 2 starts at once (a turn goes first); the reads compared are turn 2's.
      await expect.poll(() => reads(chats).length).toBeGreaterThanOrEqual(2);
      const turns = chats.filter((seen) => seen.body.max_tokens !== 1);
      expect(turns[1]!.body.tools!.map((tool) => tool.function.name)).toEqual(["audit_write", "audit_status", "ask_user"]);
      for (const read of reads(chats)) {
        expect(JSON.stringify(read.body.tools)).toBe(JSON.stringify(turns[1]!.body.tools));
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reads a prefix once: not again while it is unchanged, and only what changed after an edit", async () => {
    const { chats, warm } = await fixture(withCache);
    const threadId = randomUUID();
    expect(await warm(threadId)).toBe("read");
    expect(await warm(threadId)).toBe("read");
    expect(await warm(randomUUID())).toBe("read");
    expect(chats).toHaveLength(2);
    // Another bot of the same server: the shared part is already read, its own prefix is not.
    const other = SECTIONS.map((section) => section.id === "persona" ? { ...section, text: "You are Second Bot, a personal bot." } : section);
    expect(await warm(randomUUID(), { botId: "bot-b", systemStableSections: other, systemStable: other.map((section) => section.text).join("") })).toBe("read");
    expect(chats).toHaveLength(3);
    expect(chats[2]!.body.messages[0]!.content).toContain("Second Bot");
  });

  it("lets a turn go first: the read in flight is dropped, the turn is answered at once", async () => {
    // The server holds a read for as long as it is asked to; a turn is answered at once.
    const { chats, instance, send, turn } = await fixture((seen, response) => {
      if (seen.body.max_tokens !== 1) answer(seen, response, 900, "Here.");
    });
    const threadId = randomUUID();
    await instance.adapter.sendTurn(turn(threadId, { warmOnly: true, cachePrime: true }));
    await expect.poll(() => reads(chats).length).toBe(1);
    const startedAt = Date.now();
    const done = await send(threadId, "Hello");
    expect(done).toMatchObject({ type: "turn.completed", ok: true });
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    const held = reads(chats)[0]!;
    const real = chats.find((seen) => seen.body.max_tokens !== 1)!;
    // The read never got an answer, its connection was closed for the turn, and the second read never left.
    expect(held.answeredAt).toBeUndefined();
    await expect.poll(() => held.closedAt).toBeDefined();
    expect(real.answeredAt).toBeDefined();
    // Updated for M-20261217-007 (the old tail asserted the read's outcome was "not-read" and that no further read
    // went out, before a completed turn itself asked one): the turn now queues a read of the bot's prefix behind
    // itself, and this fixture's server holds every read it is given, so the queued shared part sits unanswered and
    // settled() never resolves. What the test still proves holds: the turn's read was dropped for the turn's place,
    // and the warm's own second read never went out (only the two reads are the dropped one and this queued one).
    await expect.poll(() => reads(chats).length).toBe(2);
    expect(reads(chats)[1]!.headers["x-gate-priority"]).toBe("background");
    expect(reads(chats)[1]!.answeredAt).toBeUndefined();
  });

  it("asks nothing while a turn runs on the server", async () => {
    let release: (() => void) | undefined;
    const { chats, instance, turn, recorder, warm } = await fixture((seen, response) => {
      if (seen.body.max_tokens === 1) return answer(seen, response, 900);
      release = () => answer(seen, response, 900, "Done.");
    });
    const running = randomUUID();
    await instance.adapter.sendTurn(turn(running, { text: "Work." }));
    await expect.poll(() => chats.length).toBe(1);
    expect(await warm(randomUUID())).toBe("not-read");
    expect(reads(chats)).toHaveLength(0);
    release!();
    await recorder.until((event) => event.type === "turn.completed");
  });

  it("leaves alone a server that answers without saying what it served from its cache", async () => {
    const { chats, warm } = await fixture((seen, response) => answer(seen, response, undefined));
    expect(await warm(randomUUID())).toBe("unwanted");
    // The first read was the question; the answer carried no count, so the bot's read and every later one stay home.
    expect(chats).toHaveLength(1);
    expect(await warm(randomUUID(), { systemStable: "Another prefix.", systemStableSections: undefined })).toBe("unwanted");
    expect(chats).toHaveLength(1);
  });

  it("leaves alone a server on this network that puts a price on an answer, a read's or a turn's (M-20261128-331)", async () => {
    const priced = await fixture((seen, response) => answer(seen, response, 900, "ok", 0.002));
    expect(await priced.warm(randomUUID())).toBe("unwanted");
    expect(priced.chats).toHaveLength(1);
    expect(await priced.warm(randomUUID(), { botId: "bot-b", systemStable: "Another prefix.", systemStableSections: undefined })).toBe("unwanted");
    expect(priced.chats).toHaveLength(1);
    // A turn answered with a price before any read: no read is ever asked.
    const turnFirst = await fixture((seen, response) => answer(seen, response, 900, "ok", 0.002));
    await turnFirst.send(randomUUID(), "Hello");
    expect(await turnFirst.warm(randomUUID())).toBe("unwanted");
    expect(reads(turnFirst.chats)).toHaveLength(0);
  });

  it("fails silently: a server that refuses the read changes nothing for the turn", async () => {
    const { chats, warm, send, recorder } = await fixture((seen, response) => {
      if (seen.body.max_tokens !== 1) return answer(seen, response, 0, "Fine.");
      response.writeHead(503, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: "Loading model" } }));
    });
    const threadId = randomUUID();
    expect(await warm(threadId)).toBe("not-read");
    expect(recorder.events).toEqual([]);
    expect(await send(threadId, "Hello")).toMatchObject({ type: "turn.completed", ok: true });
    expect(chats.filter((seen) => seen.body.max_tokens !== 1)).toHaveLength(1);
  });

  for (const kind of ["hosted", "hosted-runtime"] as const) {
    it(`never sends a read to a hosted provider, whatever its cache reports (${kind})`, async () => {
      const { chats, instance, warm, send } = await fixture(withCache, kind);
      expect(instance.localModel).toBeUndefined();
      expect(instance.adapter.prefixRead).toBeUndefined();
      const threadId = randomUUID();
      // Before any turn, then after a turn whose usage reported tokens served from the cache.
      await warm(threadId);
      expect(chats).toHaveLength(0);
      await send(threadId, "Hello");
      await warm(threadId);
      await warm(randomUUID());
      expect(chats).toHaveLength(1);
      expect(reads(chats)).toHaveLength(0);
    });
  }
});
