import { describe, expect, it } from "vitest";

import { atWorkspaceServer, stripOpenAiEndpointSuffix } from "./openai-compat-url.ts";

describe("stripOpenAiEndpointSuffix (#2022)", () => {
  it("keeps a pasted endpoint as its API base", () => {
    expect(stripOpenAiEndpointSuffix("https://provider.example/v1/chat/completions")).toBe("https://provider.example/v1");
    expect(stripOpenAiEndpointSuffix("https://provider.example/v1/chat/completions/")).toBe("https://provider.example/v1");
    expect(stripOpenAiEndpointSuffix("https://provider.example/chat/completions")).toBe("https://provider.example");
    expect(stripOpenAiEndpointSuffix("https://provider.example/v1/completions")).toBe("https://provider.example/v1");
    expect(stripOpenAiEndpointSuffix("https://provider.example/v1/responses")).toBe("https://provider.example/v1");
    expect(stripOpenAiEndpointSuffix("https://provider.example/v1/models")).toBe("https://provider.example/v1");
    expect(stripOpenAiEndpointSuffix("https://provider.example/compatibility/v1/models/")).toBe("https://provider.example/compatibility/v1");
  });

  it("leaves a real base URL alone, including Cohere's /compatibility/v1", () => {
    expect(stripOpenAiEndpointSuffix("https://provider.example/v1")).toBe("https://provider.example/v1");
    expect(stripOpenAiEndpointSuffix("https://provider.example/v1/")).toBe("https://provider.example/v1");
    expect(stripOpenAiEndpointSuffix("https://provider.example/compatibility/v1")).toBe("https://provider.example/compatibility/v1");
    expect(stripOpenAiEndpointSuffix("  https://provider.example/v1///  ")).toBe("https://provider.example/v1");
  });
});

// Port de OpenMausBot #7618: only the workspace's own server may lend the model
// and provider pinned in Settings to a connection.
describe("atWorkspaceServer", () => {
  it("points at the workspace server only for its own address, or none", () => {
    expect(atWorkspaceServer(undefined, "https://workspace.example.test/v1")).toBe(true);
    expect(atWorkspaceServer("  ", "https://workspace.example.test/v1")).toBe(true);
    expect(atWorkspaceServer("https://workspace.example.test/v1/", "https://workspace.example.test/v1")).toBe(true);
    expect(atWorkspaceServer("https://workspace.example.test/v1/chat/completions", "https://workspace.example.test/v1")).toBe(true);
    expect(atWorkspaceServer("https://added.example.test/v1", "https://workspace.example.test/v1"), "another server").toBe(false);
    // Settings names no server: OpenRouter's public base is the workspace one.
    expect(atWorkspaceServer("https://openrouter.ai/api/v1", undefined)).toBe(true);
    expect(atWorkspaceServer("https://added.example.test/v1", undefined)).toBe(false);
    expect(atWorkspaceServer(42, "https://workspace.example.test/v1"), "not a URL at all").toBe(true);
  });
});
