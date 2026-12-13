import { expect, it, vi } from "vitest";
import { createAppendSkillRequestCard } from "./appendSkillRequestCard.ts";
import { createResolveSkillRequest } from "./resolveSkillRequest.ts";
import { createSendSkillResolution } from "./sendSkillResolution.ts";
import { createSkillCardCopy } from "./skillCardCopy.ts";

it("describes every decision in fallback fields before and after denial", () => {
  const appendMessage = vi.fn();
  const patchMessage = vi.fn((_thread: string, _id: string, patch: { card: { subtitle: string } }) => patch);
  const host = {
    store: { bot: vi.fn(), appendMessage, patchMessage, messagesFor: () => [appendMessage.mock.calls[0]![1]] },
    skillReview: { noteSkillChange: vi.fn() }, skillCardCopy: createSkillCardCopy(() => ({})),
    appendDecision: vi.fn(), rejectStagedSkillWrite: vi.fn(),
  };
  const batch = ["alpha", "beta"].map((name, i) => ({
    name, stagedId: name, action: i ? "update" : "create", gist: "Notes", preview: name,
    source: name + "-folder", warnings: [name + "-warning"], sha256: String(i).repeat(64),
  }));
  const ids = { botId: "bot", threadId: "thread" };
  const { requestId, summary } = createAppendSkillRequestCard(() => host)({
    ...ids, staged: { ...batch[0], id: "alpha" }, batch,
  });
  const { card } = appendMessage.mock.calls[0]![1];
  expect(card.title).toContain("2 skills");
  for (const value of ["Enable alpha", "Update beta", "alpha-folder", "beta-folder", "alpha-warning", "beta-warning", "waiting"]) {
    expect(card.subtitle).toContain(value);
    expect(summary).toContain(value);
  }
  expect(card.skillRequest.warnings).toEqual(["alpha-warning", "beta-warning"]);
  const result = createResolveSkillRequest(() => host)({ ...ids, requestId, behavior: "deny" });
  const receipt = patchMessage.mock.calls[0]![2].card;
  expect(receipt.subtitle.match(/refused/g)).toHaveLength(2);
  expect(receipt.subtitle).not.toContain("waiting");
  expect(receipt).toMatchObject({ answered: "deny", dismissed: false });
  const response = { writeHead: vi.fn(), end: vi.fn() };
  createSendSkillResolution(() => host)(response, result);
  const body = JSON.parse(response.end.mock.calls[0]![0]);
  expect(body.skillReceipt).toMatchObject({
    answered: "deny", dismissed: false,
    skillRequest: { sha256: card.skillRequest.sha256, batch: [{ outcome: "refused" }, { outcome: "refused" }] },
  });
});
