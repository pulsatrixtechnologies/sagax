// A record reference in a card's plain words (M-20261210-001, D-20261210-001):
// an option's label, an approval's title, summary, command and facts, a
// proposal's summary. These fields are drawn as plain text, never as Markdown
// (CardMarkdown draws the fields that are a bot's prose), so the one thing
// read in them is a record link, `[#481516](sagax://record/...)`: it is the
// conversation's own chip (RecordLink) and opens the same record window, read
// as the person looking at the card. Every other character stays exactly as
// it was written: no other link, no bold, no list is made of it.
//
// The chip sits in cards that have their own clicks and keys (a row that
// answers, a line that unfolds). Its click, and every click in the record
// window it opens (a React child of the chip, drawn in a portal), stops at
// the boundary here: opening a record never answers, folds or sends a card.
import { Fragment, type ReactNode } from "react";

import { RecordLink } from "./RecordLink";
import { mentionsRecordScheme, parseRecordLink, type RecordRef } from "../../shared/record-cards";

/** `[label](sagax://record/...)` in plain words: the label as Markdown
 * writes it (brackets and backslashes escaped), the address without a space. */
const RECORD_LINK = /\[((?:\\.|[^\]\\\n])*)\]\(\s*(sagax:\/\/record\/[^)\s]*)\s*\)/gi;

export type CardRecordPart = string | { label: string; record: RecordRef | null };

/** A plain field's parts: its words, and each record link it holds. A link
 * that does not parse keeps its label alone (`record` null), as in a bubble. */
export function cardRecordParts(text: string): CardRecordPart[] {
  if (!mentionsRecordScheme(text)) return [text];
  const parts: CardRecordPart[] = [];
  let last = 0;
  for (const match of text.matchAll(RECORD_LINK)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    parts.push({ label: match[1]!.replace(/\\([\\[\]])/g, "$1"), record: parseRecordLink(match[2]) });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** Whether these words hold a record link the card draws as a chip. */
export function hasCardRecord(...texts: readonly (string | undefined)[]): boolean {
  return texts.some((text) => Boolean(text) && cardRecordParts(text!).some((part) => typeof part !== "string" && part.record !== null));
}

/** Where a reference's clicks stop: the chip's own and those of the record
 * window it opens never reach the card's row, fold or send. The pointer
 * reaches the chip even where the words around it let it through to a row. */
export function CardRecordBoundary({ children }: { children: ReactNode }) {
  return (
    <span data-card-record="" className="pointer-events-auto relative" onClick={(event) => event.stopPropagation()}>
      {children}
    </span>
  );
}

/** Plain words with their record references as chips. `draftId` is the
 * composer the record window's "Ask" writes in (CardMarkdown's cardDraftId). */
export function CardRecordText({ text, draftId }: { text: string; draftId?: string }) {
  const parts = cardRecordParts(text);
  if (parts.length === 1 && typeof parts[0] === "string") return <>{text}</>;
  return (
    <>
      {parts.map((part, index) => typeof part === "string" || !part.record
        ? <Fragment key={index}>{typeof part === "string" ? part : part.label}</Fragment>
        : <CardRecordBoundary key={index}><RecordLink record={part.record} draftId={draftId}>{part.label}</RecordLink></CardRecordBoundary>)}
    </>
  );
}
