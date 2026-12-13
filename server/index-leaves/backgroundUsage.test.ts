// D-20261210-017: a background one-shot's cost is a usage row, under the
// trigger the other background calls already use; titles and topic digests
// wrote none before.
import { describe, expect, it, vi } from "vitest";

import type { TextGenerationOptions } from "../contracts.ts";
import { createBackgroundUsage, createBookedOneShot } from "./backgroundUsage.ts";

const bot = { id: "b1", name: "Helper" };

function harness() {
  const rows: Array<{ row: Record<string, unknown>; reported: boolean }> = [];
  const host: Record<string, any> = {
    bookTurnUsage: (row: Record<string, unknown>, reported: boolean) => rows.push({ row, reported }),
    // the bot's sign-in wrapper: hands the account to the engine's own call
    botOneShotText: vi.fn((_bot: unknown, _instance: unknown, call: (prompt: string, options?: TextGenerationOptions) => Promise<string>) =>
      (prompt: string, options?: TextGenerationOptions) => call(prompt, { ...options, access: { via: "subscription", identity: "subscription:p1" } })),
  };
  host.backgroundUsage = createBackgroundUsage(() => host);
  return { host, rows, bookedOneShot: createBookedOneShot(() => host) };
}

describe("background usage (D-20261210-017)", () => {
  it("books one row per call: the bot, its engine, the model that answered, trigger bot", () => {
    const { host, rows } = harness();
    host.backgroundUsage(bot, { instanceId: "claude", driverKind: "claudeAgent" }, "skill-review")({ model: "small-model", input: 120, output: 30, cachedInput: 100, costUsd: 0.001 });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.reported).toBe(true);
    expect(rows[0]!.row).toMatchObject({
      botId: "b1", botName: "Helper", instanceId: "claude", driverKind: "claudeAgent", model: "small-model",
      input: 120, output: 30, cachedInput: 100, costUsd: 0.001, trigger: { kind: "bot", botId: "b1" },
    });
    expect(String(rows[0]!.row.threadId)).toMatch(/^skill-review-[0-9a-f-]{36}$/);
  });

  it("books a title or a digest the engine reports, signed in as the bot's turn, one row per call", async () => {
    const { host, rows, bookedOneShot } = harness();
    const generateText = vi.fn(async (_prompt: string, options?: TextGenerationOptions) => {
      options?.onUsage?.({ model: "small-model", input: 40, output: 8 });
      return "A short title";
    });
    const instance = { instanceId: "claude", driverKind: "claudeAgent", generateText };
    const title = bookedOneShot(bot, instance, "title");
    await expect(title("Name the conversation")).resolves.toBe("A short title");
    await expect(title("Name the conversation")).resolves.toBe("A short title");
    expect(host.botOneShotText).toHaveBeenCalledWith(bot, instance, expect.any(Function));
    expect(generateText.mock.calls[0]![1]).toMatchObject({ access: { via: "subscription" } });
    expect(rows.map(({ row }) => row.trigger)).toEqual([{ kind: "bot", botId: "b1" }, { kind: "bot", botId: "b1" }]);
    expect(rows.every(({ row }) => String(row.threadId).startsWith("title-"))).toBe(true);
    expect(new Set(rows.map(({ row }) => row.threadId)).size).toBe(2);
  });

  it("keeps the fast model on the same engine and never borrows another engine's model", async () => {
    const { bookedOneShot } = harness();
    const generateText = vi.fn(async (_prompt: string, _options?: TextGenerationOptions) => "summary");
    const instance = { instanceId: "grove", driverKind: "local", generateText };
    const fast = { instanceId: "grove", model: "sprout" };
    for (const instanceId of ["grove", "ocean"]) {
      const modelSelection = { instanceId, model: "leaf", fast };
      await bookedOneShot({ ...bot, modelSelection }, instance, "digest")("Summarize");
    }
    expect(generateText.mock.calls.map(([, options]) => options?.botModel)).toEqual(["sprout", undefined]);
  });

  it("keeps unreported tokens unknown, never an invented zero-cost call", () => {
    const { host, rows } = harness();
    host.backgroundUsage(bot, { instanceId: "claude", driverKind: "claudeAgent" }, "digest")({ model: "small-model" });
    expect(rows[0]!.reported).toBe(false);
    expect(rows[0]!.row).toMatchObject({ input: 0, output: 0, costUsd: null });
  });
});
