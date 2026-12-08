// [M-20261207-077] A mode whose account is refused stays in the menu and is gray.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { ModeResolution, ModelMode } from "../../shared/model-mode";

vi.stubGlobal("window", { innerWidth: 1280 });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { ModeMenu } = await import("./ModeMenu");

const pick = (instanceId: string, modelLabel: string): ModeResolution => ({
  mode: "fast",
  pick: { instanceId, model: modelLabel, engineLabel: instanceId, modelLabel },
});

function resolutions(held: ModelMode | null): Record<ModelMode, ModeResolution> {
  return {
    auto: { ...pick("grok", "Grok 4"), mode: "auto", ...(held === "auto" ? { held: { kind: "subscription" as const } } : {}) },
    fast: { ...pick("grok", "Grok 4 Fast"), mode: "fast", effort: "low", ...(held === "fast" ? { held: { kind: "subscription" as const } } : {}) },
    expert: { ...pick("codex", "GPT"), mode: "expert", ...(held === "expert" ? { held: { kind: "subscription" as const } } : {}) },
    heavy: { ...pick("codex", "GPT"), mode: "heavy", ...(held === "heavy" ? { held: { kind: "subscription" as const } } : {}) },
  };
}

beforeEach(() => setLocale("en"));

describe("a refused account grays its mode", () => {
  it("disables Fast and says why, and still offers it", () => {
    const markup = renderToStaticMarkup(createElement(ModeMenu, {
      current: "fast",
      resolutions: resolutions("fast"),
      onPick: () => {},
    }));
    expect(markup).toContain('data-mode-row="fast"');
    expect(markup).toContain('data-mode-held="subscription"');
    expect(markup).toContain("This account cannot be used here");
    expect(markup).toContain("disabled");
    expect(markup).toContain('data-mode-row="auto"');
    expect(markup).not.toContain('data-mode-held="auto"');
  });

  it("keeps a mode that has no pick when the account is held", () => {
    const marked = resolutions(null);
    marked.expert = { mode: "expert", pick: null, held: { kind: "disconnected" } };
    const markup = renderToStaticMarkup(createElement(ModeMenu, { current: "auto", resolutions: marked, onPick: () => {} }));
    expect(markup).toContain('data-mode-row="expert"');
    expect(markup).toContain('data-mode-held="disconnected"');
    expect(markup).toContain("Sign in again in Settings");
  });
});
