import { describe, expect, it } from "vitest";
import {
  GROUP_GOAL_CONTROL_CLOSE,
  GROUP_GOAL_CONTROL_OPEN,
  GROUP_GOAL_MAX_TURNS,
  groupGoalAssignmentKey,
  groupGoalCompletionTurnId,
  groupGoalCoordinatorInstructions,
  parseGroupGoalDecision,
  resolveGroupGoalMember,
  selectGroupGoalCoordinator,
} from "./group-goal-run.ts";
import {
  emptyGroupGoalLedgers,
  TASK_LEDGER_LIMITS,
  updateTaskLedger,
} from "./group-goal-ledgers.ts";

const members = [
  { id: "scout-id", name: "Scout" },
  { id: "chief-id", name: "Miso", chiefOfStaff: true },
  { id: "old-id", name: "Old", hidden: true },
];

describe("group goal runs", () => {
  it("keeps the bound provider identity when a completion event omits its turn id", () => {
    expect(groupGoalCompletionTurnId(undefined, "bound-turn")).toBe("bound-turn");
    expect(groupGoalCompletionTurnId("event-turn", "bound-turn")).toBe("event-turn");
  });

  it("strips and validates a coordinator decision", () => {
    const parsed = parseGroupGoalDecision(
      `I am asking Scout to verify it.\n${GROUP_GOAL_CONTROL_OPEN}`
      + `{"status":"continue","next":"@Scout","instruction":"Verify the release","detail":"Draft ready"}`
      + GROUP_GOAL_CONTROL_CLOSE,
    );
    expect(parsed.visibleText).toBe("I am asking Scout to verify it.");
    expect(parsed.decision).toEqual({
      status: "continue",
      next: "@Scout",
      instruction: "Verify the release",
      detail: "Draft ready",
    });
  });

  it("fails closed on incomplete or malformed decisions", () => {
    expect(parseGroupGoalDecision("ordinary reply")).toEqual({ visibleText: "ordinary reply", decision: null });
    expect(parseGroupGoalDecision(
      `${GROUP_GOAL_CONTROL_OPEN}{"status":"continue","next":"Scout"}${GROUP_GOAL_CONTROL_CLOSE}`,
    ).decision).toBeNull();
    expect(parseGroupGoalDecision(
      `${GROUP_GOAL_CONTROL_OPEN}{not json}${GROUP_GOAL_CONTROL_CLOSE}`,
    ).decision).toBeNull();
    expect(parseGroupGoalDecision(
      `Safe update\n${GROUP_GOAL_CONTROL_OPEN}{"status":"continue"}`,
    )).toEqual({ visibleText: "Safe update", decision: null });
  });

  it("removes every private envelope while the last complete one controls", () => {
    const parsed = parseGroupGoalDecision(
      `First\n${GROUP_GOAL_CONTROL_OPEN}{"status":"blocked","detail":"old"}${GROUP_GOAL_CONTROL_CLOSE}`
      + `\nFinal\n${GROUP_GOAL_CONTROL_OPEN}{"status":"completed","detail":"done"}${GROUP_GOAL_CONTROL_CLOSE}`,
    );
    expect(parsed.visibleText).toBe("First\n\nFinal");
    expect(parsed.decision).toEqual({ status: "completed", detail: "done" });
  });

  it("honors an explicit active lead, then an in-room Chief", () => {
    expect(selectGroupGoalCoordinator(members, { kind: "member", botId: "scout-id" })?.id).toBe("scout-id");
    expect(selectGroupGoalCoordinator(members, { kind: "everyone" })?.id).toBe("chief-id");
    expect(selectGroupGoalCoordinator(members, { kind: "member", botId: "old-id" })?.id).toBe("chief-id");
  });

  it("resolves only an exact active room member", () => {
    expect(resolveGroupGoalMember("@SCOUT", members)?.id).toBe("scout-id");
    expect(resolveGroupGoalMember("chief-id", members)?.name).toBe("Miso");
    expect(resolveGroupGoalMember("Old", members)).toBeNull();
    expect(resolveGroupGoalMember("Sco", members)).toBeNull();
    expect(resolveGroupGoalMember("Scout", [
      ...members,
      { id: "other-scout", name: "Scout" },
    ])).toBeNull();
    expect(resolveGroupGoalMember("other-scout", [
      ...members,
      { id: "other-scout", name: "Scout" },
    ])?.id).toBe("other-scout");
  });

  it("normalizes repeated assignments for no-progress detection", () => {
    expect(groupGoalAssignmentKey("scout-id", "  Verify   THE release "))
      .toBe(groupGoalAssignmentKey("scout-id", "verify the release"));
  });

  it("reserves the final bounded turn for coordinator evaluation", () => {
    expect(GROUP_GOAL_MAX_TURNS % 2).toBe(1);
  });
});

describe("parseGroupGoalDecision tolerant recovery", () => {
  const O = GROUP_GOAL_CONTROL_OPEN;
  const C = GROUP_GOAL_CONTROL_CLOSE;

  it("recovers a complete continue decision whose close tag never arrived", () => {
    const parsed = parseGroupGoalDecision(
      `Scout is on it.\n${O}{"status":"continue","next":"Scout","instruction":"Verify the release","detail":"Draft ready"}`,
    );
    expect(parsed.decision).toEqual({
      status: "continue",
      next: "Scout",
      instruction: "Verify the release",
      detail: "Draft ready",
    });
    expect(parsed.visibleText).toBe("Scout is on it.");
  });

  it("recovers a decision closed by an escaped close tag", () => {
    const parsed = parseGroupGoalDecision(
      `Done.\n${O}{"status":"completed","detail":"Shipped"}<\\/openmaus-goal>`,
    );
    expect(parsed.decision).toEqual({ status: "completed", detail: "Shipped" });
  });

  it("recovers a decision when trailing prose follows the JSON before a present close tag", () => {
    const parsed = parseGroupGoalDecision(
      `${O}{"status":"continue","next":"Scout","instruction":"Verify","detail":"ok"} please proceed ${C}`,
    );
    expect(parsed.decision).toEqual({ status: "continue", next: "Scout", instruction: "Verify", detail: "ok" });
  });

  it("still fails closed on a genuinely truncated JSON object", () => {
    expect(parseGroupGoalDecision(`${O}{"status":"continue","next":"Sc`)).toEqual({
      visibleText: "",
      decision: null,
    });
  });

  it("does not recover when two open tags are present and no close tag arrived", () => {
    const text =
      `Example: ${O}{"status":"continue","next":"X","instruction":"Y","detail":"Z"}\n`
      + `Real: ${O}{"status":"completed","detail":"Done here"`;
    expect(parseGroupGoalDecision(text).decision).toBeNull();
  });

  it("rejects a reply that carries a second decision object after the first", () => {
    expect(
      parseGroupGoalDecision(
        `${O}{"status":"continue","next":"Scout","instruction":"Send"} {"status":"blocked","detail":"Do not send"}${C}`,
      ).decision,
    ).toBeNull();
  });

  it("does not accept a lone quoted example written mid-line without a close tag", () => {
    expect(
      parseGroupGoalDecision(`Example: ${O}{"status":"completed","detail":"done"}`).decision,
    ).toBeNull();
  });
});

describe("groupGoalCoordinatorInstructions harness note", () => {
  const base = {
    goal: "Ship the release notes",
    members: [{ id: "lead", name: "Lead" }, { id: "scout", name: "Scout" }],
    turn: 3,
    maxTurns: 13,
    remainingTurns: 10,
  };

  it("renders a harness note on its own line, before the ledger guidance", () => {
    const lines = groupGoalCoordinatorInstructions({ ...base, note: "Scout stayed busy for 30 minutes" }).split("\n");
    const noteAt = lines.indexOf("Harness note: Scout stayed busy for 30 minutes");
    const ledgerAt = lines.findIndex((line) =>
      line.startsWith("Use the conversation as the progress ledger") || line.startsWith("Your plan"));
    expect(noteAt).toBeGreaterThan(-1);
    expect(ledgerAt).toBeGreaterThan(noteAt);
  });

  it("omits the note line entirely when there is nothing to report", () => {
    expect(groupGoalCoordinatorInstructions(base)).not.toContain("Harness note:");
  });

  it("falls back to the conversation ledger when no ledgers are passed", () => {
    expect(groupGoalCoordinatorInstructions(base)).toContain("Use the conversation as the progress ledger.");
  });

  it("shows the lead its own plan, its facts and one progress line", () => {
    const ledgers = emptyGroupGoalLedgers();
    ledgers.task = updateTaskLedger(ledgers.task, {
      plan: ["Reproduce the failure", "Ask Scout for the logs"],
      facts: ["Ada reproduced it on the fixture"],
    });
    const text = groupGoalCoordinatorInstructions({ ...base, ledgers });
    expect(text.indexOf("Your plan")).toBeGreaterThan(-1);
    expect(text).toContain("1. Reproduce the failure");
    expect(text).toContain("Ada reproduced it on the fixture");
    expect(text).toContain("making ground");
    expect(text).not.toContain("Use the conversation as the progress ledger.");
  });

  it("tells the lead to change course on the round the harness dropped a repeated assignment", () => {
    const text = groupGoalCoordinatorInstructions({ ...base, ledgers: emptyGroupGoalLedgers(), replan: true });
    expect(text).toContain("write a NEW plan");
    expect(text).toContain("Repeating the last assignment stalls the goal again.");
  });

  it("names the optional plan and facts fields in the envelope example", () => {
    const text = groupGoalCoordinatorInstructions(base);
    expect(text).toContain(`"plan":["Your ordered steps"],"facts":["What you established or checked yourself"]`);
    expect(text).toContain('"plan" and "facts" are optional');
  });

  it("never lets a teammate's report count toward completion by itself (review of #5708)", () => {
    const text = groupGoalCoordinatorInstructions(base);
    expect(text).toContain("present in the conversation or in the facts you established");
    expect(text).toContain("A teammate's report is that teammate's own account, not verification: it never completes the goal by itself.");
    expect(text).not.toContain("What you or a teammate has established");
  });
});

describe("task ledger lines the lead sends in its envelope (#5656)", () => {
  const envelope = (payload: string) => parseGroupGoalDecision(`Working.\n${GROUP_GOAL_CONTROL_OPEN}${payload}${GROUP_GOAL_CONTROL_CLOSE}`);

  it("carries the plan and the facts of the round", () => {
    const decision = envelope(
      `{"status":"continue","next":"Scout","instruction":"Read the logs","detail":"Reproduced",`
      + `"plan":["Read the logs","Fix the parser","Ship the note"],"facts":["Ada reproduced it on the fixture"]}`,
    ).decision;
    expect(decision).toMatchObject({
      status: "continue",
      plan: ["Read the logs", "Fix the parser", "Ship the note"],
      facts: ["Ada reproduced it on the fixture"],
    });
  });

  it("keeps the decision when an optional ledger field is malformed", () => {
    expect(envelope(`{"status":"continue","next":"Scout","instruction":"Read the logs","plan":7}`).decision)
      .toMatchObject({ status: "continue", next: "Scout" });
    expect(envelope(`{"status":"continue","next":"Scout","instruction":"Read the logs","facts":"Ada proved it"}`).decision)
      .toMatchObject({ status: "continue", facts: ["Ada proved it"] });
    expect(envelope(
      `{"status":"continue","next":"Scout","instruction":"Read the logs","plan":["Read the logs",""]}`,
    ).decision).toMatchObject({ status: "continue", plan: ["Read the logs"] });
  });

  it("bounds the ledger lines it takes from the lead", () => {
    const many = Array.from({ length: TASK_LEDGER_LIMITS.plan + 9 }, (_, at) => `step ${at + 1}`);
    const parsed = envelope(
      `{"status":"continue","next":"Scout","instruction":"Read the logs","plan":${JSON.stringify(many)},`
      + `"facts":${JSON.stringify(["x".repeat(900)])}}`,
    ).decision;
    expect(parsed?.status).toBe("continue");
    const decision = parsed?.status === "continue" ? parsed : undefined;
    expect(decision?.plan).toHaveLength(TASK_LEDGER_LIMITS.plan);
    expect(decision?.facts?.[0]).toHaveLength(TASK_LEDGER_LIMITS.fact);
  });

  it("ignores ledger lines a finished goal no longer needs", () => {
    expect(envelope(`{"status":"completed","detail":"Shipped.","plan":["Ship the note"]}`).decision)
      .toEqual({ status: "completed", detail: "Shipped." });
  });
});
