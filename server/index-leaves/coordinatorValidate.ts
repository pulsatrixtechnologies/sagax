// @ts-nocheck
/** coordinatorValidate (#1388). Pure move from server/index.ts. */
import { ROUTE_REFUSAL } from "../../shared/route-refusals.ts";
import { personGone } from "../people/person-gone.ts";
export type Host = Record<string, any>;

/** Work of before this start that is about to go on for a person whose
 * account is gone: the one its tree was opened for, or the one its root's
 * conversation speaks for (a room: who wrote the request, and the last
 * person's line, which a room turn speaks as). */
function askedByPersonGone(host: Host, node: HandoffView): boolean {
  if (node.status === "running" || node.status === "source") return false;
  const root = node.parentId ? host.coordinator?.node(node.rootId) ?? node : node;
  if (!(root.createdAt < host.SERVER_STARTED_AT)) return false;
  const people = root.groupId
    ? [root.request && host.store.messageById(root.threadId, root.request)?.sender?.id,
      host.store.activePath(root.threadId).findLast((message) => message.role === "user" && message.sender?.id)?.sender?.id]
    : [host.joinPerson(root.threadId), host.turnSpeakers.get(root.threadId)?.principalId];
  return people.some((person) => personGone(host, person));
}

export function createCoordinatorValidate(getHost: () => Host): any {
function coordinatorValidate(node: HandoffView, parent?: HandoffView) {
  const host = getHost();

  if (askedByPersonGone(host, node)) return ROUTE_REFUSAL.sourceGone;
  // A one-way notice that started belongs to its recipient (send_to_bot
  // moves ownership): a later change to the sender's peers or review does
  // not take it back. Its thread and bot must still exist.
  if (node.oneWay && node.executions > 0) return host.roomHandoffProblem(node);
  // A root is the bot's own turn in its place, checked on every tick while
  // it runs: the place's rule, never the rule for work handed between bots
  // (roomRootProblem, M-20261207-060).
  const route = node.parentId ? host.roomHandoffProblem(node, parent) : host.roomRootProblem(node);
  if (route) return route;
  const refused = host.peerReviews.get(node.id);
  if (refused && refused !== "asking") return refused;
  if (!parent || node.approvalGranted || !host.store.bot(parent.botId)?.approvePeerComms || host.fullAccessForSource(parent.botId, parent.threadId)) return undefined;
  // Work that never started waits for the person's card (reviewHolds);
  // work already under way needs a request the person approved.
  return node.status === "queued" && node.executions === 0 ? undefined : "Sender now requires peer approval; submit a new approved request";

}
  return coordinatorValidate;
}
