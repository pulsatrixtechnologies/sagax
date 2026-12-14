// A record of a person's Memory: one plain markdown file about one person,
// company, project, decision, promise, document or group, or about the
// person themself (`people/me.md`).
//
// The file is today's memory file with a few more fields, never a second
// grammar: the header is a topic header (server/memory/memory-topics.ts) and
// a fact is a dated entry line (server/memory/memory-entries.ts) that ends
// with a short mark, `· ^a1f3`. The mark ties the fact to its lines under
// "## Sources", one per place the fact was seen: which source, which item,
// the day it was read, how sure the reading was (0 to 1) and the exact words.
//
//   ---
//   kind: company
//   title: Example Furniture
//   aliases: [Example, EF]
//   links: [people/ada-example]
//   edited: false
//   shared: []
//   ---
//   ## Facts
//   - 2026-11-28 · from email · Approves purchases up to 5,000 $ · ^a1f3
//
//   ## Sources
//   ^a1f3 · source mail · item msg-1 · read 2026-11-29 · sure 0.9 · "the exact words"
//
// Reading then writing a file loses nothing: a header line, a section or a
// line this module does not know is kept as it was written.
import { createHash } from "node:crypto";

import { factIdentity, isMemoryDate, parseMemoryEntries, untilMark } from "../memory/memory-entries.ts";

export const RECORD_KINDS = ["person", "company", "project", "decision", "promise", "document", "group"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
/** A header's kind: a record kind, or `me` for the person's own record. */
export type RecordHeaderKind = RecordKind | "me";

/** The folder of each kind under the person's `memory/` folder. */
export const RECORD_FOLDERS: Readonly<Record<RecordKind, string>> = {
  person: "people",
  company: "companies",
  project: "projects",
  decision: "decisions",
  promise: "promises",
  document: "documents",
  group: "groups",
};
/** The person's own record ("About me"). */
export const OWN_RECORD_ID = "people/me";

export const PROMISE_STATES = ["open", "done", "dropped"] as const;
export type PromiseState = (typeof PROMISE_STATES)[number];

export interface RecordHeader {
  kind: RecordHeaderKind;
  title: string;
  description?: string;
  aliases: string[];
  tags: string[];
  /** Other records, as ids (`people/ada-example`). */
  links: string[];
  /** Set once the person changed the file by hand. */
  edited: boolean;
  /** Who the record is shared with; empty while it is the person's alone. */
  shared: string[];
  /** Fact identities the person erased or replaced. A later reading does not
   * learn them again. Omitted from the file while empty. */
  refused: string[];
  /** A promise: who owes whom, for when, and where it stands. */
  owes?: string;
  to?: string;
  due?: string;
  state?: PromiseState;
  /** Header lines this module does not know, kept as written. */
  extra: string[];
}

export interface RecordFact {
  kind: "fact";
  /** The mark without its caret; "" for a hand-written line that has none. */
  mark: string;
  /** The day the fact was true or said. */
  date: string;
  /** The plain word of where it comes from (`email`, `conversation`, `you`). */
  source: string;
  /** Who may read the line (server/memory/memory-audience.ts), as written. */
  readers?: string;
  text: string;
  until: string | null;
  struck: boolean;
  /** The mark of the fact that replaced this one. */
  replacedBy: string | null;
  /** Other dated marks of the line (`· updated 2026-01-01`), kept as written. */
  tail: string;
  /** The lines under the entry that belong to it, kept as written. */
  more: string[];
}

/** A line that is not a fact or a source line, kept where it was. */
export interface RecordText {
  kind: "text";
  raw: string;
}

export interface RecordSource {
  kind: "source";
  mark: string;
  /** The source's id (`mail`, `conversations`, `about-me`). */
  source: string;
  item: string | null;
  /** The day the item was read. */
  read: string | null;
  /** How sure the reading was, 0 to 1. A fact the person wrote is 1. */
  sure: number | null;
  /** The exact words the fact rests on. */
  quote: string | null;
  /** Fields this module does not know, kept as written. */
  extra: string[];
}

export interface RecordDoc {
  header: RecordHeader;
  /** What stands between the header and "## Facts", kept as written. */
  intro: string[];
  facts: Array<RecordFact | RecordText>;
  /** Other sections between the facts and the sources, kept as written. */
  between: string[];
  sources: Array<RecordSource | RecordText>;
  /** Whatever follows the sources, kept as written. */
  rest: string[];
}

const SEP = " · ";
const MARK = /^[0-9a-z]{4,12}$/;
const MARKED = /^(.*?) · \^([0-9a-z]{4,12})(?: · replaced by \^([0-9a-z]{4,12}))?\s*$/;
const HEADER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const LIST_FIELDS = new Set(["aliases", "tags", "links", "shared", "refused"]);
const TEXT_FIELDS = new Set(["kind", "title", "description", "edited", "owes", "to", "due", "state"]);

function isRecordKind(value: string): value is RecordHeaderKind {
  return value === "me" || (RECORD_KINDS as readonly string[]).includes(value);
}

export function isRecordMark(value: unknown): value is string {
  return typeof value === "string" && MARK.test(value);
}

// ── header ────────────────────────────────────────────────────────────

/** One value of a header line or list: quoted only when its own characters
 * would be read as syntax. */
function writeValue(value: string, inList: boolean): string {
  const flat = value.replace(/\s+/g, " ").trim();
  const risky = flat === "" || /^["'[]/.test(flat) || /["']$/.test(flat) || (inList && /[",\]]/.test(flat));
  return risky ? JSON.stringify(flat) : flat;
}

function readValue(raw: string): string {
  const value = raw.trim();
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === "string") return parsed;
    } catch { /* not ours: read as a plain quoted word below */ }
    return value.slice(1, -1).trim();
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) return value.slice(1, -1).trim();
  return value;
}

/** The items of `[a, "b, c", d]`: a comma inside double quotes is the item's own. */
function readList(raw: string): string[] {
  const inner = raw.trim().replace(/^\[/, "").replace(/\]$/, "");
  const items: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < inner.length; i += 1) {
    const char = inner[i]!;
    if (quoted && char === "\\" && i + 1 < inner.length) {
      current += char + inner[(i += 1)]!;
      continue;
    }
    if (char === '"') quoted = !quoted;
    if (char === "," && !quoted) {
      items.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  items.push(current);
  return items.map(readValue).filter(Boolean);
}

function writeList(items: readonly string[]): string {
  return `[${items.map((item) => writeValue(item, true)).join(", ")}]`;
}

export function emptyHeader(kind: RecordHeaderKind, title: string): RecordHeader {
  return { kind, title: title.replace(/\s+/g, " ").trim(), aliases: [], tags: [], links: [], edited: false, shared: [], refused: [], extra: [] };
}

function parseHeader(block: string | null, fallbackKind: RecordHeaderKind, fallbackTitle: string): RecordHeader {
  const header = emptyHeader(fallbackKind, fallbackTitle);
  if (block === null) return header;
  const lines = block.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const field = /^([a-z]+)\s*:\s*(.*)$/.exec(line);
    const key = field?.[1] ?? "";
    if (!field || (!LIST_FIELDS.has(key) && !TEXT_FIELDS.has(key))) {
      if (line.trim()) header.extra.push(line);
      continue;
    }
    const value = field[2]!;
    if (LIST_FIELDS.has(key)) {
      const items = value.trim() ? readList(value) : [];
      // a list written one item per line under the field
      while (!value.trim() && i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1]!)) items.push(readValue(lines[(i += 1)]!.replace(/^\s*-\s+/, "")));
      const unique = [...new Set(items.filter(Boolean))];
      if (key === "aliases") header.aliases = unique;
      else if (key === "tags") header.tags = unique;
      else if (key === "links") header.links = unique;
      else if (key === "shared") header.shared = unique;
      else header.refused = unique;
      continue;
    }
    const text = readValue(value);
    if (key === "kind") {
      if (isRecordKind(text)) header.kind = text;
      else header.extra.push(line);
    } else if (key === "title") {
      if (text) header.title = text;
    } else if (key === "description") {
      if (text) header.description = text;
    } else if (key === "edited") header.edited = text === "true";
    else if (key === "owes") header.owes = text || undefined;
    else if (key === "to") header.to = text || undefined;
    else if (key === "due") {
      if (isMemoryDate(text)) header.due = text;
      else if (text) header.extra.push(line);
    } else if (key === "state") {
      if ((PROMISE_STATES as readonly string[]).includes(text)) header.state = text as PromiseState;
      else if (text) header.extra.push(line);
    }
  }
  return header;
}

function renderHeader(header: RecordHeader): string {
  const lines = [`kind: ${header.kind}`, `title: ${writeValue(header.title, false)}`];
  if (header.description) lines.push(`description: ${writeValue(header.description, false)}`);
  lines.push(`aliases: ${writeList(header.aliases)}`);
  if (header.tags.length) lines.push(`tags: ${writeList(header.tags)}`);
  lines.push(`links: ${writeList(header.links)}`);
  if (header.owes) lines.push(`owes: ${writeValue(header.owes, false)}`);
  if (header.to) lines.push(`to: ${writeValue(header.to, false)}`);
  if (header.due) lines.push(`due: ${header.due}`);
  if (header.state) lines.push(`state: ${header.state}`);
  lines.push(`edited: ${header.edited ? "true" : "false"}`, `shared: ${writeList(header.shared)}`);
  if (header.refused.length) lines.push(`refused: ${writeList(header.refused)}`);
  lines.push(...header.extra);
  return `---\n${lines.join("\n")}\n---\n`;
}

// ── facts ─────────────────────────────────────────────────────────────

/** The source word of a fact line: one line, no separator of its own. */
export function cleanSourceWord(source: string): string {
  return source.replace(/·/g, "-").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function renderFact(fact: RecordFact): string {
  const source = cleanSourceWord(fact.source);
  const prefix = `- ${fact.date}${SEP}${source ? `from ${source}${SEP}` : ""}${fact.readers ? `readers ${fact.readers}${SEP}` : ""}`;
  // Escape literal Markdown that the dated-entry grammar would consume.
  const literal = fact.text.replace(/\\/g, "\\\\").replace(/~~/g, "\\~\\~")
    .replace(/ · (?=(?:updated|confirmed|until|expired|superseded|moved) \d{4}-\d{2}-\d{2})/g, " \\· ");
  const body = fact.struck ? `~~${literal}~~` : literal;
  const mark = fact.mark ? `${SEP}^${fact.mark}${fact.replacedBy ? `${SEP}replaced by ^${fact.replacedBy}` : ""}` : "";
  return [`${prefix}${body}${fact.tail}${mark}`, ...fact.more].join("\n");
}

/** The facts section, read with the entry grammar every memory file uses:
 * the mark is taken off the end of each line first, so a dated line reads
 * exactly as it would in a bot's notes. */
function parseFacts(lines: readonly string[]): Array<RecordFact | RecordText> {
  const marks = new Map<number, { mark: string; replacedBy: string | null }>();
  const bare = lines.map((line, index) => {
    const m = /^- (?:~~)?\d{4}-\d{2}-\d{2} · /.test(line) ? MARKED.exec(line) : null;
    if (!m) return line;
    marks.set(index, { mark: m[2]!, replacedBy: m[3] ?? null });
    // An editor may use a short source label and strike the entire dated
    // sentence. Normalize those two spellings for the shared entry parser.
    return m[1]!
      .replace(/^- ~~(\d{4}-\d{2}-\d{2} · [^·]+ · )(.*)~~$/, "- $1~~$2~~")
      .replace(/^(- \d{4}-\d{2}-\d{2} · )(?!(?:from|readers) )([^·]+) · (?!until \d{4}-)/, "$1from $2 · ");
  });
  const entries = parseMemoryEntries(bare.join("\n"));
  const out: Array<RecordFact | RecordText> = [];
  let at = 0;
  for (const entry of entries) {
    for (; at < entry.line; at += 1) out.push({ kind: "text", raw: lines[at]! });
    const parts = entry.prefix.slice(2).split(SEP).map((part) => part.trim()).filter(Boolean);
    const source = parts.find((part) => part.startsWith("from "))?.slice(5).trim() ?? "";
    const readers = parts.find((part) => part.startsWith("readers "))?.slice(8).trim();
    // what follows the fact on its line: the grammar's own dated marks
    let after = entry.raw.slice(entry.prefix.length);
    if (after.startsWith("~~")) after = after.slice(2);
    after = after.slice(Math.max(0, after.indexOf(entry.body)) + entry.body.length);
    if (after.startsWith("~~")) after = after.slice(2);
    const mark = marks.get(entry.line);
    out.push({
      kind: "fact",
      mark: mark?.mark ?? "",
      date: entry.date,
      source,
      ...(readers ? { readers } : {}),
      text: entry.body.replace(/\\([\\~·])/g, "$1"),
      until: entry.until,
      struck: entry.struck,
      replacedBy: mark?.replacedBy ?? null,
      tail: after.trimEnd(),
      more: lines.slice(entry.line + 1, entry.end),
    });
    at = entry.end;
  }
  for (; at < lines.length; at += 1) out.push({ kind: "text", raw: lines[at]! });
  return out;
}

// ── sources ───────────────────────────────────────────────────────────

/** A value of a source line: one line, no separator of its own. */
function cleanField(value: string): string {
  return value.replace(/\s*·\s*/g, " - ").replace(/\s+/g, " ").trim();
}

export function renderSource(source: RecordSource): string {
  const parts = [`^${source.mark}`, `source ${cleanField(source.source)}`];
  if (source.item) parts.push(`item ${cleanField(source.item)}`);
  if (source.read) parts.push(`read ${source.read}`);
  if (source.sure !== null) parts.push(`sure ${formatSure(source.sure)}`);
  parts.push(...source.extra.map(cleanField).filter(Boolean));
  if (source.quote !== null) parts.push(JSON.stringify(source.quote));
  return parts.join(SEP);
}

function formatSure(value: number): string {
  const bounded = Math.min(1, Math.max(0, value));
  return String(bounded);
}

function parseSource(line: string): RecordSource | null {
  const m = /^\^([0-9a-z]{4,12}) · (.*)$/.exec(line.trim());
  if (!m) return null;
  let fields = m[2]!;
  let quote: string | null = null;
  // the exact words come last and may hold the separator themselves
  const quoted = /(?:^| · )(".*")\s*$/.exec(fields);
  if (quoted) {
    try {
      const parsed: unknown = JSON.parse(quoted[1]!);
      if (typeof parsed === "string") {
        quote = parsed;
        fields = fields.slice(0, quoted.index);
      }
    } catch { /* not a quoted text: an ordinary field */ }
  }
  const source: RecordSource = { kind: "source", mark: m[1]!, source: "", item: null, read: null, sure: null, quote, extra: [] };
  for (const part of fields.split(SEP).map((value) => value.trim()).filter(Boolean)) {
    if (part.startsWith("source ") && !source.source) source.source = part.slice(7).trim();
    else if (part.startsWith("item ") && source.item === null) source.item = part.slice(5).trim();
    else if (part.startsWith("read ") && source.read === null && isMemoryDate(part.slice(5).trim())) source.read = part.slice(5).trim();
    else if (part.startsWith("sure ") && source.sure === null && /^(?:0(?:\.\d+)?|1(?:\.0+)?|[1-9](?:\.\d+)?e-\d+)$/.test(part.slice(5).trim())) source.sure = Number(part.slice(5).trim());
    else source.extra.push(part);
  }
  return source.source ? source : null;
}

// ── the whole file ────────────────────────────────────────────────────

const isHeading = (line: string) => /^#{1,2}[ \t]+\S/.test(line);
const isSection = (line: string, name: string) => new RegExp(`^##[ \\t]+${name}[ \\t]*$`, "i").test(line);

function trimBlank(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start]!.trim()) start += 1;
  while (end > start && !lines[end - 1]!.trim()) end -= 1;
  return lines.slice(start, end);
}

function trimBlankItems<T extends { kind: string }>(items: readonly T[]): T[] {
  const blank = (item: T) => item.kind === "text" && !(item as unknown as RecordText).raw.trim();
  let start = 0;
  let end = items.length;
  while (start < end && blank(items[start]!)) start += 1;
  while (end > start && blank(items[end - 1]!)) end -= 1;
  return items.slice(start, end);
}

/** A record read from its text. `fallback` names the kind and title of a
 * file that has no header of its own (a file the person wrote by hand). */
export function parseRecord(text: string, fallback: { kind: RecordHeaderKind; title: string } = { kind: "document", title: "" }): RecordDoc {
  const normal = text.replace(/\r\n/g, "\n");
  const block = HEADER.exec(normal);
  const header = parseHeader(block ? block[1]! : null, fallback.kind, fallback.title);
  const lines = (block ? normal.slice(block[0].length) : normal).split("\n");
  const factsAt = lines.findIndex((line) => isSection(line, "Facts"));
  if (factsAt === -1) return { header, intro: trimBlank(lines), facts: [], between: [], sources: [], rest: [] };
  let factsEnd = lines.length;
  for (let i = factsAt + 1; i < lines.length; i += 1) {
    if (isHeading(lines[i]!)) {
      factsEnd = i;
      break;
    }
  }
  let sourcesAt = -1;
  for (let i = factsEnd; i < lines.length; i += 1) {
    if (isSection(lines[i]!, "Sources")) {
      sourcesAt = i;
      break;
    }
  }
  let sourcesEnd = lines.length;
  if (sourcesAt !== -1) {
    for (let i = sourcesAt + 1; i < lines.length; i += 1) {
      if (isHeading(lines[i]!)) {
        sourcesEnd = i;
        break;
      }
    }
  }
  const sources: Array<RecordSource | RecordText> = sourcesAt === -1
    ? []
    : lines.slice(sourcesAt + 1, sourcesEnd).map((line) => parseSource(line) ?? { kind: "text" as const, raw: line });
  return {
    header,
    intro: trimBlank(lines.slice(0, factsAt)),
    facts: trimBlankItems(parseFacts(lines.slice(factsAt + 1, factsEnd))),
    between: trimBlank(lines.slice(factsEnd, sourcesAt === -1 ? lines.length : sourcesAt)),
    sources: trimBlankItems(sources),
    rest: sourcesAt === -1 ? [] : trimBlank(lines.slice(sourcesEnd)),
  };
}

/** The record as its file's text. Reading it back gives the same record. */
export function serializeRecord(doc: RecordDoc): string {
  const parts: string[] = [renderHeader(doc.header).trimEnd()];
  if (doc.intro.length) parts.push(doc.intro.join("\n"));
  parts.push(["## Facts", ...doc.facts.map((item) => (item.kind === "fact" ? renderFact(item) : item.raw))].join("\n"));
  if (doc.between.length) parts.push(doc.between.join("\n"));
  parts.push(["## Sources", ...doc.sources.map((item) => (item.kind === "source" ? renderSource(item) : item.raw))].join("\n"));
  if (doc.rest.length) parts.push(doc.rest.join("\n"));
  // the header closes on its own line; every other part is one blank line apart
  return `${parts[0]}\n${parts.slice(1).join("\n\n")}\n`;
}

export function emptyRecord(kind: RecordHeaderKind, title: string): RecordDoc {
  return { header: emptyHeader(kind, title), intro: [], facts: [], between: [], sources: [], rest: [] };
}

// ── working on a record ───────────────────────────────────────────────

export const recordFacts = (doc: RecordDoc): RecordFact[] => doc.facts.filter((item): item is RecordFact => item.kind === "fact");
export const recordSources = (doc: RecordDoc): RecordSource[] => doc.sources.filter((item): item is RecordSource => item.kind === "source");
/** The facts that hold today: not struck through. */
export const liveFacts = (doc: RecordDoc): RecordFact[] => recordFacts(doc).filter((fact) => !fact.struck);

/** A short mark no fact of the record carries yet, the same for the same
 * seed so a copy made twice marks a fact the same way. */
export function newMark(seed: string, taken: ReadonlySet<string>): string {
  const hex = createHash("sha256").update(seed).digest("hex");
  for (let length = 4; length <= 12; length += 1) {
    for (let at = 0; at + length <= hex.length; at += length) {
      const mark = hex.slice(at, at + length);
      if (!taken.has(mark)) return mark;
    }
  }
  throw new Error("no free mark for this fact");
}

export interface NewFact {
  date: string;
  /** The plain word of the fact line. */
  source: string;
  text: string;
  until?: string | null;
  struck?: boolean;
  readers?: string;
  from: { source: string; item?: string | null; read?: string | null; sure?: number | null; quote?: string | null };
}

const sameSource = (a: RecordSource, b: NewFact["from"]) => a.source === cleanField(b.source) && (a.item ?? "") === cleanField(b.item ?? "");

function headerRefused(doc: RecordDoc, identity: string): boolean {
  return doc.header.refused.includes(identity);
}

/** Adds a fact, or one more source line to the fact the record already
 * holds in other words (the one test of "the same fact", factIdentity).
 * Returns the fact's mark and whether the record changed. */
export function addFact(doc: RecordDoc, input: NewFact, occurrence?: string): { mark: string; added: boolean; changed: boolean } {
  const text = input.text.replace(/\s+/g, " ").trim();
  if (!text || !isMemoryDate(input.date)) throw new Error("a fact needs a date and a text");
  const identity = factIdentity(text);
  const facts = recordFacts(doc);
  // A wording the person struck or erased is not learned again, and a source
  // line is not added back onto the struck fact (that would revive it).
  if (!input.struck && !occurrence && (headerRefused(doc, identity) || facts.some((fact) => fact.struck && factIdentity(fact.text) === identity))) {
    return { mark: "", added: false, changed: false };
  }
  const existing = occurrence ? undefined : facts.find((fact) => fact.struck === Boolean(input.struck) && factIdentity(fact.text) === identity);
  const taken = new Set(facts.map((fact) => fact.mark).filter(Boolean));
  let mark = existing?.mark ?? "";
  let changed = false;
  if (existing && !mark) {
    mark = existing.mark = newMark(`${existing.date}\n${identity}`, taken);
    changed = true;
  }
  if (!existing) {
    mark = newMark(occurrence ?? `${input.date}\n${identity}`, taken);
    doc.facts.push({
      kind: "fact",
      mark,
      date: input.date,
      source: cleanSourceWord(input.source),
      ...(input.readers ? { readers: input.readers } : {}),
      text,
      until: input.until ?? null,
      struck: Boolean(input.struck),
      replacedBy: null,
      tail: untilMark(input.until ?? undefined),
      more: [],
    });
    changed = true;
  }
  if (!recordSources(doc).some((line) => line.mark === mark && sameSource(line, input.from))) {
    doc.sources.push({
      kind: "source",
      mark,
      source: cleanField(input.from.source),
      item: input.from.item ? cleanField(input.from.item) : null,
      read: input.from.read ?? null,
      sure: input.from.sure ?? null,
      quote: input.from.quote ?? null,
      extra: [],
    });
    changed = true;
  }
  return { mark, added: !existing, changed };
}

/** Takes one source line of a fact away; the fact goes with its last source
 * line, unless `keepFact` (the fact was there before that source was read).
 * Returns whether the record changed. */
export function removeFactSource(doc: RecordDoc, mark: string, from: { source: string; item?: string | null }, keepFact = false): boolean {
  const before = doc.sources.length;
  doc.sources = doc.sources.filter((line) => !(line.kind === "source" && line.mark === mark && sameSource(line, from)));
  if (doc.sources.length === before) return false;
  if (!keepFact && !recordSources(doc).some((line) => line.mark === mark)) doc.facts = doc.facts.filter((item) => !(item.kind === "fact" && item.mark === mark));
  return true;
}

/** A record nobody would miss: no fact, nothing written by hand. */
export function recordIsEmpty(doc: RecordDoc): boolean {
  return !doc.header.edited && recordFacts(doc).length === 0 && doc.intro.length === 0 && doc.between.length === 0 && doc.rest.length === 0
    && doc.facts.every((item) => item.kind === "fact" || !item.raw.trim());
}

/** A file name for a title: plain lower-case words, the same for the same
 * title. A title with no letter this alphabet keeps gets a short fingerprint. */
export function recordSlug(title: string): string {
  const words = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return words || `r-${createHash("sha256").update(title).digest("hex").slice(0, 8)}`;
}
