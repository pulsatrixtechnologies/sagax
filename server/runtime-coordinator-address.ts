// Where a hand-off points and how two assignment rows relate: the room
// address of a row, same speaker, ancestor, the legacy view kind, the
// origin each side reads, and whose turn a root turn is. Pure, split out
// of runtime-coordinator.ts.
import type { HandoffView, RoomAddress } from "./runtime/coordinator-types.ts";
import type { WorkOrigin } from "./peers/peer-provenance.ts";
import type { Assignment, Origin } from "./runtime/types.ts";

export const address = (a: Assignment): RoomAddress => {
  const { groupId, threadId } = a.assignee.destination;
  return { threadId, botId: a.assignee.botId, ...(groupId !== undefined ? { groupId } : {}) };
};

export const sameSpeaker = (a: Assignment, source: RoomAddress): boolean =>
  a.assignee.destination.groupId === source.groupId && a.assignee.destination.threadId === source.threadId && a.assignee.botId === source.botId;

/** Work cannot go back up its own tree: a direct ancestor, or the same bot
 * in the same room. */
export const ancestorOf = (ancestor: RoomAddress, target: RoomAddress): boolean =>
  ancestor.botId === target.botId && (!ancestor.groupId || !target.groupId || ancestor.groupId === target.groupId);

/** Same-room work is an "assignment"; anything else is "work" (a root too). */
export const kindOf = (groupId: string | undefined, parent: Assignment | undefined): HandoffView["kind"] =>
  groupId !== undefined && parent?.assignee.destination.groupId === groupId ? "assignment" : "work";

/** The tree's origin as the legacy view shows it: a person's quoted request
 * is the user's; an empty quote is no origin; anything else is outside. */
export function legacyOrigin(origin: Origin): WorkOrigin | undefined {
  if (origin.kind !== "person") return { kind: "outside" };
  return origin.quote ? { kind: "user", request: origin.quote, ...(origin.call ? { call: origin.call } : {}) } : undefined;
}

/** The root's first turn is the host's own (begin(), executions 1): the
 * legacy "source". Any later turn of a root is one the runtime dispatched
 * (a resume, a rerun), and the host must read it as running. */
export const hostFirstTurn = (a: Assignment): boolean => !a.parentId && a.status === "running" && a.executions === 1;

/** The legacy origin of a requesting turn as the runtime records it. */
export function runtimeOrigin(origin: WorkOrigin | undefined, source: RoomAddress): Origin {
  return origin?.kind === "user"
    ? { kind: "person", source: "chat", ref: source.threadId, quote: origin.request, ...(origin.call ? { call: origin.call } : {}) }
    : { kind: "outside", source: "chat", ref: source.threadId };
}
