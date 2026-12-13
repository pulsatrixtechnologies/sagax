import { expect, it, vi } from "vitest";
import { createAppendSkillRequestCard } from "../index-leaves/appendSkillRequestCard.ts";
import { createSkillCardCopy } from "../index-leaves/skillCardCopy.ts";
import { handleInternalSessionsSkills } from "./internal-sessions-skills.ts";

vi.mock("../skills/skills.ts", () => ({
  listSkills: () => [],
  applySkillWriteWithReceipt: (_bot: string, _item: unknown, receipt: () => void) => { receipt(); return {}; },
  stageSkillWrite: (_bot: string, input: { action: string; files: { content: string }[] }) => {
    const name = input.files[0]!.content;
    return name === "invalid" ? { error: "invalid" } : { ...input, id: name, name, warnings: [], sha256: name };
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

it("attributes each automatic receipt and decision to its own skill, source and saved rule", async () => {
  const appendDecision = vi.fn();
  const appendMessage = vi.fn();
  const host = { store: { bot: vi.fn(), appendMessage }, skillReview: { noteSkillChange: vi.fn() }, skillCardCopy: createSkillCardCopy(() => ({})) };
  const items = ["alpha", "beta"].map(skill_md => ({ skill_md, action: "create", source: "folder-" + skill_md }));
  type Args = Parameters<typeof handleInternalSessionsSkills>;
  await handleInternalSessionsSkills({
    skillAuthoringEnabled: () => true, personalFeatureOn: () => true, vaultPrincipal: vi.fn(),
    ownsThread: () => true, appliesDirectly: () => false, skillProposalPersistence: () => ({ ok: true }),
    keptCardRule: (_bot: unknown, _thread: string, candidate: { scope: { skill: string } }) => ({ id: "rule-" + candidate.scope.skill }),
    appendDecision, appendSkillRequestCard: createAppendSkillRequestCard(() => host),
  } as unknown as Args[0], {
    path: "/api/internal/skills/stage", method: "POST", json: vi.fn(),
    capability: { threadId: "thread", skillAuthoring: true }, readBody: async () => ({ items }),
  } as unknown as Args[1], { id: "bot" } as Args[2]);
  for (const [i, { skill_md, source }] of items.entries()) {
    const card = appendMessage.mock.calls[i]![1].card;
    expect(card.title).toContain(skill_md);
    expect(card.subtitle).toContain(source);
    expect(appendDecision.mock.calls[i]![0]).toMatchObject({
      decision: "auto-approved", source: "owner-rule", rule: "rule-" + skill_md,
      requestId: card.requestId, summary: expect.stringContaining(source),
    });
  }
});
