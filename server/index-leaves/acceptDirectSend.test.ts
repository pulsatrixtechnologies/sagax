import { expect, it, vi } from "vitest";
import { admit } from "../admission.ts";
import { acceptedSendMatch, sendFingerprint, SendSequencer } from "../messages/send-idempotency.ts";
import { spokenLineFields } from "../voice/live-call-record.ts";
import { createAcceptDirectSend } from "./acceptDirectSend.ts";
import { createRouteSteeredMessage } from "./routeSteeredMessage.ts";
import { createStartOrQueueDirectMessageNow } from "./startOrQueueDirectMessageNow.ts";

const input = {
  botId: "bot", threadId: "thread", sendId: "sample-send-0001",
  text: "Include the totals", trigger: "chat", personPresent: true,
};
const call = { via: "call", callId: "call-1" };
const realtime = { ...call, voiceCall: { callId: call.callId, language: "fr" } };

function fixture(mayJoin = vi.fn((..._asked: unknown[]) => true), queueSteeredMessage = vi.fn((..._queued: unknown[]) => ({ id: "queued" }))) {
  let busy = true;
  let acknowledge!: (result: string) => void;
  const pending = new Promise<string>((resolve) => { acknowledge = resolve; });
  /** The words the rule reads as joining the turn, and what it reads when the engine gets them. */
  const joining: unknown[] = [];
  const atEngine: unknown[][] = [];
  const steer = vi.fn(() => { atEngine.push([...joining]); return pending; });
  const rows: unknown[] = [];
  const appendMessage = (_thread: string, row: object) => {
    const message = { id: "message", at: 1, ...row };
    rows.push(message);
    return message;
  };
  const startTurn = vi.fn((_bot: string, text: string, options: { threadId: string; sendId: string }) =>
    appendMessage(options.threadId, { role: "user", kind: "text", text, ...options }));
  const no = () => false;
  const host = {
    store: {
      bot: () => ({ modelSelection: { model: "demo" } }),
      projectBotForTask: () => ({ id: input.botId, busy }),
      taskByThread: () => ({}), messagesFor: () => rows, appendMessage,
      setTaskAskedAt: vi.fn(), restoreAutoArchived: vi.fn(),
    },
    admit, acceptedSendMatch, sendFingerprint, sendSequencer: new SendSequencer(),
    directSendRefusal: no, cancelledChatFollowup: no, misuseActor: () => ({}),
    misuseRefusal: no, safetyHttpRefusal: no, IDENTITY: { kind: "desktop" },
    randomUUID: () => "steer", autoRoutableThread: no, runningTurnInstance: () => ({ adapter: { capabilities: { queueing: true }, steer } }),
    extractTurnImages: (text: string) => ({ text, images: [], videos: [] }),
    handoffs: { current: vi.fn(), steered: vi.fn() }, engineSteersImages: no,
    computerSelectionTurns: new Map(), stoppingThreads: new Set(), cfg: {},
    promptWithReply: String, promptWithDataContext: String, spokenLineFields,
    clearUnattended: vi.fn(), recordHeldSteer: vi.fn(), answerSignInsInChat: vi.fn(),
    botAtThreadCapacity: no, threadBusy: () => busy, activeGroupTurnForBot: no,
    parksBehindCoordination: no, hasQueuedSteeredMessages: no, isShuttingDown: no, startTurn,
    botmailConfined: { mayJoin, joining: (_thread: string, turns: unknown[]) => { joining.push(...turns); return () => { joining.length = 0; }; } }, queueSteeredMessage,
  };
  const startOrQueueDirectMessage = createStartOrQueueDirectMessageNow(() => host);
  const send = createAcceptDirectSend(() => ({ ...host, startOrQueueDirectMessage }));
  function finishSteer(stillBusy = false) {
    expect(steer).toHaveBeenCalledTimes(1);
    busy = stillBusy;
    acknowledge("steered");
  }
  return { send, steer, finishSteer, startTurn, rows, joining, atEngine, answerSignInsInChat: host.answerSignInsInChat };
}

it.each([realtime, call])("starts a settled call send once with its metadata %#", async (fields) => {
  const { send, finishSteer, startTurn, rows } = fixture();
  const request = { ...input, ...fields };
  const first = send(request);
  const retry = send(request);
  finishSteer();
  const [receipt, concurrent] = await Promise.all([first, retry]);
  expect(concurrent).toEqual(receipt);
  expect(await send(request)).toEqual(receipt);
  expect(startTurn).toHaveBeenCalledTimes(1);
  expect(startTurn).toHaveBeenCalledWith(input.botId, input.text, expect.objectContaining({
    threadId: input.threadId, sendId: input.sendId, ...fields,
  }));
  expect(rows).toEqual([receipt.message]);
});

it("says of the line, joined to the turn or opening its own, whether the person wrote it", async () => {
  const joined = fixture();
  const steered = joined.send({ ...input, typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" } });
  await vi.waitFor(() => expect(joined.steer).toHaveBeenCalled());
  expect(joined.atEngine, "known before the engine has the words").toEqual([[expect.objectContaining({ text: input.text, typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" } })]]);
  expect(joined.joining, "and until it answers").toHaveLength(1);
  joined.finishSteer(true);
  await steered;
  expect(joined.joining).toEqual([]);
  expect(joined.rows).toEqual([expect.objectContaining({ steered: true, typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" } })]);
  const late = fixture();
  const started = late.send({ ...input, ...call, typed: true });
  late.finishSteer();
  await started;
  expect(late.startTurn).toHaveBeenCalledWith(input.botId, input.text, expect.objectContaining({ typed: true }));
});

it("waits for a turn of its own when it answers what a confined turn drew and an ordinary one works", async () => {
  const wrote = { typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" } };
  const mayJoin = vi.fn((..._asked: unknown[]) => false);
  const queue = vi.fn((..._queued: unknown[]) => ({ id: "queued" }));
  const { send, steer, rows } = fixture(mayJoin, queue);
  expect(await send({ ...input, ...wrote })).toMatchObject({ queued: true, queueId: "queued" });
  expect(mayJoin).toHaveBeenCalledWith(input.threadId, expect.objectContaining(wrote), input.text);
  expect(queue).toHaveBeenCalledWith(input.botId, input.threadId, input.text, expect.objectContaining(wrote));
  expect(steer).not.toHaveBeenCalled();
  expect(rows).toEqual([]);
});

it("a line nothing proves the sender of waits for its own turn, never beside the running work, and answers no sign-in", async () => {
  const queue = vi.fn((..._queued: unknown[]) => ({ id: "queued" }));
  const refused = fixture(vi.fn(() => false), queue);
  expect(await refused.send({ ...input, via: "call", unproven: true, personPresent: false })).toMatchObject({ queued: true });
  expect(refused.steer).not.toHaveBeenCalled();
  expect(queue).toHaveBeenCalledWith(input.botId, input.threadId, input.text, expect.objectContaining({ unproven: true, via: "call" }));
  // a turn that already asks before each action takes it, told what it is
  const joined = fixture();
  const steered = joined.send({ ...input, via: "sms", unproven: true, personPresent: false });
  joined.finishSteer(true);
  await steered;
  expect(joined.steer).toHaveBeenCalledWith(input.threadId, expect.stringContaining("nothing proves that they sent it"), expect.anything());
  expect(joined.rows).toEqual([expect.objectContaining({ steered: true, unproven: true, via: "sms", text: input.text })]);
  expect(joined.answerSignInsInChat).not.toHaveBeenCalled();
});

it("keeps a late typed steer in the composer", async () => {
  const { send, finishSteer, startTurn, rows } = fixture();
  const result = send(input);
  finishSteer();
  await expect(result).rejects.toMatchObject({ status: 409 });
  expect(startTurn).not.toHaveBeenCalled();
  expect(rows).toEqual([]);
});

it("records a call steer once while the turn is still busy", async () => {
  const { send, finishSteer, startTurn, rows } = fixture();
  const result = send({ ...input, ...realtime });
  finishSteer(true);
  await expect(result).resolves.toMatchObject({ steered: true });
  expect(startTurn).not.toHaveBeenCalled();
  expect(rows).toEqual([expect.objectContaining({ ...realtime, steered: true, text: input.text })]);
});

it("a line the bot sets aside for later keeps in the queue what its row says of who wrote it", async () => {
  const wrote = { typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" } };
  const queueSteeredMessage = vi.fn((..._queued: unknown[]) => ({ id: "queued" }));
  const route = createRouteSteeredMessage(() => ({
    queueSteeredMessage, cfg: {}, handoffs: { routedAway: vi.fn() },
    routableSteers: { get: () => ({ botId: "bot", threadId: "thread", messageId: "message", text: "Go on", context: {} }) },
    store: { messagesFor: () => [{ id: "message", role: "user", ...wrote }], taskByThread: () => ({}), patchMessage: vi.fn() },
  }));
  expect(await route({ botId: "bot", threadId: "thread", handle: "steer", mode: "after", resources: [] })).toMatchObject({ status: 200, body: { routed: "after" } });
  expect(queueSteeredMessage).toHaveBeenCalledWith("bot", "thread", "Go on", expect.objectContaining({ existingMessageId: "message", ...wrote }));
});

it("an application's prompt never joins the turn under way: it waits for one of its own, with its name (#9826)", async () => {
  const queueSteeredMessage = vi.fn((..._queued: unknown[]) => ({ id: "queued" }));
  const { send, steer } = fixture(vi.fn(() => true), queueSteeredMessage);
  const marks = { unproven: true, unprovenBy: "a", application: "Osprey Desk" } as const;
  expect(await send({ ...input, personPresent: false, aiClient: true, ...marks })).toMatchObject({ queued: true, queueId: "queued" });
  expect(steer).not.toHaveBeenCalled();
  expect(queueSteeredMessage).toHaveBeenCalledWith("bot", "thread", input.text, expect.objectContaining({ aiClient: true, ...marks }));
});

it.each(["/setup x", "/swarm y", "/review", "/compact"])("queues %s instead of steering its literal text", async (text) => {
  const { send, steer } = fixture();
  const receipt = send({ ...input, text });
  expect(steer).not.toHaveBeenCalled();
  await expect(receipt).resolves.toMatchObject({ queued: true });
});
