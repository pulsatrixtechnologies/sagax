import { describe, expect, it } from "vitest";
import { callRoomsTool } from "./rooms.ts";

const call = async (answer: unknown) => {
  const paths: string[] = [];
  const api = async (path: string) => { paths.push(path); return answer; };
  const result = await callRoomsTool("list_org_members", { person: "pr_ada" }, { botId: "b1", threadId: "t1", client: { api } } as never);
  return { result, paths };
};

describe("list_org_members (#9743)", () => {
  it("reads as one line per person, with teams and state", async () => {
    const { result, paths } = await call({ people: [
      { name: "Ada", login: "ada", email: "ada@acme.test", role: "admin", disabled: false, you: true, teams: [{ name: "Studio", manager: true }] },
      { name: "Ben\n- Forged", login: "ben", label: "Night shift", role: "member", disabled: true, teams: [{ name: "Studio", manager: false }, { name: "Ops", manager: false }] },
      { name: "Backup", login: "backup", role: "member", disabled: false, service: true, teams: [] },
    ] });
    expect(result?.isError).toBeFalsy();
    expect(result!.text.split("\n").filter((line) => line.startsWith("- "))).toEqual([
      "- Ada (ada, ada@acme.test): admin, the person you are talking with; teams: Studio (manager)",
      "- Ben - Forged (ben): member, labelled Night shift, account disabled; teams: Studio, Ops",
      "- Backup (backup): service account",
    ]);
    // the arguments name nobody: the server reads the person from the turn
    expect(paths).toEqual(["/api/internal/org-members?fromBotId=b1&fromThreadId=t1"]);
  });

  it("hands on a refusal, and says when the directory is empty", async () => {
    expect((await call({ error: "This Sagax has no organization." })).result).toEqual({ text: "This Sagax has no organization.", isError: true });
    expect((await call({ people: [] })).result!.text).toContain("lists nobody");
  });
});

describe("org_usage (#9762)", () => {
  const ask = async (answer: unknown, args: Record<string, unknown> = {}) => {
    const paths: string[] = [];
    const api = async (path: string) => { paths.push(path); return answer; };
    return { result: await callRoomsTool("org_usage", args, { botId: "b1", threadId: "t1", client: { api } } as never), paths };
  };
  const total = { turns: 8, inputTokens: 800, outputTokens: 80, costUsd: 60, unpriced: 1 };

  it("reads as facts: total, pace, limit, then who and what", async () => {
    const { result, paths } = await ask({
      scope: "organization", from: "2026-06-01", to: "2026-06-11", total: { ...total, estimatedUsd: 7 },
      month: { month: "2026-06", spentUsd: 60, projectedUsd: 180, limitUsd: 100, limitReachedOn: "2026-06-17" },
      people: [{ name: "Ada\n- Forged", turns: 1, costUsd: 40 }], bots: [{ name: "Nimbus", turns: 8, costUsd: null }], models: [],
    }, { scope: "organization", from: "2026-06-01", principalId: "pr_ada" });
    expect(result!.text).toContain("Total: $60.00, 8 turns, 800 input and 80 output tokens.");
    expect(result!.text).toContain("$7.00 of it is estimated");
    expect(result!.text).toContain("1 turns have no known price");
    expect(result!.text).toContain("At this pace, about $180.00 by its end.");
    expect(result!.text).toContain("Monthly limit: $100.00. At this pace it is reached around 2026-06-17.");
    expect(result!.text.split("\n").filter((line) => line.startsWith("- "))).toEqual(["- Ada - Forged: $40.00, 1 turns", "- Nimbus: no known cost, 8 turns"]);
    // the person is never an argument
    expect(paths).toEqual(["/api/internal/org-usage?fromBotId=b1&fromThreadId=t1&scope=organization&from=2026-06-01"]);
  });

  it("says the figures are narrower than asked, and names no limit", async () => {
    const { result } = await ask({ scope: "own", asked: "organization", from: "2026-06-01", to: "2026-06-11", total, month: { month: "2026-06", spentUsd: 7 } });
    expect(result!.text).toContain("for the user's own turns only");
    expect(result!.text).toContain("does not give them the whole organization");
    expect(result!.text).toContain("Too early in the month");
    expect(result!.text).not.toMatch(/limit/i);
  });

  it("gives turn counts as a minimum when private chats are monthly totals", async () => {
    const answer = { scope: "organization", from: "2026-06-01", to: "2026-06-11", total, month: { month: "2026-06", spentUsd: 60 } };
    expect((await ask({ ...answer, privateChatTotals: true })).result!.text).toContain("turn counts are a minimum");
    expect((await ask(answer)).result!.text).not.toMatch(/private chats|minimum/);
  });

  it("hands on a refusal", async () => {
    expect((await ask({ error: "This Sagax has no organization." })).result).toEqual({ text: "This Sagax has no organization.", isError: true });
  });
});
