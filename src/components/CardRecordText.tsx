// A record reference on a card (M-20261210-001, D-20261210-001). A card's
// fields are plain words (an app released before reads them as they are);
// the linked copy of some of them rides beside, in `card.recordTexts`
// (shared/card-record-texts.ts). `CardRecordWords` hands a card's copies to
// what it draws: `CardMarkdown` (the bot's prose) and `CardRecordText` (a
// plain field: an option's label, a note under the rows, a fact's value, a
// title) draw a field from its linked copy, where a record link is the
// conversation's own chip (RecordLink) and opens the same record window, read
// as the person looking at the card. A record link whose address does not
// parse stays its whole text, character for character.
//
// A field that shows what is sent or run (a command line, an argument's
// value, a raw payload, a settled line that quotes them) is never drawn from
// a copy and never loses a character: it is its own words whole, and
// `CardRecordRefs` offers the records it names as chips beside it.
//
// The chip sits in cards that have their own clicks and keys (a row that
// answers, a line that unfolds). Its click, and every click in the record
// window it opens (a React child of the chip, drawn in a portal), stops at
// the boundary here: opening a record never answers, folds or sends a card.
import { createContext, Fragment, useContext, type ReactNode } from "react";

import { RecordLink } from "./RecordLink";
import { linkedCopyOf, literalRecordRefs, unbracketedRecords } from "../../shared/card-record-texts";
import { mentionsRecordScheme, parseRecordLink, type RecordRef } from "../../shared/record-cards";

const NO_COPIES: readonly string[] = [];
const CardRecordTextsContext = createContext<readonly string[]>(NO_COPIES);

/** A card's linked copies (`card.recordTexts`) for everything drawn under it. */
export function CardRecordWords({ copies, children }: { copies?: readonly string[]; children: ReactNode }) {
  return <CardRecordTextsContext.Provider value={copies?.length ? copies : NO_COPIES}>{children}</CardRecordTextsContext.Provider>;
}

/** The linked copies of the card being drawn. */
export function useCardRecordTexts(): readonly string[] {
  return useContext(CardRecordTextsContext);
}

/** The words a card draws for one of its prose fields: its linked copy,
 * else the field; a record reference the bot wrote between brackets stands
 * without them. Never used for what is sent or run (CardRecordRefs). */
export function useLinkedCopy(text: string): string;
export function useLinkedCopy(text: string | undefined): string | undefined;
export function useLinkedCopy(text: string | undefined): string | undefined {
  const copies = useContext(CardRecordTextsContext);
  return text === undefined ? undefined : unbracketedRecords(linkedCopyOf(text, copies));
}

/** `[label](sagax://record/...)` in plain words: the label as Markdown
 * writes it (brackets and backslashes escaped), the address without a space. */
const RECORD_LINK = /\[((?:\\.|[^\]\\\n])*)\]\(\s*(sagax:\/\/record\/[^)\s]*)\s*\)/gi;

export type CardRecordPart = string | { label: string; record: RecordRef };

/** A plain field's parts: its words, and each record link it holds whose
 * address parses. A link whose address does not parse is its whole text. */
export function cardRecordParts(text: string): CardRecordPart[] {
  if (!mentionsRecordScheme(text)) return [text];
  const parts: CardRecordPart[] = [];
  let last = 0;
  for (const match of text.matchAll(RECORD_LINK)) {
    const record = parseRecordLink(match[2]);
    if (!record) continue;
    const at = match.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    parts.push({ label: match[1]!.replace(/\\([\\[\]])/g, "$1"), record });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** Whether these words hold a record link the card draws as a chip. */
export function hasCardRecord(...texts: readonly (string | undefined)[]): boolean {
  return texts.some((text) => Boolean(text) && cardRecordParts(text!).some((part) => typeof part !== "string"));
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

/** A plain field with its record references as chips, drawn from the
 * field's linked copy when the card has one. `draftId` is the composer the
 * record window's "Ask" writes in (CardMarkdown's cardDraftId). */
export function CardRecordText({ text, draftId }: { text: string; draftId?: string }) {
  const shown = useLinkedCopy(text);
  const parts = cardRecordParts(shown);
  if (parts.length === 1 && typeof parts[0] === "string") return <>{parts[0]}</>;
  return (
    <>
      {parts.map((part, index) => typeof part === "string"
        ? <Fragment key={index}>{part}</Fragment>
        : <CardRecordBoundary key={index}><RecordLink record={part.record} draftId={draftId}>{part.label}</RecordLink></CardRecordBoundary>)}
    </>
  );
}

/** The records a field that shows what is sent or run names, as chips beside
 * its words (never in place of one): each record link written in it whose
 * address parses, and the records the card's linked copies give its words
 * (an approval's argument that is a record's id). Nothing when it names none. */
export function CardRecordRefs({ text, draftId, className, copies }: { text: string | undefined; draftId?: string; className?: string; copies?: readonly string[] }) {
  const drawn = useContext(CardRecordTextsContext);
  const refs = literalRecordRefs(text, copies ?? drawn);
  if (!refs.length) return null;
  return (
    <span data-card-record-refs="" className={className ?? "ms-1.5 inline-flex flex-wrap items-center gap-1 align-baseline"}>
      {refs.map((ref, index) => (
        <CardRecordBoundary key={index}><RecordLink record={ref.record} draftId={draftId}>{ref.label}</RecordLink></CardRecordBoundary>
      ))}
    </span>
  );
}
