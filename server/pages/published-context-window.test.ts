import { describe, expect, it } from "vitest";
import { contextWindowFor } from "../context/context-budget.ts";
import { publishedContextWindow } from "./published-context-window.ts";

describe("publishedContextWindow", () => {
  it("reads the window the endpoint published, ahead of the hardcoded table", () => {
    expect(publishedContextWindow({ id: "gpt-4.1", context_window: 32000 })).toBe(32000);
    expect(publishedContextWindow({ id: "local", context_length: 8192 })).toBe(8192);
    expect(publishedContextWindow({ id: "m", max_context_length: 4096 })).toBe(4096);
    expect(publishedContextWindow({ id: "m", top_provider: { max_model_len: 16384 } })).toBe(16384);
    expect(publishedContextWindow({ id: "m", context_window: 0 })).toBeUndefined();
    expect(publishedContextWindow({ id: "m" })).toBeUndefined();
    // llama.cpp's server: the window each slot runs at, never the model's training length
    expect(publishedContextWindow({ id: "m", owned_by: "llamacpp", meta: { n_ctx: 32768, n_ctx_train: 262144 } })).toBe(32768);
    expect(publishedContextWindow({ id: "m", owned_by: "llamacpp", meta: { n_ctx_train: 262144 } })).toBeUndefined();
    expect(contextWindowFor("gpt-4.1", { default: "gpt-4.1", options: [{ id: "gpt-4.1", label: "gpt-4.1", contextWindow: 32000 }] })).toBe(32000);
  });
});

it("reads nested model limits while preferring the active window", () => {
  expect(publishedContextWindow({ metadata: { context_length: 8192 } })).toBe(8192);
  expect(publishedContextWindow({ meta: { context_window: 4096 } })).toBe(4096);
  expect(publishedContextWindow({ config: { context_length: 2048 } })).toBe(2048);
  expect(publishedContextWindow({ context_length: 1024, metadata: { context_length: 8192 } })).toBe(1024);
});
