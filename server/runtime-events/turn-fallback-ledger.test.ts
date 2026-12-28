// #10557: a model refused at the start of a turn gives way to another one in the
// SAME turn (session.model-fallback). The usage row and the context size name the
// model that answered, never the refused pick. The real OpenAI driver runs against a
// stubbed fetch, and its events go through the real runtime handlers.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ProviderInstance, RuntimeEvent } from "../contracts.ts";
import { RefusedModelsStore, setRefusedModelsStore } from "../models/refused-models.ts";
import { OpenAICompatDriver } from "../drivers/openai-compat.ts";
import { handleRuntimeLifecycle } from "./runtime-lifecycle.ts";
import { handleTurnCompleted } from "./turn-completed.ts";

afterEach(() => { vi.unstubAllGlobals(); setRefusedModelsStore(null); });

const START = "gpt-6.1-terra";
const MODELS = [START, "gpt-5", "gpt-4.1"];
const WINDOWS: Record<string, number> = { [START]: 64_000, "gpt-5": 300_000, "gpt-4.1": 900_000 };

type Answer = "refuse" | "reply" | "fail" | "hang";
const respond = (answer: Answer, signal?: AbortSignal | null): Response | Promise<Response> => {
  if (answer === "hang") return new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  });
  if (answer === "reply") {
    const events = [
      { type: "response.output_text.delta", delta: "Answered." },
      { type: "response.output_item.done", item: { type: "message", content: [{ type: "output_text", text: "Answered." }] } },
      { type: "response.completed", response: { status: "completed", model: "fixture", usage: { input_tokens: 40, output_tokens: 8 } } },
    ];
    return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
      { headers: { "content-type": "text/event-stream" } });
  }
  const message = answer === "refuse" ? "This is not a chat model and thus not supported in the v1/chat/completions endpoint." : "Fixture failure.";
  return new Response(JSON.stringify({ error: { message, type: "invalid_request_error", param: null, code: null } }),
    { status: 400, headers: { "content-type": "application/json" } });
};

/** Runs one turn on the real driver; `answers` says what each model does. */
async function run(answers: Record<string, Answer>, model = START) {
  setRefusedModelsStore(new RefusedModelsStore({ file: null }));
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
    if (String(input).endsWith("/models")) {
      return new Response(JSON.stringify({ data: MODELS.map((id, index) => ({ id, created: MODELS.length - index })) }));
    }
    const asking = JSON.parse(String(init?.body)).model as string;
    asked.push(asking);
    return respond(answers[asking] ?? "refuse", init?.signal);
  }));
  const instance: ProviderInstance = await OpenAICompatDriver.create({
    instanceId: "openai", displayName: "OpenAI", enabled: true,
    config: OpenAICompatDriver.decodeConfig({ url: "https://api.openai.com/v1", apiKeyEnv: "SAGAX_OPENAI_API_KEY", catalog: "openai" }),
    environment: { SAGAX_OPENAI_API_KEY: "sk-fixture" },
  });
  await vi.waitFor(() => expect(instance.models.options.map((option) => option.id)).toEqual(MODELS));
  const events: RuntimeEvent[] = [];
  // The harness bus stamps the engine on every driver event (server/harness/bus.ts).
  const off = instance.adapter.onEvent((event) => { events.push({ ...event, providerInstanceId: instance.instanceId }); });
  await instance.adapter.sendTurn({ threadId: "thread", text: "hi", model } as never);
  const hanging = Object.entries(answers).find(([, answer]) => answer === "hang")?.[0];
  if (hanging) {
    await vi.waitFor(() => expect(asked).toContain(hanging));
    await instance.adapter.interruptTurn("thread");
  }
  await vi.waitFor(() => expect(events.some((event) => event.type === "turn.completed")).toBe(true), { timeout: 10_000 });
  off();
  await instance.dispose();
  return { asked, events };
}

const noop: any = new Proxy(function () {}, {
  get: (_target, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
  apply: () => undefined,
});

/** Settles the driver's events as the server does: a success has already cleared the dispatch. */
function settle(events: RuntimeEvent[], { thread = "gpt-5", start = START, room = false, fallbacks = new Map<string, any>() } = {}) {
  const usage: any[] = [];
  const ledger: any[] = [];
  const roomContexts: any[] = [];
  const started = { instanceId: "openai", model: start };
  const bot = { id: "bot-1", name: "Ada", modelSelection: { instanceId: "openai", model: thread } };
  let dispatch: any = room ? undefined : { selection: started };
  const known: Record<string, unknown> = {
    cfg: {},
    store: {
      messagesFor: () => [], activePath: () => [], markTerminalAssistantMessage: () => undefined, patchMessage: () => undefined,
      suggestTaskLink: () => undefined, patchTask: () => undefined, appendMessage: () => undefined, patchGroup: () => undefined,
      setActivity: () => undefined, group: () => undefined, bot: () => bot, botByThread: () => (room ? undefined : bot),
      taskByThread: () => (room ? undefined : { modelSelection: bot.modelSelection }),
      addTaskUsage: (_bot: string, _thread: string, row: unknown) => { usage.push(row); },
    },
    registry: { get: (id: string) => ({ instanceId: id, driverKind: `${id}-driver`, models: { options: MODELS.map((model) => ({ id: model, contextWindow: WINDOWS[model] })) } }) },
    turnContextWindow: () => undefined,
    modelFallbackByThread: fallbacks,
    directTurnBots: new Map(room ? [] : [["thread", { ...bot, modelSelection: started }]]),
    turnRunByThread: new Map(room ? [] : [["thread", started]]),
    limitFailover: new Proxy({}, { get: (_target, prop) => (prop === "dispatchOf" ? () => dispatch : () => undefined) }),
    roomMemberContexts: { record: (...args: unknown[]) => { roomContexts.push(args[3]); } },
    bookTurnUsage: (row: unknown) => { ledger.push(row); },
  };
  const host = new Proxy({}, { get: (_target, prop) => (typeof prop === "string" && prop in known ? known[prop] : noop) });
  const completed = events.find((event) => event.type === "turn.completed") as any;
  const ctx = {
    bot: room ? undefined : bot, group: room ? { id: "room" } : undefined, pushMessage: () => {}, pushStoppedTurn: () => {}, completedTurnId: completed.turnId,
    speaker: room ? { botId: bot.id, name: bot.name, selection: started } : undefined,
  };
  for (const event of events) if (event.type === "session.model-fallback") handleRuntimeLifecycle(event, ctx, host);
  if (completed.ok) dispatch = undefined;
  try { handleTurnCompleted(completed, ctx, host); } catch { /* later steps of the handler are not under test */ }
  expect(ledger).toHaveLength(1);
  return { row: ledger[0], window: usage[0]?.context.window, roomContext: roomContexts[0], ok: completed.ok, stopReason: completed.stopReason };
}

describe("the ledger and the context of a turn whose model gave way (#10557)", () => {
  it("names the selection the turn started on when nothing gave way", async () => {
    const { asked, events } = await run({ [START]: "reply" });
    expect(asked).toEqual([START]);
    expect(settle(events)).toMatchObject({ ok: true, window: 64_000, row: { instanceId: "openai", driverKind: "openai-driver", model: START, input: 40, output: 8 } });
  });

  it("names the model that answered after one refusal", async () => {
    const { asked, events } = await run({ [START]: "refuse", "gpt-5": "reply" });
    expect(asked).toEqual([START, "gpt-5"]);
    for (const thread of ["gpt-5", START]) {
      expect(settle(events, { thread }), thread).toMatchObject({ ok: true, window: 300_000, row: { instanceId: "openai", model: "gpt-5", input: 40, output: 8 } });
    }
  });

  it("names the last model after two refusals in a row", async () => {
    const { asked, events } = await run({ [START]: "refuse", "gpt-5": "refuse", "gpt-4.1": "reply" });
    expect(asked).toEqual(MODELS);
    expect(settle(events)).toMatchObject({ ok: true, window: 900_000, row: { instanceId: "openai", model: "gpt-4.1" } });
  });

  it("names the answering model of a room member's turn too", async () => {
    const { events } = await run({ [START]: "refuse", "gpt-5": "reply" });
    expect(settle(events, { room: true })).toMatchObject({ roomContext: "gpt-5", row: { instanceId: "openai", model: "gpt-5" } });
    const plain = await run({ [START]: "reply" });
    expect(settle(plain.events, { room: true })).toMatchObject({ roomContext: START, row: { instanceId: "openai", model: START } });
  });

  it("never takes an earlier turn's fallback, nor another engine's", async () => {
    const fallbacks = new Map<string, any>();
    settle((await run({ [START]: "refuse", "gpt-5": "reply" })).events, { fallbacks });
    expect(fallbacks.get("thread")).toMatchObject({ requested: START, actual: "gpt-5" });
    const { events } = await run({ [START]: "reply" });
    expect(settle(events, { thread: "gpt-4.1", fallbacks })).toMatchObject({ window: 64_000, row: { model: START } });
    const turnId = events.find((event) => event.type === "turn.completed")!.turnId;
    fallbacks.set("thread", { requested: START, actual: "gpt-5", turnId, instanceId: "other" });
    expect(settle(events, { thread: "gpt-4.1", fallbacks })).toMatchObject({ window: 64_000, row: { instanceId: "openai", model: START } });
  });

  // Nothing confirmed the replacement: the row stays under the conversation's model.
  it.each([["fails", "fail"], ["is cancelled", "hang"]] as const)("keeps the conversation's model when the replacement %s", async (_name, answer) => {
    const { asked, events } = await run({ [START]: "refuse", "gpt-5": answer });
    expect(asked).toEqual([START, "gpt-5"]);
    for (const thread of ["gpt-5", START, "gpt-4.1"]) {
      expect(settle(events, { thread }), thread).toMatchObject({
        ok: false, stopReason: answer === "hang" ? "interrupted" : "error", window: WINDOWS[thread], row: { instanceId: "openai", model: thread },
      });
    }
    expect(settle(events, { thread: "gpt-4.1", room: true }).row).toMatchObject({ model: "gpt-4.1" });
  });
  it.each([["fails", "fail"], ["is cancelled", "hang"]] as const)("names the selection a turn started on when it %s with no replacement", async (_name, answer) => {
    const { asked, events } = await run({ [START]: answer });
    expect(asked).toEqual([START]);
    for (const thread of [START, "gpt-5"]) expect(settle(events, { thread }), thread).toMatchObject({ ok: false, window: 64_000, row: { model: START } });
  });

  it("keeps the conversation's model when every model refuses", async () => {
    const { asked, events } = await run({});
    expect(asked).toEqual(MODELS);
    expect(settle(events)).toMatchObject({ ok: false, window: 300_000, row: { model: "gpt-5" } });
  });
});
