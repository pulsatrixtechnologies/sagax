import { describe, expect, it, vi } from "vitest";
import { ideaKey, type MascotProposal } from "../../shared/mascot-proposal.ts";
import { createSettingsActions } from "../settings-actions.ts";
import { createIndexSettingsActions } from "../index-leaves/settingsActions.ts";
import { createBotsCoreCardsRoutes } from "./bots-core-cards.ts";
import type { BotsCoreRouteDeps } from "./bots-core-deps.ts";
import type { Message } from "../store.ts";

async function propose(value: unknown = {}) {
  const bot = { id: "b1", threadId: "t1", mascotLook: { character: "owl", mood: "happy" } };
  const messages: Message[] = [];
  const store = {
    bot: () => bot,
    appendMessage: (_thread: string, message: Message) => messages.push({ ...message, id: "m1" }),
    messagesFor: () => messages,
    patchMessage: (_thread: string, _id: string, patch: Partial<Message>) => Object.assign(messages[0]!, patch),
    patchBotProfile: vi.fn(() => bot),
  };
  const host = {
    store, createSettingsActions, effectiveBotOwner: () => "owner", connectorThread: () => ({ bot }),
    actTurnFacts: () => ({ requestUsable: true, provenPerson: "owner", sharedServer: true }),
    approvalModeForTurn: () => "full",
  };
  const settings = createIndexSettingsActions(() => host)();
  const result = await settings.handle({ botId: bot.id, threadId: bot.threadId, args: { action: "set", key: "bot.mascot", value } });
  expect(result.status).toBe(200);
  expect(messages).toHaveLength(1);
  expect(store.patchBotProfile).not.toHaveBeenCalled();
  const proposal = (): MascotProposal => messages[0]!.card!.mascotProposal!;
  const answer = async (answered: string, person = "owner") => {
    const route = createBotsCoreCardsRoutes({
      ...host, requestedTaskBot: () => bot, actorPrincipalId: () => person, requirePinnedClientThread: vi.fn(),
      lockedLookRefusal: () => null, wireBot: () => bot, broadcast: vi.fn(),
    } as unknown as BotsCoreRouteDeps);
    const json = vi.fn();
    await route({ path: "/api/bots/b1/cards/m1", method: "PATCH", auth: {}, json, readBody: async () => ({ answered }) } as never);
    return json.mock.calls[0]![1];
  };
  return { proposal, answer, store };
}

describe("a look proposed in chat", () => {
  it("offers three distinct previews even for one requested look, and leaves it alone when ignored or refused", async () => {
    const { proposal, answer, store } = await propose({ shape: "gem", material: "metal", color: "blue" });
    expect(proposal().ideas.map(ideaKey)[0]).toBe("gem metal blue");
    expect(new Set(proposal().ideas.map(ideaKey)).size).toBe(3);
    expect(await answer("keep")).toBe(200);
    expect(await answer("gem metal blue")).toBe(409);
    expect(store.patchBotProfile).not.toHaveBeenCalled();
  });

  it("applies only a current preview once, for its owner", async () => {
    const { proposal, answer, store } = await propose();
    const first = ideaKey(proposal().ideas[0]!);
    expect(await answer("more")).toBe(200);
    expect(await answer(first)).toBe(400);
    const second = proposal().ideas[1]!;
    expect(await answer(ideaKey(second), "other")).toBe(403);
    expect(store.patchBotProfile).not.toHaveBeenCalled();
    expect(await answer(ideaKey(second))).toBe(200);
    expect(await answer(first)).toBe(409);
    expect(store.patchBotProfile).toHaveBeenCalledTimes(1);
    expect(store.patchBotProfile).toHaveBeenCalledWith("b1", expect.objectContaining({
      avatarCrop: "mascot", mascotLook: expect.objectContaining({ character: "shape", shape: second.shape, material: second.material, mood: "happy" }),
    }));
  });
});
