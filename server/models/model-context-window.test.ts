import { describe, expect, it } from "vitest";
import { modelContextWindow } from "./model-context-window.ts";

describe("model context window fallback", () => {
  it("knows the common families and stays silent otherwise", () => {
    expect(modelContextWindow("claude-sonnet-5")).toBe(200_000);
    expect(modelContextWindow("claude-sonnet-5-5")).toBe(1_000_000);
    expect(modelContextWindow("claude-sonnet-5.5")).toBe(1_000_000);
    expect(modelContextWindow("openrouter/anthropic/claude-sonnet-5-5")).toBe(1_000_000);
    expect(modelContextWindow("anthropic.claude-sonnet-5-5")).toBe(1_000_000);
    expect(modelContextWindow("claude-sonnet-5-50")).toBe(200_000);
    expect(modelContextWindow("claude-sonnet-5-5-local")).toBe(200_000);
    expect(modelContextWindow("claude-sonnet-5-5garbage")).toBe(200_000);
    expect(modelContextWindow("omlx::claude-sonnet-5-5")).toBe(200_000);
    expect(modelContextWindow("claude-opus-5")).toBe(200_000);
    expect(modelContextWindow("claude-opus-5-5")).toBe(1_000_000);
    expect(modelContextWindow("claude-opus-5.5")).toBe(1_000_000);
    expect(modelContextWindow("openrouter/anthropic/claude-opus-5-5")).toBe(1_000_000);
    expect(modelContextWindow("anthropic.claude-opus-5-5")).toBe(1_000_000);
    expect(modelContextWindow("claude-opus-5-50")).toBe(200_000);
    expect(modelContextWindow("claude-opus-5-5-local")).toBe(200_000);
    expect(modelContextWindow("claude-opus-5-5garbage")).toBe(200_000);
    expect(modelContextWindow("omlx::claude-opus-5-5")).toBe(200_000);
    for (const family of ["opus", "sonnet"]) {
      for (const id of [`claude-${family}-5-6`, `claude-${family}-5.6`, `openrouter/anthropic/claude-${family}-5-6`, `anthropic.claude-${family}-5-6`, `claude-${family}-5-6[1m]`]) {
        expect(modelContextWindow(id), id).toBe(1_000_000);
      }
      for (const id of [`claude-${family}-5-60`, `claude-${family}-5-6-local`, `omlx::claude-${family}-5-6`]) {
        expect(modelContextWindow(id), id).toBe(200_000);
      }
    }
    for (const id of ["claude-haiku-5-5", "claude-haiku-5.5", "openrouter/anthropic/claude-haiku-5.5", "anthropic.claude-haiku-5-5"]) {
      expect(modelContextWindow(id), id).toBe(1_000_000);
    }
    expect(modelContextWindow("claude-haiku-4-5")).toBe(200_000);
    expect(modelContextWindow("claude-haiku-5-5-local")).toBe(200_000);
    expect(modelContextWindow("claude-fable-5-2")).toBe(1_000_000);
    expect(modelContextWindow("claude-fable-5.2")).toBe(1_000_000);
    expect(modelContextWindow("openrouter/anthropic/claude-fable-5.2")).toBe(1_000_000);
    expect(modelContextWindow("anthropic.claude-fable-5-2")).toBe(1_000_000);
    expect(modelContextWindow("claude-fable-5-20")).toBe(200_000);
    expect(modelContextWindow("claude-fable-5-2-local")).toBe(200_000);
    expect(modelContextWindow("omlx::claude-fable-5-2")).toBe(200_000);
    expect(modelContextWindow("claude-fable-5-1")).toBe(200_000);
    expect(modelContextWindow("claude-opus-5[1m]")).toBe(1_000_000);
    expect(modelContextWindow("gpt-5.6-sol")).toBe(272_000);
    expect(modelContextWindow("gpt-4.1-mini")).toBe(1_000_000);
    expect(modelContextWindow("gemini-2.5-pro")).toBe(1_000_000);
    expect(modelContextWindow("grok-4.7")).toBe(500_000);
    expect(modelContextWindow("grok-4")).toBe(256_000);
    expect(modelContextWindow("MiniMax-M3")).toBeUndefined();
    expect(modelContextWindow(undefined)).toBeUndefined();
  });
});
