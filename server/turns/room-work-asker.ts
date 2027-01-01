// Whom a room turn speaks for: the person who asked for the work, never the
// one who happened to write last in the room. The runtime keeps the asking
// line on the tree's root (Assignment.askedIn), so a hand-off, a resume with
// a teammate's results and a turn run again after a restart all speak for
// the same person, whatever was written meanwhile.
import { routineLineage, type TurnSpeaker } from "../engines/engine-access.ts";
import { roomTurnNode } from "../index-leaves/roomIncidentAudience.ts";
import { personGone } from "../people/person-gone.ts";
import type { Coordinator, HandoffView } from "../runtime/coordinator-types.ts";
import type { Message } from "../store.ts";

export type Host = Record<string, any>;

/** What a room turn answers, as its root and the rows it posts keep it
 * (runtime Assignment, WireMessage.roomWork): the asking line when it is in
 * this room ("" when no person's did), else the node whose tree it goes on for. */
export interface RoomWork {
  askedIn?: string;
  askedUnder?: string;
}

const NOBODY_KNOWN: TurnSpeaker = { origin: "person" };

const personOf = (line: Message | null | undefined): string | undefined =>
  line?.role === "user" && !line.peerAsk ? line.sender?.id?.trim() || undefined : undefined;

/** The root whose asking line a tree follows: its own, or the one it goes on for. */
function rootOf(host: Host, node: HandoffView): HandoffView {
  const coordinator: Coordinator | undefined = host.coordinator;
  let at = node;
  for (let steps = 0; steps < 32; steps++) {
    const next = at.parentId ? coordinator?.node(at.rootId) : at.askedUnder ? coordinator?.node(at.askedUnder) : undefined;
    if (!next || next.id === at.id) break;
    at = next;
  }
  return at;
}

/** No person asked: a room goal's run speaks for its own person, any other
 * automation as the operator (engine) or the owner's routine. */
const automation = (host: Host, threadId: string): TurnSpeaker => host.roomRoutineSpeaker?.(threadId) ?? { origin: "operator" };

/** Whom the work of this node's tree is for. A tree that says nothing about
 * it (a row an earlier release left) speaks for nobody known on an
 * organization server. */
export function workSpeaker(host: Host, node: HandoffView): TurnSpeaker {
  const root = rootOf(host, node);
  const organization = host.IDENTITY?.kind === "perspicax";
  const line = root.askedIn ?? root.request;
  const person = line ? personOf(host.store.messageById(root.threadId, line)) : undefined;
  if (person) return { origin: "person", principalId: person, ...(node.groupId ? { groupId: node.groupId } : {}) };
  if (root.groupId) return root.askedIn === "" || !organization ? automation(host, root.threadId) : NOBODY_KNOWN;
  // A conversation with one bot is one person's: it keeps its own speaker.
  const speaker: TurnSpeaker | undefined = host.turnSpeakers?.get(root.threadId);
  if (speaker && routineLineage(speaker)) {
    // The routine's own lineage (payer, trigger, authorization) comes with
    // the hop, from the nearest conversation outside a room.
    let from = node;
    for (let steps = 0; (from.parentId ?? from.askedUnder) && steps < 32; steps++) {
      from = host.coordinator?.node(from.parentId ?? from.askedUnder) ?? root;
      if (!from.groupId) break;
    }
    return host.peerSpeaker(from.botId, from.threadId);
  }
  const principalId = String(host.turnSpeakerPrincipals?.get(root.threadId)
    || (speaker && "principalId" in speaker ? speaker.principalId : "")
    || host.store.taskByThread?.(root.botId, root.threadId)?.ownerPrincipalId
    // no turn known there, no recorded owner: the conversation is its bot's owner's (threads/thread-privacy.ts)
    || (!speaker && organization && host.effectiveBotOwner?.(host.store.bot(root.botId))) || "").trim();
  if (principalId) return { origin: "person", principalId, ...(node.groupId ? { groupId: node.groupId } : {}) };
  return organization ? NOBODY_KNOWN : { origin: "operator" };
}

/** The person that speaker names, when it names one. */
export const speakerPerson = (speaker: TurnSpeaker): string | undefined =>
  ("principalId" in speaker ? speaker.principalId?.trim() : undefined) || undefined;

/** Whether room work can no longer go on for whoever asked: their account is
 * gone, or nobody can say who asked (workSpeaker). */
export function roomWorkAbandoned(host: Host, node: HandoffView): boolean {
  const root = rootOf(host, node);
  if (!node.groupId && !root.groupId) return false;
  const speaker = workSpeaker(host, node);
  return speaker === NOBODY_KNOWN ? Boolean(root.groupId) : personGone(host as Parameters<typeof personGone>[0], speakerPerson(speaker));
}

/** The hop a bot's conversation hands to another bot's: from a room, it
 * speaks for whoever asked for the parent's work, also when someone else's
 * turn ran in that room since. */
export function handedSpeaker(host: Host, parent: HandoffView, fromBotId: string): TurnSpeaker {
  const latest: TurnSpeaker = host.peerSpeaker(fromBotId, parent.threadId);
  if (!parent.groupId) return latest;
  const asked = workSpeaker(host, parent);
  if (asked.origin === "peer") return { ...asked, fromBotId };
  if (asked.origin !== "person") {
    if (host.turnSpeakers.get(parent.threadId)?.origin !== "person") return latest;
    return { origin: "peer", fromBotId, principalId: host.orgSpeakerPrincipal(host.store.bot(parent.botId), asked), routine: true };
  }
  const principalId = (asked.principalId ?? "").toLowerCase();
  return speakerPerson(latest)?.toLowerCase() === principalId && !routineLineage(latest) ? latest : { origin: "peer", fromBotId, principalId };
}

/** A card a bot posts in a room keeps what the turn that posts it answers
 * (WireMessage.roomWork): the card stays that work's, whichever turn runs
 * there later. Every row the store writes for the first time passes here. */
export function withRoomWork<T extends Message>(host: Host, threadId: string, message: T): T {
  const botId = message.from?.botId;
  if (!botId || message.role !== "bot" || message.roomWork || !(message.card || message.secret || message.signIn)) return message;
  const group = host.store.groupByThread(threadId);
  const node = group && host.coordinator ? roomTurnNode(host, threadId, botId) : undefined;
  return node ? { ...message, roomWork: roomTurnAsker(host, { threadId, groupId: group.id, nodeId: node.id }).work } : message;
}

/** The person whose work an open card of a room holds, by what the card kept
 * when it was posted, never by the turn that runs now. Null: it kept that,
 * and no person can be named. Undefined: it kept nothing (a card of an earlier
 * release that no parked work names), or it is not an open card of a room. */
export function roomCardAsker(host: Host, threadId: string, card: Message): string | null | undefined {
  if (card.card?.answered || !host.store.groupByThread?.(threadId)) return undefined;
  const coordinator: Coordinator | undefined = host.coordinator;
  if (card.roomWork) {
    const { askedIn, askedUnder } = card.roomWork;
    const node = askedIn === undefined && askedUnder ? coordinator?.node(askedUnder) : undefined;
    // no person's line asked: what automation runs in that room now says nothing of this card
    if (node && rootOf(host, node).askedIn !== "") return speakerPerson(workSpeaker(host, node)) ?? null;
    return (askedIn && personOf(host.store.messageById(threadId, askedIn))) || null;
  }
  const parked = coordinator?.active().find((row) => row.threadId === threadId && row.cards?.includes(card.id));
  const speaker = parked && workSpeaker(host, parked);
  return speaker?.origin === "person" ? speakerPerson(speaker) : undefined;
}

/** A row an earlier release wrote says nothing of its work. When one person
 * alone wrote in the room before it, and no work was handed there, it can only
 * be theirs; otherwise nobody is named. */
function workBefore(host: Host, threadId: string, row: Message): RoomWork | undefined {
  const path: Message[] = host.store.activePath(threadId);
  const lines = path.slice(0, Math.max(0, path.findIndex((message) => message.id === row.id))).filter((message) => message.role === "user");
  const last = lines.at(-1);
  const person = personOf(last);
  if (!person || lines.some((line) => personOf(line) !== person)) return undefined;
  const handed = (host.coordinator as Coordinator | undefined)?.all().some((node) => node.threadId === threadId && node.parentId);
  return handed ? undefined : { askedIn: last!.id };
}

/** The person the turn of a room thread works for, on an organization server:
 * whom a conversation it opens belongs to. `person` is absent for automation's
 * turn. Undefined: not a room, a personal server, or no turn since the start. */
export function roomTurnPerson(host: Host, threadId: string): { person?: string } | undefined {
  if (host.IDENTITY?.kind !== "perspicax" || !host.store.groupByThread?.(threadId)) return undefined;
  const speaker: TurnSpeaker | undefined = host.turnSpeakers?.get(threadId);
  return speaker && { person: speakerPerson(speaker) };
}

/** delegate_bot from a room (a goal's member turn) may ask the same teammate for
 * several people: each has a work thread of their own there. `owner` is the
 * reader of a new one; `mine` says whether an existing one is theirs.
 * Undefined outside a room's turn: one per conversation. */
export function roomWorkThreads(host: Host, from: unknown, threadId: string, target: unknown): { owner?: string; mine(workThreadId: string): boolean } | undefined {
  const turn = roomTurnPerson(host, threadId);
  return turn && {
    owner: host.openedThreadOwner(from, threadId, target),
    mine: (workThreadId) => host.threadStarters.get(workThreadId) === turn.person,
  };
}

export interface RoomTurn {
  threadId: string;
  groupId: string;
  /** The runtime's node this turn runs. */
  nodeId?: string;
  /** The line that opened its round. */
  askedIn?: string;
  /** What the turn it goes on for answered. */
  work?: RoomWork;
  /** The row of this room it goes on after. */
  cardId?: string;
}

export interface RoomTurnAsker {
  speaker: TurnSpeaker;
  /** What this turn's root and rows keep. */
  work: RoomWork;
  /** Whoever asked has no account any more: the turn does not run. */
  gone: boolean;
  /** Nobody can say who asked: the turn does not run either. */
  unknown?: true;
}

/** Whom one turn in a room speaks for. A turn of the runtime's follows its
 * tree; a round follows the line that opened it; a turn that goes on for an
 * earlier one, what that one answered. */
export function roomTurnAsker(host: Host, turn: RoomTurn): RoomTurnAsker {
  const { threadId, groupId } = turn;
  const goneNow = (speaker: TurnSpeaker) => personGone(host as Parameters<typeof personGone>[0], speakerPerson(speaker));
  const unknown: RoomTurnAsker = { speaker: NOBODY_KNOWN, work: {}, gone: false, unknown: true };
  const row: Message | null = turn.cardId ? host.store.messageById(threadId, turn.cardId) : null;
  const work: RoomWork = turn.work ?? (turn.askedIn !== undefined ? { askedIn: turn.askedIn }
    : row?.roomWork ?? (row?.role === "bot" ? workBefore(host, threadId, row) : undefined) ?? {});
  const under = turn.nodeId ?? work.askedUnder;
  const node = under ? (host.coordinator as Coordinator | undefined)?.node(under) : undefined;
  if (node) {
    const speaker = workSpeaker(host, node);
    if (speaker === NOBODY_KNOWN) return unknown;
    const root = rootOf(host, node);
    const asked = root.threadId === threadId ? root.askedIn ?? root.request : undefined;
    return { speaker, work: asked !== undefined ? { askedIn: asked } : { askedUnder: node.id }, gone: goneNow(speaker) };
  }
  const { askedIn } = work;
  const line: Message | null | undefined = askedIn ? host.store.messageById(threadId, askedIn) : undefined;
  const person = personOf(line);
  if (askedIn && person) {
    const speaker: TurnSpeaker = { origin: "person", principalId: person, groupId };
    return { speaker, work: { askedIn }, gone: goneNow(speaker) };
  }
  if (host.IDENTITY?.kind === "perspicax") {
    if (askedIn === "") return { speaker: automation(host, threadId), work: { askedIn }, gone: false };
    // The asking line is not there any more, or nothing says which it was:
    // whoever wrote last did not ask for this work.
    if (!line) return unknown;
  }
  // A line that names nobody (automation, this computer's own app) goes on
  // for the room's latest person, unless their account is gone.
  const last: Message | undefined = host.store.activePath(threadId).findLast((message: Message) => message.role === "user" && message.sender?.id);
  const speaker: TurnSpeaker | undefined = last && { origin: "person", principalId: last.sender!.id!, groupId };
  if (last && speaker && !goneNow(speaker)) return { speaker, work: { askedIn: last.id }, gone: false };
  // A personal server's own line names nobody either: its root keeps which line asked.
  const own = line?.role === "user" && line.provenance === "person" && !line.sender?.id ? askedIn! : "";
  return { speaker: automation(host, threadId), work: { askedIn: own }, gone: false };
}
