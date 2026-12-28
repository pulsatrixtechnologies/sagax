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

it("reads max_input_tokens as the window when no other window is published", () => {
  expect(publishedContextWindow({ max_input_tokens: 200000, max_tokens: 8192 })).toBe(200000);
  expect(publishedContextWindow({ model_info: { max_input_tokens: 128000, max_tokens: 4096 } })).toBe(128000);
  // A window the row already publishes stays the one we keep, including the slot size.
  expect(publishedContextWindow({ context_length: 32768, max_input_tokens: 200000 })).toBe(32768);
  expect(publishedContextWindow({ top_provider: { max_model_len: 16384 }, max_input_tokens: 200000 })).toBe(16384);
  expect(publishedContextWindow({ meta: { n_ctx: 4096 }, max_input_tokens: 200000 })).toBe(4096);
  // max_tokens is an output budget, never a window.
  expect(publishedContextWindow({ max_tokens: 8192 })).toBeUndefined();
  for (const value of [0, -1, "200000", null, Infinity]) {
    expect(publishedContextWindow({ max_input_tokens: value, model_info: { max_input_tokens: value } })).toBeUndefined();
  }
});
