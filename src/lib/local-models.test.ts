import { beforeEach, describe, expect, it, vi } from "vitest";

import { LOCAL_REFRESH_FRESH_MS, localModelRows, localRowUnavailable, refreshLocalModelsOnOpen, resetLocalRefreshCache, runsLoopbackModels } from "./local-models";
import { localModelLabels, localModelModalities, localModelUnavailable, withServerHints } from "../../shared/local-model-engines";

const rows = [
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "dwarfstar::qwen3.8-flash-next", label: "DwarfStar: Qwen3.8 Flash Next", custom: true, local: true },
  { id: "deskab12cd8002::qwen3.8-flash-next-chat", label: "DwarfStar: Qwen3.8 Flash Next", custom: true, local: true },
  { id: "openrouter/some-model", label: "Some model", custom: true },
];

describe("local model rows", () => {
  it("groups this machine's and the person's computer's models in solo", () => {
    expect(localModelRows(rows, false).map((row) => row.id)).toEqual(["dwarfstar::qwen3.8-flash-next", "deskab12cd8002::qwen3.8-flash-next-chat"]);
  });

  it("keeps only the person's own computer on an organization server, even from an older server without the local flag", () => {
    expect(localModelRows(rows, true).map((row) => row.id)).toEqual(["deskab12cd8002::qwen3.8-flash-next-chat"]);
    expect(localModelRows([{ id: "deskab12cd8002::qwen3", label: "qwen3", custom: true }], true)).toHaveLength(1);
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
    expect(localRowUnavailable("claudeAgent", "deskab12cd8002::qwen3")).toBe("anthropic");
    expect(localRowUnavailable("claudeAgent", "deskab12cd8002::qwen3", false)).toBe("anthropic");
    expect(localRowUnavailable("claudeAgent", "deskab12cd8002::qwen3", true)).toBeNull();
    expect(localRowUnavailable("claudeAgent", "dwarfstar::qwen3")).toBeNull();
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
    expect(localRowUnavailable("grokAgent", "desk8a1ada8002::qwen3.8-flash-next")).toBeNull();
  });
});

describe("local model labels", () => {
  it("reads the model name alone, no server or port prefix, and keeps ids apart when several share a name", () => {
    const labels = localModelLabels([
      { id: "qwen3.8-flash-next", name: "Qwen3.8 Flash Next" },
      { id: "qwen3.8-flash-next-chat", name: "Qwen3.8 Flash Next" },
      { id: "solo", name: "Solo Model" },
      { id: "bare" },
      { id: "Ornith-1.5-122B-oQ4e-mtp" },
    ]);
    expect([...labels.values()]).toEqual([
      "Qwen3.8 Flash Next",
      "Qwen3.8 Flash Next Chat",
      "Solo Model",
      "bare",
      "Ornith-1.5-122B-oQ4e-mtp",
    ]);
    expect([...labels.values()].some((label) => label.includes(":8000"))).toBe(false);
  });

  it("tells DwarfStar's three ids of one model apart by their ends, not by a truncated id (2026-10-13)", () => {
    const labels = localModelLabels([
      { id: "qwen3.8-flash-next", name: "Qwen3.8 Flash Next" },
      { id: "qwen3.8-flash-next-chat", name: "Qwen3.8 Flash Next" },
      { id: "qwen3.8-flash-next-reasoner", name: "Qwen3.8 Flash Next" },
    ]);
    expect([...labels.values()]).toEqual(["Qwen3.8 Flash Next", "Qwen3.8 Flash Next Chat", "Qwen3.8 Flash Next Reasoner"]);
    expect(new Set(labels.values()).size).toBe(3);
  });

  it("keeps the id when ids under one name share no stem", () => {
    const labels = localModelLabels([
      { id: "qwen3:8b", name: "Qwen 3" },
      { id: "qwen3-coder", name: "Qwen 3" },
    ]);
    expect([...labels.values()]).toEqual(["Qwen 3 (qwen3:8b)", "Qwen 3 (qwen3-coder)"]);
  });
});

describe("server hint on duplicate names", () => {
  it("adds the server only when two servers of one computer expose the same name", () => {
    const rows = withServerHints([
      { id: "a", label: "Ornith-1.5-122B", serverLabel: "oMLX" },
      { id: "b", label: "Ornith-1.5-122B", serverLabel: ":9000" },
      { id: "c", label: "Solo", serverLabel: "oMLX" },
    ]);
    expect(rows).toEqual([
      { id: "a", label: "Ornith-1.5-122B", server: "oMLX" },
      { id: "b", label: "Ornith-1.5-122B", server: ":9000" },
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
