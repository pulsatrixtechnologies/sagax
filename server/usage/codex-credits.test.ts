// #9728: the ChatGPT credit balance of the Codex account in use. Zero and
// "not returned" are two different states.
import { beforeEach, describe, expect, it } from "vitest";
import { clearPlanUsageCache, loadPlanUsage, parseCodexUsage, type PlanAccount } from "./plan-usage.ts";

const balanceOf = (credits: unknown) => parseCodexUsage({ plan_type: "plus", credits }).creditBalance;

describe("Codex credit balance", () => {
  it("reads the balance the provider returns, zero included", () => {
    expect(balanceOf({ has_credits: false, unlimited: false, balance: "0" })).toBe(0);
    expect(balanceOf({ has_credits: true, unlimited: false, balance: "12.50" })).toBe(12.5);
    expect(balanceOf({ has_credits: true, unlimited: false, balance: 7 })).toBe(7);
  });

  it.each([
    ["no credits block", undefined],
    ["a null block", null],
    ["no balance", { has_credits: false, unlimited: false }],
    ["a null balance", { has_credits: false, unlimited: false, balance: null }],
    ["an empty balance", { balance: "  " }],
    ["a balance that is not a number", { balance: "none" }],
    ["a negative balance", { balance: "-1" }],
    ["unlimited credits", { has_credits: true, unlimited: true, balance: "0" }],
  ])("keeps %s unknown, never zero", (_name, credits) => {
    expect(balanceOf(credits)).toBeNull();
  });
});

describe("switching between Codex accounts", () => {
  beforeEach(() => clearPlanUsageCache());

  it("keeps a zero balance and no data distinct", async () => {
    const account = (id: string): PlanAccount => ({ id, name: id, driver: "codex", environment: { CODEX_HOME: `/logins/${id}` } });
    const read = async (id: string) => {
      const report = await loadPlanUsage({
        accounts: [account(id)],
        now: 1_000,
        credentials: { read: (entry) => ({ token: entry.id, accountId: entry.id, expired: false }) },
        fetch: async (_url, init) => {
          const body = init?.headers?.["ChatGPT-Account-Id"] === "empty"
            ? { plan_type: "plus", credits: { has_credits: false, unlimited: false, balance: "0" } }
            : { plan_type: "plus" };
          return { ok: true, status: 200, text: async () => JSON.stringify(body) };
        },
      });
      return report.providers[0]!.creditBalance;
    };
    expect(await read("empty")).toBe(0);
    expect(await read("silent")).toBeNull();
    expect(await read("empty")).toBe(0);
  });
});
