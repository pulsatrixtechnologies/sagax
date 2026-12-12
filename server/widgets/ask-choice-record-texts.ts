// The linked copy of an ask_choice card's words (M-20261210-001): which of
// the card's plain fields may have one, and the closing reason's copy kept
// on the card it closes (shared/card-record-texts.ts).
import { boundedRecordTexts, cardRecordTexts } from "../../shared/card-record-texts.ts";
import type { AskFact, AskQuestion } from "../../shared/ask-question.ts";
import type { Message } from "../store.ts";
import type { AgentCardStore } from "./chat-card-types.ts";

/** The card's fields that may be drawn from a linked copy: its title, its
 * question, every detail, a row's question, a fact's value. */
export function cardProseFields(value: { title?: string; subtitle?: string; details?: (string | undefined)[]; questions?: AskQuestion[]; facts?: AskFact[] }): string[] {
  return [
    value.title, value.subtitle, ...(value.details ?? []),
    ...(value.questions ?? []).flatMap((row) => [row.question, ...row.options.map((option) => option.description)]),
    ...(value.facts ?? []).map((fact) => fact.value),
  ].filter((field): field is string => typeof field === "string" && field.length > 0);
}

/** A card closed with a reason that names a record: the reason's linked
 * copy joins the card's own before it closes, so the closed card draws it. */
export function withReasonCopy(args: { store: AgentCardStore }, found: { threadId: string; message: Message }, given: unknown, reason?: string): Message {
  const copies = reason ? cardRecordTexts(given, [reason]) : undefined;
  const card = found.message.card;
  if (!copies || !card) return found.message;
  const next = { ...card, recordTexts: boundedRecordTexts([...(card.recordTexts ?? []), ...copies]) };
  return args.store.patchMessage(found.threadId, found.message.id, { card: next }) ?? { ...found.message, card: next };
}
