/** The teammate's side of a hand-off (unified chat, 2026-11-09, #2901),
 * moved out of server/index.ts. A work thread a bot opened is not part of
 * its recipient's stream, so the recipient's chat showed nothing of the
 * ask. Its conversation gets a receipt: who asked (their avatar and name),
 * the brief, and, once the work settles, how it ended, drawn as one row
 * (HandoffRow). Never in the work thread itself, never twice.
 *
 * How it ended travels as data (shared/handoff-outcome.ts): the status, the
 * reason, the wait that ran out and the message that held the question the
 * work waited on. The row's name keeps the English line older apps read. */
import { redactSecretsInText } from "../redact.ts";
import { needsInputQuestion } from "../runtime-coordinator.ts";
import { isStreamSegment } from "../../shared/single-stream.ts";
import { handoffOutcomeOf, type HandoffOutcome, type SettledHandoffFacts } from "../../shared/handoff-outcome.ts";
import type { WireMessage } from "../../shared/wire.ts";

export type Host = Record<string, any>;
type Party = { id: string; name: string; color: WireMessage["from"] extends infer From ? From extends { color: infer Color } ? Color : never : never };
type Settled = SettledHandoffFacts & { id: string; result: string; cards?: readonly string[] };

/** The message of a work thread that asked the person what the work waited
 * on: the newest of its cards still there, else the teammate's newest line
 * that ends on its question. */
export function waitingQuestionMessageId(messages: readonly Pick<WireMessage, "id" | "role" | "kind" | "text">[], cards: readonly string[] = []): string | undefined {
  const card = cards.findLast((id) => messages.some((message) => message.id === id));
  if (card) return card;
  return messages.findLast((message) => message.role === "bot" && message.kind === "text" && needsInputQuestion(message.text ?? "") !== undefined)?.id;
}

/** The English line a result row is named (what an app without the record reads). */
export function handoffResultName(name: string, child: Pick<Settled, "status" | "result">): string {
  return child.status === "completed" ? `${name} replied` : `${name} — ${child.status}: ${child.result.split("\n", 1)[0]!.slice(0, 180)}`;
}

export function createIncomingHandoffReceipts(getHost: () => Host) {
  /** How a settled hand-off ended, as its result rows carry it. */
  function handoffOutcomeFor(child: Settled, asker: Pick<Party, "id" | "name"> | undefined): HandoffOutcome | undefined {
    const { store } = getHost();
    return handoffOutcomeOf(child, {
      questionMessageId: waitingQuestionMessageId(store.activePath(child.threadId), child.cards),
      ...(asker ? { askedBy: { botId: asker.id, name: asker.name } } : {}),
    });
  }
  function home(recipient: Party, workThreadId: string): string | undefined {
    const host = getHost();
    const work = host.store.taskByThread(recipient.id, workThreadId);
    if (!work || isStreamSegment(work)) return undefined;
    const conversation = host.conversationThreadFor(recipient, host.achievementThreadPerson(workThreadId) ?? undefined);
    return conversation && conversation !== workThreadId ? conversation : undefined;
  }
  const workRef = (recipient: Party, threadId: string) =>
    ({ botId: recipient.id, threadId, title: getHost().store.taskByThread(recipient.id, threadId)?.title ?? "Teammate work" });
  function noteIncomingHandoff(node: { id: string; threadId: string; text: string }, recipient: Party, sender: Party): void {
    const { store } = getHost();
    const at = home(recipient, node.threadId);
    if (!at || store.messagesFor(at).some((m: WireMessage) => m.tool?.handoffId === node.id && !m.roomRequest)) return;
    store.appendMessage(at, { role: "bot", kind: "activity",
      from: { botId: sender.id, name: sender.name, color: sender.color },
      tool: { name: `Asked by ${sender.name}`, ok: true, input: redactSecretsInText(node.text), handoffId: node.id },
      threadRef: workRef(recipient, node.threadId) });
  }
  function noteIncomingHandoffResult(child: Settled, recipient: Party, asker?: Pick<Party, "id" | "name">): void {
    const { store } = getHost();
    const at = home(recipient, child.threadId);
    if (!at || !store.messagesFor(at).some((m: WireMessage) => m.tool?.handoffId === child.id && !m.roomRequest)) return;
    if (store.messagesFor(at).some((m: WireMessage) => m.roomRequest?.id === child.id && m.roomRequest.phase === "result")) return;
    const done = child.status === "completed";
    const outcome = handoffOutcomeFor(child, asker);
    store.appendMessage(at, { role: "bot", kind: "activity",
      roomRequest: { id: child.id, phase: "result" },
      from: { botId: recipient.id, name: recipient.name, color: recipient.color },
      tool: { name: handoffResultName(recipient.name, child), ok: done,
        ...(done && child.result.trim() ? { output: redactSecretsInText(child.result.trim()).slice(0, 2_000) } : {}),
        ...(outcome ? { outcome } : {}) },
      threadRef: workRef(recipient, child.threadId) });
    // News the person has not seen: the conversation reads unread until they
    // open it, as the conversation that asked does (report, markUnread).
    if (!done) store.patchTask(recipient.id, at, { unread: true });
  }
  return { handoffOutcomeFor, noteIncomingHandoff, noteIncomingHandoffResult };
}
