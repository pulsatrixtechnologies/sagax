// D-20261210-017: a Claude one-shot runs on the small model the account lists.
import { describe, expect, it } from "vitest";

import { STATIC_CLAUDE_MODELS } from "./config.ts";
import { claudeOneShotModel } from "./one-shot-model.ts";

const list = (...rows: Array<string | { id: string; label?: string; custom?: boolean; local?: boolean; localNetwork?: boolean }>) => ({
  options: rows.map((row) => (typeof row === "string" ? { id: row, label: row } : { label: row.id, ...row })),
});

describe("the model of a Claude one-shot (D-20261210-017)", () => {
  it("is the newest small model of the list, whatever order it comes in", () => {
    expect(claudeOneShotModel(STATIC_CLAUDE_MODELS)).toBe("claude-haiku-5-5");
    expect(claudeOneShotModel(list("claude-haiku-4-5", "claude-opus-5-5", "claude-haiku-6-1", "claude-sonnet-5-5"))).toBe("claude-haiku-6-1");
  });

  it("is none when the list has no small model: a Sonnet or an Opus is not one", () => {
    expect(claudeOneShotModel(list("claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2"))).toBeNull();
    expect(claudeOneShotModel({ options: [] })).toBeNull();
  });

  it("never takes a row the tier table does not rank (custom, local, on this network, unverified)", () => {
    expect(claudeOneShotModel(list(
      { id: "claude-haiku-9", custom: true },
      { id: "claude-haiku-8", local: true },
      { id: "claude-haiku-7", localNetwork: true },
      { id: "claude-haiku-6", label: "Claude Haiku 6 (unverified)" },
      "claude-opus-5-5",
    ))).toBeNull();
  });

  it("keeps a hosted catalog's first row, as its operator lists it", () => {
    expect(claudeOneShotModel({ options: [] }, ["managed-helper", "managed-other"])).toBe("managed-helper");
  });
});
