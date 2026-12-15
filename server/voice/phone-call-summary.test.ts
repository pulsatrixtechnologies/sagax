// The summary of a phone call that spoke with its bot's own voice: the model
// the call ran on writes it, signed in as the person who was on the call is,
// under the voice rule, and nothing else is asked.
import { describe, expect, it, vi } from "vitest";

import { botOwnText, callSummary, voiceRuleServes, type BotTextHost, type RanOn, type SummaryCall } from "./phone-call-summary.ts";

type Rule = Parameters<typeof voiceRuleServes>[0];

/** The call as it was kept: the caller, the call's conversation and the model its turns ran on. */
const CALL: SummaryCall = { botId: "bot_shared", threadId: "thread_call", speaker: { principalId: "pr_caller" }, model: { instanceId: "engine-call", model: "call-model" } };
/** An organization server where nothing is allowed beyond a person's own account. */
const STRICT: Rule = { organization: true, credentialPolicy: () => ({}), orgMeansForMembers: () => false };

function host(overrides: { generateText?: unknown; refusal?: string; account?: { access?: unknown; ranOn?: RanOn }; personalOwner?: string; driverKind?: string } = {}) {
  const texts: Array<{ engine: string; prompt: string; options: Record<string, unknown> }> = [];
  const resolved: unknown[] = [];
  const engine = (instanceId: string) => ({
    instanceId, driverKind: overrides.driverKind ?? "demo-engine", ...(overrides.personalOwner ? { personalOwner: overrides.personalOwner } : {}),
    generateText: "generateText" in overrides ? overrides.generateText as never : async (prompt: string, options?: Record<string, unknown>) => { texts.push({ engine: instanceId, prompt, options: { ...options } }); return "The summary."; },
  });
  const engines: Record<string, ReturnType<typeof engine>> = { "engine-call": engine("engine-call"), "engine-now": engine("engine-now") };
  const made: BotTextHost = {
    // the bot as it is set NOW: another engine and model than the call ran on, owned by another person
    store: { bot: (botId) => (botId === "bot_shared" ? { id: botId, name: "Nimbus", modelSelection: { instanceId: "engine-now", model: "model-now" }, ownerPrincipalId: "pr_owner" } as never : undefined) },
    registry: { get: (instanceId) => engines[instanceId] },
    policyModelRefusal: () => overrides.refusal,
    backgroundUsage: (bot, used, purpose) => `usage:${(bot as { id: string }).id}:${(used as { instanceId: string }).instanceId}:${purpose}`,
    speakerAccess: async (bot, used, speaker, model, threadId) => {
      resolved.push({ bot: (bot as { id: string }).id, engine: used.instanceId, speaker, model, threadId });
      return overrides.account ?? { access: { via: "subscription" }, ranOn: { via: "subscription", payer: "member", payerPrincipalId: "pr_caller" } };
    },
  };
  return { made, texts, resolved };
}

describe("the model a call ran on, for one text", () => {
  it("is the engine and model the call kept, signed in as the caller in the call's conversation: the bot's settings of the moment and its owner decide nothing", async () => {
    const { made, texts, resolved } = host();
    const signal = new AbortController().signal;
    expect(await botOwnText(() => made, STRICT)(CALL, "Summarize.", signal)).toBe("The summary.");
    // the account is resolved for the person who was on the call, on the call's model and conversation
    expect(resolved).toEqual([{ bot: "bot_shared", engine: "engine-call", speaker: { origin: "person", principalId: "pr_caller" }, model: "call-model", threadId: "thread_call" }]);
    // and the text is written by the engine and model of the call, never the ones the bot is set to now
    expect(texts).toEqual([{ engine: "engine-call", prompt: "Summarize.", options: { signal, noThinking: true, maxTokens: 400, model: "call-model", access: { via: "subscription" }, onUsage: "usage:bot_shared:engine-call:call-summary" } }]);
    // a call that named no model: its engine's own default, never another engine's
    const plain = host();
    await botOwnText(() => plain.made, STRICT)({ ...CALL, model: { instanceId: "engine-call" } }, "Summarize.", signal);
    expect(plain.texts[0]!.options).not.toHaveProperty("model");
    expect(plain.texts[0]!.engine).toBe("engine-call");
  });

  it("writes nothing on an account the voice rule does not allow for that caller, and asks no other", async () => {
    const signal = new AbortController().signal;
    const refused: Array<{ access?: unknown; ranOn?: RanOn }> = [
      // the bot owner's account, for a caller the bot is shared with
      { access: {}, ranOn: { via: "subscription", payer: "owner", payerPrincipalId: "pr_owner" } },
      // the caller's own paid key, with no paid fallback permitted
      { access: {}, ranOn: { via: "byok", payer: "member", payerPrincipalId: "pr_caller" } },
      // the organization's means, which the administrator did not allow for members' voice
      { access: {}, ranOn: { via: "org-key", payer: "organization" } },
      { access: {}, ranOn: { via: "org-account", payer: "organization" } },
      { access: {}, ranOn: { via: "server", payer: "organization" } },
    ];
    for (const account of refused) {
      const { made, texts } = host({ account });
      expect(await botOwnText(() => made, STRICT)(CALL, "Summarize.", signal), JSON.stringify(account.ranOn)).toBeNull();
      expect(texts).toEqual([]);
    }
  });

  it("writes on the caller's paid key only through the paid fallback, and on the organization's means only when the administrator allows them and the caller holds the grant", async () => {
    const signal = new AbortController().signal;
    const paid = host({ account: { access: {}, ranOn: { via: "byok", payer: "member", payerPrincipalId: "pr_caller" } } });
    const policy = vi.fn(() => ({ paidKeyConfirmed: true }));
    expect(await botOwnText(() => paid.made, { ...STRICT, credentialPolicy: policy })(CALL, "Summarize.", signal)).toBe("The summary.");
    // the paid fallback is read for the caller, in the call's conversation
    expect(policy).toHaveBeenCalledWith({ principalId: "pr_caller" }, "thread_call");
    const org = { access: {}, ranOn: { via: "org-key", payer: "organization" } };
    const allowed = host({ account: org });
    expect(await botOwnText(() => allowed.made, { ...STRICT, orgMeansForMembers: () => true, serverKeyAllowed: (speaker) => speaker.principalId === "pr_caller" })(CALL, "Summarize.", signal)).toBe("The summary.");
    const notGranted = host({ account: org });
    expect(await botOwnText(() => notGranted.made, { ...STRICT, orgMeansForMembers: () => true, serverKeyAllowed: () => false })(CALL, "Summarize.", signal)).toBeNull();
    expect(notGranted.texts).toEqual([]);
  });

  it("needs no account for a model on the person's own computer, and serves the person's own model server", async () => {
    const signal = new AbortController().signal;
    // a local model: the turn's resolution names no account at all
    const local = host({ account: { access: { home: "own" } } });
    expect(await botOwnText(() => local.made, STRICT)(CALL, "Summarize.", signal)).toBe("The summary.");
    // the caller's own model server bills no key
    const own = host({ account: { access: { localKeyPrincipal: "pr_caller" }, ranOn: { via: "byok", payer: "member", payerPrincipalId: "pr_caller" } } });
    expect(await botOwnText(() => own.made, STRICT)(CALL, "Summarize.", signal)).toBe("The summary.");
    // another person's model server is not the caller's
    const theirs = host({ account: { access: { localKeyPrincipal: "pr_owner" }, ranOn: { via: "byok", payer: "owner", payerPrincipalId: "pr_owner" } } });
    expect(await botOwnText(() => theirs.made, STRICT)(CALL, "Summarize.", signal)).toBeNull();
  });

  it("writes on the organization's model server or the server's own local model only when the administrator allows the organization's means and the caller holds the grant", async () => {
    const signal = new AbortController().signal;
    // neither records an account, as the caller's own computer does not
    const unrecorded = { access: { home: "own" } };
    const on = (model: string): SummaryCall => ({ ...CALL, model: { instanceId: "engine-call", model } });
    for (const model of ["px-org-lab/chat-model", "ollama/llama3"]) {
      const strict = host({ account: unrecorded, driverKind: "piAgent" });
      expect(await botOwnText(() => strict.made, STRICT)(on(model), "Summarize.", signal), model).toBeNull();
      expect(strict.texts).toEqual([]);
      const notGranted = host({ account: unrecorded, driverKind: "piAgent" });
      expect(await botOwnText(() => notGranted.made, { ...STRICT, orgMeansForMembers: () => true, serverKeyAllowed: () => false })(on(model), "Summarize.", signal), model).toBeNull();
      const allowed = host({ account: unrecorded, driverKind: "piAgent" });
      expect(await botOwnText(() => allowed.made, { ...STRICT, orgMeansForMembers: () => true, serverKeyAllowed: (speaker) => speaker.principalId === "pr_caller" })(on(model), "Summarize.", signal), model).toBe("The summary.");
    }
    // the caller's own model server is the caller's own means
    const own = host({ account: unrecorded, driverKind: "piAgent" });
    expect(await botOwnText(() => own.made, STRICT)(on("px-own-lab/chat-model"), "Summarize.", signal)).toBe("The summary.");
  });

  it("waives the paid fallback only on an engine of the caller's own, never on another person's", async () => {
    const signal = new AbortController().signal;
    const byok = { access: {}, ranOn: { via: "byok", payer: "member", payerPrincipalId: "pr_caller" } };
    const theirs = host({ account: byok, personalOwner: "pr_owner" });
    expect(await botOwnText(() => theirs.made, STRICT)(CALL, "Summarize.", signal)).toBeNull();
    const mine = host({ account: byok, personalOwner: "pr_caller" });
    expect(await botOwnText(() => mine.made, STRICT)(CALL, "Summarize.", signal)).toBe("The summary.");
  });

  it("reads the voice rule as the call's voice does", async () => {
    const call = { speaker: { principalId: "pr_caller" }, threadId: "thread_call" };
    // a solo server is the person's own computer and means
    expect(await voiceRuleServes({ organization: false }, call, { via: "byok", payer: "owner", payerPrincipalId: "pr_owner" })).toBe(true);
    expect(await voiceRuleServes(STRICT, call, undefined)).toBe(true);
    // no account recorded, on the organization's own means: only as the administrator allows
    expect(await voiceRuleServes(STRICT, call, undefined, false, true)).toBe(false);
    expect(await voiceRuleServes({ ...STRICT, orgMeansForMembers: () => true }, call, undefined, false, true)).toBe(true);
    expect(await voiceRuleServes({ organization: false }, call, undefined, false, true)).toBe(true);
    expect(await voiceRuleServes(STRICT, call, { via: "subscription", payer: "member", payerPrincipalId: "PR_Caller " })).toBe(true);
    expect(await voiceRuleServes(STRICT, call, { via: "subscription", payer: "member" })).toBe(false);
    // no policy to read: the paid key is not permitted
    expect(await voiceRuleServes({ organization: true }, call, { via: "byok", payer: "member", payerPrincipalId: "pr_caller" })).toBe(false);
  });

  it("gives nothing when no model was kept for the call, or its engine has no such call, may not serve, or is gone: no other engine is tried", async () => {
    const signal = new AbortController().signal;
    for (const made of [host({ generateText: undefined }), host({ refusal: "turned off by the organization" })]) {
      expect(await botOwnText(() => made.made, STRICT)(CALL, "Summarize.", signal)).toBeNull();
      expect(made.texts).toEqual([]);
      expect(made.resolved).toEqual([]);
    }
    const { made, texts } = host();
    expect(await botOwnText(() => made, STRICT)({ ...CALL, model: undefined }, "Summarize.", signal)).toBeNull();
    expect(await botOwnText(() => made, STRICT)({ ...CALL, model: { instanceId: "engine-gone", model: "m" } }, "Summarize.", signal)).toBeNull();
    expect(await botOwnText(() => made, STRICT)({ ...CALL, botId: "bot_unknown" }, "Summarize.", signal)).toBeNull();
    // the engine the bot is set to now is never asked in its place
    expect(texts).toEqual([]);
  });
});

describe("the summary the line asked for", () => {
  it("gives the model the line's instruction and what was said, bounded, and trims what comes back", async () => {
    const botText = vi.fn(async () => `  ${"s".repeat(5_000)}  `);
    const written = await callSummary({ botText }, CALL, { instruction: ` ${"i".repeat(3_000)} `, text: `${"old ".repeat(4_000)}the end` });
    expect(written).toHaveLength(4_000);
    const [call, prompt] = botText.mock.calls[0] as unknown as [SummaryCall, string];
    expect(call).toBe(CALL);
    expect(prompt.startsWith(`${"i".repeat(2_000)}\n\nTranscript:\n`)).toBe(true);
    // the end of a long call is kept, as the line keeps it for its own summaries
    expect(prompt.endsWith("the end")).toBe(true);
    expect(prompt.length).toBe(2_000 + "\n\nTranscript:\n".length + 12_000);
  });

  it("stops waiting on a model that does not answer, and tells it so; a model that fails gives nothing", async () => {
    let stopped = false;
    const botText = (_call: SummaryCall, _prompt: string, signal: AbortSignal) => new Promise<string | null>(() => { signal.addEventListener("abort", () => { stopped = true; }); });
    expect(await callSummary({ botText, summaryMs: 30 }, CALL, { instruction: "Summarize.", text: "user: hello" })).toBeNull();
    expect(stopped).toBe(true);
    expect(await callSummary({ botText: async () => { throw new Error("the sign-in was refused"); } }, CALL, { instruction: "Summarize.", text: "user: hello" })).toBeNull();
  });
});
