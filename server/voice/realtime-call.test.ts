import { describe, expect, it, vi } from "vitest";

import { RealtimeCallBridge, realtimeDropReason, realtimeSessionUpdate, realtimeUrl, type RealtimeBridgeDeps, type RealtimeSocket, type RealtimeWorkResult } from "./realtime-call.ts";

class FakeUpstream implements RealtimeSocket {
  readyState = 0;
  onopen: RealtimeSocket["onopen"] = null;
  onmessage: RealtimeSocket["onmessage"] = null;
  onclose: RealtimeSocket["onclose"] = null;
  onerror: RealtimeSocket["onerror"] = null;
  sent: Array<Record<string, any>> = [];
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.({}); this.emit({ type: "session.updated" }); }
  emit(event: Record<string, unknown>) { this.onmessage?.({ data: JSON.stringify(event) }); }
  of(type: string) { return this.sent.filter((event) => event.type === type); }
}

function setup(overrides: Partial<RealtimeBridgeDeps> = {}) {
  const upstream = new FakeUpstream();
  const frames: Array<Record<string, any>> = [];
  const audio: Uint8Array[] = [];
  let clock = 1_000;
  const deps: RealtimeBridgeDeps = {
    openUpstream: () => upstream,
    sendText: (frame) => frames.push(frame),
    sendBinary: (pcm) => audio.push(pcm),
    closePage: () => {},
    work: async () => ({ kind: "answer", text: "The latest mail is from Ada, about the server windows." }),
    respond: async () => true,
    log: () => {},
    now: () => clock,
    ...overrides,
  };
  const bridge = new RealtimeCallBridge(deps);
  bridge.start();
  upstream.open();
  return { bridge, upstream, frames, audio, tick: (ms: number) => { clock += ms; } };
}

const pcm = (bytes = 480) => Buffer.alloc(bytes, 1).toString("base64");
function heard(upstream: FakeUpstream, id: string, text = "Hello") {
  upstream.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript: text });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("realtime call configuration", () => {
  it("configures transcription with automatic replies off and applies the selected voice", () => {
    const update = realtimeSessionUpdate({ voice: "Ara" });
    expect(update.type).toBe("session.update");
    expect(update.session.turn_detection).toMatchObject({ type: "server_vad", silence_duration_ms: 500, create_response: false });
    expect(update.session.audio.input).toEqual({ format: { type: "audio/pcm", rate: 24_000 }, transcription: { model: "grok-transcribe" } });
    expect(update.session.voice).toBe("Ara");
    expect(realtimeSessionUpdate({ voice: "../evil" }).session).not.toHaveProperty("voice");
  });

  it("only a loopback override replaces xAI's endpoint", () => {
    expect(realtimeUrl({})).toBe("wss://api.x.ai/v1/realtime");
    expect(realtimeUrl({ SAGAX_XAI_REALTIME_URL: "ws://127.0.0.1:9999/v1/realtime" })).toBe("ws://127.0.0.1:9999/v1/realtime");
    expect(realtimeUrl({ SAGAX_XAI_REALTIME_URL: "wss://evil.example/v1/realtime" })).toBe("wss://api.x.ai/v1/realtime");
  });
});

describe("realtime handshake timeout", () => {
  function unopened(log: (line: string) => void, now: () => number) {
    const upstream = new FakeUpstream();
    const bridge = new RealtimeCallBridge({
      openUpstream: () => upstream,
      sendText: () => {},
      sendBinary: () => {},
      closePage: () => {},
      work: async () => ({ kind: "answer", text: "ok" }),
      respond: async () => true,
      log,
      now,
    });
    bridge.start();
    return bridge;
  }

  it("logs a handshake that never becomes ready, without the error words", () => {
    const lines: string[] = [];
    let clock = 1_000;
    const bridge = unopened((line) => lines.push(line), () => clock);
    clock += 5_000;
    bridge.end("upstream");
    expect(lines.some((line) => line === "[voice-call] timeout not spoken step=realtime-handshake after 5000ms")).toBe(true);
    expect(lines.join("\n")).not.toMatch(/API Error|request timed out/i);
  });

  it("stays quiet when the upstream ends quickly and did not time out", () => {
    const lines: string[] = [];
    let clock = 1_000;
    const bridge = unopened((line) => lines.push(line), () => clock);
    clock += 100;
    bridge.end("upstream");
    expect(lines.some((line) => line.includes("step=realtime-handshake"))).toBe(false);
  });

  it("logs a timeout the socket named, still without those words", () => {
    const lines: string[] = [];
    let clock = 1_000;
    const bridge = unopened((line) => lines.push(line), () => clock);
    bridge.lastError = "request timed out";
    clock += 100;
    bridge.end("upstream");
    expect(lines.some((line) => line.includes("step=realtime-handshake") && line.includes("after 100ms"))).toBe(true);
    expect(lines.join("\n")).not.toMatch(/request timed out/);
  });
});

describe("realtime call bridge", () => {
  it("sends the session first, then streams the microphone as base64 PCM", async () => {
    const { bridge, upstream } = setup();
    expect(await bridge.ready).toBe(true);
    expect(upstream.sent[0]?.type).toBe("session.update");
    bridge.audio(new Uint8Array([1, 2, 3, 4]));
    expect(upstream.of("input_audio_buffer.append")[0]?.audio).toBe(Buffer.from([1, 2, 3, 4]).toString("base64"));
  });

  it("keeps the current reply on its voice and changes the next reply in the same session", async () => {
    const { bridge, upstream, frames, audio } = setup({ voice: "nimbus" });
    const reply = (id: string) => {
      const configured = upstream.of("session.update").at(-1)?.session.voice;
      upstream.emit({ type: "response.output_audio.delta", response_id: id, delta: pcm(configured === "lumen" ? 6 : 4) });
    };
    heard(upstream, "u1");
    await flush();
    upstream.emit({ type: "response.created", response: { id: "first" } });
    bridge.pageMessage(JSON.stringify({ type: "voice-change", voice: "lumen" }));
    expect(upstream.of("session.update").map((event) => event.session.voice)).toEqual(["nimbus"]);
    reply("first");
    upstream.emit({ type: "response.done", response: { id: "first" } });
    expect(upstream.of("session.update").map((event) => event.session.voice)).toEqual(["nimbus", "lumen"]);
    upstream.emit({ type: "session.updated", session: { voice: "nimbus" } });
    expect(frames.at(-1)?.type).toBe("done");
    upstream.emit({ type: "session.updated", session: { voice: "lumen" } });
    expect(frames.at(-1)).toEqual({ type: "voice-changed", voice: "lumen", applied: true });
    heard(upstream, "u2");
    await flush();
    upstream.emit({ type: "response.created", response: { id: "second" } });
    reply("second");
    expect(audio.map((chunk) => chunk.byteLength)).toEqual([4, 6]);
    expect(upstream.readyState).toBe(1);
  });

  it("tells the caller when the provider has fixed the voice for this session", () => {
    const { bridge, upstream, frames } = setup({ voice: "nimbus" });
    bridge.pageMessage(JSON.stringify({ type: "voice-change", voice: "lumen" }));
    const update = upstream.of("session.update").at(-1);
    upstream.emit({ type: "error", error: { event_id: update?.event_id, message: "The voice is fixed." } });
    expect(frames.at(-1)).toEqual({ type: "voice-changed", voice: "lumen", applied: false });
    expect(upstream.readyState).toBe(1);
  });

  it("a barge-in cuts the answer: its late audio is dropped, never replayed", async () => {
    const { upstream, frames, audio } = setup();
    heard(upstream, "u1");
    await flush();
    upstream.emit({ type: "response.created", response: { id: "r1" } });
    upstream.emit({ type: "response.output_audio.delta", response_id: "r1", delta: pcm() });
    expect(audio).toHaveLength(1);
    upstream.emit({ type: "input_audio_buffer.speech_started" });
    expect(frames.some((frame) => frame.type === "clear")).toBe(true);
    // the provider's buffered audio of the cut answer still arrives
    upstream.emit({ type: "response.output_audio.delta", response_id: "r1", delta: pcm() });
    upstream.emit({ type: "response.output_audio.delta", response_id: "r1", delta: pcm() });
    expect(audio).toHaveLength(1);
    // the next answer plays
    heard(upstream, "u2");
    await flush();
    upstream.emit({ type: "response.created", response: { id: "r2" } });
    upstream.emit({ type: "response.output_audio.delta", response_id: "r2", delta: pcm() });
    expect(audio).toHaveLength(2);
  });

  it("the interrupt button cancels the response at the provider too", async () => {
    const { bridge, upstream, audio } = setup();
    heard(upstream, "u1");
    await flush();
    upstream.emit({ type: "response.created", response: { id: "r1" } });
    upstream.emit({ type: "response.output_audio.delta", response_id: "r1", delta: pcm() });
    bridge.pageMessage(JSON.stringify({ type: "interrupt" }));
    expect(upstream.of("response.cancel")).toHaveLength(1);
    upstream.emit({ type: "response.output_audio.delta", response_id: "r1", delta: pcm() });
    expect(audio).toHaveLength(1);
  });

  it("measures the end of speech to the first audio of the answer", async () => {
    const { upstream, frames, bridge, tick } = setup();
    upstream.emit({ type: "input_audio_buffer.speech_stopped" });
    tick(420);
    heard(upstream, "u1");
    await flush();
    upstream.emit({ type: "response.created", response: { id: "r1" } });
    upstream.emit({ type: "response.output_audio.delta", response_id: "r1", delta: pcm() });
    expect(frames.find((frame) => frame.type === "first-audio")?.ms).toBe(420);
    expect(bridge.stats.firstAudioMs).toEqual([420]);
  });

  it("sends small talk to the engine once and plays only the engine's answer", async () => {
    let release!: (result: RealtimeWorkResult) => void;
    const work = vi.fn(() => new Promise<RealtimeWorkResult>((resolve) => { release = resolve; }));
    const { upstream, audio } = setup({ work });
    heard(upstream, "u1", "Are you there?");
    heard(upstream, "u1", "Are you there?");
    upstream.emit({ type: "response.created", response: { id: "unsolicited" } });
    upstream.emit({ type: "response.output_audio.delta", response_id: "unsolicited", delta: pcm() });
    expect(audio).toHaveLength(0);
    expect(work).toHaveBeenCalledExactlyOnceWith("Are you there?", expect.any(AbortSignal));
    release({ kind: "answer", text: "Ada here. The lantern is lit." });
    await flush();
    expect(upstream.of("conversation.item.create")).toEqual([{
      type: "conversation.item.create",
      item: { type: "force_message", role: "assistant", interruptible: true,
        content: [{ type: "output_text", text: "Ada here. The lantern is lit." }] },
    }]);
  });

  it("a permission is decided by the person's own words, never the model's", async () => {
    const respond = vi.fn(async () => true);
    let next!: (result: RealtimeWorkResult) => void;
    const { upstream } = setup({
      respond,
      work: async () => ({ kind: "card", card: { requestId: "q1", prompt: "I want to send an email. Allow once, or deny?" }, next: () => new Promise((resolve) => { next = resolve; }) }),
    });
    heard(upstream, "request", "Reply to Ada");
    await flush();
    expect(JSON.stringify(upstream.of("conversation.item.create").at(-1))).toMatch(/Allow once, or deny/);
    upstream.emit({ type: "response.created", response: { id: "ask" } });
    upstream.emit({ type: "response.output_audio.delta", response_id: "ask", delta: pcm() });
    // a hedge is not consent
    upstream.emit({ type: "input_audio_buffer.speech_started" });
    heard(upstream, "u1", "okay");
    await flush();
    expect(respond).not.toHaveBeenCalled();
    upstream.emit({ type: "input_audio_buffer.speech_started" });
    heard(upstream, "u2", "Allow once.");
    await flush();
    expect(respond).toHaveBeenCalledWith("q1", "allow");
    next({ kind: "answer", text: "Sent." });
    await flush();
    expect(JSON.stringify(upstream.of("conversation.item.create").at(-1))).toMatch(/Sent\./);
  });

  it("says what a decision's answer has to say, once, before the bot's own words", async () => {
    for (const early of [true, false]) {
      let next!: (result: RealtimeWorkResult) => void;
      const { upstream } = setup({
        respond: async () => ({ ok: true, notice: "Open the app for the rest." }),
        work: async () => ({ kind: "card", card: { requestId: "q1", prompt: "Allow once, or deny?" }, next: () => new Promise((resolve) => { next = resolve; }) }),
      });
      const said = () => upstream.of("conversation.item.create").map((event) => event.item.content[0].text).slice(1).join(" | ");
      heard(upstream, "request", "Set up a routine");
      await flush();
      upstream.emit({ type: "response.created", response: { id: "ask" } });
      upstream.emit({ type: "response.output_audio.delta", response_id: "ask", delta: pcm() });
      // with no interruption, the card's own words are still playing when the yes comes
      if (early) upstream.emit({ type: "input_audio_buffer.speech_started" });
      heard(upstream, "u1", "Allow once.");
      await flush();
      expect(said()).toBe(early ? "Open the app for the rest." : "");
      next({ kind: "answer", text: "Done." });
      await flush();
      upstream.emit({ type: "response.done", response: { id: "ask", status: "completed" } });
      if (early) {
        upstream.emit({ type: "response.created", response: { id: "told" } });
        upstream.emit({ type: "response.done", response: { id: "told", status: "completed" } });
      }
      await flush();
      expect(said()).toBe(early ? "Open the app for the rest. | Done." : "Open the app for the rest. Done.");
    }
  });

  it("drops a card the person never heard, so a later yes cannot allow it", async () => {
    const respond = vi.fn(async () => true);
    let release!: (result: RealtimeWorkResult) => void;
    let calls = 0;
    const work = vi.fn(() => {
      calls += 1;
      if (calls === 1) return new Promise<RealtimeWorkResult>((resolve) => { release = resolve; });
      return Promise.resolve({ kind: "answer", text: "Still here." } as RealtimeWorkResult);
    });
    const { upstream } = setup({ respond, work });
    heard(upstream, "ask", "Send the note");
    await flush();
    upstream.emit({ type: "input_audio_buffer.speech_started" });
    release({ kind: "card", card: { requestId: "q-late", prompt: "I want to send an email. Allow once, or deny?" }, next: async () => ({ kind: "answer", text: "Sent." }) });
    await flush();
    heard(upstream, "yes-late", "Yes");
    await flush();
    expect(respond).not.toHaveBeenCalled();
  });

  it("does not arm spoken consent until that prompt's audio has started", async () => {
    const respond = vi.fn(async () => true);
    let calls = 0;
    const work = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return { kind: "card" as const, card: { requestId: "q-quiet", prompt: "Delete the draft. Allow once, or deny?" }, next: async () => ({ kind: "answer" as const, text: "Done." }) };
      }
      return { kind: "answer" as const, text: "Still here." };
    });
    const { upstream } = setup({ respond, work });
    heard(upstream, "ask-quiet", "Delete the draft");
    await flush();
    expect(JSON.stringify(upstream.of("conversation.item.create").at(-1))).toMatch(/Allow once, or deny/);
    upstream.emit({ type: "input_audio_buffer.speech_started" });
    heard(upstream, "yes-quiet", "Yes");
    await flush();
    expect(respond).not.toHaveBeenCalled();
  });

  it("a refused key says which: the call can tell the person to fix it", async () => {
    const upstream = new FakeUpstream();
    const bridge = new RealtimeCallBridge({
      openUpstream: () => upstream, sendText: () => {}, sendBinary: () => {}, closePage: () => {},
      work: async () => ({ kind: "timeout" }), respond: async () => true, log: () => {},
    });
    bridge.start();
    upstream.onerror?.({ message: "xAI rejected the key or its TTS permissions. Check the xAI key in Settings." });
    upstream.onclose?.({});
    expect(await bridge.ready).toBe(false);
    expect(bridge.lastError).toMatch(/rejected the key/);
  });

  it("a call the voice ended says why to the page: key, server or network", () => {
    expect(realtimeDropReason(1008)).toBe("key");
    expect(realtimeDropReason(1006, "xAI rejected the key or its TTS permissions. Check the xAI key in Settings.")).toBe("key");
    expect(realtimeDropReason(1011)).toBe("server");
    expect(realtimeDropReason(1006)).toBe("network");
    // M-20261126-145: an address the credential is not served at is that
    // credential's, never "the network"
    expect(realtimeDropReason(1006, "xAI does not serve this voice request for this key or sign-in (HTTP 404).")).toBe("key");
    expect(realtimeDropReason(undefined)).toBe("network");
    const { upstream, frames } = setup();
    upstream.onclose?.({ code: 1011 });
    expect(frames.at(-1)).toEqual({ type: "ended", by: "upstream", reason: "server" });
  });

  // #6679: a call in French heard the English failure line
  it.each([
    ["fr", "Ça n’a pas fonctionné. Tu peux réessayer."],
    ["fr-CA", "Ça n’a pas fonctionné. Tu peux réessayer."],
    ["en", "That didn’t work. You can try again."],
    ["es", "That didn’t work. You can try again."],
  ])("a failed turn says its short line in the call's language (%s)", async (language, line) => {
    const { upstream } = setup({ language, work: async () => ({ kind: "failed" as const, reason: "error" }) });
    heard(upstream, "u1", "Are you there?");
    await flush();
    expect(upstream.of("conversation.item.create").map((event) => event.item.content[0].text)).toEqual([line]);
  });

  it("logs counters only, never words", () => {
    const lines: string[] = [];
    const { bridge, upstream } = setup({ log: (line) => lines.push(line) });
    upstream.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "my secret project name" });
    bridge.end("person");
    expect(lines.join("\n")).not.toMatch(/secret/);
    expect(lines.join("\n")).toMatch(/\[voice-realtime\] call ended by=person/);
  });
});

it("speaks a typed turn through the same work and speech queue, once", async () => {
  const work = vi.fn(async () => ({ kind: "answer" as const, text: "Ready" }));
  const { bridge, upstream, frames } = setup({ work });
  bridge.pageMessage(JSON.stringify({ type: "text", text: "  " }));
  bridge.pageMessage(JSON.stringify({ type: "text", text: "  Start  " }));
  await flush();
  expect(work).toHaveBeenCalledExactlyOnceWith("Start", expect.anything());
  expect(frames).toContainEqual(expect.objectContaining({ type: "transcript", who: "you", text: "Start" }));
  expect(upstream.of("conversation.item.create")).toHaveLength(1);
  bridge.pageMessage(JSON.stringify({ type: "hangup" }));
  bridge.pageMessage(JSON.stringify({ type: "text", text: "Late" }));
  expect(work).toHaveBeenCalledTimes(1);
});

it("says a text no turn asked for, word for word, and it stops like any reply when the person speaks", async () => {
  const work = vi.fn(async () => ({ kind: "answer" as const, text: "Ready" }));
  const { bridge, upstream, frames, audio } = setup({ work });
  bridge.say("   ");
  bridge.say("Hello, this is the bot.");
  // one text, said verbatim: no model writes it and no turn was run for it
  expect(upstream.of("conversation.item.create").map((event) => event.item)).toEqual([
    { type: "force_message", role: "assistant", interruptible: true, content: [{ type: "output_text", text: "Hello, this is the bot." }] },
  ]);
  expect(work).not.toHaveBeenCalled();
  upstream.emit({ type: "response.created", response: { id: "r1" } });
  upstream.emit({ type: "response.output_audio.delta", response_id: "r1", delta: pcm() });
  expect(audio).toHaveLength(1);
  // the person speaks over it: the rest of that audio never plays
  upstream.emit({ type: "input_audio_buffer.speech_started" });
  upstream.emit({ type: "response.output_audio.delta", response_id: "r1", delta: pcm() });
  expect(audio).toHaveLength(1);
  expect(frames).toContainEqual({ type: "clear", reason: "speech" });
  // nothing is said on a call that ended
  bridge.end("person");
  bridge.say("Too late.");
  expect(upstream.of("conversation.item.create")).toHaveLength(1);
});

it("a line's own check comes before a request reaches the bot, and a card's answer is not asked twice", async () => {
  const order: string[] = [];
  const answers: Array<(answer: { run: boolean; say?: string }) => void> = [];
  const check = vi.fn((request: string) => new Promise<{ run: boolean; say?: string }>((resolve) => { order.push(`check ${request}`); answers.push(resolve); }));
  const respond = vi.fn(async () => true);
  let next!: (result: RealtimeWorkResult) => void;
  const work = vi.fn(async (request: string): Promise<RealtimeWorkResult> => {
    order.push(`work ${request}`);
    return request === "Reply to Ada"
      ? { kind: "card", card: { requestId: "q1", prompt: "I want to send an email. Allow once, or deny?" }, next: () => new Promise((resolve) => { next = resolve; }) }
      : { kind: "answer", text: "Done." };
  });
  const { upstream } = setup({ check, work, respond });
  const said = () => upstream.of("conversation.item.create").map((event) => event.item.content[0].text as string);
  // the bot's turn does not start while the line has not answered
  heard(upstream, "u1", "Close the ticket");
  await flush();
  expect(order).toEqual(["check Close the ticket"]);
  expect(work).not.toHaveBeenCalled();
  // the line lets it go, with its own words first: they are said, then the bot's answer
  answers.shift()!({ run: true, say: "Thanks, that is confirmed." });
  await flush();
  expect(order).toEqual(["check Close the ticket", "work Close the ticket"]);
  expect(said()).toEqual(["Thanks, that is confirmed."]);
  upstream.emit({ type: "response.created", response: { id: "r1" } });
  upstream.emit({ type: "response.done", response: { id: "r1", status: "completed" } });
  expect(said()).toEqual(["Thanks, that is confirmed.", "Done."]);
  upstream.emit({ type: "response.created", response: { id: "r2" } });
  upstream.emit({ type: "response.done", response: { id: "r2", status: "completed" } });
  // the line keeps a request: the bot never gets it, and the line's words are said instead
  heard(upstream, "u2", "Delete everything");
  await flush();
  answers.shift()!({ run: false, say: "That was not confirmed." });
  await flush();
  expect(work).toHaveBeenCalledTimes(1);
  expect(said().at(-1)).toBe("That was not confirmed.");
  upstream.emit({ type: "response.created", response: { id: "r3" } });
  upstream.emit({ type: "response.done", response: { id: "r3", status: "completed" } });
  // a card: its request passed the check, and the person's yes is not a new request
  heard(upstream, "u3", "Reply to Ada");
  await flush();
  answers.shift()!({ run: true });
  await flush();
  upstream.emit({ type: "response.created", response: { id: "ask" } });
  upstream.emit({ type: "response.output_audio.delta", response_id: "ask", delta: pcm() });
  upstream.emit({ type: "input_audio_buffer.speech_started" });
  heard(upstream, "u4", "Allow once.");
  await flush();
  expect(respond).toHaveBeenCalledWith("q1", "allow");
  expect(check).toHaveBeenCalledTimes(3);
  next({ kind: "answer", text: "Sent." });
  await flush();
  expect(said().at(-1)).toBe("Sent.");
});

it("a line that checks before an operation is asked before a spoken yes to a card counts, with what the card asks to run", async () => {
  const shown: unknown[] = [];
  const answers: Array<(answer: { run: boolean; say?: string }) => void> = [];
  const checkCard = vi.fn((card: unknown) => new Promise<{ run: boolean; say?: string }>((resolve) => { shown.push(card); answers.push(resolve); }));
  // the person's words are talk to such a line: it lets each one go at once
  const check = vi.fn(async () => ({ run: true }));
  const respond = vi.fn(async () => true);
  const card = { requestId: "q1", prompt: "I want to close a ticket. Allow once, or deny?", call: { tool: "mcp__tickets__close_ticket", summary: "Close ticket 4521" } };
  let next!: (result: RealtimeWorkResult) => void;
  const work = vi.fn(async (): Promise<RealtimeWorkResult> => ({ kind: "card", card, next: () => new Promise((resolve) => { next = resolve; }) }));
  const { upstream } = setup({ check, checkCard, work, respond });
  const said = () => upstream.of("conversation.item.create").map((event) => event.item.content[0].text as string);
  const spoken = (id: string) => {
    upstream.emit({ type: "response.created", response: { id } });
    upstream.emit({ type: "response.output_audio.delta", response_id: id, delta: pcm() });
    upstream.emit({ type: "response.done", response: { id, status: "completed" } });
  };
  heard(upstream, "u1", "Close the ticket");
  await flush();
  expect(checkCard).not.toHaveBeenCalled();
  spoken("ask");
  // words that are not a yes are no operation: the line is not asked, and neither is a no
  heard(upstream, "u2", "Hmm, which ticket is that?");
  await flush();
  expect(checkCard).not.toHaveBeenCalled();
  spoken("ask-again");
  // the yes: the line is shown the card's own call, never the words, and nothing is answered meanwhile
  heard(upstream, "u3", "Allow once.");
  await flush();
  expect(shown).toEqual([card]);
  expect(respond).not.toHaveBeenCalled();
  // the line keeps it: its words are said, the card is left unanswered and still waits
  answers.shift()!({ run: false, say: "That is not confirmed." });
  await flush();
  expect(respond).not.toHaveBeenCalled();
  expect(said().at(-1)).toBe("That is not confirmed.");
  spoken("kept");
  // the yes again is asked again; let run, it counts, and the bot's turn goes on
  heard(upstream, "u4", "Allow once.");
  await flush();
  expect(checkCard).toHaveBeenCalledTimes(2);
  answers.shift()!({ run: true, say: "Thanks, that is confirmed." });
  await flush();
  expect(respond).toHaveBeenCalledExactlyOnceWith("q1", "allow");
  expect(said().at(-1)).toBe("Thanks, that is confirmed.");
  spoken("thanks");
  next({ kind: "answer", text: "Closed." });
  await flush();
  expect(said().at(-1)).toBe("Closed.");
  // a refusal lets nothing run: it is answered at once, as in the app
  expect(check).toHaveBeenCalledTimes(1);
});

it("a spoken no to a card is never held by the line", async () => {
  const checkCard = vi.fn(async () => ({ run: false }));
  const respond = vi.fn(async () => true);
  const work = vi.fn(async (): Promise<RealtimeWorkResult> => ({ kind: "card", card: { requestId: "q2", prompt: "I want to send an email. Allow once, or deny?" }, next: async () => ({ kind: "answer", text: "Sent." }) }));
  const { upstream } = setup({ checkCard, work, respond });
  heard(upstream, "u1", "Reply to Ada");
  await flush();
  upstream.emit({ type: "response.created", response: { id: "ask" } });
  upstream.emit({ type: "response.output_audio.delta", response_id: "ask", delta: pcm() });
  upstream.emit({ type: "response.done", response: { id: "ask", status: "completed" } });
  heard(upstream, "u2", "Deny.");
  await flush();
  expect(checkCard).not.toHaveBeenCalled();
  expect(respond).toHaveBeenCalledExactlyOnceWith("q2", "deny");
});

it("never sends the raw 503 to realtime speech when work fails", async () => {
  const { upstream } = setup({
    language: "fr-CA",
    work: async () => ({ kind: "failed" as const, reason: "the vendor failed to answer (HTTP 503, upstream_error)." }),
  });
  heard(upstream, "u1", "Bonjour");
  await flush();
  expect(upstream.of("conversation.item.create").map((event) => event.item.content[0].text)).toEqual(["Ça n’a pas fonctionné. Tu peux réessayer."]);
});
