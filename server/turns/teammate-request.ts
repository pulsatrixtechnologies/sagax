// A teammate's request is not the person's question (M-20261211-008).
//
// Production, 2026-12-11 00:30: one bot sent another bot of the same person
// a one-way notice. The receiving bot ended its turn on a NEEDS INPUT line
// that named the sender ("<Sender>, can you restart that thread …?"). A
// one-way notice carries nothing back to a bot, so the work parked on the
// person: postInputRequest drew the line as a "Needs you" card in the
// receiver's own conversation AND in the sender's, and Today listed each
// card as its own row. The person read the same question twice, and it
// was not even addressed to them.
//
// The rule: a question that opens by naming the bot that handed the work
// over (a bot of the same person, outside a room) is that bot's request.
// The work does not park on the person: its turn ends with its reply, which
// goes back to that bot the way a reply goes (its resume report, or a
// one-way send's return line, server/team/send-receipts.ts). A real
// question for the person still parks and shows once (D-20261210-019).

import { addressedTo } from "../../shared/addressed-to.ts";
import { personAttention } from "../../shared/person-attention.ts";
import type { WireMessage, WireTask } from "../../shared/wire.ts";
import { needsInputQuestion } from "../runtime-coordinator.ts";
import { personRequestOpen, personRequestWorkThread } from "../approvals/waiting-card-skip.ts";
import { openedByOwnBot, type SameOwner } from "./bot-to-bot.ts";

export interface TeammateNode { botId: string; parentId?: string; groupId?: string; cards?: readonly string[] }

export interface TeammateDeps {
  sameOwner: SameOwner | undefined;
  /** A bot's current name. */
  name(botId: string): string | undefined;
}

/** The question names `requesterId`, a bot of the same person as `botId`,
 * and is not tagged for the person (shared/person-attention.ts). */
function requestOf(botId: string, requesterId: string, question: string, deps: TeammateDeps): boolean {
  if (requesterId === botId || !deps.sameOwner?.(botId, requesterId)) return false;
  if (personAttention(question)?.kind === "human") return false;
  return addressedTo(question, deps.name(requesterId));
}

/** The coordinator's host ports for a teammate's question: whose it is, and
 * closing its cards once the requester answered it (#9796). */
export function teammateQuestionHooks(deps: TeammateDeps, settle: (threadId: string, how: "answered", question: string) => void) {
  return {
    forRequester: (node: TeammateNode, parent: { botId: string; groupId?: string } | undefined, question: string) =>
      requestForRequester(node, parent, question, deps),
    answeredByRequester: (node: { threadId: string }, question: string) => settle(node.threadId, "answered", question),
  };
}

/** A child's question that names the bot of the same person that handed it
 * the work: that bot's request, never the person's question. Never in a room
 * (a room's work answers in the room) and never on the person's own cards. */
export function requestForRequester(node: TeammateNode, parent: { botId: string; groupId?: string } | undefined, question: string, deps: TeammateDeps): boolean {
  if (!node.parentId || !parent || node.groupId || parent.groupId || node.cards?.length) return false;
  return requestOf(node.botId, parent.botId, question, deps);
}

type OpenedTask = Pick<WireTask, "openedBy" | "routineRunId" | "routineResults">;

/** The same, for a question said in a thread another bot of the same person
 * opened for `botId` (server/turns/bot-to-bot.ts openedByOwnBot): the name of
 * that bot when the question is its request. */
export function requestOfOpener(botId: string, task: OpenedTask | undefined, question: string, deps: TeammateDeps): string | undefined {
  const opener = task?.openedBy?.botId;
  if (!opener || !openedByOwnBot(task, botId, deps.sameOwner) || !requestOf(botId, opener, question, deps)) return undefined;
  return deps.name(opener) ?? task!.openedBy!.name ?? opener;
}

/** The request a finished child's reply hands to the bot that sent it: the
 * NEEDS INPUT line its turn ended on, when that line names that bot. */
export function requestInReply(child: TeammateNode & { status: string; result?: string }, parent: { botId: string; groupId?: string } | undefined, deps: TeammateDeps): string | undefined {
  if (child.status !== "completed") return undefined;
  const question = needsInputQuestion(child.result ?? "");
  return question !== undefined && requestForRequester(child, parent, question, deps) ? question : undefined;
}

type OpenRow = { threadId: string; message: WireMessage };

export interface StrandedRequestDeps extends TeammateDeps {
  /** The open waiting rows (the store's index, waitingCardSkip.openWaitingRows). */
  open(): readonly OpenRow[];
  task(botId: string, threadId: string): OpenedTask | undefined;
  /** Close the row as expired with this line to its work; `quiet`: another
   * row of the same work already told it. */
  close(row: OpenRow, note: string, quiet: boolean): boolean;
  localeFor?(threadId: string): "en" | "fr";
}

/** The line the parked work hears when its request for a teammate leaves the
 * person's list. */
export function strandedRequestNote(name: string, locale: "en" | "fr" = "en"): string {
  return locale === "fr"
    ? `Cette question s'adressait à ${name}, pas à la personne : elle a été retirée de sa liste, sans réponse. Envoie-la à ${name}, ou termine ici.`
    : `This question was for ${name}, not for the person: it was taken off their list, unanswered. Send it to ${name}, or end here.`;
}

/** The request a waiting row asks of the bot that opened its work thread,
 * with that bot's name; undefined for a real question for the person. */
export function strandedRequest(message: WireMessage, deps: Pick<StrandedRequestDeps, "task" | "sameOwner" | "name">): { name: string } | undefined {
  if (!personRequestOpen(message)) return undefined;
  const request = message.inputRequest;
  const card = message.attention;
  const botId = request?.botId ?? card?.botId;
  const work = personRequestWorkThread(message);
  const question = request?.question ?? (card?.kind === "question" && card.items.length === 1 && !card.routineRunId ? card.items[0]!.text : undefined);
  if (!botId || !work || !question) return undefined;
  const name = requestOfOpener(botId, deps.task(botId, work), question, deps);
  return name ? { name } : undefined;
}

/** At the start and each hour: the rows a teammate's request left waiting on
 * the person (raised before this rule) close with the reason, and their work
 * hears it once. Returns how many rows closed. */
export function closeStrandedRequests(deps: StrandedRequestDeps): number {
  const told = new Set<string>();
  let closed = 0;
  for (const row of deps.open()) {
    const found = strandedRequest(row.message, deps);
    if (!found) continue;
    const work = personRequestWorkThread(row.message)!;
    try {
      if (deps.close(row, strandedRequestNote(found.name, deps.localeFor?.(row.threadId) ?? "en"), told.has(work))) closed += 1;
      told.add(work);
    } catch {
      // one row that fails to close leaves the others to close
    }
  }
  return closed;
}
