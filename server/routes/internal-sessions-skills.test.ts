import { expect, it, vi } from "vitest";
import { handleInternalSessionsSkills } from "./internal-sessions-skills.ts";

vi.mock("../skills/skills.ts", () => ({
  stageSkillWrite: (_bot: string, input: { action: string; files: { content: string }[] }) => {
    const name = input.files[0]!.content;
    return name === "invalid" ? { error: "invalid" } : { id: name, name, action: input.action };
  },
}));

it("counts each successfully staged conversation creation once for Skill Smith", async () => {
  const recordSkillLearned = vi.fn();
  const items = ["alpha", "beta", "invalid", "external", "existing"].map(skill_md => ({
    skill_md, skill_name: skill_md, action: skill_md === "existing" ? "update" : "create",
    source: skill_md === "external" ? "folder" : "conversation",
  }));
  type Args = Parameters<typeof handleInternalSessionsSkills>;
  await handleInternalSessionsSkills({
    recordSkillLearned, skillAuthoringEnabled: () => true, personalFeatureOn: () => true,
    vaultPrincipal: vi.fn(), ownsThread: () => true, appliesDirectly: () => true,
    skillProposalPersistence: () => ({ ok: true }), applyOwnStagedSkill: () => ({}),
  } as unknown as Args[0], {
    path: "/api/internal/skills/stage", method: "POST", json: vi.fn(),
    capability: { threadId: "thread", skillAuthoring: true }, readBody: async () => ({ items }),
  } as unknown as Args[1], { id: "bot" } as Args[2]);
  expect(recordSkillLearned.mock.calls).toEqual([["thread", "alpha"], ["thread", "beta"]]);
});
