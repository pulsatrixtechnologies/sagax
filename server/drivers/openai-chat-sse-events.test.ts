// Upstream #9412. A provider may send one JSON value over several `data:`
// lines of one event, or end its lines with a lone CR. Both chat APIs read
// the stream one line at a time, so that event was lost (chat completions:
// the passage is missing from the reply) or ended the turn (Responses: "a
// malformed response event"). A fake endpoint (stubbed fetch): no real call.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ProviderInstance, RuntimeEvent } from "../contracts.ts";
import { setRefusedModelsStore } from "../models/refused-models.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  setRefusedModelsStore(null);
});

const stream = (body: string) => new Response(body, { headers: { "content-type": "text/event-stream" } });

async function engine(url: string, catalog: "openai" | undefined, model: string, answer: (url: string) => Response) {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const asked = String(input);
    if (asked.endsWith("/models")) return new Response(JSON.stringify({ data: [{ id: model, created: 1 }] }));
    urls.push(asked);
    return answer(asked);
  }));
  const instance = await OpenAICompatDriver.create({
    instanceId: "nimbus", displayName: "Nimbus", enabled: true,
    config: OpenAICompatDriver.decodeConfig({ url, apiKeyEnv: "SAGAX_FIXTURE_KEY", ...(catalog ? { catalog } : {}) }),
    environment: { SAGAX_FIXTURE_KEY: "synthetic-not-a-secret" },
  });
  await vi.waitFor(() => expect(instance.models.options.map((option) => option.id)).toContain(model));
  return { instance, urls };
}

async function turn(instance: ProviderInstance, model: string) {
  const events: RuntimeEvent[] = [];
  const off = instance.adapter.onEvent((event) => { events.push(event); });
  await instance.adapter.sendTurn({ threadId: "thread", text: "hi", model } as never);
  await vi.waitFor(() => expect(events.some((event) => event.type === "turn.completed")).toBe(true), { timeout: 10_000 });
  off();
  await instance.dispose();
  return {
    done: events.at(-1),
    text: events.filter((event) => event.type === "content.delta").map((event) => (event as { delta: string }).delta).join(""),
    errors: events.filter((event) => event.type === "runtime.error"),
  };
}

/** One event whose JSON value is split over three `data:` lines, as the SSE format allows. */
const split = (value: unknown) => JSON.stringify(value, null, 1).split("\n").map((line) => `data: ${line}`).join("\n");

describe("a chat completions stream", () => {
  const first = { choices: [{ index: 0, delta: { content: "Hello " } }] };
  const second = { choices: [{ index: 0, delta: { content: "world." } }] };
  const last = { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] };

  it("keeps the passage of an event whose JSON spans several data lines", async () => {
    const { instance } = await engine("https://models.example.test/v1", undefined, "nimbus-large",
      () => stream(`data: ${JSON.stringify(first)}\n\n${split(second)}\n\n${split(last)}\n\ndata: [DONE]\n\n`));
    const reply = await turn(instance, "nimbus-large");
    expect(reply.errors).toEqual([]);
    expect(reply.text).toBe("Hello world.");
    expect(reply.done).toMatchObject({ type: "turn.completed", ok: true });
  });

  it("reads a stream whose lines end with a lone CR", async () => {
    const { instance } = await engine("https://models.example.test/v1", undefined, "nimbus-large",
      () => stream(`data: ${JSON.stringify(first)}\r\rdata: ${JSON.stringify(second)}\r\rdata: ${JSON.stringify(last)}\r\rdata: [DONE]\r\r`));
    const reply = await turn(instance, "nimbus-large");
    expect(reply.text).toBe("Hello world.");
    expect(reply.done).toMatchObject({ type: "turn.completed", ok: true });
  });

  it("still reads a stream that ends each data line with one newline and never a blank line", async () => {
    const { instance } = await engine("https://models.example.test/v1", undefined, "nimbus-large",
      () => stream(`data: ${JSON.stringify(first)}\ndata: ${JSON.stringify(second)}\ndata: ${JSON.stringify(last)}\ndata: [DONE]\n`));
    const reply = await turn(instance, "nimbus-large");
    expect(reply.text).toBe("Hello world.");
    expect(reply.done).toMatchObject({ type: "turn.completed", ok: true });
  });
});

describe("a Responses stream", () => {
  const delta = { type: "response.output_text.delta", delta: "Hello world." };
  const item = { type: "response.output_item.done", item: { type: "message", content: [{ type: "output_text", text: "Hello world." }] } };
  const completed = { type: "response.completed", response: { status: "completed", model: "fixture", usage: { input_tokens: 4, output_tokens: 2 } } };

  it("reads an event whose JSON spans several data lines instead of ending the turn", async () => {
    const { instance, urls } = await engine("https://api.openai.com/v1", "openai", "gpt-6.1-terra",
      () => stream([delta, item, completed].map((event) => `event: ${event.type}\n${split(event)}\n\n`).join("")));
    const reply = await turn(instance, "gpt-6.1-terra");
    expect(urls).toEqual(["https://api.openai.com/v1/responses"]);
    expect(reply.errors).toEqual([]);
    expect(reply.text).toBe("Hello world.");
    expect(reply.done).toMatchObject({ type: "turn.completed", ok: true });
  });
});
