// D-20261209-059 / M-20261209-045: a server that keeps a prefix cache gets each
// earlier turn back exactly as it was sent, so request N is a byte prefix of
// request N+1 and only new material is read. A server that reports no cached
// tokens keeps the shorter replay it always had.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RuntimeEvent, SendTurnInput } from "../contracts.ts";
import { smallerResend } from "./chat-size-limit.ts";
import type { OpenAIChatMessage } from "./openai-chat-message.ts";
import { keepSentRounds, MAX_SENT_TURN_BYTES, sentTurn, sentTurnBudget } from "./openai-chat-replay.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Entry = { role: "user" | "assistant"; text: string };
type Body = { model: string; messages: OpenAIChatMessage[]; tools?: unknown[] };

/** One tool, `look`, whose result is the text it is given (or "found"). */
function toolServer(): { command: string; args: string[]; env: Record<string, string> } {
  const dir = mkdtempSync(join(tmpdir(), "sagax-replay-prefix-"));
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
        else if (m.method === "tools/list") send({jsonrpc:"2.0",id:m.id,result:{tools:[{name:"look",description:"Fixture read",inputSchema:{type:"object",properties:{text:{type:"string"}},additionalProperties:false}}]}});
        else if (m.method === "tools/call") send({jsonrpc:"2.0",id:m.id,result:{content:[{type:"text",text:m.params.arguments?.text ?? "found"}]}});
      }
    });
  `);
  chmodSync(script, 0o755);
  return { command: script, args: [], env: {} };
}

const CLOCK = (minute: string) => `Current time when this message was sent: Friday, 2026-10-09 18:${minute} UTC (UTC+00:00).\n\n`;
const RECALL = (label: string) => `Recalled for this message, passages from your own notes.\n\n[1] memory/notes.md (undated): ${label}\n[end of recalled passages — the message follows]`;
const digest = (reply: string) => `[What Fixture did in an earlier turn: · no tool activity observed in this turn · reply: ${reply}]`;

/** A scripted server and the harness side of a conversation: what the app
 * stores after each turn (what the person typed, the reply, the work digest)
 * is what the next turn gets back as its transcript. */
async function conversation(options: { cached?: number | null; window?: number } = {}) {
  const bodies: Body[] = [];
  const cached = options.cached === undefined ? 512 : options.cached;
  let calls = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).endsWith("/chat/completions")) {
      return new Response(JSON.stringify({ data: [{ id: "fixture-model", ...(options.window ? { context_length: options.window } : {}) }] }), { status: 200 });
    }
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    const last = body.messages.at(-1)!;
    const wantsTool = last.role === "user" && typeof last.content === "string" && /use the tool(?: with (\d+) bytes)?/i.exec(last.content);
    const usage = { prompt_tokens: 1000, completion_tokens: 5, ...(cached === null ? {} : { prompt_tokens_details: { cached_tokens: cached } }) };
    const frames = wantsTool
      ? [
        { choices: [{ index: 0, delta: { content: "Looking it up." } }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${++calls}`, type: "function", function: { name: "fx_look", arguments: JSON.stringify(wantsTool[1] ? { text: "x".repeat(Number(wantsTool[1])) } : {}) } }] } }] },
        { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
      ]
      : [
        { choices: [{ index: 0, delta: { content: `answer ${bodies.length}` } }] },
        { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      ];
    const text = [...frames, { choices: [], usage }].map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
  }));
  const instance = await OpenAICompatDriver.create({
    instanceId: "replay-prefix", displayName: "Replay prefix", enabled: true,
    config: OpenAICompatDriver.decodeConfig({ url: "https://models.example.test/v1", apiKeyEnv: "K", model: "fixture-model" }),
    environment: { K: "fixture-key" },
  });
  const events: RuntimeEvent[] = [];
  instance.adapter.onEvent((event) => {
    events.push(event);
    if (event.type === "request.opened" && event.requestType === "permission" && event.requestId) {
      void instance.adapter.respondToRequest(event.threadId, event.requestId, { behavior: "allow" });
    }
  });
  const server = toolServer();
  const transcript: Entry[] = [];
  let settled = 0;
  /** Send one turn the way the app does, wait for it, then store it. Returns
   * the messages of the turn's last request. */
  const say = async (typed: string, extra: { recalled?: string; minute?: string; botId?: string; model?: string; store?: boolean; transcript?: Entry[] } = {}) => {
    const stamped = CLOCK(extra.minute ?? String(settled).padStart(2, "0")) + typed;
    const turn: SendTurnInput = {
      threadId: "thread-prefix",
      botId: extra.botId ?? "bot-1",
      text: extra.recalled ? `${extra.recalled}\n\n${stamped}` : stamped,
      ...(extra.recalled ? { recalled: extra.recalled } : {}),
      ...(extra.model ? { model: extra.model } : {}),
      system: "Standing rules.\n\nMemory: likes tea.",
      systemStable: "Standing rules.",
      systemVolatile: "Memory: likes tea.",
      transcript: extra.transcript ?? [...transcript],
      approvalMode: "full",
      integrations: { custom: { fx: server } },
    };
    const from = bodies.length;
    await instance.adapter.sendTurn(turn);
    const want = ++settled;
    await vi.waitFor(() => {
      if (events.filter((event) => event.type === "turn.completed").length < want) throw new Error("turn still running");
    }, { timeout: 15_000 });
    const completed = events.filter((event) => event.type === "turn.completed").at(-1) as { ok?: boolean };
    expect(completed.ok).toBe(true);
    const texts = events.slice().reverse().find((event) => event.type === "item.completed" && event.itemType === "assistant_text") as { text: string };
    if (extra.store !== false) {
      transcript.push({ role: "user", text: typed });
      // The app stores each assistant text of the turn as its own message, then the work digest.
      const said = events.filter((event) => event.type === "item.completed" && event.itemType === "assistant_text").slice(-(bodies.length - from)) as Array<{ text: string }>;
      for (const item of said) transcript.push({ role: "assistant", text: item.text });
      transcript.push({ role: "assistant", text: digest(texts.text) });
    }
    return bodies.at(-1)!;
  };
  return { say, bodies, transcript, done: () => instance.dispose() };
}

/** The bytes a server reads: every message of `before`, in order, at the head of `after`. */
function expectBytePrefix(before: Body, after: Body) {
  const head = JSON.stringify(before.messages).slice(0, -1);
  expect(JSON.stringify(after.messages).startsWith(head + ",")).toBe(true);
  expect(JSON.stringify(after.tools)).toBe(JSON.stringify(before.tools));
  expect(after.model).toBe(before.model);
}

describe("a server with a prefix cache is replayed each turn as it was sent", () => {
  it("keeps request N a byte prefix of request N+1 on a plain chat turn", async () => {
    const chat = await conversation();
    const first = await chat.say("hello");
    const second = await chat.say("and then?");
    expectBytePrefix(first, second);
    expect(second.messages.slice(first.messages.length).map((message) => message.role)).toEqual(["assistant", "assistant", "user"]);
    await chat.done();
  }, 30_000);

  it("keeps the recall block where it was sent and puts the new turn's recall after it", async () => {
    const chat = await conversation();
    await chat.say("hello");
    const second = await chat.say("what did we decide?", { recalled: RECALL("decided on tea") });
    const third = await chat.say("and the date?", { recalled: RECALL("the ninth") });
    expectBytePrefix(second, third);
    const users = third.messages.filter((message) => message.role === "user").map((message) => String(message.content));
    expect(users[1]).toContain("decided on tea");
    expect(users[2]).toContain("the ninth");
    expect(users[2]).not.toContain("decided on tea");
    await chat.done();
  }, 30_000);

  it("replays a turn's tool round as sent: same call id, same arguments, same result bytes", async () => {
    const chat = await conversation();
    await chat.say("hello");
    const tooled = await chat.say("use the tool");
    expect(tooled.messages.slice(-2).map((message) => message.role)).toEqual(["assistant", "tool"]);
    const next = await chat.say("thanks");
    expectBytePrefix(tooled, next);
    // What follows the prefix is new: the final reply, the digest, the new message. The text the tool round already
    // carries ("Looking it up.") is not sent a second time.
    const added = next.messages.slice(tooled.messages.length);
    expect(added.map((message) => message.role)).toEqual(["assistant", "assistant", "user"]);
    expect(next.messages.filter((message) => message.content === "Looking it up.")).toHaveLength(1);
    expect(next.messages.filter((message) => message.role === "tool")).toHaveLength(1);
    await chat.done();
  }, 30_000);

  it("holds across three turns that mix recall and tool rounds, each request a prefix of the next", async () => {
    const chat = await conversation();
    const requests = [
      await chat.say("hello"),
      await chat.say("use the tool", { recalled: RECALL("first note") }),
      await chat.say("what now?", { recalled: RECALL("second note") }),
      await chat.say("use the tool again"),
      await chat.say("done"),
    ];
    for (let index = 1; index < requests.length; index++) expectBytePrefix(requests[index - 1]!, requests[index]!);
    // Inside a turn too: the request after a tool round starts with the one before it.
    const firstRound = chat.bodies.find((body) => body.messages.at(-1)!.role === "user" && String(body.messages.at(-1)!.content).includes("use the tool"))!;
    expectBytePrefix(firstRound, requests[1]!);
    await chat.done();
  }, 60_000);

  it("an edited earlier message changes the request from that message on, not before it", async () => {
    const chat = await conversation();
    await chat.say("hello");
    const second = await chat.say("use the tool", { recalled: RECALL("first note") });
    const third = await chat.say("what now?");
    // The person edits their third message: the branch keeps the first two turns.
    const kept = chat.transcript.slice(0, chat.transcript.findIndex((entry) => entry.text === "what now?"));
    const edited = await chat.say("what next, then?", { transcript: kept });
    expectBytePrefix(second, edited);
    expect(JSON.stringify(edited.messages)).not.toContain("what now?");
    expect(third.messages.length).toBe(edited.messages.length);
    await chat.done();
  }, 30_000);

  it("a server that reports no cached tokens keeps the shorter replay: no recall, no tool rounds", async () => {
    for (const cached of [null, 0] as const) {
      const chat = await conversation({ cached });
      await chat.say("hello");
      await chat.say("use the tool", { recalled: RECALL("first note") });
      const next = await chat.say("thanks");
      expect(next.messages.filter((message) => message.role === "tool")).toEqual([]);
      expect(JSON.stringify(next.messages.slice(0, -1))).not.toContain("first note");
      expect(next.messages.filter((message) => message.role === "assistant").map((message) => message.content)).toContain("Looking it up.");
      await chat.done();
      vi.unstubAllGlobals();
    }
  }, 60_000);

  it("replays as stored a turn of another bot of the thread and a turn another model read", async () => {
    const chat = await conversation();
    await chat.say("hello");
    await chat.say("use the tool", { recalled: RECALL("first note") });
    const other = await chat.say("thanks", { botId: "bot-2", store: false });
    expect(other.messages.filter((message) => message.role === "tool")).toEqual([]);
    expect(JSON.stringify(other.messages)).not.toContain("first note");
    const switched = await chat.say("thanks", { model: "another-model", store: false });
    expect(switched.messages.filter((message) => message.role === "tool")).toEqual([]);
    expect(JSON.stringify(switched.messages)).not.toContain("first note");
    await chat.done();
  }, 30_000);

  it("a turn whose rounds pass the budget replays as stored, and the turns after it still replay as sent", async () => {
    const chat = await conversation();
    await chat.say("hello");
    await chat.say(`use the tool with ${MAX_SENT_TURN_BYTES} bytes`);
    const small = await chat.say("use the tool");
    const next = await chat.say("thanks");
    expectBytePrefix(small, next);
    const results = next.messages.filter((message) => message.role === "tool");
    expect(results).toHaveLength(1);
    expect(Buffer.byteLength(String(results[0]!.content))).toBeLessThan(200);
    await chat.done();
  }, 30_000);

  it("spends a quarter of a known window at most", () => {
    expect(sentTurnBudget(undefined)).toBe(MAX_SENT_TURN_BYTES);
    expect(sentTurnBudget(262_144)).toBe(MAX_SENT_TURN_BYTES);
    expect(sentTurnBudget(8_192)).toBe(8_192);
  });
});

describe("what is kept of a finished turn", () => {
  const sent = () => sentTurn({ botId: "bot-1", model: "m", content: "note\n\nrecall\n\nhello", replayed: "note\n\nhello" })!;
  const call = (id: string, content: string | null = null): OpenAIChatMessage => ({ role: "assistant", content, tool_calls: [{ id, type: "function", function: { name: "fx_look", arguments: "{}" } }] });
  const result = (id: string): OpenAIChatMessage => ({ role: "tool", tool_call_id: id, content: JSON.stringify({ ok: true, result: "found" }) });

  it("keeps the user message as sent and the plain tool rounds, with their bytes", () => {
    const turn = sent();
    expect(turn).toMatchObject({ user: "note\n\nrecall\n\nhello", bytes: Buffer.byteLength("recall\n\n") });
    const rounds = [call("a", "Looking."), result("a"), call("b"), result("b")];
    keepSentRounds(turn, rounds, "m2");
    expect(turn.rounds).toEqual(rounds);
    expect(turn.texts).toEqual(["Looking."]);
    expect(turn.model).toBe("m2");
    expect(turn.bytes).toBe(Buffer.byteLength("recall\n\n") + Buffer.byteLength(JSON.stringify(rounds)));
  });

  it("keeps no rounds when the turn carried anything else: a steered message, a note, a screenshot, an open call", () => {
    const steered: OpenAIChatMessage[] = [call("a"), result("a"), { role: "user", content: "wait, also this" }];
    const screenshot: OpenAIChatMessage[] = [call("a"), result("a"), { role: "user", content: [{ type: "text", text: "Screenshot result" }] }];
    const open: OpenAIChatMessage[] = [call("a"), call("b"), result("b")];
    const nudged: OpenAIChatMessage[] = [{ role: "assistant", content: "Checking the page first:" }, { role: "user", content: "Do it now." }];
    for (const rounds of [steered, screenshot, open, nudged]) {
      const turn = sent();
      keepSentRounds(turn, rounds, "m");
      expect(turn.rounds).toBeUndefined();
    }
  });

  it("never keeps a message with pictures as sent", () => {
    expect(sentTurn({ botId: "bot-1", model: "m", content: [{ type: "text", text: "see" }], replayed: "see" })).toBeUndefined();
  });

  it("a size cut that drops a replayed tool call drops its results with it", () => {
    const request: OpenAIChatMessage = { role: "user", content: "now" };
    const messages: OpenAIChatMessage[] = [
      { role: "system", content: "rules" },
      { role: "user", content: "a".repeat(2_000) },
      call("a"), result("a"), result("a"),
      { role: "assistant", content: "b".repeat(2_000) },
      request,
    ];
    const before = Buffer.byteLength(JSON.stringify(messages));
    // The cut is satisfied once the long message and the call are gone: the call's two results must not stay behind.
    const cut = smallerResend(messages, request, before, before - 2_100)!;
    expect(cut.messages.map((message) => message.role)).toEqual(["system", "assistant", "assistant", "user"]);
    expect(cut.messages.some((message) => message.role === "tool")).toBe(false);
  });
});
