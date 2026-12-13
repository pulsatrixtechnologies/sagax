import { botMascotLook, completeMascotLook } from "../../shared/mascot-look.ts";
import { ideaKey, mascotQuestion, moreIdeas, pickedLook, type MascotProposal } from "../../shared/mascot-proposal.ts";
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
    return { card: { ...card, ...mascotQuestion(moreIdeas(proposal)) } };
  }
  // Match the preview itself. Another device might have asked for new ideas.
  const index = proposal.ideas.findIndex((idea, i) => ideaKey(idea) === answer || (typeof answer === "string" && card.options[i] === answer));
  const pick = proposal.ideas[index];
  if (!pick) return { status: 400, error: "Choose a suggested mascot." };
  const { avatarDef: _custom, ...look } = botMascotLook(target.mascotLook);
  const chosen = pickedLook(pick);
  const skins = { ...look.skins, ...chosen.skins };
  const character = chosen.character;
  if (character !== "owl") Object.assign(skins, { [character]: completeMascotLook(chosen).skins[character] });
  const mascotLook = { ...look, ...chosen, skins };
  const locked = deps.lockedLookRefusal(auth, target, mascotLook);
  if (locked) return { status: 403, error: locked.error };
  const bot = deps.store.patchBotProfile(target.id, {
    mascotLook, avatarCrop: "mascot",
    color: pick.color,
    ...(character === "owl" ? { mascotSkin: pick.mascotSkin ?? "none" } : {}),
  });
  if (!bot) return { status: 404, error: "No such bot." };
  deps.broadcast({ kind: "bot", bot: deps.wireBot(bot) });
  return { card: { ...card, answered: card.options[index] ?? ideaKey(pick) } };
}
