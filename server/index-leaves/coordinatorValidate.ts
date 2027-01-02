// @ts-nocheck
/** coordinatorValidate (#1388). Pure move from server/index.ts. */
import { ROUTE_REFUSAL } from "../../shared/route-refusals.ts";
import { personGone } from "../people/person-gone.ts";
import { personalResultProblem } from "./icloudForTurn.ts";
import { carriedResultProblem } from "./turnAudience.ts";
import { roomWorkAbandoned } from "../turns/room-work-asker.ts";
export type Host = Record<string, any>;

/** Work about to go on for a person whose account is gone. In a room, whoever
 * asked for it, whenever that was: who wrote there since says nothing
 * (server/turns/room-work-asker.ts). Elsewhere, work of before this start: the
 * person its tree was opened for, or its root's conversation speaks for. */
function askedByPersonGone(host: Host, node: HandoffView): boolean {
  if (node.status === "running" || node.status === "source") return false;
  const root = node.parentId ? host.coordinator?.node(node.rootId) ?? node : node;
  if (roomWorkAbandoned(host, node)) return true;
  if (root.groupId || !(root.createdAt < host.SERVER_STARTED_AT)) return false;
  return [host.joinPerson(root.threadId), host.turnSpeakers.get(root.threadId)?.principalId].some((person) => personGone(host, person));
}

export function createCoordinatorValidate(getHost: () => Host): any {
function coordinatorValidate(node: HandoffView, parent?: HandoffView) {
  const host = getHost();

  if (askedByPersonGone(host, node)) return ROUTE_REFUSAL.sourceGone;
  // The room may have gained a reader while a teammate read for its person.
  // A one-way send goes on in its own conversation: only what its sender
  // reads of it is withheld (send-receipts.ts).
  const ownWork = node.oneWay && ["running", "waiting", "resume", "queued"].includes(node.status);
  const personal = personalResultProblem(host, node, parent) ?? (ownWork ? undefined : carriedResultProblem(host, node, parent));
  if (personal) return personal;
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
