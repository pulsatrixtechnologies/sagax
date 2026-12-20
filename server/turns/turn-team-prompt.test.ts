// D-20261210-015: within one conversation the stable half of the prompt is
// the same bytes from turn to turn, whatever the kind of turn. Measured on a
// hosted server: 13 of 15 person turns that followed a teammate's turn in the
// same conversation changed the stable half (+3.2 KB, the team roster), and
// each change relaunched Claude Code and re-wrote the whole conversation.
import { describe, expect, it } from "vitest";

import { approvalLevelPrompt } from "../approvals/approval-level-prompt.ts";
import { chiefOfStaffSystemPrompt } from "../chief-of-staff.ts";
import { devPodsPrompt } from "../dev-pods-prompt.ts";
import { mcpStartingPrompt } from "../github/github-mcp-token.ts";
import { peerRosterSystemPrompt, roomPeerRosterSystemPrompt, type RosterMember } from "../peers/peer-roster.ts";
import { buildSystemPrompt, CLAUDE_REUSE_VOLATILE_SECTIONS, LEARN_PROMPT, mcpPromptParts, type PromptPart } from "../system-prompt.ts";
import { turnTeamPrompts, type TeamPromptTurn } from "./turn-team-prompt.ts";

const TEAM: RosterMember[] = [{ id: "wren", name: "Wren", title: "Package checks" }, { id: "ivy", name: "Ivy", title: "Invoices" }];
const TEXT = {
  chief: (canDelegate: boolean) => chiefOfStaffSystemPrompt("chief", [{ id: "chief", name: "Chief", chiefOfStaff: true }, ...TEAM], canDelegate),
  roster: (bounded: boolean) => peerRosterSystemPrompt(TEAM, bounded),
  learn: LEARN_PROMPT,
};
const PERSON: TeamPromptTurn = { agents: true, chief: false, peers: TEAM.length, boundedCoordination: true, peerHop: false, automation: false, skillAuthoring: true, skillAuthoringOffered: true };
// what start-turn-prepare-* computes for a teammate's turn one hop away
const TEAMMATE: TeamPromptTurn = { ...PERSON, boundedCoordination: false, peerHop: true, skillAuthoring: false };

/** The direct turn's stable and volatile halves on Claude, from the production builder. */
const claudeHalves = (parts: PromptPart[]) => buildSystemPrompt("You are Editor.", "Be brief.", parts, CLAUDE_REUSE_VOLATILE_SECTIONS);

describe("one stable half per conversation (D-20261210-015)", () => {
  it.each(["direct", "peer", "primary", "room"])("refreshes the %s roster without changing stable bytes", (kind) => {
    const build = (name: string) => {
      const peers = [{ id: "review", name, title: "Review" }];
      const bot = { id: "editor", name: "Editor", chiefOfStaff: kind === "primary" };
      const turn = kind === "peer" ? TEAMMATE : PERSON;
      const { coordination } = turnTeamPrompts({ ...turn, chief: bot.chiefOfStaff, peers: peers.length }, {
        chief: (delegate) => chiefOfStaffSystemPrompt(bot.id, [bot, ...peers], delegate),
        roster: (bounded) => kind === "room" ? roomPeerRosterSystemPrompt(peers) : peerRosterSystemPrompt(peers, bounded),
        learn: LEARN_PROMPT,
      });
      return claudeHalves([{ id: "coordination", label: "Team", text: ` ${coordination}` }]);
    };
    const first = build("ReviewAlpha");
    const next = build("ReviewBeta");
    expect(Buffer.from(next.stable).equals(Buffer.from(first.stable))).toBe(true);
    expect(next.stable).toContain("coordinate_bots");
    expect(first.volatile).toContain("ReviewAlpha");
    expect(next.volatile).toContain("ReviewBeta");
    expect(next.text).not.toContain("ReviewAlpha");
  });

  it("gives a teammate's turn the team roster and skill-authoring words of the person's turns", () => {
    expect(turnTeamPrompts(TEAMMATE, TEXT)).toEqual(turnTeamPrompts(PERSON, TEXT));
    expect(turnTeamPrompts(TEAMMATE, TEXT).coordination).toContain("Wren");
    expect(turnTeamPrompts({ ...TEAMMATE, chief: true }, TEXT)).toEqual(turnTeamPrompts({ ...PERSON, chief: true }, TEXT));
    // what a turn without the agents server, a routine or a lone bot gets is unchanged
    expect(turnTeamPrompts({ ...PERSON, agents: false }, TEXT).coordination).toBe("");
    expect(turnTeamPrompts({ ...PERSON, peers: 0 }, TEXT).coordination).toBe("");
    expect(turnTeamPrompts({ ...PERSON, skillAuthoring: false, skillAuthoringOffered: false }, TEXT).learn).toBe("");
    expect(turnTeamPrompts({ ...TEAMMATE, automation: true }, TEXT).coordination).toBe(peerRosterSystemPrompt(TEAM, false));
  });

  it("keeps the same stable bytes for a person's turn, a teammate's turn and the person's next turn", () => {
    const parts = (turn: TeamPromptTurn, level: "custom" | "auto", devices: boolean): PromptPart[] => {
      const team = turnTeamPrompts(turn, TEXT);
      return [
        { id: "approval-level", label: "Approval level", text: approvalLevelPrompt(level) },
        { id: "coordination", label: "Team", text: ` ${team.coordination}` },
        { id: "learn", label: "Skill authoring", text: team.learn },
        { id: "dev-pods", label: "Coding view", text: devPodsPrompt(devices) },
      ];
    };
    // a teammate's turn runs a Custom bot at Approve for me; the coding view follows the last device
    const person = claudeHalves(parts(PERSON, "custom", true));
    const teammate = claudeHalves(parts(TEAMMATE, "auto", false));
    const next = claudeHalves(parts(PERSON, "custom", true));
    expect(teammate.stable).toBe(person.stable);
    expect(next.stable).toBe(person.stable);
    // the per-turn facts still reach the model, in the volatile half
    expect(teammate.volatile).toContain("Approve for me");
    expect(person.volatile).toContain("Custom");
  });

  it("keeps the same stable bytes while a server is still starting and once it is ready", () => {
    const starting = claudeHalves(mcpPromptParts(["notes"], { starting: ["linear"], notes: mcpStartingPrompt(["linear"]) }));
    // ready: mounted, and after the others (it finished starting last)
    const ready = claudeHalves(mcpPromptParts(["notes", "linear"]));
    const left = claudeHalves(mcpPromptParts(["notes"], { leftOut: [{ name: "linear", reason: "tailnet_off" }] }));
    expect(ready.stable).toBe(starting.stable);
    expect(left.stable).toBe(starting.stable);
    expect(starting.volatile).toContain("\"linear\" is still starting");
    expect(ready.volatile).toBe("");
    expect(ready.stable).toContain("MCP servers for you: \"linear\", \"notes\".");
  });
});
