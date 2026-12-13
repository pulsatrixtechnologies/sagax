import { botMascotLook } from "../../shared/mascot-look.ts";
import { MASCOT_COLOR_HEX } from "../../shared/mascot-colors.ts";
import { ideaKey, mascotIdeas, type MascotProposal } from "../../shared/mascot-proposal.ts";
import type { BotsCoreRouteDeps } from "./bots-core-deps.ts";
import type { RouteContext } from "./table.ts";
import type { OptionCardData } from "../../shared/wire.ts";

export function chooseMascot(deps: BotsCoreRouteDeps, auth: RouteContext["auth"], card: OptionCardData, proposal: MascotProposal, answer: unknown) {
  const target = deps.store.bot(proposal.botId);
  const person = deps.actorPrincipalId(auth);
  if (!target || !person || person !== deps.effectiveBotOwner(target)) {
    return { status: 403, error: "Only the owner can choose this look." };
  }
  if (card.answered || card.dismissed || card.expired) return { status: 409, error: "This choice is closed." };
  if (answer === "keep") return { card: { ...card, answered: answer } };
  if (answer === "more") {
    const ideas = mascotIdeas({ ideas: [] }, proposal.ideas);
    return { card: { ...card, mascotProposal: { ...proposal, ideas } } };
  }
  // Match the preview itself. Another device might have asked for new ideas.
  const pick = proposal.ideas.find((idea) => ideaKey(idea) === answer);
  if (!pick) return { status: 400, error: "Choose a suggested mascot." };
  const { avatarDef: _custom, ...look } = botMascotLook(target.mascotLook);
  const mascotLook = {
    ...look, character: "shape", shape: pick.shape, material: pick.material,
    skins: { ...look.skins, shape: "plain" }, bodyColor: MASCOT_COLOR_HEX[pick.color],
  };
  const locked = deps.lockedLookRefusal(auth, target, mascotLook);
  if (locked) return { status: 403, error: locked.error };
  const bot = deps.store.patchBotProfile(target.id, { mascotLook, avatarCrop: "mascot" });
  if (!bot) return { status: 404, error: "No such bot." };
  deps.broadcast({ kind: "bot", bot: deps.wireBot(bot) });
  return { card: { ...card, answered: ideaKey(pick) } };
}
