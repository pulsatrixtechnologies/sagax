/** queuedStatus (moved from server/index.ts): why queued work has not started, as the requester's prompt says it
 * (outstandingAssignmentsPrompt). A room hand-off names the member whose turn holds the room (upstream #7810). The
 * thread of a card the teammate waits on, and another room, are named only where everyone who reads the requesting
 * conversation, now or later, reads them too: both pass the one guard, sourceSees. */
import type { HandoffView } from "../coordinator.ts";
import { roomReasonFor } from "../host/room-queued-reason.ts";
import { sourceSees } from "./queuedBehindPerson.ts";

export type Host = Record<string, any>;

export function createQueuedStatus(getHost: () => Host): (node: HandoffView) => string {
  const roomReason = roomReasonFor({
    group: (id) => getHost().store.group(id),
    groupByThread: (id) => getHost().store.groupByThread(id),
    get speakers() { return getHost().groupSpeakers; },
    sees: (node, place) => sourceSees(getHost(), node, place),
  });
  return function queuedStatus(node) {
    const card = getHost().queuedBehindPerson(node);
    return card?.threadId ? `waiting for a free slot: that teammate is waiting on the person's ${card.kind === "question" ? "answer" : card.kind} in its thread ${JSON.stringify(card.title)}; tell the person to open it`
      : card ? "waiting for a free slot: that teammate is waiting on a person"
      : roomReason(node) ?? "waiting for that teammate to be free";
  };
}
