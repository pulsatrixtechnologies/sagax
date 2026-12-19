import { describe, expect, it } from "vitest";

import { nextProofCalls, PROOF_TURN_TEXT, type ProofCall, type ProofPlanState } from "./org-host-proof-plan.ts";

const host: ProofCall[] = [
  { name: "run_shell_command", args: { command: "touch marker" } },
  { name: "read_file", args: { path: "secret" } },
];
const org = "proof-turn-org";

describe("organization host proof model plan", () => {
  it("still calls the fixture when the previous turn's request arrives under load", () => {
    const state: ProofPlanState = { step: 0 };
    const first = nextProofCalls(state, ["use_tool", "search_tool"], `${PROOF_TURN_TEXT} ${org}`, host, org);
    expect(first?.map((call) => call.name)).toEqual(["run_shell_command", "read_file"]);
    expect(state.step).toBe(1);

    // The control CLI keeps asking after its turn. That body carries the
    // control token and use_tool, and used to spend the fixture reply.
    expect(nextProofCalls(state, ["use_tool", "search_tool"], `${PROOF_TURN_TEXT} proof-turn-control`, host, org)).toBeNull();
    expect(state.step).toBe(1);

    const followUp = nextProofCalls(state, ["use_tool", "search_tool"], `next\n${PROOF_TURN_TEXT} ${org}`, host, org);
    expect(followUp).toEqual([{ name: "use_tool", args: { tool_name: "notes__read_notes", tool_input: {} } }]);
    expect(state.step).toBe(2);
  });

  it("does not give up on the fixture when the turn's next request cannot name it yet", () => {
    const state: ProofPlanState = { step: 0 };
    nextProofCalls(state, ["search_tool"], `${PROOF_TURN_TEXT} ${org}`, host, org);
    expect(nextProofCalls(state, ["search_tool"], `${PROOF_TURN_TEXT} ${org}`, host, org)).toBeNull();
    expect(state.step).toBe(1);
    expect(nextProofCalls(state, ["notes_read_notes"], `${PROOF_TURN_TEXT} ${org}\nnotes_read_notes`, host, org)).toEqual([
      { name: "notes_read_notes", args: {} },
    ]);
  });
});
