import { MASCOT_CHARACTERS, MASCOT_SHAPES } from "../../shared/mascot-look.ts";
import { describe, expect, it, vi } from "vitest";
import { ideaKey, type MascotProposal } from "../../shared/mascot-proposal.ts";
import { createSettingsActions } from "../settings-actions.ts";
import { createIndexSettingsActions } from "../index-leaves/settingsActions.ts";
import { createBotsCoreCardsRoutes } from "./bots-core-cards.ts";
import type { BotsCoreRouteDeps } from "./bots-core-deps.ts";
import type { Message } from "../store.ts";

async function propose(value: unknown = {}, key = "bot.mascot") {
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
  const result = await settings.handle({ botId: bot.id, threadId: bot.threadId, args: { action: "set", key, value } });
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
  return { proposal, answer, store, card: () => messages[0]!.card! };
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

  it.each([["bot.color", "blue", "color"], ["bot.skin", "snowy", "mascotSkin"]] as const)(
    "also waits for a choice when the bot uses %s", async (key, value, field) => {
      const { proposal, answer, store } = await propose(value, key);
      expect(proposal().ideas[0]).toMatchObject({ character: "owl", [field]: value });
      expect(await answer(ideaKey(proposal().ideas[0]!))).toBe(200);
      expect(store.patchBotProfile).toHaveBeenCalledWith("b1", expect.objectContaining({ [field]: value }));
    },
  );

  it("keeps plain question clients readable and lets an explicit option confirm the refreshed look", async () => {
    const { card, answer, store } = await propose();
    expect(card().title).toContain("?");
    const old = card().options[0]!;
    expect(old).toMatch(/Take.*pill.*fluffy.*orange/i);
    await answer("more");
    expect(card().options).toHaveLength(3);
    expect(await answer(old)).toBe(400);
    expect(await answer(card().options[1]!)).toBe(200);
    expect(card().answered).toBe(card().options[1]);
    expect(store.patchBotProfile).toHaveBeenCalledTimes(1);
  });

  it("covers every shape and character without recycling earlier pages", async () => {
    const { proposal, answer, store } = await propose();
    const seen = new Set<string>();
    const bodies = new Set<string>();
    for (let page = 0; page < 25; page++) {
      expect(proposal().ideas).toHaveLength(3);
      for (const idea of proposal().ideas) {
        seen.add(ideaKey(idea));
        bodies.add(idea.character === "shape" ? idea.shape! : idea.character);
      }
      expect(seen.size).toBe(3 * (page + 1));
      await answer("more");
    }
    for (const body of [...MASCOT_SHAPES, ...MASCOT_CHARACTERS.filter(c => c !== "shape")]) expect(bodies.has(body)).toBe(true);
    expect(store.patchBotProfile).not.toHaveBeenCalled();
  });

  it.each([
    { character: "shiba", skins: { shiba: "sesame" }, style: "3d" },
    { character: "shape", shape: "gem", skins: { shape: "night" }, material: "metal", bodyColor: "#123456", depth: 4 },
  ])("offers the requested picker look and two related choices before applying %j", async (look) => {
    const { proposal, answer, store } = await propose(look);
    expect(proposal().ideas[0]).toMatchObject(look);
    expect(new Set(proposal().ideas.map(ideaKey)).size).toBe(3);
    expect(proposal().ideas.every(i => i.character === look.character && i.shape === look.shape)).toBe(true);
    expect(await answer(ideaKey(proposal().ideas[0]!))).toBe(200);
    expect(store.patchBotProfile).toHaveBeenCalledWith("b1", expect.objectContaining({ mascotLook: expect.objectContaining(look) }));
  });
});
