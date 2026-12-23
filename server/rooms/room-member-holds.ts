/** The store side of holding one room member (the words and the hold record
 * are server/room-holds.ts): putting a member on hold, reading a stop out of a
 * message as it is accepted, remembering what was addressed to a member while
 * it was held, and bringing it back. The store and the interrupt come in as
 * deps, so the rule reads here and is tested without index.ts. */
import { mentionedRoomMembers, type BotRecord, type GroupRecord, type RoomWriterOwns, type Store } from "../store.ts";
import { applyHoldDirective, classifyHoldDirective, heldMemberLine, rememberHeldMessage } from "../room-holds.ts";
import { peerName } from "../peers/peer-roster.ts";
import { transcriptText } from "../messages/replies.ts";
import { escapeNotes } from "../peers/peer-provenance.ts";
import { isOutsideLine, lineAuthorName, outsideQuote } from "../../shared/outside-line.ts";

/** A member is held: no route gives it a turn until the person brings it back. */
export function roomHeld(group: GroupRecord | null | undefined, botId: string): boolean {
  return Boolean(group && !group.dm && group.holds?.[botId]);
}

/** The conversations of a room: its own, plus one per task it runs. */
export function roomThreadIds(store: Store, group: GroupRecord): string[] {
  return [...new Set([group.threadId, ...(group.dm ? [] : store.groupTasks(group.id).map((task) => task.threadId))])];
}

export function setRoomHold(store: Store, groupId: string, botId: string, held: boolean, interrupt: (groupId: string, botId: string) => void): GroupRecord | null {
  const group = store.group(groupId);
  if (!group || group.dm || !group.memberIds.includes(botId)) return null;
  const directive = held
    ? { hold: [botId], holdAll: false, release: [], releaseAll: false }
    : { hold: [], holdAll: false, release: [botId], releaseAll: false };
  const change = applyHoldDirective(group.holds, directive, group.memberIds, Date.now());
  if (change.held.length || change.released.length) store.patchGroup(groupId, { holds: change.holds });
  if (held) interrupt(groupId, botId);
  return store.group(groupId) ?? null;
}

/** Applied at accept, before the message queues behind a busy room, so a stop reaches a member working now.
 * A line names members the way it routes them (mentionedRoomMembers): "stop @Sales" holds every member of
 * the writer's own Sales team that "@Sales" would start, and "@Sales" brings them back. */
export function applyRoomHoldsFromMessage(store: Store, groupId: string, text: string, interrupt: (groupId: string, botId: string) => void, writerOwns?: RoomWriterOwns<BotRecord>): void {
  const group = store.group(groupId);
  if (!group || group.dm) return;
  const members = group.memberIds.map((id) => store.bot(id)).filter((bot): bot is BotRecord => Boolean(bot) && !bot!.hidden);
  const mentioned = mentionedRoomMembers(text, members, writerOwns).map((bot) => bot.id);
  const change = applyHoldDirective(group.holds, classifyHoldDirective(text, mentioned), members.map((bot) => bot.id), Date.now());
  if (!change.held.length && !change.released.length) return;
  store.patchGroup(groupId, { holds: change.holds });
  for (const botId of change.held) interrupt(groupId, botId);
}

/** The room's own note that a member was skipped while held, and the message
 * to replay when it returns. */
export function noteHeldSkip(store: Store, groupId: string, threadId: string, bot: BotRecord, messageId: string | undefined): void {
  const group = store.group(groupId);
  const hold = group?.holds?.[bot.id];
  if (!group || !hold) return;
  const heldMessages = messageId
    ? rememberHeldMessage(group.heldMessages, bot.id, { threadId, messageId })
    : group.heldMessages;
  store.patchGroup(groupId, {
    ...(heldMessages !== group.heldMessages ? { heldMessages } : {}),
    ...(hold.noted ? {} : { holds: { ...group.holds, [bot.id]: { ...hold, noted: true } } }),
  });
  if (hold.noted) return;
  store.appendMessage(threadId, {
    role: "bot",
    kind: "activity",
    from: { botId: bot.id, name: bot.name, color: bot.color },
    tool: { name: heldMemberLine(bot.name), ok: false },
  });
}

/** What was addressed to a held member while it was held, for the turn that brings it back. */
export function heldReplayFor(store: Store, groupId: string, threadId: string, botId: string, userName: string, roomContext: string): { block: string; messageIds: string[] } {
  const entries = (store.group(groupId)?.heldMessages?.[botId] ?? []).filter((entry) => entry.threadId === threadId);
  if (!entries.length) return { block: "", messageIds: [] };
  const messages = store.messagesFor(threadId);
  const byId = new Map(messages.map((message) => [message.id, message]));
  const lines = entries.flatMap((entry) => {
    const message = byId.get(entry.messageId);
    if (!message?.text) return [];
    const said = escapeNotes(transcriptText(message, byId, userName)).slice(0, 1_000);
    if (isOutsideLine(message)) return [outsideQuote(lineAuthorName(message), said)];
    const speaker = message.role === "user" ? message.sender?.name ?? userName : message.from ? peerName(message.from.name) : "Bot";
    const line = `${speaker}: ${said}`;
    return roomContext.includes(line) ? [`${speaker}: (in the conversation above) ${escapeNotes(message.text).slice(0, 120)}`] : [line];
  });
  return {
    block: lines.length
      ? `\n\nYou were stopped (held) in this room and have just been brought back. While you were held, these messages were addressed to you:\n${lines.join("\n")}`
      : "",
    messageIds: entries.map((entry) => entry.messageId),
  };
}

/** Once the returning turn dispatches, the replayed messages are delivered. */
export function clearHeldReplay(store: Store, groupId: string, botId: string, messageIds: readonly string[]): void {
  if (!messageIds.length) return;
  const group = store.group(groupId);
  const current = group?.heldMessages?.[botId];
  if (!group || !current) return;
  const remaining = current.filter((entry) => !messageIds.includes(entry.messageId));
  const heldMessages = { ...group.heldMessages };
  if (remaining.length) heldMessages[botId] = remaining;
  else delete heldMessages[botId];
  store.patchGroup(groupId, { heldMessages });
}
