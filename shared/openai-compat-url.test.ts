import { describe, expect, it } from "vitest";

import { atWorkspaceServer, stripOpenAiEndpointSuffix, workspaceDefaultEntries } from "./openai-compat-url.ts";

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

// Only the workspace's own server may lend the model and provider pinned in
// Settings to a connection.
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

  // The same server written another way is still the workspace's own: a
  // connection pasted with the default port spelled out, or the host in
  // another case, must not lose the models pinned in Settings.
  it("reads an equivalent spelling of the workspace address as that address", () => {
    const workspace = "https://workspace.example.test/v1";
    expect(atWorkspaceServer("https://workspace.example.test:443/v1", workspace), "default port written out").toBe(true);
    expect(atWorkspaceServer("https://WORKSPACE.example.TEST/v1", workspace), "host in another case").toBe(true);
    expect(atWorkspaceServer("HTTPS://Workspace.Example.Test/v1/chat/completions///", workspace), "scheme, case and a pasted endpoint").toBe(true);
    expect(atWorkspaceServer("http://workspace.example.test:80/v1", "http://workspace.example.test/v1"), "http default port").toBe(true);
    // A port or a scheme of its own is another server, whatever it shares with the workspace one.
    expect(atWorkspaceServer("https://workspace.example.test:8443/v1", workspace), "a port of its own").toBe(false);
    expect(atWorkspaceServer("http://workspace.example.test/v1", workspace), "another scheme").toBe(false);
    expect(atWorkspaceServer("https://workspace.example.test/api/v1", workspace), "another path").toBe(false);
  });
});

describe("workspaceDefaultEntries", () => {
  const workspace = "https://workspace.example.test/v1";
  const defaults = { url: workspace, model: "demo-model", provider: "demo-provider" };

  it("gives a connection at the workspace server every default", () => {
    expect(workspaceDefaultEntries(defaults, undefined, workspace)).toEqual(Object.entries(defaults));
    expect(workspaceDefaultEntries(defaults, workspace, workspace)).toEqual(Object.entries(defaults));
  });

  it("gives a connection at another server only the shared URL", () => {
    expect(workspaceDefaultEntries(defaults, "https://other.example.test/v1", workspace)).toEqual([["url", workspace]]);
  });
});
