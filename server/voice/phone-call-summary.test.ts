// The summary of a phone call that spoke with its bot's own voice: the bot's
// own engine and model write it, and nothing else is asked.
import { describe, expect, it, vi } from "vitest";

import { botOwnText, callSummary, type BotTextHost } from "./phone-call-summary.ts";

function host(overrides: { generateText?: unknown; refusal?: string; model?: string } = {}) {
  const calls: Array<{ bot: string; instance: string; purpose: string; prompt: string; options: Record<string, unknown> }> = [];
  const instance = { instanceId: "engine-own", driverKind: "openai-compat", generateText: "generateText" in overrides ? overrides.generateText : async () => "unused" };
  const bots: Record<string, { id: string; name: string; modelSelection: { instanceId: string; model?: string } }> = {
    bot_local: { id: "bot_local", name: "Nimbus", modelSelection: { instanceId: "engine-own", ...("model" in overrides ? (overrides.model ? { model: overrides.model } : {}) : { model: "own-model" }) } },
    bot_lost: { id: "bot_lost", name: "Vega", modelSelection: { instanceId: "engine-gone", model: "m" } },
  };
  const made: BotTextHost = {
    store: { bot: (botId) => bots[botId] },
    registry: { get: (instanceId) => (instanceId === "engine-own" ? instance : undefined) },
    policyModelRefusal: () => overrides.refusal,
    bookedOneShot: (bot, used, purpose) => async (prompt, options) => {
      calls.push({ bot: (bot as { id: string }).id, instance: (used as { instanceId: string }).instanceId, purpose, prompt, options: { ...options } });
      return "The summary.";
    },
  };
  return { made, calls };
}

describe("a bot's own model, for one text", () => {
  it("is the bot's own engine and model, through the server's own one-off call for a bot, booked as a call summary", async () => {
    const { made, calls } = host();
    const signal = new AbortController().signal;
    expect(await botOwnText(() => made)("bot_local", "Summarize.", signal)).toBe("The summary.");
    expect(calls).toEqual([{ bot: "bot_local", instance: "engine-own", purpose: "call-summary", prompt: "Summarize.", options: { signal, noThinking: true, maxTokens: 400, model: "own-model" } }]);
    // a bot that names no model: its engine's own default, never another engine
    const plain = host({ model: "" });
    await botOwnText(() => plain.made)("bot_local", "Summarize.", signal);
    expect(plain.calls[0]!.options).not.toHaveProperty("model");
  });

  it("gives nothing when that engine has no such call, may not serve, or is not there: no other engine is tried", async () => {
    const signal = new AbortController().signal;
    for (const made of [host({ generateText: undefined }), host({ refusal: "turned off by the organization" })]) {
      expect(await botOwnText(() => made.made)("bot_local", "Summarize.", signal)).toBeNull();
      expect(made.calls).toEqual([]);
    }
    const { made, calls } = host();
    expect(await botOwnText(() => made)("bot_lost", "Summarize.", signal)).toBeNull();
    expect(await botOwnText(() => made)("bot_unknown", "Summarize.", signal)).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("the summary the line asked for", () => {
  it("gives the model the line's instruction and what was said, bounded, and trims what comes back", async () => {
    const botText = vi.fn(async () => `  ${"s".repeat(5_000)}  `);
    const written = await callSummary({ botText }, "bot_local", { instruction: ` ${"i".repeat(3_000)} `, text: `${"old ".repeat(4_000)}the end` });
    expect(written).toHaveLength(4_000);
    const [botId, prompt] = botText.mock.calls[0] as unknown as [string, string];
    expect(botId).toBe("bot_local");
    expect(prompt.startsWith(`${"i".repeat(2_000)}\n\nTranscript:\n`)).toBe(true);
    // the end of a long call is kept, as the line keeps it for its own summaries
    expect(prompt.endsWith("the end")).toBe(true);
    expect(prompt.length).toBe(2_000 + "\n\nTranscript:\n".length + 12_000);
  });

  it("stops waiting on a model that does not answer, and tells it so", async () => {
    let stopped = false;
    const botText = (_botId: string, _prompt: string, signal: AbortSignal) => new Promise<string | null>(() => { signal.addEventListener("abort", () => { stopped = true; }); });
    expect(await callSummary({ botText, summaryMs: 30 }, "bot_local", { instruction: "Summarize.", text: "user: hello" })).toBeNull();
    expect(stopped).toBe(true);
  });
});
