// M-20261210-004 / D-20261210-015: two conversations of one bot send the same
// stable half to Claude Code, so the second conversation reads the cached
// system prompt the first one wrote instead of writing it again. Three things
// differed from one conversation to the next: the servers Sagax mounts itself
// for one turn (the person's desktop app connected or not, the computer
// choice), the peer-contact rule (it follows the conversation's own approval
// level) and the team memory (each saved entry changed it). What differs
// rides the volatile half; nothing of one person reaches another person's.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalLevelPrompt, peerContactPrompt } from "../approvals/approval-level-prompt.ts";
import { peerContactCardRequired } from "../approvals/full-access-gate.ts";
import { TeamMemory } from "../memory/team-memory.ts";
import { personMemoryKey, teamMemoryScope, teamMemoryWording } from "../memory/team-memory-scope.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { buildSystemPrompt, CLAUDE_REUSE_VOLATILE_SECTIONS, mcpPromptParts, type PromptPart } from "../system-prompt.ts";
import type { ApprovalMode } from "../../shared/approval-mode.ts";

let dir: string;
let memory: TeamMemory;
const at = 1_757_000_000_000;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "omb-conversation-prefix-"));
  memory = new TeamMemory(join(dir, "team-memory.json"));
});

afterEach(async () => {
  await removeTempDir(dir);
});

/** What one conversation's turn knows, as start-turn-prompt.ts reads it. */
interface Turn {
  person: string;
  /** every server mounted on the turn (integrations.custom), Sagax's own included */
  mounts: string[];
  /** the conversation's own approval level */
  level: ApprovalMode;
}

const scopeOf = (person: string) => teamMemoryScope({
  personScoped: true, owner: person, section: () => ({ key: "", label: "General" }), person: () => ({ name: person, teams: [] }),
});

const save = (person: string, name: string, detail: string) => {
  const key = scopeOf(person).key;
  memory.resolve(key, memory.propose(key, { kind: "term", name, detail }, { botId: "b1", botName: "Editor", threadId: "t", at }).entry.id, "accept");
};

/** The sections of a direct turn that differ between conversations, from the
 * production builders, in the order start-turn-prompt.ts lists them, and the
 * Claude halves buildSystemPrompt makes of them. */
const claudeHalves = (turn: Turn) => {
  const scope = scopeOf(turn.person);
  const parts: PromptPart[] = [
    ...mcpPromptParts(turn.mounts),
    { id: "approval-level", label: "Approval level", text: approvalLevelPrompt(turn.level) },
    { id: "peer-contact", label: "Peer contact", text: peerContactPrompt({ canContact: true, asksBeforeContact: peerContactCardRequired(true, turn.level) }) },
    { id: "team-memory", label: "Team memory", text: memory.systemPrompt(scope.key, scope.label, scope.person) + teamMemoryWording(true).prompt },
  ];
  return buildSystemPrompt("You are Editor, a sample bot.", "Sort the new tickets.", parts, CLAUDE_REUSE_VOLATILE_SECTIONS);
};

describe("one cached prompt for every conversation of a bot (M-20261210-004)", () => {
  it("gives two conversations of one bot the same stable half when their per-turn facts differ", () => {
    save("alice", "Corvid", "the reporting bot");
    // the person's desktop app is connected, the conversation is at Full access
    const first = claudeHalves({ person: "alice", mounts: ["notes", "perspicax", "sagax-computer", "sagax-desktop"], level: "full" });
    // later: a bot saved an entry, the desktop app is asleep, the next conversation is at the bot's level
    save("alice", "Heron", "the invoicing bot");
    const second = claudeHalves({ person: "alice", mounts: ["notes", "sagax-computer", "perspicax"], level: "custom" });
    expect(second.stable).toBe(first.stable);
    // what the person added stays in the stable half, by name
    expect(first.stable).toContain('The user also added an MCP server for you: "notes".');
    // what holds for each conversation still reaches the model, in its volatile half
    expect(first.volatile).toContain('"sagax-desktop"');
    expect(second.volatile).not.toContain('"sagax-desktop"');
    expect(first.volatile).toContain("Ask before contacting bots: off");
    expect(second.volatile).toContain("Ask before contacting bots: on");
    expect(second.volatile).toContain("Heron");
    expect(first.volatile).not.toContain("Heron");
    for (const text of ['"sagax-computer"', '"perspicax"', "Corvid", "Ask before contacting bots: "]) expect(first.stable).not.toContain(text);
  });

  it("never names a server Sagax mounts itself as one the user added", () => {
    const [mcp, state] = mcpPromptParts(["sagax-environment", "notes", "sagax-desktop"], { leftOut: [{ name: "lab", reason: "tailnet_off" }] });
    expect(mcp!.text).toContain('MCP servers for you: "lab", "notes".');
    expect(mcp!.text).not.toContain("sagax-");
    expect(state!.text).toContain('Sagax also mounted MCP servers for this turn: "sagax-desktop", "sagax-environment".');
    expect(state!.text).toContain('"lab" the user added is not available on this turn');
    // the same names in another mount order give the same bytes
    expect(mcpPromptParts(["sagax-desktop", "notes", "sagax-environment"], { leftOut: [{ name: "lab", reason: "tailnet_off" }] })).toEqual([mcp, state]);
  });

  it("keeps one person's servers and team memory out of another person's prompt on a shared bot", () => {
    save("alice", "Corvid", "Alice's reporting bot");
    save("bob", "Wren", "Bob's package checks");
    const alice = claudeHalves({ person: "alice", mounts: ["alice-notes", "sagax-desktop"], level: "auto" });
    const bob = claudeHalves({ person: "bob", mounts: ["bob-crm"], level: "auto" });
    for (const text of ["alice-notes", "Corvid", "sagax-desktop"]) {
      expect(bob.stable + bob.volatile).not.toContain(text);
    }
    for (const text of ["bob-crm", "Wren"]) {
      expect(alice.stable + alice.volatile).not.toContain(text);
    }
    // each person's own servers keep their prefix their own: never one cache entry for both
    expect(alice.stable).not.toBe(bob.stable);
    expect(alice.stable).toContain("alice-notes");
    expect(memory.systemPrompt(personMemoryKey("bob"), "General", { name: "bob", teams: [] })).not.toContain("Corvid");
  });
});
