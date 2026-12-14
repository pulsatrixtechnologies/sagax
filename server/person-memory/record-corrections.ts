// Correcting one fact of a person's record, once.
//
// The old line is struck and marked as replaced. The new line is the
// person's own (`from you`, sure 1, dated today). The old line keeps the
// places it was seen. A bot note that holds the same wording is struck in
// the note's own grammar, and the correction is written under it, so the
// next turn of any of the person's bots reads the corrected fact. Erasing
// a fact records its identity, so a later reading does not learn it again.
import { factIdentity, foldForMatch, isMemoryDate, parseMemoryEntries, untilMark } from "../memory/memory-entries.ts";
import {
  liveFacts,
  newMark,
  parseRecord,
  recordFacts,
  serializeRecord,
  type RecordDoc,
  type RecordFact,
} from "./record-format.ts";

export const YOU_SOURCE = "you";

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

/** A fact as it is compared: a strike-through is not part of the words. */
export const compared = (text: string) => factIdentity(clean(text).replace(/^~~([\s\S]*)~~$/, "$1"));

const WORD = /[\p{L}\p{N}'$]+/gu;
const wordsOf = (text: string) => new Set(foldForMatch(text).match(WORD) ?? []);

/** Dropping up to two words, with none added, is the same fact, not a
 * correction: a wording that adds words is a correction however many old
 * words it keeps. */
export function nearTheSame(next: string, old: string): boolean {
  const kept = wordsOf(next);
  const before = wordsOf(old);
  const dropped = [...before].filter((word) => !kept.has(word)).length;
  // kept.size + dropped <= before.size says the new wording adds no word.
  return kept.size > 0 && dropped <= 2 && kept.size + dropped <= before.size;
}

export interface FactRequest {
  mark?: string;
  /** The wording on screen, used when the line has no mark. */
  previous?: string;
  text?: string;
  erase?: boolean;
  date: string;
}

export interface NoteText {
  id: string;
  text: string;
}

export interface PlannedCorrection {
  missing: boolean;
  changed: boolean;
  mark: string;
  /** The wording a bot note must stop repeating. */
  oldText: string;
  recordText: string;
  label: string;
  notes: NoteText[];
  /** The words the changes window shows. Null when nothing was written. */
  summary: { from: string; to: string } | { erased: string } | null;
}

function liveFact(doc: RecordDoc, request: FactRequest): RecordFact | undefined {
  const live = recordFacts(doc).filter((fact) => !fact.struck);
  if (request.mark) return live.find((fact) => fact.mark === request.mark);
  const previous = request.previous?.trim();
  if (!previous) return undefined;
  return live.find((fact) => compared(fact.text) === compared(previous));
}

const MARK_SUFFIX = / · \^([0-9a-z]{4,12})(?: · replaced by \^([0-9a-z]{4,12}))?\s*$/;

/** The words a dated note line holds, or null when the line is not a fact.
 * Read with the shared entry grammar the record and the prompt loader use,
 * so a line with an until date, a readers prefix or no source word parses
 * exactly as the same line parses in the record. */
function noteBody(line: string): { body: string; struck: boolean; mark: string; prefix: string; until: string | null } | null {
  if (!/^- (?:~~)?\d{4}-\d{2}-\d{2} · /.test(line)) return null;
  const marked = MARK_SUFFIX.exec(line);
  const bare = (marked ? line.slice(0, marked.index) : line)
    // A sentence struck whole is read the way the record parser reads it.
    .replace(/^- ~~(\d{4}-\d{2}-\d{2} · [^·]+ · )(.*)~~$/, "- $1~~$2~~");
  const [entry] = parseMemoryEntries(bare);
  if (!entry || !entry.body) return null;
  return { body: entry.body, struck: entry.struck, mark: marked?.[1] ?? "", prefix: entry.prefix, until: entry.until };
}

/** Strikes the same wording in a bot's note. `next` null only strikes (an
 * erase). Returns null when the note does not hold that wording live. */
export function strikeNoteFact(text: string, oldText: string, next: { date: string; text: string } | null): string | null {
  const identity = compared(oldText);
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const at = lines.findIndex((line) => {
    const held = noteBody(line);
    return Boolean(held && !held.struck && compared(held.body) === identity);
  });
  if (at < 0) return null;
  const held = noteBody(lines[at]!)!;
  const suffix = held.mark ? ` · ^${held.mark}` : "";
  lines[at] = `${held.prefix}~~${held.body}~~${untilMark(held.until ?? undefined)}${suffix}`;
  if (next && isMemoryDate(next.date) && clean(next.text)) {
    lines.splice(at + 1, 0, `- ${next.date} · from you · ${clean(next.text)}`);
  }
  return lines.join("\n");
}

function rememberRefused(doc: RecordDoc, text: string): void {
  const identity = factIdentity(clean(text));
  if (identity && !doc.header.refused.includes(identity)) doc.header.refused.push(identity);
}

/** The record's next text, and the bot notes that hold the old wording.
 * Nothing is written here. */
export function planRecordCorrection(recordText: string, request: FactRequest, notes: readonly NoteText[]): PlannedCorrection {
  const same = { missing: false, changed: false, mark: request.mark ?? "", oldText: "", recordText, label: "", notes: [] as NoteText[], summary: null };
  const doc = parseRecord(recordText);
  const target = liveFact(doc, request);
  if (!target) return { ...same, missing: true };
  if (request.erase) {
    const oldText = target.text;
    rememberRefused(doc, oldText);
    doc.facts = doc.facts.filter((item) => item !== target);
    doc.sources = doc.sources.filter((line) => !(line.kind === "source" && target.mark && line.mark === target.mark));
    doc.header.edited = true;
    return { missing: false, changed: true, mark: target.mark, oldText, recordText: serializeRecord(doc), label: "Erased one fact", notes: struckNotes(notes, oldText, null), summary: { erased: oldText } };
  }
  const next = clean(request.text ?? "");
  if (!next || factIdentity(next) === factIdentity(target.text) || nearTheSame(next, target.text)) return { ...same, mark: target.mark };
  const today = isMemoryDate(request.date) ? request.date : new Date().toISOString().slice(0, 10);
  const taken = new Set(recordFacts(doc).map((fact) => fact.mark).filter(Boolean));
  const mark = newMark(`${today}\n${factIdentity(next)}`, taken);
  taken.add(mark);
  if (!target.mark) target.mark = newMark(`${target.date}\n${factIdentity(target.text)}`, taken);
  target.struck = true;
  target.replacedBy = mark;
  const written: RecordFact = {
    kind: "fact",
    mark,
    date: today,
    source: YOU_SOURCE,
    ...(target.readers ? { readers: target.readers } : {}),
    text: next,
    until: null,
    struck: false,
    replacedBy: null,
    tail: "",
    more: [],
  };
  doc.facts.splice(doc.facts.indexOf(target) + 1, 0, written);
  doc.sources.push({ kind: "source", mark, source: YOU_SOURCE, item: null, read: today, sure: 1, quote: null, extra: [] });
  doc.header.edited = true;
  return {
    missing: false,
    changed: true,
    mark,
    oldText: target.text,
    recordText: serializeRecord(doc),
    label: "Corrected one fact",
    notes: struckNotes(notes, target.text, { date: today, text: next }),
    summary: { from: target.text, to: next },
  };
}

function struckNotes(notes: readonly NoteText[], oldText: string, next: { date: string; text: string } | null): NoteText[] {
  const out: NoteText[] = [];
  for (const note of notes) {
    const text = strikeNoteFact(note.text, oldText, next);
    if (text && text !== note.text) out.push({ id: note.id, text });
  }
  return out;
}

/** The words a correction changed, for the changes window. The file's
 * earlier text stays in the journal and is not copied out under another name. */
export function correctionSummary(before: string | null, after: string | null): { from: string; to: string } | { erased: string } | null {
  if (!before || !after) return null;
  try {
    const previous = liveFacts(parseRecord(before));
    const next = liveFacts(parseRecord(after));
    const added = next.find((fact) => !previous.some((item) => factIdentity(item.text) === factIdentity(fact.text)));
    const removed = previous.find((fact) => !next.some((item) => factIdentity(item.text) === factIdentity(fact.text)));
    if (added && removed) return { from: removed.text, to: added.text };
    if (removed && !added) return { erased: removed.text };
    return null;
  } catch {
    return null;
  }
}
