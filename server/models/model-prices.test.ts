import { describe, expect, it } from "vitest";
import { STATIC_CLAUDE_MODELS } from "../drivers/claude/config.ts";
import { claudeOneShotModel } from "../drivers/claude/one-shot-model.ts";
import { CODEX_BACKGROUND_MODELS, codexBackgroundModel } from "../drivers/codex-background-text.ts";
import { STATIC_CODEX_MODELS } from "../drivers/codex-catalog.ts";
import { estimatePriceFor, LIST_PRICES, ledgerCost, listPriceFor } from "./model-prices.ts";
import type { PriceList } from "../usage/prices.ts";

const OFFICIAL = [
  "https://developers.openai.com/",
  "https://platform.claude.com/",
  "https://docs.x.ai/",
  "https://ai.google.dev/",
  "https://platform.minimax.io/",
  "https://openrouter.ai/",
];

function expectBackgroundEstimate(driverKind: string, model: string) {
  const booked = ledgerCost({ driverKind, model, input: 1000, cachedInput: 400, output: 100, costUsd: null }, null);
  expect(booked.costSource, model).toBe("estimated");
  expect(booked.costUsd, model).toBeGreaterThan(0);
}

describe("built-in list prices", () => {
  it("names an official source and the day it was read for every entry, with sane numbers", () => {
    expect(Object.keys(LIST_PRICES).length).toBeGreaterThan(20);
    for (const [model, entry] of Object.entries(LIST_PRICES)) {
      expect(model, "keys are lower-case").toBe(model.toLowerCase());
      expect(entry.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(OFFICIAL.some((prefix) => entry.source.startsWith(prefix)), `${model}: ${entry.source}`).toBe(true);
      for (const period of [entry, ...(entry.changes ?? [])]) {
        expect(period.inputPerMillion).toBeGreaterThan(0);
        expect(period.outputPerMillion).toBeGreaterThan(0);
        expect(period.cachedInputPerMillion ?? 0).toBeLessThanOrEqual(period.inputPerMillion);
      }
    }
  });

  // #7423: accounts can list just one small model. Check each possible pick
  // so a missing price cannot silently leave token-only calls out of the cap.
  it("books every built-in Claude background pick when only tokens are reported", () => {
    expect.hasAssertions();
    for (const option of STATIC_CLAUDE_MODELS.options) {
      const model = claudeOneShotModel({ options: [option] });
      if (model) expectBackgroundEstimate("claudeAgent", model);
    }
  });

  it("books Codex background picks including small models outside the preference order", () => {
    expect.hasAssertions();
    const ids = new Set([...CODEX_BACKGROUND_MODELS, ...STATIC_CODEX_MODELS.options.map(({ id }) => id)]);
    for (const id of ids) {
      // A distinct default separates automatic small picks from the account fallback.
      const model = codexBackgroundModel({ default: "account-default", options: [{ id, label: id }] });
      if (model === id) expectBackgroundEstimate("codex", model);
    }
  });

  it.each(["claude-haiku-5-5", "gpt-6-luna"])("uses the standard short-context rates for %s", (model) => {
    expect(listPriceFor(model)).toEqual({ inputPerMillion: 0.1, cachedInputPerMillion: 0.01, outputPerMillion: 0.5 });
  });

  it("looks models up case-insensitively, through catalog aliases, and follows announced price changes", () => {
    expect(listPriceFor("MiniMax-M3")).toEqual({ inputPerMillion: 0.3, cachedInputPerMillion: 0.06, outputPerMillion: 1.2 });
    expect(listPriceFor("gpt-5.5")).toEqual({ inputPerMillion: 5, cachedInputPerMillion: 0.5, outputPerMillion: 30 });
    expect(listPriceFor("gemini-3.8-flash-high", new Date("2026-12-31T23:00:00Z"))?.inputPerMillion).toBe(0.75);
    expect(listPriceFor("gemini-3.8-flash", new Date("2027-01-01T00:00:00Z"))).toEqual({ inputPerMillion: 1.5, cachedInputPerMillion: 0.15, outputPerMillion: 7.5 });
  });

  it("prices Claude Fable 5.2 on the Anthropic and OpenRouter keys (#3256)", () => {
    expect(listPriceFor("claude-fable-5-2")).toEqual({ inputPerMillion: 8, cachedInputPerMillion: 0.2, outputPerMillion: 40 });
    expect(listPriceFor("anthropic/claude-fable-5.2")).toEqual({ inputPerMillion: 8, cachedInputPerMillion: 0.2, outputPerMillion: 40 });
    expect(listPriceFor("claude-fable-5-1")).toEqual({ inputPerMillion: 10, cachedInputPerMillion: 0.25, outputPerMillion: 50 });
  });

  it("leaves models without a published price unpriced rather than guessing from a sibling", () => {
    for (const model of ["gpt-5.3-codex-spark", "grok-4", "grok-4-fast", "grok-3-mini", "meta-llama/llama-3.3-70b-instruct", "kimi-code/k3", "claude-fake", ""]) {
      expect(listPriceFor(model), model).toBeNull();
    }
  });
});

describe("what the ledger books for a settled turn", () => {
  const codex = { driverKind: "codex", model: "gpt-5.5", input: 1_000_000, cachedInput: 400_000, output: 100_000 };
  // 600k fresh at $5, 400k cached at $0.50, 100k out at $30
  const codexListCost = 0.6 * 5 + 0.4 * 0.5 + 0.1 * 30;

  it("keeps an engine's own cost as reported", () => {
    expect(ledgerCost({ ...codex, costUsd: 0.42 }, null)).toEqual({ costUsd: 0.42, costSource: "reported" });
    expect(ledgerCost({ ...codex, costUsd: 0 }, null)).toEqual({ costUsd: 0, costSource: "reported" });
  });

  it("estimates a turn that reported tokens but no price from the list", () => {
    const booked = ledgerCost({ ...codex, costUsd: null }, null);
    expect(booked.costSource).toBe("estimated");
    expect(booked.costUsd).toBeCloseTo(codexListCost, 9);
    // a nonsense figure from an engine is not a price either
    expect(ledgerCost({ ...codex, costUsd: Number.NaN }, null).costUsd).toBeCloseTo(codexListCost, 9);
    expect(ledgerCost({ ...codex, costUsd: -1 }, null).costSource).toBe("estimated");
    // an OpenRouter id, at OpenRouter's own price
    expect(ledgerCost({ driverKind: "openaiCompat", model: "x-ai/grok-4.7", input: 1_000_000, output: 1_000_000, costUsd: null }, null).costUsd).toBeCloseTo(1.6 + 4.8, 9);
  });

  it("lets the operator's price for that model replace the list, and uses their default only for unlisted models", () => {
    const operator: PriceList = {
      "codex/gpt-5.5": { inputPerMillion: 1, outputPerMillion: 2 },
      "grok-4.7": { inputPerMillion: 3, outputPerMillion: 3 },
      default: { inputPerMillion: 10, outputPerMillion: 10 },
    };
    expect(ledgerCost({ ...codex, costUsd: null }, operator).costUsd).toBeCloseTo(1 * 1 + 0.1 * 2, 9);
    expect(estimatePriceFor({ driverKind: "grok", model: "grok-4.7" }, operator)).toEqual({ inputPerMillion: 3, outputPerMillion: 3 });
    // a listed model keeps its list price over the operator's catch-all
    expect(estimatePriceFor({ driverKind: "codex", model: "gpt-5.4" }, operator)?.inputPerMillion).toBe(2.5);
    // an unlisted one falls to it
    expect(ledgerCost({ driverKind: "acp", model: "fake-model", input: 1_000_000, output: 0, costUsd: null }, operator)).toEqual({ costUsd: 10, costSource: "estimated" });
  });

  it("books an unpriced model as unpriced, not as free", () => {
    expect(ledgerCost({ driverKind: "grokAgent", model: "fake-model", input: 5000, output: 100, costUsd: null }, null)).toEqual({ costUsd: null });
    expect(ledgerCost({ driverKind: "codex", model: "gpt-5.3-codex-spark", input: 5000, output: 100, costUsd: undefined }, { "claude-sonnet-5": { inputPerMillion: 1, outputPerMillion: 1 } })).toEqual({ costUsd: null });
  });
});

// #8886: a model on the person's own computer or on a loopback server costs
// them nothing. Its tokens are still counted; no charge is invented for it.
describe("a local model books tokens and no charge", () => {
  const operator: PriceList = { default: { inputPerMillion: 10, outputPerMillion: 10 } };
  const local = [
    { driverKind: "openaiCompat", model: "ollama::qwen3-30b" },
    { driverKind: "claudeAgent", model: "deskab12cd::demo-local-7b" },
    { driverKind: "piAgent", model: "ollama/qwen3-30b" },
  ];

  it("estimates nothing for a local model, with the list or the operator's default behind it", () => {
    for (const turn of local) {
      expect(ledgerCost({ ...turn, input: 1_000_000, output: 100_000, costUsd: null }, null), turn.model).toEqual({ costUsd: null });
      expect(ledgerCost({ ...turn, input: 1_000_000, output: 100_000, costUsd: null }, operator), turn.model).toEqual({ costUsd: null });
    }
  });

  it("books no charge a local server reported either", () => {
    for (const turn of local) {
      expect(ledgerCost({ ...turn, input: 1000, output: 100, costUsd: 2 }, operator), turn.model).toEqual({ costUsd: null });
    }
  });

  it("still prices the same tokens on a cloud model", () => {
    expect(ledgerCost({ driverKind: "openaiCompat", model: "some-cloud-model", input: 1_000_000, output: 0, costUsd: null }, operator)).toEqual({ costUsd: 10, costSource: "estimated" });
    // a cloud row that merely shares a name part with a local host is not local
    expect(ledgerCost({ driverKind: "openaiCompat", model: "ollama-cloud/qwen3-30b", input: 1_000_000, output: 0, costUsd: null }, operator)).toEqual({ costUsd: 10, costSource: "estimated" });
  });
});
