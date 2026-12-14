// A turn leans on the person's Memory. Names in the message are matched to
// that person's records (people, companies, projects, open promises). The
// short cards ride inside today's recalled block: the same opening line, the
// same character budget, in front of the message, never in the system prompt.
//
// A room gets only the facts marked for that room (record-audience.ts).
// A colleague's bot never opens this person's folder. sharedView draws the
// facts a share may show (dates, one source word, no excerpt, no item). The
// copy into the colleague's own folder is a later step; this turn reads only
// the folder of the bot's own person.
import type { MemoryDestination } from "../memory/memory-audience.ts";
import { factIdentity, foldForMatch, isMemoryDate } from "../memory/memory-entries.ts";
import { RECALL_CLOSE, RECALL_OPEN } from "../recall/recall.ts";
import { memoryDate } from "../workspace/workspace.ts";
import type { MemoryLeanEntry, MemoryLeanFact } from "../../shared/memory-lean.ts";
import { factMayShow } from "./record-audience.ts";
import {
  OWN_RECORD_ID,
  addFact,
  cleanSourceWord,
  liveFacts,
  recordFacts,
  serializeRecord,
  type NewFact,
  type RecordFact,
} from "./record-format.ts";
import type { PersonRecords, StoredRecord, WriteMeta } from "./record-store.ts";

/** Records placed in front of one turn. */
export const RECORDS_PER_TURN = 2;
/** Facts of one record, at most. */
export const RECORD_FACTS_PER_CARD = 5;

const TOOL_LINE = "Read one record with memory_record; add a fact the person just stated with memory_record_add.";
const PLACED = new Set(["person", "company", "project", "promise"]);

/** One fact of a card. The source is the plain word, never an excerpt. */
export interface LeanFact extends MemoryLeanFact {
  source: string;
}

/** One record placed in front of a turn. */
export interface RecordCard {
  id: string;
  kind: string;
  title: string;
  facts: LeanFact[];
  /** A colleague's copy: facts and dates only, marked shared. */
  shared?: boolean;
}

export interface CardsForOptions {
  /** A room or a group's turn. Absent is the person themself. */
  audience?: MemoryDestination;
  /** Today, YYYY-MM-DD. An until date before it is hidden. */
  today?: string;
}

function foldName(text: string): string {
  return foldForMatch(text).normalize("NFD").replace(/\p{M}+/gu, "");
}

/** The message as words, with a trailing plural folded back, so a name still matches. */
function phrases(message: string): string[] {
  const hay = ` ${foldName(message).replace(/[^\p{L}\p{N}]+/gu, " ").replace(/ +/g, " ").trim()} `;
  const singular = hay.replace(/(\p{L}{3,})s /gu, (all, word: string) => (word.endsWith("s") ? all : `${word} `));
  return hay === singular ? [hay] : [hay, singular];
}

function containsName(haystacks: readonly string[], name: string): boolean {
  if (name.length < 2) return false;
  const needle = ` ${name} `;
  return haystacks.some((hay) => hay.includes(needle));
}

/** 0 when the whole title is in the message, 1 when only another name is.
 * A word of a longer title does not name the record. */
function nameRank(message: string, title: string, aliases: readonly string[]): number | null {
  const haystacks = phrases(message);
  const titleName = foldName(title);
  if (containsName(haystacks, titleName)) return 0;
  if (aliases.some((alias) => containsName(haystacks, foldName(alias)))) return 1;
  return null;
}

function holds(fact: RecordFact, today: string | undefined): boolean {
  if (fact.struck || !factIdentity(fact.text)) return false;
  if (fact.until && today && fact.until < today) return false;
  return true;
}

function messageWords(message: string): string[] {
  return [...new Set(foldName(message).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3))];
}

function shownFacts(record: StoredRecord, words: readonly string[], options: CardsForOptions, limit: number): LeanFact[] {
  const held = recordFacts(record.doc).filter((fact) => holds(fact, options.today) && factMayShow(fact, options.audience));
  const matching = held.filter((fact) => {
    const folded = foldName(fact.text);
    return words.some((word) => folded.includes(word));
  });
  const byNew = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);
  const sorted = [...matching.sort(byNew), ...held.filter((fact) => !matching.includes(fact)).sort(byNew)];
  return sorted.slice(0, limit).map((fact) => ({
    mark: fact.mark,
    date: fact.date,
    text: fact.text,
    source: cleanSourceWord(fact.source),
  }));
}

/** The person's own record ("About me"). */
function isOwnRecord(record: { id: string; kind: string }): boolean {
  return record.id === OWN_RECORD_ID || record.kind === "me";
}

/** The viewer's own record is never a chip under the answer: the person's
 * own record, and the person record that is the person themself written as a
 * contact (the own record links to it AND it carries the own record's name).
 * A link alone is not enough: the own record also links to colleagues, and
 * their chips stay. A name alone is not enough either: two people can share
 * one. The store is the bot's own person's, so on another member's turn in a
 * room none of these is the viewer's own, and each still shows. One rule for
 * the block and the tool. */
export function isViewersOwnRecord(records: PersonRecords, id: string, ownersTurn: boolean): boolean {
  if (!ownersTurn) return false;
  const record = records.read(id);
  if (!record) return id === OWN_RECORD_ID;
  if (isOwnRecord(record)) return true;
  if (record.kind !== "person") return false;
  const own = records.read(OWN_RECORD_ID);
  if (!own?.doc.header.links.includes(record.id)) return false;
  return sameName(record.title, own.title);
}

function sameName(a: string, b: string): boolean {
  const norm = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) !== "" && norm(a) === norm(b);
}

function placeable(record: StoredRecord): boolean {
  if (isOwnRecord(record)) return false;
  if (!PLACED.has(record.kind)) return false;
  if (record.kind === "promise" && (record.state === "done" || record.state === "dropped")) return false;
  return true;
}

/** The cards for this turn: at most two records the message names, each
 * with the few facts that hold. Empty when nothing is named or nothing may
 * be shown. Only this person's store: the caller opens no other folder. */
export function cardsFor(records: PersonRecords, message: string, options: CardsForOptions = {}): RecordCard[] {
  const words = messageWords(message);
  if (!phrases(message)[0]?.trim()) return [];
  const scored: Array<{ rank: number; latest: string; card: RecordCard }> = [];
  for (const record of records.list()) {
    if (!placeable(record)) continue;
    const rank = nameRank(message, record.title, record.aliases);
    if (rank === null) continue;
    const facts = shownFacts(record, words, options, RECORD_FACTS_PER_CARD);
    if (!facts.length) continue;
    scored.push({
      rank,
      latest: record.latest ?? "",
      card: { id: record.id, kind: record.kind, title: record.title, facts },
    });
  }
  scored.sort((a, b) => a.rank - b.rank || b.latest.localeCompare(a.latest) || a.card.title.localeCompare(b.card.title));
  return scored.slice(0, RECORDS_PER_TURN).map((entry) => entry.card);
}

/** The facts a colleague may lean on. Not the file: dates, one source word,
 * no excerpt, no item, no original sentence of a decision. Null when this
 * person is not in the record's shared list. The id is scoped so it cannot
 * be mixed with the viewer's own record. A fact with a last day is shown
 * until that day, as a card of the person's own turn shows it. */
export function sharedView(record: StoredRecord, viewerId: string, ownerId: string, today: string = memoryDate()): RecordCard | null {
  const viewer = viewerId.trim();
  const owner = ownerId.trim();
  if (!viewer || !owner || viewer === owner) return null;
  if (!record.doc.header.shared.includes(viewer)) return null;
  if (record.kind === "decision") {
    const text = record.description?.trim() || record.title;
    const date = record.latest ?? "";
    const mark = liveFacts(record.doc).find((fact) => fact.mark)?.mark || "shared";
    return {
      id: `shared:${owner}/${record.id}`,
      kind: record.kind,
      title: record.title,
      shared: true,
      facts: [{ mark, date, text, source: "shared" }],
    };
  }
  const facts = liveFacts(record.doc)
    .filter((fact) => holds(fact, today))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, RECORD_FACTS_PER_CARD)
    .map((fact) => ({
      mark: fact.mark,
      date: fact.date,
      text: fact.text,
      source: (cleanSourceWord(fact.source).split(" ")[0] || "unknown"),
    }));
  if (!facts.length) return null;
  return { id: `shared:${owner}/${record.id}`, kind: record.kind, title: record.title, facts, shared: true };
}

function sanitize(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .split(RECALL_CLOSE).join("")
    .split("Recalled for this message").join("Recalled")
    .trim();
}

function cardLines(card: RecordCard): { lines: string[]; facts: MemoryLeanFact[] } {
  const head = `${sanitize(card.title)} (${card.kind}${card.shared ? ", shared" : ""}) id ${card.id}`;
  const lines = [head];
  const facts: MemoryLeanFact[] = [];
  for (const fact of card.facts.slice(0, RECORD_FACTS_PER_CARD)) {
    const source = sanitize(fact.source) || "unknown";
    const text = sanitize(fact.text);
    if (!text) continue;
    lines.push(`- ${text} (${fact.date}, ${source}${card.shared ? ", shared" : ""})`);
    facts.push({ mark: fact.mark, date: fact.date, text: fact.text });
  }
  return { lines, facts };
}

/** The record lines that fit in this turn's recall budget, and only the
 * facts whose lines were written. `spent` is the characters stitching these
 * lines into the recalled block adds, so the passages keep what remains. */
export function fitRecordLines(cards: readonly RecordCard[], maxChars: number): { lines: string[]; leanedOn: MemoryLeanEntry[]; spent: number } {
  const bodyBudget = maxChars - RECALL_OPEN.length - RECALL_CLOSE.length - 3;
  if (bodyBudget < 1) return { lines: [], leanedOn: [], spent: 0 };
  let chosen: string[] = [];
  const leanedOn: MemoryLeanEntry[] = [];
  for (const card of cards) {
    if (leanedOn.length >= RECORDS_PER_TURN) break;
    const built = cardLines(card);
    if (!built.facts.length) continue;
    const next = [...chosen, built.lines[0]!];
    const kept: MemoryLeanFact[] = [];
    for (let i = 0; i < built.facts.length; i += 1) {
      const line = built.lines[i + 1];
      if (!line) continue;
      if ([...next, line].join("\n").length > bodyBudget) continue;
      next.push(line);
      kept.push(built.facts[i]!);
    }
    if (!kept.length) continue;
    chosen = next;
    leanedOn.push({ id: card.id, title: card.title, facts: kept });
  }
  if (!chosen.length) return { lines: [], leanedOn: [], spent: 0 };
  if ([...chosen, TOOL_LINE].join("\n").length <= bodyBudget) chosen.push(TOOL_LINE);
  return { lines: chosen, leanedOn, spent: chosen.join("\n").length + 1 };
}

/** Put the record lines in the recalled block. `recalled` is already rendered
 * inside the characters that remain after `lines`. A confidential turn keeps
 * the recalled text and adds no record. */
export function stitchRecall(recalled: string, lines: readonly string[]): string {
  if (!lines.length) return recalled;
  const body = lines.join("\n");
  if (!recalled) return `${RECALL_OPEN}\n\n${body}\n${RECALL_CLOSE}`;
  if (!recalled.startsWith(RECALL_OPEN)) return `${recalled}\n${body}`;
  const rest = recalled.slice(RECALL_OPEN.length);
  if (rest.startsWith("\n\n")) return `${RECALL_OPEN}\n\n${body}${rest.slice(1)}`;
  return `${RECALL_OPEN}\n\n${body}${rest}`;
}

/** The block for this turn. When `confidential` is set, the records are not
 * added: a confidential thread gets nothing from them. */
export function recallWithRecords(input: {
  recalled: string;
  cards: readonly RecordCard[];
  maxChars: number;
  confidential?: boolean;
}): { text: string; leanedOn: MemoryLeanEntry[]; spent: number } {
  if (input.confidential) return { text: input.recalled, leanedOn: [], spent: 0 };
  const fitted = fitRecordLines(input.cards, input.maxChars);
  return { text: stitchRecall(input.recalled, fitted.lines), leanedOn: fitted.leanedOn, spent: fitted.spent };
}

export interface AddFactInput {
  /** One sentence, no date. */
  text: string;
  /** The day the fact is true or was said, YYYY-MM-DD. */
  date: string;
  /** The plain word of where it comes from. "you" is what the person wrote. */
  source?: string;
  /** Where the place stamps it: "person", "room:<id>" or "group:<id>". */
  readers?: string;
  /** The conversation it was learned in. */
  item?: string;
  meta: WriteMeta;
}

export type AddFactResult =
  | { ok: true; id: string; title: string; mark: string; added: boolean; changed: boolean }
  | { ok: false; status: number; error: string };

/** One fact into one record of this person's store: one journal row, one undo. */
export function addRecordFact(records: PersonRecords, id: string, input: AddFactInput): AddFactResult {
  const record = records.read(id);
  if (!record) return { ok: false, status: 404, error: `no such record: ${id}` };
  const text = input.text.replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, status: 400, error: "a fact needs a text" };
  const date = isMemoryDate(input.date) ? input.date : memoryDate();
  const source = cleanSourceWord(input.source ?? "") || "conversation";
  const from: NewFact["from"] = { source, item: input.item ?? null, read: date, sure: source === "you" ? 1 : null, quote: null };
  const fact: NewFact = { date, source, text, ...(input.readers ? { readers: input.readers } : {}), from };
  const outcome = addFact(record.doc, fact, `${record.id}\n${date}\n${factIdentity(text)}\n${Date.now()}`);
  if (!outcome.changed) return { ok: true, id: record.id, title: record.title, mark: outcome.mark, added: outcome.added, changed: false };
  records.apply([{ id: record.id, text: serializeRecord(record.doc) }], { ...input.meta, label: `${record.title}: ${outcome.added ? "a fact" : "a source"} added` });
  return { ok: true, id: record.id, title: record.title, mark: outcome.mark, added: outcome.added, changed: true };
}

/** One record in full for this person's bot: the facts this place may see,
 * each with its date and source word. The excerpt and the item stay in the
 * file. Null when the id is not in this store. */
export function readRecordFor(
  records: PersonRecords,
  id: string,
  options: CardsForOptions = {},
): { id: string; title: string; kind: string; facts: LeanFact[] } | null {
  const record = records.read(id);
  if (!record) return null;
  const facts = shownFacts(record, [], options, 50);
  return { id: record.id, title: record.title, kind: record.kind, facts };
}
