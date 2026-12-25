import { expect, it } from "vitest";
import { compactAtFor, compactBudget, contextUsagePercent, contextWindowFor, defaultCompactAt, effectiveCompactPoint, nativeCompactionPoint, shouldCompact, DEFAULT_CONTEXT_WINDOW } from "./context-budget.ts";

it("reports context usage as a percent of the window (#5367)", () => {
  expect(contextUsagePercent({ tokens: 75_000, window: 100_000 })).toBe(75);
  expect(contextUsagePercent({ tokens: 0, window: 100_000 })).toBeUndefined();
  expect(contextUsagePercent(undefined)).toBeUndefined();
});

it("prefers the bot's compactAt over the server's (#5367)", () => {
  expect(compactAtFor(0.75, 0.8, "claudeAgent")).toBe(0.75);
  expect(compactAtFor(undefined, 0.8, "claudeAgent")).toBe(0.8);
  expect(compactAtFor(undefined, undefined, "grokAgent")).toBe(0.5);
});

it("keeps compaction reachable below small model windows", () => {
  expect(compactBudget(8_000)).toBe(6_400);
  expect(compactBudget(2_000, 20_000)).toBe(1_800);
  expect(compactBudget(100_000, 0.7, 50_000)).toBe(45_000);
});

it("rejects invalid window values and ignores invalid provider readings", () => {
  for (const value of [NaN, Infinity, 0, -1]) {
    expect(() => compactBudget(value)).toThrow();
    expect(contextWindowFor(undefined, undefined, value)).toBe(DEFAULT_CONTEXT_WINDOW);
  }
});

it("prefers measured context, and otherwise estimates without using summed tool-round input", () => {
  expect(shouldCompact({ contextTokens: 1_000, estimatedBytes: 80_000, budget: 8_000, window: 10_000 })).toBe(false);
  expect(shouldCompact({ estimatedBytes: 40_000, budget: 8_000, window: 10_000 })).toBe(true);
});

it("does not let the regrowth floor defer compaction past window headroom", () => {
  expect(shouldCompact({ contextTokens: 9_000, estimatedBytes: 0, budget: 8_000, floor: 8_500, window: 10_000 })).toBe(true);
  expect(shouldCompact({ contextTokens: 8_600, estimatedBytes: 0, budget: 8_000, floor: 8_500, window: 10_000 })).toBe(false);
});

it("does not let the regrowth floor outrun a known native compaction threshold", () => {
  const window = 1_000_000;
  const nativeCompactAt = 200_000;
  const budget = compactBudget(window, undefined, nativeCompactAt);
  expect(budget).toBe(180_000);
  expect(shouldCompact({ contextTokens: 180_000, estimatedBytes: 0, budget, floor: 175_000, window, nativeCompactAt })).toBe(true);
  expect(shouldCompact({ contextTokens: 179_999, estimatedBytes: 0, budget, floor: 175_000, window, nativeCompactAt })).toBe(false);
});

it("folds before each engine's own compaction point", () => {
  expect(nativeCompactionPoint("claudeAgent", 1_000_000, 200_000)).toBe(200_000);
  expect(nativeCompactionPoint("claudeAgent", 1_000_000, NaN)).toBeUndefined();
  expect(nativeCompactionPoint("codex", 272_000)).toBe(244_800);
  expect(nativeCompactionPoint("geminiAgent", 1_000_000)).toBe(500_000);
  expect(nativeCompactionPoint("qwenAgent", 200_000)).toBe(167_000);
  expect(nativeCompactionPoint("piAgent", 131_072)).toBe(114_688);
  for (const kind of ["kimiAgent", "grokAgent", "opencodeGo", "customAcp"]) expect(nativeCompactionPoint(kind, 256_000)).toBe(204_800);
  // Engines rebuilt from the stored transcript have no session to lose.
  for (const kind of ["openai-compat", "grok", "minimax", "boxAgent"]) expect(nativeCompactionPoint(kind, 128_000)).toBeUndefined();
  // Sagax's own budget stays under the engine's point, Gemini's included.
  const gemini = nativeCompactionPoint("geminiAgent", 1_000_000);
  expect(compactBudget(1_000_000, undefined, gemini)).toBe(450_000);
  expect(shouldCompact({ contextTokens: 460_000, estimatedBytes: 0, budget: compactBudget(1_000_000, undefined, gemini), window: 1_000_000, nativeCompactAt: gemini })).toBe(true);
  expect(shouldCompact({ contextTokens: 440_000, estimatedBytes: 0, budget: compactBudget(1_000_000, undefined, gemini), window: 1_000_000, nativeCompactAt: gemini })).toBe(false);
});

it("folds Grok threads at half the window by default, configurable, and leaves other engines alone", () => {
  expect(defaultCompactAt("grokAgent", {})).toBe(0.5);
  expect(defaultCompactAt("grokAgent", { SAGAX_GROK_COMPACT_PERCENT: "35" })).toBe(0.35);
  expect(defaultCompactAt("grokAgent", { SAGAX_GROK_COMPACT_PERCENT: "nonsense" })).toBe(0.5);
  expect(defaultCompactAt("grokAgent", { SAGAX_GROK_COMPACT_PERCENT: "95" })).toBe(0.5);
  expect(defaultCompactAt("claudeAgent", {})).toBeUndefined();
  const window = 256_000;
  const native = nativeCompactionPoint("grokAgent", window);
  const budget = compactBudget(window, defaultCompactAt("grokAgent", {}), native);
  expect(budget).toBe(128_000);
  expect(shouldCompact({ contextTokens: 127_000, estimatedBytes: 0, budget, window, nativeCompactAt: native })).toBe(false);
  expect(shouldCompact({ contextTokens: 129_000, estimatedBytes: 0, budget, window, nativeCompactAt: native })).toBe(true);
});

it("names the conversation's fold point and its source (#10414)", () => {
  expect(effectiveCompactPoint({ botCompactAt: 0.75, serverCompactAt: 0.8, driverKind: "claudeAgent", window: 100_000 }))
    .toEqual({ tokens: 75_000, percent: 75, source: "bot" });
  expect(effectiveCompactPoint({ serverCompactAt: 0.8, driverKind: "claudeAgent", window: 100_000 }))
    .toEqual({ tokens: 80_000, percent: 80, source: "server" });
  // The engine's own default: Grok folds at half the window (context-budget.ts).
  expect(effectiveCompactPoint({ driverKind: "grokAgent", window: 100_000 }))
    .toEqual({ tokens: 50_000, percent: 50, source: "engine" });
  // Nothing set anywhere: Sagax's floor, 80% of the window.
  expect(effectiveCompactPoint({ driverKind: "claudeAgent", window: 100_000 }))
    .toEqual({ tokens: 80_000, percent: 80, source: "default" });
  // A token count lands on the window's share too.
  expect(effectiveCompactPoint({ botCompactAt: 60_000, driverKind: "claudeAgent", window: 100_000 }))
    .toEqual({ tokens: 60_000, percent: 60, source: "bot" });
  expect(effectiveCompactPoint({ driverKind: "claudeAgent", window: 0 })).toBeUndefined();
});
