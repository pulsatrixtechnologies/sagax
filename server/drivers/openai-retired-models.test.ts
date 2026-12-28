// A model OpenAI has shut down must not be what a new bot starts on, and a turn
// that hits it must name the replacement OpenAI gives. A fake endpoint: no call
// leaves the machine.
import { afterEach, expect, it, vi } from "vitest";

import { RefusedModelsStore, setRefusedModelsStore } from "../models/refused-models.ts";
import { recordEvents } from "../testing/events.ts";
import { isOpenAIChatModel, OpenAICompatDriver } from "./openai-compat.ts";
import { openAIReplacement } from "./openai-retired-models.ts";

const OPENAI = "https://api.openai.com/v1";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setRefusedModelsStore(null);
});

const sse = (events: unknown[]) => new Response(
  events.map((event) => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
  { headers: { "content-type": "text/event-stream" } },
);

const answered = () => sse([
  { type: "response.output_text.delta", delta: "hello" },
  { type: "response.output_item.done", item: { type: "message", content: [{ type: "output_text", text: "hello" }] } },
  { type: "response.completed", response: { status: "completed", model: "fixture", usage: { input_tokens: 4, output_tokens: 1 } } },
]);

it("names a replacement only after the shutdown day, and only at OpenAI's address", () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T12:00:00Z") });
  expect(openAIReplacement(OPENAI, "gpt-5")).toBeNull();
  vi.setSystemTime(new Date("2026-12-11T00:00:00Z"));
  expect(openAIReplacement(OPENAI, "gpt-5")).toBe("gpt-6.2-sol");
  expect(openAIReplacement(OPENAI, "gpt-5-mini")).toBe("gpt-6.1-terra");
  expect(openAIReplacement("https://llm.example.test/v1", "gpt-5")).toBeNull();
  expect(openAIReplacement("http://api.openai.com/v1", "gpt-5")).toBeNull();
  expect(openAIReplacement(OPENAI, "gpt-4o")).toBeNull();
});

it("starts a connection saved on a shut-down model on the replacement, only at OpenAI's address", async () => {
  const own = await OpenAICompatDriver.create({
    instanceId: "openai", displayName: "OpenAI", enabled: true,
    config: OpenAICompatDriver.decodeConfig({ url: OPENAI, apiKeyEnv: "SAGAX_OPENAI_API_KEY", catalog: "openai", model: "gpt-5" }),
    environment: {},
  });
  expect(own.models.default).toBe("gpt-6.2-sol");
  await own.dispose();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 403 })));
  const gate = await OpenAICompatDriver.create({
    instanceId: "gateway", displayName: "Gateway", enabled: true,
    config: OpenAICompatDriver.decodeConfig({ url: "https://llm.example.test/v1", apiKeyEnv: "TEST_KEY", model: "gpt-5" }),
    environment: { TEST_KEY: "fixture-key" },
  });
  try {
    expect(gate.models.default).toBe("gpt-5");
  } finally {
    await gate.dispose();
  }
});

it("seeds no OpenAI model the vendor has shut down", async () => {
  const instance = await OpenAICompatDriver.create({
    instanceId: "openai", displayName: "OpenAI", enabled: true,
    config: OpenAICompatDriver.decodeConfig({ url: OPENAI, apiKeyEnv: "SAGAX_OPENAI_API_KEY", catalog: "openai" }),
    environment: {},
  });
  try {
    expect(instance.models.default).toBe("gpt-6.2-sol");
    expect(instance.models.options.map((option) => option.id)).toEqual(["gpt-6.2-sol", "gpt-6.1-terra"]);
  } finally {
    await instance.dispose();
  }
});

it("names the replacement when a shut-down model answers model_not_found", async () => {
  setRefusedModelsStore(new RefusedModelsStore({ file: null }));
  const listed = ["gpt-6.2-sol", "gpt-6.1-terra"];
  let posts = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.endsWith("/models")) {
      return Response.json({ data: listed.map((id, index) => ({ id, created: listed.length - index })) });
    }
    posts += 1;
    if (posts === 1) {
      return Response.json({
        error: {
          message: "The model `gpt-5` does not exist or you do not have access to it.",
          type: "invalid_request_error",
          code: "model_not_found",
        },
      }, { status: 404 });
    }
    return answered();
  }));
  const instance = await OpenAICompatDriver.create({
    instanceId: "openai", displayName: "OpenAI", enabled: true,
    config: OpenAICompatDriver.decodeConfig({ url: OPENAI, apiKeyEnv: "SAGAX_OPENAI_API_KEY", catalog: "openai" }),
    environment: { SAGAX_OPENAI_API_KEY: "sk-fixture" },
  });
  await vi.waitFor(() => expect(instance.models.options.map((option) => option.id)).toEqual(listed.filter(isOpenAIChatModel)));
  const recorder = recordEvents(instance.adapter);
  try {
    await instance.adapter.sendTurn({ threadId: "thread", text: "hi", model: "gpt-5" });
    await recorder.until((event) => event.type === "turn.completed");
    const said = recorder.events.flatMap((event) =>
      event.type === "runtime.notice" || event.type === "runtime.error" ? [event.message] : []).join("\n");
    expect(said).toMatch(/shut down the model gpt-5/);
    expect(said).toMatch(/names gpt-6\.2-sol as its replacement/);
    expect(recorder.events).toContainEqual(expect.objectContaining({ type: "session.model-fallback", requested: "gpt-5", actual: "gpt-6.2-sol" }));
  } finally {
    recorder.stop();
    await instance.dispose();
  }
});
