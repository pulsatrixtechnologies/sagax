// The call's brain end to end in the server's own terms (D-20261207-027,
// #6841): the send route hands it a spoken line, it writes the line, streams
// the local model's answer through the same runtime frames every turn uses,
// writes the reply, the ledger row and the latency line; code goes beside
// the call; anything else, and a model that is late or down, takes the
// usual path; on any server and on a bot of a chosen model, and with no
// local model reachable, on the bot's own fast model. The model is a fake
// server on this machine.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startFakeLocalChat, type FakeLocalChat } from "../testing/fake-local-chat.ts";
import { VoiceCallSessions } from "../voice/voice-call-session.ts";
import { VoiceLatencyLog } from "../voice/voice-latency.ts";
import { callBrainTurns, createStartCallBrainTurn, stopCallBrainTurn, type Host } from "./startCallBrainTurn.ts";

const CALL = "call-0123456789";
let fake: FakeLocalChat;
let threadCount = 0;

beforeEach(async () => { fake = await startFakeLocalChat({ model: "nimbus-mini" }); });
afterEach(async () => { await fake.close(); });

function setup(over: Record<string, unknown> = {}, botOver: Record<string, unknown> = {}) {
  const threadId = `t-brain-${++threadCount}`;
  const rows: Array<Record<string, any>> = [
    { id: "m0", at: 1, role: "user", kind: "text", text: "Morning Ada" },
    { id: "m1", at: 2, role: "bot", kind: "text", text: "Morning! What can I do?" },
  ];
  let next = 10;
  const bot = { id: "b1", name: "Ada", title: "Chief of staff", description: "Keeps the week in order.", modelSelection: { instanceId: "claude", model: "big", auto: true }, ...botOver };
  const voiceCalls = new VoiceCallSessions();
  voiceCalls.start(threadId, CALL);
  const lines: string[] = [];
  const notices: string[] = [];
  const voiceLatency = new VoiceLatencyLog(undefined, (line) => lines.push(line), (_thread, message) => notices.push(message));
  const errors: unknown[] = [];
  const activity: string[] = [];
  let busy = false;
  const host: Host = {
    IDENTITY: { kind: "solo" },
    approvalModeFor: () => "ask",
    botAtThreadCapacity: () => false,
    cfg: { profile: { name: "Grace Hopper" } },
    store: {
      appendMessage: (_thread: string, message: Record<string, unknown>) => {
        const row = { id: `m${next++}`, at: next, ...message };
        rows.push(row);
        return row;
      },
      activePath: () => rows,
      projectBotForTask: () => bot,
      taskByThread: (_bot: string, thread: string) => (thread === threadId ? { threadId, title: "Chat" } : undefined),
      groupByThread: () => null,
      setTaskAskedAt: vi.fn(),
      restoreAutoArchived: vi.fn(),
      setTaskActivity: (_bot: string, _thread: string, value: string) => {
        if (activity.at(-1) !== value) activity.push(value);
        busy = value === "working";
      },
    },
    voiceCalls,
    voiceLatency,
    autoEnginesFor: vi.fn(() => [{
      instanceId: "compat-nimbus", driverKind: "openai-compat", displayName: "Nimbus",
      models: { default: "nimbus-mini", options: [] }, unranked: [{ id: "nimbus-mini", label: "Nimbus Mini", localNetwork: true }],
    }]),
    registry: { get: (id: string) => (id === "compat-nimbus" ? { driverKind: "openai-compat", localChatEndpoint: () => ({ baseUrl: fake.url }) } : undefined) },
    autoPickForTurn: ({ text }: { text: string }) => ({ pick: { selection: { instanceId: "claude", model: "big" }, taskClass: /script|code/.test(text) ? "coding" : "chat" } }),
    startParallelTask: vi.fn(async () => ({ ok: true, threadId, message: { id: "request" }, parallel: { threadId: "child", title: "Script", state: "running", cardMessageId: "card" } })),
    startTurn: vi.fn(async () => {
      // the usual turn finds the conversation free, and runs
      expect(busy).toBe(false);
      return { id: "fallback" };
    }),
    threadBusy: () => busy,
    activeGroupTurnForBot: () => null,
    parksBehindCoordination: () => false,
    hasQueuedSteeredMessages: () => false,
    isShuttingDown: () => false,
    isInternalTurn: () => false,
    cloudGuestDriven: () => false,
    botmailConfined: () => false,
    noteBotRead: vi.fn(),
    clearUnattended: vi.fn(),
    dashFreeReply: (text: string) => text,
    markTaskContextExternallyUpdated: vi.fn(),
    bookTurnUsage: vi.fn(),
    broadcast: vi.fn(),
    reportBackgroundError: (error: unknown) => errors.push(error),
    ...over,
  };
  const start = createStartCallBrainTurn(() => host);
  let utterance = 0;
  const say = (text: string, extra: Record<string, unknown> = {}) => {
    const utteranceId = `utt-${threadCount}-${++utterance}-000000`;
    voiceLatency.received(threadId, utteranceId, { endpointMs: 450 });
    return start({ provenance: "person", botId: bot.id, threadId, text, voiceCall: { callId: CALL, utteranceId, ...extra }, sendId: `send-${utterance}-00000000`, sender: { name: "Grace Hopper" }, trigger: { kind: "owner" }, speaker: { origin: "person" } });
  };
  const replies = () => rows.filter((row) => row.role === "bot" && row.id !== "m1");
  const streamed = () => (host.broadcast as ReturnType<typeof vi.fn>).mock.calls.map(([frame]) => frame.event.delta).join("");
  return { host, threadId, rows, bot, say, replies, streamed, lines, notices, errors, voiceCalls, activity, busy: () => busy };
}

describe("startCallBrainTurn", () => {
  it("answers a spoken line with the person's local model, through the frames every turn uses", async () => {
    const t = setup();
    const receipt = await t.say("how's the week looking");
    expect(receipt?.message).toMatchObject({ role: "user", text: "how's the week looking", voiceCall: { callId: CALL } });
    // busy while it answers, as for any turn: the call's page waits for its end
    expect(t.busy()).toBe(true);
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    expect(t.busy()).toBe(false);
    expect(t.activity).toEqual(["working", "idle"]);
    const reply = t.replies()[0]!;
    expect(reply).toMatchObject({ kind: "text", text: "Oh, nice. It went well, thanks.", requestMessageId: receipt!.message.id, turnRun: { instanceId: "compat-nimbus", model: "nimbus-mini", effort: "none" } });
    expect(t.streamed()).toBe("Oh, nice. It went well, thanks.");
    expect((t.host.broadcast as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ kind: "runtime", event: { type: "content.delta", streamKind: "assistant_text", threadId: t.threadId } });
    // the request: short instruction, the card, the recent lines, the newest last,
    // and no reasoning first (D-20261207-035)
    const sent = fake.requests[0]!;
    expect(sent).toMatchObject({ model: "nimbus-mini", stream: true, reasoning_effort: "none" });
    expect(sent.messages![0]!.content).toContain("You are Ada, Chief of staff. Keeps the week in order.");
    expect(sent.messages![0]!.content).toContain("live phone call with Grace.");
    expect(sent.messages!.slice(1).map((message) => message.content)).toEqual(["Morning Ada", "Morning! What can I do?", "how's the week looking"]);
    // a turn in the ledger at no cost, the usual model told, the latency line
    expect(t.host.bookTurnUsage).toHaveBeenCalledWith(expect.objectContaining({ instanceId: "compat-nimbus", model: "nimbus-mini", costUsd: 0, input: 120 }), true);
    expect(t.host.markTaskContextExternallyUpdated).toHaveBeenCalledWith(t.bot, t.threadId, false);
    expect(t.lines[0]).toMatch(/^\[voice-latency\] utt=utt-\d+-1-000000 received->dispatch \d+ms dispatch->engine \d+ms \(warm\) engine->first-token \d+ms total \d+ms$/);
    expect(t.notices[0]).toContain("(on Nimbus Mini (local, direct),");
    expect(t.voiceCalls.heldBrain(t.threadId)).toEqual({ instanceId: "compat-nimbus", model: "nimbus-mini", label: "Nimbus Mini" });
    expect(t.host.startTurn).not.toHaveBeenCalled();
    expect(t.errors).toEqual([]);
  });

  it("answers on an organization server too, where it refused before (#6841)", async () => {
    const t = setup({ IDENTITY: { kind: "perspicax" } });
    const receipt = await t.say("how's the week looking");
    expect(receipt).not.toBeNull();
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    expect(t.replies()[0]).toMatchObject({ text: "Oh, nice. It went well, thanks.", turnRun: { instanceId: "compat-nimbus", model: "nimbus-mini" } });
    expect(t.host.startTurn).not.toHaveBeenCalled();
    expect(t.errors).toEqual([]);
  });

  it("answers a bot of a chosen model, as it did on Auto (#6841)", async () => {
    const t = setup({}, { modelSelection: { instanceId: "claude", model: "big" } });
    const receipt = await t.say("how's the week looking");
    expect(receipt).not.toBeNull();
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    expect(t.replies()[0]).toMatchObject({ text: "Oh, nice. It went well, thanks.", turnRun: { instanceId: "compat-nimbus", model: "nimbus-mini" } });
    expect(t.host.startTurn).not.toHaveBeenCalled();
    expect(t.errors).toEqual([]);
  });

  it("returns only the admitted message when no local model is reachable (#6841)", async () => {
    const t = setup({ autoEnginesFor: () => [] }, { modelSelection: { instanceId: "claude", model: "big" } });
    // A previous Auto record can be stale. Admission must select the fast
    // tier for the current payer and own the only append, including sendId.
    t.host.store.taskByThread = () => ({ autoModel: { instanceId: "other", model: "old" } });
    const receipt = await t.say("how's the week looking");
    expect(receipt?.message).toEqual({ id: "fallback" });
    const options = t.host.startTurn.mock.calls[0][2];
    expect(options).toMatchObject({
      threadId: t.threadId, callBrainFallback: true, sendId: "send-1-00000000",
      speaker: { origin: "person" }, voiceCall: { callId: CALL },
    });
    expect(options).not.toHaveProperty("userMessage");
    expect(t.rows).toHaveLength(2);
    expect(fake.requests).toHaveLength(0);
    expect(t.host.bookTurnUsage).not.toHaveBeenCalled();
    expect(t.busy()).toBe(false);
    expect(t.errors).toEqual([]);
  });

  it("releases the local answer when its endpoint disappears before the next line", async () => {
    fake.options.firstPieceMs = 300;
    const t = setup();
    await t.say("how is Monday");
    expect(t.busy()).toBe(true);
    t.host.registry.get = () => undefined;
    const next = await t.say("and Tuesday");
    expect(next?.message.id).toBe("fallback");
    expect(t.busy()).toBe(false);
    expect(callBrainTurns.current(t.threadId)).toBeUndefined();
  });

  // #6841: fast admission must leave a second conversation to the same
  // queue as a written message when the bot has no free thread slot.
  it("defers a fast call to the send route at capacity without consuming the line", async () => {
    const atCapacity = vi.fn(() => true);
    const t = setup({ autoEnginesFor: () => [], botAtThreadCapacity: atCapacity });
    expect(await t.say("hello")).toBeNull();
    expect(atCapacity).toHaveBeenCalledWith(t.bot.id, t.threadId);
    expect(t.host.startTurn).not.toHaveBeenCalled();
    expect(t.rows).toHaveLength(2);
  });

  // Missing endpoints used to leave a gap between local and usual path logs.
  it("traces the fast fallback with identifiers alone", async () => {
    const t = setup({ autoEnginesFor: () => [] });
    const log = vi.spyOn(console, "log");
    try {
      await t.say("private words");
      expect(log).toHaveBeenCalledWith(`[call-brain] ${t.threadId} utt=utt-${threadCount}-1-000000: fast fallback (no direct local model)`);
    } finally {
      log.mockRestore();
    }
  });

  // The organization gate applies even when a direct endpoint can answer.
  it.each([true, false])("leaves disabled Full access to the organization send gate (local=%s)", async (local) => {
    const t = setup({ IDENTITY: { kind: "perspicax" }, ...(!local && { autoEnginesFor: () => [] }),
      approvalModeFor: () => "full", orgFullAccessPolicy: () => false });
    expect(await t.say("hello")).toBeNull();
    expect(t.host.startTurn).not.toHaveBeenCalled();
    expect(t.rows).toHaveLength(2);
  });

  it("propagates an admission refusal without consuming the sendId", async () => {
    const t = setup({ autoEnginesFor: () => [] });
    const start = createStartCallBrainTurn(() => t.host);
    const input = { provenance: "person" as const, botId: t.bot.id, threadId: t.threadId, text: "hello", sendId: "retry-00000000",
      voiceCall: { callId: CALL, utteranceId: "utt-retry-00000000" } };
    const refused = Object.assign(new Error("provider changing"), { status: 409 });
    t.host.startTurn.mockRejectedValueOnce(refused);
    await expect(start(input)).rejects.toBe(refused);
    expect(t.rows).toHaveLength(2);
    expect(t.host.store.setTaskAskedAt).not.toHaveBeenCalled();
    await expect(start(input)).resolves.toMatchObject({ ok: true, message: { id: "fallback" } });
    expect(t.host.startTurn).toHaveBeenCalledTimes(2);
    expect(t.errors).toEqual([]);
  });

  // [M-20261216-004]: the call starts before the local model is up and its
  // server refuses the connection; the call looped on it, line after line
  it("never speaks a refused connection, says the one line once and does not ask the local model again", async () => {
    fake.options.refuseConnection = true;
    const t = setup();
    const receipt = await t.say("how's the week looking");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    // the engine's words are never the bot's: the one short line, in the call's language
    const line = "My local model is not answering, so I am using my usual model.";
    expect(t.streamed()).toBe(line);
    expect(t.replies().map((row) => row.text)).toEqual([line]);
    expect(t.replies()[0]).toMatchObject({ requestMessageId: receipt!.message.id });
    // the usual model takes the line on the fast tier
    expect(t.host.startTurn.mock.calls[0][2]).toMatchObject({ callBrainFallback: true });
    // the second line of the same call does not ask the local model again,
    // and says nothing more about it
    await t.say("and Tuesday");
    expect(fake.requests).toHaveLength(1);
    expect(t.host.startTurn).toHaveBeenCalledTimes(2);
    expect(t.streamed()).toBe(line);
    expect(t.replies().map((row) => row.text)).toEqual([line]);
    expect(t.errors).toEqual([]);
  });

  it("says that one line in the call's language, once, when the local model refused (fr)", async () => {
    fake.options.refuseConnection = true;
    const t = setup();
    await t.say("comment va la semaine", { language: "fr" });
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    expect(t.streamed()).toBe("Mon modèle local ne répond pas, j'utilise mon modèle habituel.");
    await t.say("et mardi", { language: "fr" });
    expect(t.streamed()).toBe("Mon modèle local ne répond pas, j'utilise mon modèle habituel.");
    expect(t.errors).toEqual([]);
  });

  it("keeps the effort the person chose for the bot (D-20261206-113)", async () => {
    const t = setup({}, { modelSelection: { instanceId: "claude", model: "big", auto: true, effort: "medium" } });
    await t.say("how's the week looking");
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    expect(fake.requests[0]).toMatchObject({ reasoning_effort: "medium" });
    expect(t.replies()[0]).toMatchObject({ turnRun: { effort: "medium" } });
  });

  it("hands a line that needs the person's data to the usual model after one short sentence, never saying what it made up (D-20261207-036)", async () => {
    // as measured: the promise, then an invented result in the same answer
    fake.options.reply = () => "[look] Je regarde ton agenda. Tu es libre tout l'après-midi, rien de prévu.";
    fake.options.pieceMs = 5;
    const t = setup();
    const receipt = await t.say("qu'est-ce que j'ai à mon agenda cet après-midi");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    // the usual model takes the same line, with its tools, in the same conversation
    expect(t.host.startTurn).toHaveBeenCalledWith("b1", "qu'est-ce que j'ai à mon agenda cet après-midi", expect.objectContaining({
      threadId: t.threadId, userMessage: receipt!.message, voiceCall: expect.objectContaining({ callId: CALL }),
    }));
    // Lookups keep the normal tool turn even when a fast tier is available.
    expect(t.host.startTurn.mock.calls[0][2].callBrainFallback).toBe(false);
    // what was said and kept: the one sentence, never the mark or the invention
    expect(t.replies().map((row) => row.text)).toEqual(["Je regarde ton agenda."]);
    expect(t.replies()[0]).toMatchObject({ requestMessageId: receipt!.message.id, turnRun: { instanceId: "compat-nimbus" } });
    expect(t.streamed()).toBe("Je regarde ton agenda.");
    expect(t.host.markTaskContextExternallyUpdated).toHaveBeenCalledWith(t.bot, t.threadId, false);
    await vi.waitFor(() => expect(callBrainTurns.current(t.threadId)).toBeUndefined());
    expect(t.errors).toEqual([]);
  });

  // #6679: the person heard "I'm looking", then nothing
  type UsualTurn = (opts: { userMessage: { id: string }; onDispatchError?: (message: string) => void; onTurnSettled?: () => void }) => unknown;
  it.each<[string, UsualTurn]>([
    ["fails", () => { throw new Error("the engine is down"); }],
    // as the real startTurn refuses a turn (server/turns/start-turn-prepare-admit.ts:
    // a usage limit, an engine the organization refuses, the owner's model offline):
    // its notice through onDispatchError, the turn settled, the person's message returned
    ["is refused (a usage limit)", (opts) => {
      opts.onDispatchError?.("Nimbus reached its usage limit.");
      opts.onTurnSettled?.();
      return opts.userMessage;
    }],
    ["starts no turn", () => undefined],
  ])("says one short line on the call when the usual model %s after the hand-off", async (_name, usual) => {
    fake.options.reply = () => "[look] Je regarde ton agenda.";
    const t = setup();
    t.host.startTurn = vi.fn(async (_bot: string, _text: string, opts: Parameters<UsualTurn>[0]) => usual(opts));
    const receipt = await t.say("qu'est-ce que j'ai à mon agenda cet après-midi");
    await vi.waitFor(() => expect(t.replies()).toHaveLength(2));
    expect(t.replies().map((row) => row.text)).toEqual(["Je regarde ton agenda.", "Ça n’a pas fonctionné. Tu peux réessayer."]);
    expect(t.replies()[1]).toMatchObject({ requestMessageId: receipt!.message.id });
    // spoken through the same frames, after the sentence
    expect(t.streamed()).toBe("Je regarde ton agenda. Ça n’a pas fonctionné. Tu peux réessayer.");
    await vi.waitFor(() => expect(callBrainTurns.current(t.threadId)).toBeUndefined());
    expect(t.errors).toEqual([]);
  });

  // #6679: the model promised to look without writing the mark: nothing
  // followed the promise
  it("hands the line over when the model promises to look without the mark", async () => {
    // as a made-up result would follow it: only the promise is said and kept
    fake.options.reply = () => "Let me look at your calendar. You are free all afternoon.";
    const t = setup();
    const receipt = await t.say("what's on my calendar this afternoon");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    // the usual model takes the same line, with its tools, in the same conversation
    expect(t.host.startTurn).toHaveBeenCalledWith("b1", "what's on my calendar this afternoon", expect.objectContaining({
      threadId: t.threadId, userMessage: receipt!.message, voiceCall: expect.objectContaining({ callId: CALL }),
    }));
    expect(t.host.startTurn.mock.calls[0][2].callBrainFallback).toBe(false);
    expect(t.replies().map((row) => row.text)).toEqual(["Let me look at your calendar."]);
    expect(t.streamed()).toBe("Let me look at your calendar.");
    await vi.waitFor(() => expect(callBrainTurns.current(t.threadId)).toBeUndefined());
    expect(t.errors).toEqual([]);
  });

  // #6679: the person talked over the promise before it ended: the line is
  // not handed over, and the person hears the promise, then nothing
  it("hands the line over when the person talks over the promise to look", async () => {
    fake.options.reply = () => "[look] Let me look at your calendar. You are free all afternoon.";
    fake.options.pieceMs = 120;
    const t = setup();
    const receipt = await t.say("what's on my calendar this afternoon");
    await vi.waitFor(() => expect(t.streamed().length).toBeGreaterThan(0));
    // the new words cut the answer over its promise: they wait for the hand-off
    expect(await t.say("no wait, ask about tomorrow instead")).toBeNull();
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    expect(t.host.startTurn).toHaveBeenCalledWith("b1", "what's on my calendar this afternoon", expect.objectContaining({
      threadId: t.threadId, userMessage: receipt!.message,
    }));
    expect(t.host.startTurn.mock.calls[0][2].callBrainFallback).toBe(false);
    // the promise sentence said so far is kept (the cut lands as it streams)
    const kept = String(t.replies()[0]?.text);
    expect(kept.startsWith("Let")).toBe(true);
    expect(kept.length).toBeLessThan("Let me look at your calendar.".length);
    await vi.waitFor(() => expect(callBrainTurns.current(t.threadId)).toBeUndefined());
    expect(t.errors).toEqual([]);
  });

  it("says the short line in the call's language (#6679)", async () => {
    fake.options.reply = () => "[look] Let me check your inbox.";
    const t = setup();
    t.host.startTurn = vi.fn(async (_bot: string, _text: string, opts: Parameters<UsualTurn>[0]) => {
      opts.onDispatchError?.("Nimbus reached its usage limit.");
      return opts.userMessage;
    });
    await t.say("did anyone answer my email about the printer");
    await vi.waitFor(() => expect(t.replies()).toHaveLength(2));
    expect(t.replies()[1]!.text).toBe("That didn’t work. You can try again.");
  });

  // #6679: the turn was admitted, then its engine fails partway: the person
  // heard "I'm looking", then nothing
  it("says the short line when the usual model's admitted turn fails partway (#6679)", async () => {
    fake.options.reply = () => "[look] Let me check your inbox.";
    const t = setup();
    let midway: ((message: string) => void) | undefined;
    t.host.startTurn = vi.fn(async (_bot: string, _text: string, opts: Parameters<UsualTurn>[0]) => {
      midway = opts.onDispatchError;
      return opts.userMessage;
    });
    const receipt = await t.say("did anyone answer my email about the printer");
    await vi.waitFor(() => expect(midway).toBeDefined());
    expect(t.streamed()).toBe("Let me check your inbox.");
    midway?.("the engine dropped the turn");
    await vi.waitFor(() => expect(t.replies()).toHaveLength(2));
    expect(t.replies()[1]).toMatchObject({ kind: "text", text: "That didn’t work. You can try again.", requestMessageId: receipt!.message.id });
    expect(t.streamed()).toBe("Let me check your inbox. That didn’t work. You can try again.");
  });

  // a Stop cancels the person's own request: the partway failure line is not one to answer
  it("stays silent when the person's own Stop cancelled the lookup turn (#6679)", async () => {
    fake.options.reply = () => "[look] Let me check your inbox.";
    const t = setup();
    let midway: ((message: string) => void) | undefined;
    t.host.startTurn = vi.fn(async (_bot: string, _text: string, opts: Parameters<UsualTurn>[0]) => {
      midway = opts.onDispatchError;
      return opts.userMessage;
    });
    const receipt = await t.say("did anyone answer my email about the printer");
    await vi.waitFor(() => expect(midway).toBeDefined());
    // as a Stop does: the request is cancelled, then the turn settles failed
    receipt!.message.requestCancelled = true;
    midway?.("turn stopped while its tools were mounted");
    expect(t.replies().map((row) => row.text)).toEqual(["Let me check your inbox."]);
    expect(t.streamed()).toBe("Let me check your inbox.");
  });

  it("says nothing more when the usual model's turn is admitted (#6679)", async () => {
    fake.options.reply = () => "[look] Let me check your inbox.";
    const t = setup();
    t.host.startTurn = vi.fn(async (_bot: string, _text: string, opts: Parameters<UsualTurn>[0]) => opts.userMessage);
    await t.say("did anyone answer my email about the printer");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    await vi.waitFor(() => expect(callBrainTurns.current(t.threadId)).toBeUndefined());
    expect(t.replies().map((row) => row.text)).toEqual(["Let me check your inbox."]);
    expect(t.streamed()).toBe("Let me check your inbox.");
  });

  // #6679, D-20261207-036: a new sentence after the mark is made up, never said
  it("says only the words before the mark when a new sentence follows it, as it streams", async () => {
    fake.options.reply = () => "Let me check [look] You have two meetings at 3. The first is with Sam.";
    const t = setup();
    await t.say("what's on my calendar this afternoon");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    // the words streamed as they came (the space after "check" with them), nothing of the new sentence
    expect(t.streamed().trimEnd()).toBe("Let me check");
    expect(t.replies().map((row) => row.text)).toEqual(["Let me check"]);
  });

  it("says one sentence through a mark inside it, as it streams (#6679)", async () => {
    fake.options.reply = () => "I'll look [look] at your calendar. You have two meetings at 3.";
    const t = setup();
    await t.say("what's on my calendar this afternoon");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    expect(t.streamed()).toBe("I'll look at your calendar.");
    expect(t.replies().map((row) => row.text)).toEqual(["I'll look at your calendar."]);
  });

  it("gives the line on after a promise that ends without a stop (D-20261207-036)", async () => {
    fake.options.reply = () => "[look] Let me check your inbox";
    const t = setup();
    await t.say("did anyone answer my email about the printer");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    expect(t.replies().map((row) => row.text)).toEqual(["Let me check your inbox"]);
  });

  it("never answers a line while the usual model reads the data for the line before (D-20261207-036)", async () => {
    // as measured: a promise with nothing after it, then an invented result on the next line
    fake.options.reply = (body) => /agenda/.test(String(body.messages?.at(-1)?.content))
      ? "[look] Je regarde ton agenda."
      : "I checked the calendar, you're pretty clear this afternoon.";
    const t = setup();
    // the usual model's turn runs (it reads the calendar with its tools)
    t.host.startTurn = vi.fn(async () => {
      t.host.store.setTaskActivity("b1", t.threadId, "working");
      return { id: "usual" };
    });
    await t.say("qu'est-ce que j'ai à l'agenda cet après-midi");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled());
    // the next line takes the usual path: the running turn hears it
    expect(await t.say("and tomorrow?")).toBeNull();
    expect(fake.requests).toHaveLength(1);
    expect(t.rows.some((row) => /pretty clear/.test(String(row.text)))).toBe(false);
  });

  it("never streams a secret the model repeats, even split across pieces, and stores the reply redacted", async () => {
    const key = `sk-ant-api03-${"a1B2c3D4".repeat(5)}`;
    fake.options.reply = () => `Sure, the key is ${key} as you said.`;
    fake.options.pieceMs = 5;
    const t = setup();
    await t.say("read me back the key I pasted");
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    expect(t.streamed()).not.toContain("sk-ant");
    expect(t.streamed()).toContain("Sure, the key is");
    expect(t.replies()[0]!.text).not.toContain("sk-ant");
  });

  it("leaves a very long line to the usual path", async () => {
    const t = setup();
    expect(await t.say(`here is everything ${"w ".repeat(1_100)}`)).toBeNull();
    expect(t.rows).toHaveLength(2);
  });

  it("sends code beside the call on the usual model, and writes nothing of its own", async () => {
    const t = setup();
    const receipt = await t.say("write me a script that renames the photos");
    expect(t.host.startParallelTask).toHaveBeenCalledWith(expect.objectContaining({ besideCall: true, text: "write me a script that renames the photos" }));
    expect(receipt).toMatchObject({ parallel: { state: "running" } });
    expect(t.rows).toHaveLength(2);
    expect(fake.requests).toHaveLength(0);
  });

  it.each([
    ["a typed line", { voiceCall: undefined }],
    ["the end of the call", { text: "ok thanks, bye" }],
    ["a stop", { text: "stop" }],
  ])("leaves %s to the usual path", async (_name, change) => {
    const t = setup();
    const start = createStartCallBrainTurn(() => t.host);
    const text = (change as { text?: string }).text ?? "how's the week looking";
    const voiceCall = "voiceCall" in change ? undefined : { callId: CALL, utteranceId: "utt-typed-00000" };
    expect(await start({ provenance: "person", botId: "b1", threadId: t.threadId, text, voiceCall })).toBeNull();
    expect(t.rows).toHaveLength(2);
  });

  it("leaves the line to the usual path when the conversation is busy", async () => {
    const t = setup({ threadBusy: () => true });
    expect(await t.say("how's the week looking")).toBeNull();
    expect(t.rows).toHaveLength(2);
  });

  it("leaves the line to the usual path with no local model and nothing to fall back on", async () => {
    // a bot of a chosen model whose conversation keeps no model of its own
    const t = setup({ autoEnginesFor: () => [] }, { modelSelection: { instanceId: "", model: "" } });
    expect(await t.say("how's the week looking")).toBeNull();
    expect(t.rows).toHaveLength(2);
  });

  it("requests the fast tier through the usual turn when the first word is late", async () => {
    fake.options.firstPieceMs = 3_000;
    const t = setup();
    const receipt = await t.say("how's the week looking");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled(), { timeout: 3_000 });
    expect(t.host.startTurn).toHaveBeenCalledWith("b1", "how's the week looking", expect.objectContaining({ threadId: t.threadId, userMessage: receipt!.message, voiceCall: expect.objectContaining({ callId: CALL }) }));
    // A timeout also makes the local endpoint unavailable (D-20261208-044).
    expect(t.host.startTurn.mock.calls[0][2].callBrainFallback).toBe(true);
    expect(t.replies()).toHaveLength(0);
    expect(t.streamed()).toBe("");
    await vi.waitFor(() => expect(callBrainTurns.current(t.threadId)).toBeUndefined());
  });

  it("gives the line to the usual turn at once when the model server is down", async () => {
    await fake.close();
    const t = setup();
    const started = Date.now();
    await t.say("how's the week looking");
    await vi.waitFor(() => expect(t.host.startTurn).toHaveBeenCalled(), { timeout: 1_000 });
    expect(Date.now() - started).toBeLessThan(1_000);
    fake = await startFakeLocalChat();
  });

  it("answers words said while it still thought together with the line before (D-20261207-030)", async () => {
    fake.options.firstPieceMs = 300;
    const t = setup();
    await t.say("what's the weather");
    await new Promise((resolve) => setTimeout(resolve, 50));
    await t.say("in Montreal I mean");
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.replies()).toHaveLength(1);
    // one busy stretch for the two lines
    expect(t.activity).toEqual(["working", "idle"]);
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1]!.messages!.at(-1)).toEqual({ role: "user", content: "what's the weather\nin Montreal I mean" });
    expect(t.rows.map((row) => row.text)).toEqual(["Morning Ada", "Morning! What can I do?", "what's the weather", "in Montreal I mean", "Oh, nice. It went well, thanks."]);
  });

  it("keeps what an answer already said when new words cut it, before those words", async () => {
    fake.options.pieceMs = 200;
    const t = setup();
    await t.say("tell me about the week");
    await vi.waitFor(() => expect(t.streamed().length).toBeGreaterThan(0));
    await t.say("actually, just Monday");
    await vi.waitFor(() => expect(t.replies()).toHaveLength(2), { timeout: 5_000 });
    const texts = t.rows.map((row) => `${row.role}:${row.text}`);
    expect(texts.indexOf("user:actually, just Monday")).toBe(texts.findIndex((text) => text.startsWith("bot:Oh,")) + 1);
    expect(t.replies()[0]!.text.length).toBeLessThan("Oh, nice. It went well, thanks.".length);
  });

  it("lets another send land after its short answer", async () => {
    fake.options.pieceMs = 30;
    const t = setup();
    await t.say("how's the week looking");
    const start = createStartCallBrainTurn(() => t.host);
    expect(await start({ provenance: "person", botId: "b1", threadId: t.threadId, text: "typed meanwhile", voiceCall: { callId: CALL } })).toBeNull();
    expect(t.replies()).toHaveLength(1);
    expect(t.replies()[0]!.text).toBe("Oh, nice. It went well, thanks.");
    expect(t.busy()).toBe(false);
  });

  it("frees the conversation when a Stop cuts its answer, keeping what it said", async () => {
    fake.options.pieceMs = 200;
    const t = setup();
    await t.say("tell me about the week");
    await vi.waitFor(() => expect(t.streamed().length).toBeGreaterThan(0));
    stopCallBrainTurn(t.host, "b1", t.threadId);
    expect(t.busy()).toBe(false);
    expect(t.replies()).toHaveLength(1);
    expect(callBrainTurns.current(t.threadId)).toBeUndefined();
  });

  it("takes a new spoken line while its own answer holds the conversation busy", async () => {
    fake.options.firstPieceMs = 200;
    const t = setup();
    await t.say("what's the weather");
    expect(t.busy()).toBe(true);
    expect(await t.say("in Montreal I mean")).not.toBeNull();
  });
});

// Desktop speech can arrive without a sender label. Resolve the same person as Live.
it("includes the desktop person's typed request and reply in the spoken turn", async () => {
  const t = setup({ callHistorySender: () => "person", credentialVaultPrincipal: () => "local" });
  t.rows[0]!.sender = { id: "person", name: "Ada" };
  t.rows[1]!.requestMessageId = "m0";
  const start = createStartCallBrainTurn(() => t.host);
  await start({ provenance: "person", botId: t.bot.id, threadId: t.threadId, text: "continue", auth: { kind: "loopback" },
    voiceCall: { callId: CALL, utteranceId: "utt-desktop-000000" } });
  await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
  expect(fake.requests[0]!.messages!.slice(1).map(row => row.content))
    .toEqual(["Morning Ada", "Morning! What can I do?", "continue"]);
});

// A personal server is one account: a paired device's own key is never the computer's.
it.each([["solo", ["Morning Ada", "Morning! What can I do?", "continue"]], ["perspicax", ["continue"]]])(
  "reads a paired device's typed line from the computer on a %s server", async (kind, heard) => {
    const t = setup({ IDENTITY: { kind }, callHistorySender: () => "pr_operator", credentialVaultPrincipal: () => "local" });
    t.rows[0]!.sender = { id: "p_phone", name: "Phone" };
    t.rows[1]!.requestMessageId = "m0";
    const start = createStartCallBrainTurn(() => t.host);
    await start({ provenance: "person", botId: t.bot.id, threadId: t.threadId, text: "continue", auth: { kind: "loopback" },
      voiceCall: { callId: CALL, utteranceId: "utt-paired-0000000" } });
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    expect(fake.requests[0]!.messages!.slice(1).map(row => row.content)).toEqual(heard);
  });
