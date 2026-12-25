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
