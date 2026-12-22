import type { GroupDefaultResponder } from "../shared/wire.ts";
import { isOutsideLine } from "../shared/outside-line.ts";

export function roomTurnMembers<Member extends { id: string; hidden?: boolean }>(
  members: readonly Member[],
  heldInRoom: (member: Member) => boolean,
  botHeld: (member: Member) => boolean = () => false,
) {
  const availableMembers = members.filter((member) => !member.hidden);
  const goalMembers = availableMembers.filter((member) => !heldInRoom(member));
  const routableMembers = goalMembers.filter((member) => !botHeld(member));
  return { availableMembers, goalMembers, routableMembers };
}

export function autoRoomDefault(
  responder: GroupDefaultResponder,
  routableMembers: readonly { id: string }[],
  replyBot?: { id: string },
): GroupDefaultResponder {
  if (responder.kind !== "auto") return responder;
  const lead = replyBot ?? routableMembers.find((member) => member.id === responder.fallbackBotId) ?? routableMembers[0];
  return lead ? { kind: "member", botId: lead.id } : responder;
}

type RoomLine = { role?: string; kind?: string; text?: string };

/** In a room thread on Auto, the bot the person last named on its own keeps the thread: a follow-up that names no one
 * goes back to it, not to whichever bot spoke last (a teammate it handed work to, say). Naming another bot moves it;
 * naming several, or no one yet, leaves the choice to Auto. */
export function lastAddressedBot<Member extends { id: string }>(
  history: readonly RoomLine[],
  routableMembers: readonly Member[],
  named: (text: string) => readonly { id: string }[],
): Member | undefined {
  for (let index = history.length - 1; index >= 0; index--) {
    const message = history[index]!;
    if (message.role !== "user" || message.kind !== "text" || !message.text || isOutsideLine(message)) continue;
    const bots = named(message.text);
    if (bots.length === 1) return routableMembers.find((member) => member.id === bots[0]!.id);
    if (bots.length > 1) return undefined;
  }
  return undefined;
}

/** Who an Auto room's next line goes to before the decision model is asked: the bot a quoted reply names; else, in a
 * room thread that is not the room's current one, the bot the person last named there on its own (lastAddressedBot).
 * `history`: the thread as it stood before the line, read only when it decides. */
export function autoReplyBot<Member extends { id: string }>(input: {
  replyTo?: { role?: string; from?: { botId?: string } };
  currentThread: boolean;
  history: () => readonly RoomLine[];
  routableMembers: readonly Member[];
  named: (text: string) => readonly { id: string }[];
}): Member | undefined {
  const { replyTo, routableMembers } = input;
  if (replyTo) return replyTo.role === "bot" ? routableMembers.find((member) => member.id === replyTo.from?.botId) : undefined;
  return input.currentThread ? undefined : lastAddressedBot(input.history(), routableMembers, input.named);
}
