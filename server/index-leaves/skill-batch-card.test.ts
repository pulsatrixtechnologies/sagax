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
  const response = { writeHead: vi.fn(), end: vi.fn(), getHeader: vi.fn(() => undefined) };
  createSendSkillResolution(() => host)(response, result);
  const body = JSON.parse(response.end.mock.calls[0]![0]);
  expect(body.skillReceipt).toMatchObject({
    answered: "deny", dismissed: false,
    skillRequest: { sha256: card.skillRequest.sha256, batch: [{ outcome: "refused" }, { outcome: "refused" }] },
  });
});

it.each([false, true])("reconciles an answered batch on replay without installing again (first applied: %s)", (applied) => {
  const batch = ["alpha", "beta"].map(stagedId => ({ stagedId, name: stagedId, action: "create", outcome: "waiting" }));
  const ids = { botId: "bot", threadId: "thread", requestId: "r" };
  const message = { id: "m", card: { requestId: "r", answered: "allow", skillRequest: { ...ids, batch } } };
  const rejectStagedSkillWrite = vi.fn((_bot, id) => applied && id === "alpha" ? { applied: true } : { rejected: true });
  const patchMessage = vi.fn((_thread, _id, patch) => patch);
  const host = { store: { messagesFor: () => [message], patchMessage }, rejectStagedSkillWrite, appendDecision: vi.fn() };
  const result = createResolveSkillRequest(() => host)({ ...ids, behavior: "deny" });
  expect(result).toMatchObject({
    claimed: true, alreadySettled: true, outcome: applied ? "allowed-once" : "rejected",
    skillReceipt: { answered: applied ? "allow" : "deny", skillRequest: {
      batch: [{ outcome: applied ? "installed" : "refused" }, { outcome: "refused" }],
    } },
  });
  expect(rejectStagedSkillWrite.mock.calls).toEqual([["bot", "alpha"], ["bot", "beta"]]);
  expect(patchMessage).toHaveBeenCalledOnce();
  expect(host.appendDecision).not.toHaveBeenCalled();
});

it("says where a confined turn's skill comes from, a peer's included, and holds no run; nothing on an ordinary card or a receipt", () => {
  const appendMessage = vi.fn();
  const host = { store: { bot: vi.fn(), appendMessage }, skillReview: { noteSkillChange: vi.fn() }, skillCardCopy: createSkillCardCopy(() => ({})), botmailConfined: (threadId: string) => threadId === "mail" };
  const staged = { id: "alpha", action: "create" as const, name: "alpha", gist: "Notes", source: "conversation", files: [{ path: "SKILL.md", content: "x" }], sha256: "0".repeat(64), warnings: [] };
  const card = (args: Record<string, unknown>) => { createAppendSkillRequestCard(() => host)({ botId: "bot", staged, ...args }); return appendMessage.mock.lastCall![1].card; };
  const FROM_MAIL = { heldCode: "approval.held.confined", noHold: true, options: ["Enable", "Deny"] };
  expect(card({ threadId: "mail" })).toMatchObject(FROM_MAIL);
  expect(card({ threadId: "peer", askedIn: "mail" })).toMatchObject(FROM_MAIL);
  expect(card({ threadId: "own" })).not.toHaveProperty("heldCode");
  expect(card({ threadId: "own" })).not.toHaveProperty("noHold");
  expect(card({ threadId: "mail", applied: true })).not.toHaveProperty("heldCode");
});
