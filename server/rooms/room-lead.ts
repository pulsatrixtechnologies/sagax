// #5898: a room follows its lead. These are the store's rules
// (server/store.ts calls them from patchGroup and setPrimaryBot), kept here
// so they read and test on their own and the store does not grow.
//
// The record (shared/room-lead.ts). A lead who leaves the room stays named on
// it: the roster then says the lead left, until a new one is named. A lead
// who had left and comes back is no longer recorded: the routing speaks for
// the lead again. A room with no record whose routed lead (the bot it answers
// through, or an Auto room's fallback) leaves records that bot the same way.
// A patch that names leadBotId as undefined clears the record.
//
// The retarget. When a person's Primary Bot changes, each room of that person
// whose lead is the retired bot (its record, or with none its routing), with
// the retired bot still in it, gains the new Primary Bot once as a member and
// as its lead; a room routed to the retired bot answers through the new one,
// and an Auto room keeps Auto with the new one as its fallback. Nothing else
// is touched: a room of anyone else (the owner check, groupOwnerId; a room
// with no person behind it counts only when every bot in it is theirs), a
// room led by another bot, a room the retired bot left, a bot pair's channel
// or a conversation between two people.
import type { RoomLeadRecord } from "../../shared/room-lead.ts";
import type { GroupDefaultResponder } from "../../shared/wire.ts";
import { groupOwnerId } from "../groups/group-ownership.ts";
import { canPlaceBot } from "./channel-membership.ts";

type LeadRoom = RoomLeadRecord & { memberIds: string[]; defaultResponder: GroupDefaultResponder };

export type RetargetRoom = LeadRoom & {
  id: string;
  dm?: boolean;
  peopleDm?: boolean;
  createdBy?: string;
  humanIds?: string[];
};

export type RoomRetarget = {
  id: string;
  patch: { memberIds: string[]; defaultResponder: GroupDefaultResponder; leadBotId: string };
};

const norm = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

/** The bot a room's routing sends a plain message to, if one. */
function routedLead(responder: GroupDefaultResponder): string | undefined {
  if (responder.kind === "member") return responder.botId;
  if (responder.kind === "auto") return responder.fallbackBotId;
  return undefined;
}

/** What followRoomLead compares against, read before patchGroup applies a patch. */
export function roomLeadBefore(group: LeadRoom): LeadRoom {
  return { leadBotId: group.leadBotId, memberIds: [...group.memberIds], defaultResponder: group.defaultResponder };
}

/** Keep the record right once patchGroup applied `patch` to `group`. */
export function followRoomLead(before: LeadRoom, group: LeadRoom, patch: object): void {
  if (Object.prototype.hasOwnProperty.call(patch, "leadBotId")) {
    if (group.leadBotId == null) delete group.leadBotId;
    return;
  }
  if (!Object.prototype.hasOwnProperty.call(patch, "memberIds")) return;
  const recorded = before.leadBotId;
  if (recorded !== undefined) {
    if (!before.memberIds.includes(recorded) && group.memberIds.includes(recorded)) delete group.leadBotId;
    return;
  }
  const routed = routedLead(before.defaultResponder);
  if (routed !== undefined && before.memberIds.includes(routed) && !group.memberIds.includes(routed)) group.leadBotId = routed;
}

/** Whether `ownerKey` owns the room: its owner, or, with no person behind
 * it, the owner of every bot in it. */
function roomOfOwner(group: RetargetRoom, ownerKey: string, botOwner: (botId: string) => string | undefined): boolean {
  const owner = groupOwnerId(group);
  if (owner !== null) return owner === ownerKey;
  return group.memberIds.every((botId) => norm(botOwner(botId)) === ownerKey);
}

/** The rooms a change of Primary Bot hands to `successorId`, with the patch
 * for each. `retiredIds` gave the role up; `ownerKey` is their owner (the
 * store's botOwnerKey) and `botOwner` reads any bot's. */
export function roomRetargets(
  groups: readonly RetargetRoom[],
  retiredIds: readonly string[],
  successorId: string,
  ownerKey: string,
  botOwner: (botId: string) => string | undefined,
): RoomRetarget[] {
  const owner = norm(ownerKey);
  // The placement check: only its owner places the new Primary Bot.
  if (!retiredIds.length || !canPlaceBot({ actorId: owner, ownerUserId: norm(botOwner(successorId)) })) return [];
  const out: RoomRetarget[] = [];
  for (const group of groups) {
    if (group.dm || group.peopleDm) continue;
    const lead = group.leadBotId ?? routedLead(group.defaultResponder);
    if (lead === undefined || !retiredIds.includes(lead) || !group.memberIds.includes(lead)) continue;
    if (!roomOfOwner(group, owner, botOwner)) continue;
    const responder = group.defaultResponder;
    const defaultResponder: GroupDefaultResponder = responder.kind === "member" && responder.botId === lead
      ? { kind: "member", botId: successorId }
      : responder.kind === "auto" && responder.fallbackBotId === lead
        ? { kind: "auto", fallbackBotId: successorId }
        : responder;
    const memberIds = group.memberIds.includes(successorId) ? [...group.memberIds] : [...group.memberIds, successorId];
    out.push({ id: group.id, patch: { memberIds, defaultResponder, leadBotId: successorId } });
  }
  return out;
}
