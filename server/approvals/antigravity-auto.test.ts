import { expect, it } from "vitest";
import { Store } from "../store.ts";
import { orgNewBotApprovalMode } from "../org/org-full-access.ts";
import { antigravitySelected, antigravityField, antigravityTurn } from "./antigravity-auto.ts";
import { isAgentSettingsField } from "../fleet-agent-settings.ts";

const selection = () => ({ instanceId: "fixture", model: "example" });
const engine = { instanceId: "fixture", driverKind: "antigravityAgent" };

it("keeps the engine off its own Auto for an inherited level until the owner chooses", () => {
  const store = new Store(selection);
  const bot = store.createBot({}, { seedMessages: false, approvalMode: orgNewBotApprovalMode(undefined) });
  expect(bot.approvalMode).toBe("auto");
  const review = antigravityTurn(bot, engine, () => true).antigravityReview!;
  review.offer(true);
  expect(review.allowed()).toBe(false);
  expect(antigravityField(bot)).toEqual({ antigravityAuto: "offered" });
  expect(isAgentSettingsField("chooseAntigravityAuto")).toBe(false);
  expect(isAgentSettingsField("antigravityAutoGrant")).toBe(false);
});

it.each(["level", "owner", "engine", "all threads"])("persists the owner's choice until a change of %s", change => {
  const store = new Store(selection);
  const bot = store.createBot({ ownerUserId: "pr_ada" }, { seedMessages: false });
  const grant = { botId: bot.id, owner: bot.ownerUserId, instanceId: engine.instanceId };
  store.patchBot(bot.id, { approvalMode: "auto", autoApprove: true, antigravityAutoGrant: grant });
  const restored = new Store(selection);
  const saved = restored.bot(bot.id)!;
  // shown, and ready for the first turn, before any session has run
  expect(antigravityField(saved)).toEqual({ antigravityAuto: "selected" });
  const first = antigravityTurn(saved, engine, () => true).antigravityReview!;
  first.offer(true);
  expect(first.allowed()).toBe(true);
  const copy = restored.createBot(saved, { seedMessages: false });
  expect(copy.antigravityAutoGrant).toBeUndefined();
  expect(antigravitySelected({ ...saved, id: copy.id })).toBe(false);
  restored.patchBot(bot.id, { modelSelection: { ...selection(), model: "another" } });
  expect(antigravitySelected(saved)).toBe(true);
  if (change === "level") restored.patchBot(bot.id, { approvalMode: "ask" });
  if (change === "owner") restored.patchBot(bot.id, { ownerUserId: "pr_fern" });
  if (change === "engine") restored.patchBot(bot.id, { modelSelection: { ...selection(), instanceId: "other" } });
  if (change === "all threads") restored.setAllThreadApprovalMode(bot.id, "edits");
  expect(saved.antigravityAutoGrant).toBeUndefined();
  expect(new Store(selection).bot(bot.id)?.antigravityAutoGrant).toBeUndefined();
});
