import { beforeEach, describe, expect, it, vi } from "vitest";

import { LOCAL_REFRESH_FRESH_MS, localModelRows, localRowUnavailable, refreshLocalModelsOnOpen, resetLocalRefreshCache, runsLoopbackModels } from "./local-models";
import { localModelLabels, localModelModalities, localModelUnavailable, withServerHints } from "../../shared/local-model-engines";

const rows = [
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "demoloop::demo-chat", label: "Demo server: Demo Chat", custom: true, local: true },
  { id: "deskab12cddemo::demo-chat-compact", label: "Demo server: Demo Chat", custom: true, local: true },
  { id: "openrouter/some-model", label: "Some model", custom: true },
];

describe("local model rows", () => {
  it("groups this machine's and the person's computer's models in solo", () => {
    expect(localModelRows(rows, false).map((row) => row.id)).toEqual(["demoloop::demo-chat", "deskab12cddemo::demo-chat-compact"]);
  });

  it("keeps only the person's own computer on an organization server, even from an older server without the local flag", () => {
    expect(localModelRows(rows, true).map((row) => row.id)).toEqual(["deskab12cddemo::demo-chat-compact"]);
    expect(localModelRows([{ id: "deskab12cddemo::demo-chat", label: "demo-chat", custom: true }], true)).toHaveLength(1);
  });
});

describe("which engines run a local model", () => {
  it("lets every engine that takes an OpenAI-compatible base URL run both kinds", () => {
    for (const kind of ["piAgent", "codex", "grokAgent", "kimiAgent", "qwenAgent", "droidAgent", "hermesAgent", "opencodeGo"]) {
      expect(localModelUnavailable(kind, "loopback")).toBeNull();
      expect(localModelUnavailable(kind, "desktop")).toBeNull();
    }
  });

  it("lets Claude Code use a loopback server, and the computer link only when the desktop's probe passed", () => {
    expect(localModelUnavailable("claudeAgent", "loopback")).toBeNull();
    expect(localModelUnavailable("claudeAgent", "desktop")).toBe("anthropic");
    expect(localModelUnavailable("claudeAgent", "desktop", false)).toBe("anthropic");
    expect(localModelUnavailable("claudeAgent", "desktop", true)).toBeNull();
    expect(localRowUnavailable("claudeAgent", "deskab12cddemo::demo-chat")).toBe("anthropic");
    expect(localRowUnavailable("claudeAgent", "deskab12cddemo::demo-chat", false)).toBe("anthropic");
    expect(localRowUnavailable("claudeAgent", "deskab12cddemo::demo-chat", true)).toBeNull();
    expect(localRowUnavailable("claudeAgent", "demoloop::demo-chat")).toBeNull();
    // The probe never opens another engine that keeps its own endpoint.
    expect(localModelUnavailable("geminiAgent", "desktop", true)).toBe("engine");
  });

  it("refuses engines that keep their own endpoint", () => {
    for (const kind of ["geminiAgent", "openai-compat", "customAcp", "boxAgent", "grok", "cursorAgent", undefined]) {
      expect(localModelUnavailable(kind, "loopback")).toBe("engine");
      expect(runsLoopbackModels(kind)).toBe(false);
    }
    expect(runsLoopbackModels("piAgent")).toBe(true);
  });

  it("re-reads Grok's catalog when the picker opens in solo, which asks the engine for its models", () => {
    // ModelPicker refreshes the rail engine's catalog on open when this holds;
    // for Grok that refresh is the live model list (probeGrokModels).
    expect(runsLoopbackModels("grokAgent")).toBe(true);
    expect(localRowUnavailable("grokAgent", "desk8a1adademo::demo-chat")).toBeNull();
  });
});

describe("local model labels", () => {
  it("reads the model name alone, no server or port prefix, and keeps ids apart when several share a name", () => {
    const labels = localModelLabels([
      { id: "demo-chat", name: "Demo Chat" },
      { id: "demo-chat-compact", name: "Demo Chat" },
      { id: "solo", name: "Solo Model" },
      { id: "bare" },
      { id: "Demo-Long-Context-Chat" },
    ]);
    expect([...labels.values()]).toEqual([
      "Demo Chat",
      "Demo Chat Compact",
      "Solo Model",
      "bare",
      "Demo-Long-Context-Chat",
    ]);
    expect([...labels.values()].some((label) => label.includes(":4101"))).toBe(false);
  });

  it("tells the demo catalog's three ids of one model apart by their ends, not by a truncated id (2026-10-13)", () => {
    const labels = localModelLabels([
      { id: "demo-chat", name: "Demo Chat" },
      { id: "demo-chat-compact", name: "Demo Chat" },
      { id: "demo-chat-reasoner", name: "Demo Chat" },
    ]);
    expect([...labels.values()]).toEqual(["Demo Chat", "Demo Chat Compact", "Demo Chat Reasoner"]);
    expect(new Set(labels.values()).size).toBe(3);
  });

  it("keeps the id when ids under one name share no stem", () => {
    const labels = localModelLabels([
      { id: "demo-chat:8b", name: "Demo Chat" },
      { id: "demo-chat-coder", name: "Demo Chat" },
    ]);
    expect([...labels.values()]).toEqual(["Demo Chat (demo-chat:8b)", "Demo Chat (demo-chat-coder)"]);
  });
});

describe("server hint on duplicate names", () => {
  it("adds the server only when two servers of one computer expose the same name", () => {
    const rows = withServerHints([
      { id: "a", label: "Demo-Long-Context-Chat", serverLabel: "Demo studio" },
      { id: "b", label: "Demo-Long-Context-Chat", serverLabel: ":9000" },
      { id: "c", label: "Solo", serverLabel: "Demo studio" },
    ]);
    expect(rows).toEqual([
      { id: "a", label: "Demo-Long-Context-Chat", server: "Demo studio" },
      { id: "b", label: "Demo-Long-Context-Chat", server: ":9000" },
      { id: "c", label: "Solo" },
    ]);
  });
});

describe("what a server's model says it can hold in a chat (#5929)", () => {
  it("reads the media a row names, under either spelling", () => {
    expect(localModelModalities({ id: "demo-fast", supported_input_modalities: ["text"], supported_output_modalities: ["text"] })).toEqual({ chat: true, images: false });
    expect(localModelModalities({ id: "demo-vision", supported_input_modalities: ["text", "image"] })).toEqual({ chat: true, images: true });
    expect(localModelModalities({ id: "demo-vision", architecture: { input_modalities: ["TEXT", "Image"] } })).toEqual({ chat: true, images: true });
    // a flat capabilities list, the way Ollama writes it
    expect(localModelModalities({ id: "demo-vision", capabilities: ["completion", "vision"] })).toEqual({ chat: true, images: true });
  });

  it("refuses a chat with the model that paints and the model that speaks", () => {
    expect(localModelModalities({ id: "demo-paint", supported_output_modalities: ["image"] })).toEqual({ chat: false, images: false });
    expect(localModelModalities({ id: "demo-voice", supported_output_modalities: ["audio"] })).toEqual({ chat: false, images: false });
    expect(localModelModalities({ id: "demo-captions", supported_input_modalities: ["image"] })).toEqual({ chat: false, images: true });
  });

  it("says nothing when the server says nothing, so the row stays as it was", () => {
    expect(localModelModalities({ id: "demo-fast" })).toBeNull();
    expect(localModelModalities({ id: "demo-fast", supported_input_modalities: [], supported_output_modalities: [] })).toBeNull();
    // the dotted uses of #5742 are not media: they stay with the capability filter
    expect(localModelModalities({ id: "demo-fast", capabilities: ["chat.completions"] })).toBeNull();
  });
});

describe("refresh when the picker opens", () => {
  beforeEach(() => resetLocalRefreshCache());

  it("re-reads the engine catalog in solo, then reuses it while it is fresh", async () => {
    let now = 1_000;
    const refreshModels = vi.fn(() => Promise.resolve());
    await refreshLocalModelsOnOpen({ key: "claude", orgMode: false, refreshModels, now: () => now });
    await refreshLocalModelsOnOpen({ key: "claude", orgMode: false, refreshModels, now: () => now });
    expect(refreshModels).toHaveBeenCalledTimes(1);
    now += LOCAL_REFRESH_FRESH_MS;
    await refreshLocalModelsOnOpen({ key: "claude", orgMode: false, refreshModels, now: () => now });
    expect(refreshModels).toHaveBeenCalledTimes(2);
    // Another engine has its own cache entry.
    await refreshLocalModelsOnOpen({ key: "pi", orgMode: false, refreshModels, now: () => now });
    expect(refreshModels).toHaveBeenCalledTimes(3);
  });

  it("asks the desktop app to probe the person's computer, then reloads the server's catalog", async () => {
    const order: string[] = [];
    const bridgeRefresh = vi.fn(async () => { order.push("bridge"); return { refreshed: true }; });
    const reload = vi.fn(async () => { order.push("reload"); });
    const refreshModels = vi.fn(() => Promise.resolve());
    await refreshLocalModelsOnOpen({ key: "desktop", orgMode: true, bridgeRefresh, reload, refreshModels });
    expect(order).toEqual(["bridge", "reload"]);
    // The server's own machine is never probed for the picker.
    expect(refreshModels).not.toHaveBeenCalled();
  });

  it("shares one probe between overlapping opens and never rejects", async () => {
    let release!: () => void;
    const refreshModels = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const first = refreshLocalModelsOnOpen({ key: "claude", orgMode: false, refreshModels });
    const second = refreshLocalModelsOnOpen({ key: "claude", orgMode: false, refreshModels });
    expect(refreshModels).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second]);
    await expect(refreshLocalModelsOnOpen({ key: "down", orgMode: false, refreshModels: () => Promise.reject(new Error("offline")) })).resolves.toBeUndefined();
    await expect(refreshLocalModelsOnOpen({ key: "older-desktop", orgMode: true })).resolves.toBeUndefined();
  });
});
