// D-20261209-059 / M-20261209-045: a server that keeps a prefix cache gets each
// earlier turn back exactly as it was sent, so request N is a byte prefix of
// request N+1 and only new material is read. A server that reports no cached
// tokens keeps the shorter replay it always had.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RuntimeEvent, SendTurnInput, TurnAccessInput } from "../contracts.ts";
import { smallerResend } from "./chat-size-limit.ts";
import type { OpenAIChatMessage } from "./openai-chat-message.ts";
import { accountOf, CACHE_LOST_AFTER_TURNS, createSentTurns, keepSentRounds, MAX_SENT_TURN_BYTES, sentTo, sentTurn, sentTurnBudget, type SentTurn } from "./openai-chat-replay.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Entry = { role: "user" | "assistant"; text: string };
type Body = { model: string; messages: OpenAIChatMessage[]; tools?: unknown[] };
/** One person of the conversation, on a key of their own. */
type Speaker = { principalId: string; access: TurnAccessInput };
const speaker = (name: string, key: string): Speaker => ({
  principalId: name,
  access: { via: "speaker-key", identity: name, environment: { SAGAX_PERSONAL_PROVIDER_KEY: key } },
});
const toolResults = (body: Body) => body.messages.filter((message) => message.role === "tool");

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
async function conversation(options: { cached?: number | null | (() => number | null); window?: number } = {}) {
  const bodies: Body[] = [];
  /** The key each request went out under, beside `bodies`. */
  const keys: string[] = [];
  const cachedNow = () => typeof options.cached === "function" ? options.cached() : options.cached === undefined ? 512 : options.cached;
  let calls = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).endsWith("/chat/completions")) {
      return new Response(JSON.stringify({ data: [{ id: "fixture-model", ...(options.window ? { context_length: options.window } : {}) }] }), { status: 200 });
    }
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    keys.push((new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, ""));
    const cached = cachedNow();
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
  const say = async (typed: string, extra: { recalled?: string; minute?: string; botId?: string; model?: string; store?: boolean; transcript?: Entry[] } & Partial<Speaker> = {}) => {
    const stamped = CLOCK(extra.minute ?? String(settled).padStart(2, "0")) + typed;
    const turn: SendTurnInput = {
      threadId: "thread-prefix",
      botId: extra.botId ?? "bot-1",
      text: extra.recalled ? `${extra.recalled}\n\n${stamped}` : stamped,
      ...(extra.recalled ? { recalled: extra.recalled } : {}),
      ...(extra.model ? { model: extra.model } : {}),
      ...(extra.principalId ? { principalId: extra.principalId } : {}),
      ...(extra.access ? { access: extra.access } : {}),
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
  /** Every request that went out under `key`. */
  const under = (key: string) => bodies.filter((_, index) => keys[index] === key);
  return { say, bodies, under, transcript, forget: (gone: "thread" | "message") => instance.adapter.forgetThread!("thread-prefix", gone), done: () => instance.dispose() };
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

  it("a change of account under the same model replays as stored from the change on", async () => {
    const chat = await conversation();
    const before = speaker("person-a", "key-before");
    const after = speaker("person-a", "key-after");
    await chat.say("hello", before);
    await chat.say("use the tool", { ...before, recalled: RECALL("first note") });
    expect(toolResults(await chat.say("thanks", before))).toHaveLength(1);
    // Same person, same bot, same model name: only the account the key belongs to changed.
    const switched = await chat.say("and now?", after);
    expect(toolResults(switched)).toEqual([]);
    expect(JSON.stringify(switched.messages)).not.toContain("first note");
    // The new account's own turns replay as sent from here on; the earlier account's stay as stored.
    const tooled = await chat.say("use the tool", after);
    const next = await chat.say("so?", after);
    expectBytePrefix(tooled, next);
    expect(toolResults(next)).toHaveLength(1);
    const underNewKey = JSON.stringify(chat.under("key-after").map((body) => body.messages));
    expect(chat.under("key-after").length).toBeGreaterThan(0);
    expect(underNewKey).not.toContain("first note");
    expect(underNewKey).not.toContain("call_1");
    expect(underNewKey).toContain("call_2");
    await chat.done();
  }, 60_000);

  it("in a room, one speaker's turn never carries another speaker's tool rounds or recall as sent", async () => {
    const chat = await conversation();
    const first = speaker("person-a", "key-a");
    const second = speaker("person-b", "key-b");
    await chat.say("hello", first);
    await chat.say("use the tool", { ...first, recalled: RECALL("a note of the first speaker") });
    // One thread, one bot, the same model: the second speaker's turn runs under their own key.
    const other = await chat.say("what did it find?", second);
    expect(toolResults(other)).toEqual([]);
    expect(JSON.stringify(other.messages)).not.toContain("a note of the first speaker");
    // The first speaker's next turn still gets their own turn back as it was sent.
    const again = await chat.say("thanks", first);
    expect(toolResults(again)).toHaveLength(1);
    expect(JSON.stringify(again.messages)).toContain("a note of the first speaker");
    // The speaker decides, not only the key: a third person on the first speaker's key gets the stored form too.
    const third = await chat.say("and me?", speaker("person-c", "key-a"));
    expect(toolResults(third)).toEqual([]);
    expect(JSON.stringify(third.messages)).not.toContain("a note of the first speaker");
    const underOtherKey = JSON.stringify(chat.under("key-b").map((body) => body.messages));
    expect(chat.under("key-b").length).toBeGreaterThan(0);
    expect(underOtherKey).not.toContain("call_1");
    expect(underOtherKey).not.toContain("a note of the first speaker");
    await chat.done();
  }, 60_000);

  it("in a room, another person does not receive the sent form of someone else's message", async () => {
    const chat = await conversation();
    const first = speaker("person-a", "key-a");
    const second = speaker("person-b", "key-b");
    await chat.say("hello", first);
    await chat.say("use the tool", first);
    const other = await chat.say("what did it find?", second);
    const earlier = other.messages.filter((message) => message.role === "user").slice(0, -1).map((message) => String(message.content));
    // The sent form carries the clock and the context note. The other person gets the stored text.
    expect(earlier).toEqual(["hello", "use the tool"]);
    expect(earlier.join("\n")).not.toContain("Context from Sagax");
    expect(earlier.join("\n")).not.toContain("Current time when this message was sent");
    // Their own turn still carries the note: the history they see does not hold the first person's copy.
    expect(String(other.messages.at(-1)!.content)).toContain("Context from Sagax");
    // The key is not enough: a third person on the first person's key gets the stored text too.
    const third = await chat.say("and me?", speaker("person-c", "key-a"));
    const thirdEarlier = third.messages.filter((message) => message.role === "user").slice(0, -1).map((message) => String(message.content));
    expect(thirdEarlier.join("\n")).not.toContain("Context from Sagax");
    expect(thirdEarlier.join("\n")).not.toContain("Current time when this message was sent");
    // The first person still gets their own sent form back, and does not repeat the note.
    const again = await chat.say("thanks", first);
    const own = again.messages.filter((message) => message.role === "user").map((message) => String(message.content));
    expect(own[0]).toContain("Context from Sagax");
    expect(own[0]).toContain("Current time when this message was sent");
    expect(own[0]).toContain("hello");
    expect(String(again.messages.at(-1)!.content)).not.toContain("Context from Sagax");
    await chat.done();
  }, 60_000);

  it("a change of account does not replay the earlier account's sent messages", async () => {
    const chat = await conversation();
    const before = speaker("person-a", "key-before");
    const after = speaker("person-a", "key-after");
    await chat.say("hello", before);
    const switched = await chat.say("and now?", after);
    const earlier = switched.messages.filter((message) => message.role === "user").slice(0, -1).map((message) => String(message.content));
    expect(earlier).toEqual(["hello"]);
    expect(earlier.join("\n")).not.toContain("Context from Sagax");
    expect(String(switched.messages.at(-1)!.content)).toContain("Context from Sagax");
    const next = await chat.say("so?", after);
    const own = next.messages.filter((message) => message.role === "user").map((message) => String(message.content));
    expect(own[1]).toContain("Context from Sagax");
    expect(String(next.messages.at(-1)!.content)).not.toContain("Context from Sagax");
    await chat.done();
  }, 60_000);

  it("a turn whose stored reply was edited replays whole as stored: no text twice, no round, no recall", async () => {
    const chat = await conversation();
    await chat.say("hello");
    await chat.say("use the tool", { recalled: RECALL("first note") });
    // The stored copy of the text the tool round carried no longer says what was sent (edited, redacted or cut).
    const at = chat.transcript.findIndex((entry) => entry.text === "Looking it up.");
    chat.transcript[at] = { role: "assistant", text: "Looking it up. [part removed]" };
    const next = await chat.say("thanks");
    expect(toolResults(next)).toEqual([]);
    expect(next.messages.some((message) => message.tool_calls?.length)).toBe(false);
    expect(next.messages.filter((message) => message.content === "Looking it up.")).toEqual([]);
    expect(next.messages.filter((message) => message.content === "Looking it up. [part removed]")).toHaveLength(1);
    expect(JSON.stringify(next.messages.slice(0, -1))).not.toContain("first note");
    await chat.done();
  }, 30_000);

  it("a server that stops reading from its cache gets the shorter replay again, and the as-sent one back once it reads again", async () => {
    let cached: number | null = 512;
    const chat = await conversation({ cached: () => cached });
    await chat.say("hello");
    await chat.say("use the tool", { recalled: RECALL("first note") });
    expect(toolResults(await chat.say("thanks"))).toHaveLength(1);
    cached = 0;
    // The turns of the run itself still get the replay: one turn with nothing read back is ordinary.
    for (let turn = 1; turn <= CACHE_LOST_AFTER_TURNS; turn++) expect(toolResults(await chat.say(`still there ${turn}?`))).toHaveLength(1);
    const lost = await chat.say("and now?");
    expect(toolResults(lost)).toEqual([]);
    expect(JSON.stringify(lost.messages.slice(0, -1))).not.toContain("first note");
    // Nothing is kept of a tool turn while the server reads nothing back.
    await chat.say("use the tool");
    cached = 512;
    expect(toolResults(await chat.say("back?"))).toEqual([]);
    // It read from its cache again: turns from here on replay as sent, the rounds dropped at the loss stay dropped.
    const tooled = await chat.say("use the tool");
    const next = await chat.say("thanks again");
    expectBytePrefix(tooled, next);
    expect(toolResults(next)).toHaveLength(1);
    await chat.done();
  }, 90_000);

  it("a removed message drops the thread's kept sent forms and keeps its notes; a deleted thread drops every record", async () => {
    const chat = await conversation();
    const first = await chat.say("hello");
    await chat.say("use the tool", { recalled: RECALL("first note") });
    chat.forget("message");
    const next = await chat.say("thanks");
    expect(toolResults(next)).toEqual([]);
    expect(JSON.stringify(next.messages.slice(0, -1))).not.toContain("first note");
    // The first message still goes out as it was sent, its note included: the request stays a prefix up to the turn that lost its form.
    const firstUser = (body: Body) => body.messages.find((message) => message.role === "user")!.content;
    expect(firstUser(first)).not.toBe("hello");
    expect(firstUser(next)).toBe(firstUser(first));
    chat.forget("thread");
    const after = await chat.say("one more");
    expect(firstUser(after)).toBe("hello");
    expect(toolResults(after)).toEqual([]);
    await chat.done();
  }, 60_000);

  it("spends a quarter of a known window at most", () => {
    expect(sentTurnBudget(undefined)).toBe(MAX_SENT_TURN_BYTES);
    expect(sentTurnBudget(262_144)).toBe(MAX_SENT_TURN_BYTES);
    expect(sentTurnBudget(8_192)).toBe(8_192);
  });
});

describe("what is kept of a finished turn", () => {
  const to = sentTo({ botId: "bot-1", principalId: "person-a" }, "m", "fixture-key");
  const sent = () => sentTurn({ to, content: "note\n\nrecall\n\nhello", replayed: "note\n\nhello" })!;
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
    expect(sentTurn({ to, content: [{ type: "text", text: "see" }], replayed: "see" })).toBeUndefined();
  });

  it("records the speaker and a one-way mark of the key, never the key", () => {
    expect(to).toEqual({ botId: "bot-1", model: "m", account: accountOf("fixture-key"), speaker: "person-a" });
    expect(accountOf("fixture-key")).not.toBe(accountOf("another-key"));
    expect(JSON.stringify(sent())).not.toContain("fixture-key");
  });

  it("keeps no tool round until the server has read from its cache, and lets them go when it stops", () => {
    const delivered = new Map<string, Array<{ exact?: SentTurn }>>();
    const turns = createSentTurns(delivered);
    const rounds = [call("a", "Looking."), result("a")];
    const run = (cachedInput: number | undefined, follows = true) => {
      const request: OpenAIChatMessage = { role: "user", content: "hello" };
      const exact = sent();
      delivered.set("thread-1", [...(delivered.get("thread-1") ?? []), { exact }]);
      turns.sent(request, exact, follows);
      turns.ended({ request, rounds, model: "m2", ok: true, ...(cachedInput === undefined ? {} : { cachedInput }) });
      return exact;
    };
    // No cached token reported yet: the full tool results are not held, the model that answered still is.
    const early = run(undefined);
    expect(turns.cacheSeen).toBe(false);
    expect(early.rounds).toBeUndefined();
    expect(early.model).toBe("m2");
    const kept = run(40);
    expect(turns.cacheSeen).toBe(true);
    expect(kept.rounds).toEqual(rounds);
    const size = kept.bytes;
    // A run of turns that could have read from the cache and did not, one short of the count: still on.
    for (let turn = 1; turn < CACHE_LOST_AFTER_TURNS; turn++) run(0);
    expect(turns.cacheSeen).toBe(true);
    // One read in between starts the count again.
    run(8);
    for (let turn = 1; turn < CACHE_LOST_AFTER_TURNS; turn++) run(0);
    expect(turns.cacheSeen).toBe(true);
    expect(kept.rounds).toEqual(rounds);
    run(0);
    expect(turns.cacheSeen).toBe(false);
    expect(kept.rounds).toBeUndefined();
    expect(kept.texts).toBeUndefined();
    expect(kept.bytes).toBe(size - Buffer.byteLength(JSON.stringify(rounds)));
    expect(delivered.get("thread-1")!.every((record) => record.exact?.rounds === undefined)).toBe(true);
  });

  it("does not count a turn that had nothing to read back", () => {
    const turns = createSentTurns(new Map());
    const end = (cachedInput: number, rounds: OpenAIChatMessage[], follows: boolean, ok = true) => {
      const request: OpenAIChatMessage = { role: "user", content: "hello" };
      turns.sent(request, sent(), follows);
      turns.ended({ request, rounds, model: "m", ok, cachedInput });
    };
    end(40, [], false);
    // First turns of new threads without a tool round, and turns that failed: no sign either way.
    for (let turn = 0; turn < CACHE_LOST_AFTER_TURNS * 2; turn++) end(0, [], false);
    for (let turn = 0; turn < CACHE_LOST_AFTER_TURNS * 2; turn++) end(0, [call("a"), result("a")], true, false);
    expect(turns.cacheSeen).toBe(true);
    // A turn with a tool round sent a second request that starts with its first: it counts.
    for (let turn = 0; turn < CACHE_LOST_AFTER_TURNS; turn++) end(0, [call("a"), result("a")], false);
    expect(turns.cacheSeen).toBe(false);
  });

  it("forgets a thread's records, or only their sent forms after a removed message", () => {
    const delivered = new Map<string, Array<{ exact?: SentTurn; text: string }>>([
      ["thread-1", [{ exact: sent(), text: "hello" }]],
      ["thread-2", [{ exact: sent(), text: "hello" }]],
    ]);
    const turns = createSentTurns(delivered);
    turns.forget("thread-1", "message");
    expect(delivered.get("thread-1")).toEqual([{ text: "hello" }]);
    expect(delivered.get("thread-2")![0]!.exact).toBeDefined();
    turns.forget("thread-2", "thread");
    expect(delivered.has("thread-2")).toBe(false);
    expect(delivered.has("thread-1")).toBe(true);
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
