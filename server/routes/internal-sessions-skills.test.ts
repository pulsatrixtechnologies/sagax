import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createAppendSkillRequestCard } from "../index-leaves/appendSkillRequestCard.ts";
import { createSkillCardCopy } from "../index-leaves/skillCardCopy.ts";
import { handleInternalSessionsSkills } from "./internal-sessions-skills.ts";

vi.mock("../skills/skills.ts", () => ({
  listSkills: () => [],
  applySkillWriteWithReceipt: (_bot: string, _item: unknown, receipt: () => void) => { receipt(); return {}; },
  stageSkillWrite: (_bot: string, input: { action: string; files: { content: string }[] }) => {
    const name = input.files[0]!.content;
    return name === "invalid" ? { error: "invalid" } : { ...input, id: name, name, warnings: [], sha256: createHash("sha256").update(name).digest("hex") };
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
  // A batch must not also audit the same installs as a second aggregate decision.
  expect(appendDecision).toHaveBeenCalledTimes(items.length);
  expect(appendMessage).toHaveBeenCalledTimes(items.length);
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

it("remembers both exact skills from one Always allow and attributes each later install", async () => {
  const appendMessage = vi.fn();
  const appendDecision = vi.fn();
  const add = vi.fn((candidate) => ({ ...candidate, id: "rule-" + candidate.scope.skill }));
  const host = {
    store: { bot: vi.fn(), appendMessage, messagesFor: () => [appendMessage.mock.calls[0]![1]], patchMessage: vi.fn() },
    skillReview: { noteSkillChange: vi.fn() }, skillCardCopy: createSkillCardCopy(() => ({})),
    botForApproval: () => ({ id: "bot" }), ruleManager: () => "owner", cardAnswererId: () => "owner",
    ownerApprovals: { addMany: (inputs: unknown[]) => inputs.map(input => add(input)) }, orgAudit: vi.fn(), orgAuditActor: vi.fn(), auditBotTarget: vi.fn(),
  };
  const items = ["alpha", "beta"].map(skill_md => ({ skill_md, action: "create", source: "folder" }));
  type Args = Parameters<typeof handleInternalSessionsSkills>;
  const stage = () => handleInternalSessionsSkills({
    skillAuthoringEnabled: () => true, personalFeatureOn: () => true, vaultPrincipal: vi.fn(),
    ownsThread: () => true, appliesDirectly: () => false, skillProposalPersistence: () => ({ ok: true }),
    keptCardRule: (_bot: unknown, _thread: string, candidate: { scope: { skill: string } }) =>
      add.mock.results.map(result => result.value).find(rule => rule.scope.skill === candidate.scope.skill),
    appendDecision, appendSkillRequestCard: createAppendSkillRequestCard(() => host),
  } as unknown as Args[0], {
    path: "/api/internal/skills/stage", method: "POST", json: vi.fn(),
    capability: { threadId: "thread", skillAuthoring: true }, readBody: async () => ({ items }),
  } as unknown as Args[1], { id: "bot" } as Args[2]);
  await stage();
  const card = appendMessage.mock.calls[0]![1].card;
  expect(card.ownerRule?.description).toContain("beta");
  const { createSaveOwnerRuleFromCard } = await import("../index-leaves/saveOwnerRuleFromCard.ts");
  const save = createSaveOwnerRuleFromCard(() => host);
  expect(save({}, "thread", card.requestId, "allow", "allow", undefined, "wrong")).toMatchObject({ status: 409 });
  expect(add).not.toHaveBeenCalled();
  expect(save({}, "thread", card.requestId, "allow", "allow", undefined, card.skillRequest.sha256)).toBeNull();
  expect(add.mock.calls.map(([rule]) => rule.scope)).toEqual(items.map(({ skill_md }) =>
    ({ action: "create", skill: skill_md, content: createHash("sha256").update(skill_md).digest("hex") })));
  await stage();
  expect(appendDecision.mock.calls.slice(1).map(([decision]) => decision)).toMatchObject(
    items.map(({ skill_md }) => ({ decision: "auto-approved", source: "owner-rule", rule: "rule-" + skill_md })));
});
