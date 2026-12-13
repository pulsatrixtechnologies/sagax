// A server that says, per model on its own /v1/models list, which reasoning
// efforts that model takes: Sagax offers those levels, names the person's
// level on the wire, and runs a helper call at the lowest one. A server that
// says nothing is sent nothing, as before.
import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import type { ProviderInstance } from "../contracts.ts";
import { recordEvents } from "../testing/events.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

interface ChatRequest { stream?: boolean; model?: string; reasoning_effort?: unknown; messages: unknown[] }

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

function answer(body: ChatRequest, response: ServerResponse) {
  if (!body.stream) {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ choices: [{ index: 0, message: { content: "ok" }, finish_reason: "stop" }] }));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "ok" }, finish_reason: null }] })}\n\n`);
  response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
  response.end("data: [DONE]\n\n");
}

async function fixture(rows: unknown[]) {
  const requests: ChatRequest[] = [];
  const server = createServer(async (request, response) => {
    if (request.url === "/v1/models") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: rows }));
      return;
    }
    // This effort fixture only serves the compatible catalog. The native
    // context-window probe has no chat body and must fall back to that list.
    if (request.method === "GET" && request.url === "/api/v1/models") {
      response.writeHead(404).end();
      return;
    }
    let data = "";
    for await (const part of request) data += part.toString();
    const body = JSON.parse(data) as ChatRequest;
    requests.push(body);
    answer(body, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture did not bind TCP");
  const instance: ProviderInstance = await OpenAICompatDriver.create({
    instanceId: randomUUID(), displayName: "Demo server", enabled: true,
    config: { url: `http://127.0.0.1:${address.port}/v1`, apiKeyEnv: "FIXTURE_CHAT_KEY" },
    environment: { FIXTURE_CHAT_KEY: "fixture-key" },
  });
  await instance.refreshModels!();
  cleanups.push(async () => {
    await instance.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const turn = async (model: string, effort?: "none" | "low" | "high" | "max") => {
    const recorder = recordEvents(instance.adapter);
    await instance.adapter.sendTurn({ threadId: randomUUID(), text: "Say ok.", model, integrations: {}, approvalMode: "full", ...(effort ? { effort } : {}) });
    await recorder.until((event) => event.type === "turn.completed");
    recorder.stop();
    return requests.at(-1)!;
  };
  return { instance, requests, turn, option: (id: string) => instance.models.options.find((row) => row.id === id)! };
}

const THINKER = { id: "demo-thinker", reasoning: { thinks: true, efforts: ["none", "low", "high", "bogus"], default: "high" } };
const QUIET = { id: "demo-quiet", reasoning: { efforts: ["none", "low", "high"], default: "none" } };
const PLAIN = { id: "demo-plain" };

describe("a server that announces each model's reasoning efforts", () => {
  it("offers that model's levels and its default, and none for a model that announces none", async () => {
    const f = await fixture([THINKER, PLAIN]);
    expect(f.option("demo-thinker")).toMatchObject({ effortLevels: ["none", "low", "high"], defaultEffort: "high" });
    expect(f.option("demo-plain").effortLevels).toEqual([]);
    expect(f.instance.adapter.capabilities.effortLevels).toEqual(["none", "low", "high"]);
  });

  it("names the person's level on a turn, and nothing when no level was chosen", async () => {
    const f = await fixture([THINKER, PLAIN]);
    expect((await f.turn("demo-thinker", "none")).reasoning_effort).toBe("none");
    expect((await f.turn("demo-thinker", "high")).reasoning_effort).toBe("high");
    expect("reasoning_effort" in await f.turn("demo-thinker")).toBe(false);
  });

  it("never names a level the model did not announce, nor any level to a model that announced none", async () => {
    const f = await fixture([THINKER, PLAIN]);
    expect("reasoning_effort" in await f.turn("demo-thinker", "max")).toBe(false);
    expect("reasoning_effort" in await f.turn("demo-plain", "low")).toBe(false);
  });

  it("runs a helper call at the lowest reasoning level, and keeps a default that is lower still", async () => {
    const f = await fixture([THINKER, QUIET, PLAIN]);
    await f.instance.generateText!("Name this conversation.", { model: "demo-thinker" });
    expect(f.requests.at(-1)!.reasoning_effort).toBe("low");
    await f.instance.generateText!("Name this conversation.", { model: "demo-quiet" });
    expect(f.requests.at(-1)!.reasoning_effort).toBe("none");
    await f.instance.generateText!("Name this conversation.", { model: "demo-plain" });
    expect("reasoning_effort" in f.requests.at(-1)!).toBe(false);
  });
});

describe("a server that announces no reasoning efforts", () => {
  it("offers no Effort and is sent no effort, on a turn or a helper call", async () => {
    const f = await fixture([PLAIN, { id: "demo-other", reasoning: "yes" }]);
    expect(f.instance.adapter.capabilities.effortLevels).toBeUndefined();
    expect("effortLevels" in f.option("demo-plain")).toBe(false);
    expect("reasoning_effort" in await f.turn("demo-plain", "high")).toBe(false);
    await f.instance.generateText!("Name this conversation.", { model: "demo-other" });
    expect("reasoning_effort" in f.requests.at(-1)!).toBe(false);
  });
});
