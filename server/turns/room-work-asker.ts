// Whom a room turn speaks for: the person who asked for the work, never the
// one who happened to write last in the room. The runtime keeps the asking
// line on the tree's root (Assignment.askedIn), so a hand-off, a resume with
// a teammate's results and a turn run again after a restart all speak for
// the same person, whatever was written meanwhile.
import { routineLineage, type TurnSpeaker } from "../engines/engine-access.ts";
import { requestSourceForCard } from "../auth/guarded-requests.ts";
import { roomTurnNode } from "../index-leaves/roomIncidentAudience.ts";
import { personGone } from "../people/person-gone.ts";
import type { Coordinator, HandoffView } from "../runtime/coordinator-types.ts";
import type { Message } from "../store.ts";

export type Host = Record<string, any>;

const NOBODY_KNOWN: TurnSpeaker = { origin: "person" };

const personOf = (line: Message | null | undefined): string | undefined =>
  line?.role === "user" && !line.peerAsk ? line.sender?.id?.trim() || undefined : undefined;

function rootOf(host: Host, node: HandoffView): HandoffView {
  const coordinator: Coordinator | undefined = host.coordinator;
  return node.parentId ? coordinator?.node(node.rootId) ?? node : node;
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
    for (let steps = 0; from.parentId && steps < 32; steps++) {
      from = host.coordinator?.node(from.parentId) ?? root;
      if (!from.groupId) break;
    }
    return host.peerSpeaker(from.botId, from.threadId);
  }
  const principalId = String(host.turnSpeakerPrincipals?.get(root.threadId)
    || (speaker && "principalId" in speaker ? speaker.principalId : "")
    || host.store.taskByThread?.(root.botId, root.threadId)?.ownerPrincipalId || "").trim();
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

/** The person whose work an open card of a room holds. A parked card names
 * its node; any other belongs to the turn its bot is running now. */
export function roomCardAsker(host: Host, threadId: string, card: Message): string | undefined {
  const botId = card.from?.botId;
  if (!botId || card.card?.answered || !host.store.groupByThread?.(threadId)) return undefined;
  const coordinator: Coordinator | undefined = host.coordinator;
  const node = coordinator?.active().find((row) => row.threadId === threadId && row.cards?.includes(card.id)) ?? (coordinator ? roomTurnNode(host, threadId, botId) : undefined);
  const speaker = node && workSpeaker(host, node);
  return speaker?.origin === "person" ? speakerPerson(speaker) : undefined;
}

export interface RoomTurn {
  threadId: string;
  groupId: string;
  /** The runtime's node this turn runs. */
  nodeId?: string;
  /** The line that opened its round. */
  askedIn?: string;
  /** The card it goes on after. */
  cardId?: string;
}

export interface RoomTurnAsker {
  speaker: TurnSpeaker;
  /** The line of this room that asked, "" when no person's did: what this
   * turn's root keeps. Absent when it was asked somewhere else. */
  askedIn?: string;
  /** Whoever asked has no account any more: the turn does not run. */
  gone: boolean;
}

/** Whom one turn in a room speaks for. A turn of the runtime's follows its
 * tree; a round follows the line that opened it; a turn that goes on after a
 * card, the request that card came from. */
export function roomTurnAsker(host: Host, turn: RoomTurn): RoomTurnAsker {
  const { threadId, groupId } = turn;
  const goneNow = (speaker: TurnSpeaker) => personGone(host as Parameters<typeof personGone>[0], speakerPerson(speaker));
  const node = turn.nodeId ? (host.coordinator as Coordinator | undefined)?.node(turn.nodeId) : undefined;
  if (node) {
    const speaker = workSpeaker(host, node);
    const root = rootOf(host, node);
    const asked = root.threadId === threadId ? root.askedIn ?? root.request : undefined;
    return { speaker, ...(asked !== undefined ? { askedIn: asked } : {}), gone: goneNow(speaker) };
  }
  const askedIn = turn.askedIn ?? (turn.cardId ? requestSourceForCard(host.store.messagesFor(threadId), turn.cardId) : undefined);
  const person = askedIn ? personOf(host.store.messageById(threadId, askedIn)) : undefined;
  if (askedIn && person) {
    const speaker: TurnSpeaker = { origin: "person", principalId: person, groupId };
    return { speaker, askedIn, gone: goneNow(speaker) };
  }
  // A line that names nobody (automation, this computer's own app) goes on
  // for the room's latest person, unless their account is gone.
  const last: Message | undefined = host.store.activePath(threadId).findLast((message: Message) => message.role === "user" && message.sender?.id);
  const speaker: TurnSpeaker | undefined = last && { origin: "person", principalId: last.sender!.id!, groupId };
  if (last && speaker && !goneNow(speaker)) return { speaker, askedIn: last.id, gone: false };
  return { speaker: automation(host, threadId), askedIn: "", gone: false };
}
