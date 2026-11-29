// create_bot's copyFromBotId: start a new bot from another bot's SOUL.md, role and model.
import { BOT_PROFILE_LIMITS } from "../../shared/bot-profile.ts";
import type { ModelSelection } from "../../shared/model-selection.ts";
import { archivedAgent, sameOwnerBots, type RosterMember } from "../peers/peer-roster.ts";

export interface CopySource extends RosterMember {
  soul?: string;
  modelSelection: ModelSelection;
}

export type CreateBotFields =
  | { name: string; role: string; instructions: string; soul: string; modelSelection?: ModelSelection }
  | { status: number; error: string };

/** The new bot's name, role and soul; with copyFromBotId, a bot of the same person lends its soul, role and model. */
export function createBotFields(body: Record<string, unknown>, creator: RosterMember, bots: readonly CopySource[]): CreateBotFields {
  const name = String(body.name ?? "").trim();
  const role = String(body.role ?? "").trim();
  const instructions = String(body.instructions ?? "").trim();
  if (body.copyFromBotId === undefined) {
    // Schema required is only ["name"] so copy_from_bot_id can omit role/instructions;
    // without a copy, both must still arrive non-empty.
    if (!role || !instructions) {
      return {
        status: 400,
        error: "without copy_from_bot_id, send a non-empty role and instructions; or send copy_from_bot_id with a bot id from list_bots",
      };
    }
    return { name, role, instructions, soul: instructions };
  }
  const id = typeof body.copyFromBotId === "string" ? body.copyFromBotId.trim() : "";
  const source = bots.find((bot) => bot.id === id);
  if (!source || source.hidden || archivedAgent(source) || !sameOwnerBots(creator, source)) {
    return { status: 404, error: "copy_from_bot_id must be the exact id of a bot you look after; use list_bots" };
  }
  // Extra instructions come after the copied ones, so a handover note can add to them.
  const soul = [(source.soul ?? "").trim(), instructions].filter(Boolean).join("\n\n");
  if (Buffer.byteLength(soul) > BOT_PROFILE_LIMITS.soul) {
    return { status: 400, error: `the copied instructions plus yours are over ${BOT_PROFILE_LIMITS.soul} bytes; shorten instructions` };
  }
  return { name, role: role || source.title?.trim() || "", instructions, soul, modelSelection: source.modelSelection };
}
