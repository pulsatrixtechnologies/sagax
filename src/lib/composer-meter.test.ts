// The rules of the message bar's context and plan rings (#5372, #10385). A
// measure with no data is absent, never at zero. Who can serve and the sum of
// the accounts are src/lib/usage-pill.test.ts (#5406); what is drawn is
// src/components/ComposerMeter.dom.test.ts.
import { describe, expect, it } from "vitest";

import { accountRowName } from "./plan-usage";
import { contextHalf, meterTone, planLead, relayAccount, shareText, tokensText, unmeasuredBecause } from "./composer-meter";
import { setLocale } from "./i18n";
import type { UsageAccount } from "./usage-pill";

const usage = (tokens: number, size?: number) => ({ turns: 3, input: 10, output: 5, context: { tokens, ...(size ? { window: size } : {}) } }) as never;

describe("the context half", () => {
  it("is the share of the model's window this conversation uses, with the tokens of its detail", () => {
    expect(contextHalf(usage(84_000, 200_000), [])).toEqual({ percent: 42, tokens: 84_000, window: 200_000 });
  });

  it("is absent when the engine gives no window, when nothing was measured, and once the thread was compacted after its last reading", () => {
    expect(contextHalf(usage(84_000), [])).toBeNull();
    expect(contextHalf(undefined, [])).toBeNull();
    expect(contextHalf(usage(0, 200_000), [])).toBeNull();
    expect(contextHalf(usage(84_000, 200_000), [{ role: "bot", kind: "text" }, { role: "bot", kind: "compaction" }] as never)).toBeNull();
  });
});

describe("why there is no figure", () => {
  it("the next reply brings one, unless the engine answered without a window", () => {
    expect(unmeasuredBecause(undefined, [])).toBe("next");
    expect(unmeasuredBecause(usage(84_000), [])).toBe("never");
    expect(unmeasuredBecause({ turns: 3, input: 1, output: 1 } as never, [])).toBe("never");
    expect(unmeasuredBecause(usage(84_000, 200_000), [{ role: "bot", kind: "compaction" }] as never)).toBe("next");
  });
});

describe("one tone for the figure, the ring and the bar", () => {
  it("amber from 75%, red once full or stopped; two rings turn red from 90%", () => {
    expect([74, 75, 90, 99].map((percent) => meterTone(percent, false, false))).toEqual(["quiet", "warning", "warning", "warning"]);
    expect([74, 75, 89, 90].map((percent) => meterTone(percent, false, true))).toEqual(["quiet", "warning", "warning", "danger"]);
    expect(meterTone(20, true, false)).toBe("danger");
    expect(meterTone(null, false, true)).toBe("quiet");
  });
});

describe("the account the plan's ring stands for", () => {
  const account = (id: string, weekly: number | null, over: Partial<UsageAccount> = {}): UsageAccount => ({
    id, name: id, provider: "Claude", account: id, plan: "Max", fiveHour: null, weekly, hours: 5, serving: false, blocked: false, backAt: null, driver: "claude", ...over,
  });
  it("is the one that serves, never a mean; the roomiest free one of its provider once it refuses work", () => {
    const list = [account("a", 40, { serving: true }), account("b", 90)];
    expect(planLead(list, { blocked: false }, false)).toMatchObject({ account: { id: "a" }, window: { percent: 40 }, relay: false });
    const stopped = [account("a", 100, { serving: true, blocked: true }), account("codex", 1, { provider: "Codex" }), account("b", 60), account("c", 20)];
    expect(relayAccount(stopped)?.id).toBe("c");
    expect(planLead(stopped, { blocked: false }, false)).toMatchObject({ account: { id: "c" }, window: { percent: 20 }, tone: "quiet", relay: true });
    expect(planLead(stopped.slice(0, 1), { blocked: true }, false)).toMatchObject({ account: { id: "a" }, tone: "danger", relay: false });
    expect(planLead([], null, false)).toBeNull();
  });
  it("never rounds up to 100 before the limit is full", () => {
    expect(planLead([account("a", 99.7, { serving: true })], { blocked: false }, false)?.window?.percent).toBe(99);
  });
});

describe("the figures in words", () => {
  it("a part to the unit, tokens in the reader's own decimals", () => {
    setLocale("en");
    expect([shareText(89_300, 200_000), shareText(400, 200_000), shareText(0, 200_000)]).toEqual(["45%", "<\u00a01%", "0%"]);
    expect(tokensText(89_300)).toBe("89.3k");
    setLocale("fr");
    expect([tokensText(89_300), tokensText(116_000), tokensText(950)]).toEqual(["89,3\u00a0k", "116\u00a0k", "950"]);
    setLocale("en");
  });
});

describe("D-20261125-015: an account reads with its provider", () => {
  it("names the provider before the account's own name, once", () => {
    expect(accountRowName({ driver: "claude", name: "ada@acme.test" })).toBe("Claude · ada@acme.test");
    expect(accountRowName({ driver: "claude", name: "Claude" })).toBe("Claude");
    expect(accountRowName({ driver: "claude", name: "Claude (API key)" })).toBe("Claude (API key)");
    expect(accountRowName({ driver: "other", name: "Nimbus" })).toBe("Nimbus");
  });
});
