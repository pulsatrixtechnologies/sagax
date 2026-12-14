// Filing captured facts into the person's records (lot 4 of the single
// Memory). What a bot's notes and this step have in common is decided by the
// same test: a fact the bot's own notebook already holds is the bot's private
// working fact and stays there; everything else is filed as a dated line of
// the person's records, with the conversation as its source.
//
// Which record a fact belongs to (the right-record rule): a name is matched
// to a record by its title and other names, then by context (another name of
// the same conversation, a name written next to it in the item). When two
// records could fit, the new record is created and marked "may be the same
// as": a never-silent merge, and a merge stays the person's call.
//
// Pure here: prompt text, parsing, matching, planning. Writing lives in
// memory-upkeep-phases.ts, through PersonRecords (server/person-memory/).
import { factIdentity } from "./memory-entries.ts";
import type { Candidate, CaptureTurn } from "./memory-capture.ts";
import { parseRecord, recordSlug, type RecordHeaderKind, type RecordKind } from "../person-memory/record-format.ts";

/** The kinds a captured fact may land in. A preference stays with the bot. */
export const FILED_KINDS: readonly RecordHeaderKind[] = ["me", "person", "company", "project", "decision", "promise"];
export const RECORD_MARKER = "You are the RECORD step of a memory system";
/** A capture reading several conversations files at most this many items. */
export const MAX_FILED = 16;
/** A record a capture may create for one name. */
export const MAX_RECORDS_PER_CALL = 8;
/** The words a capture call shows of a name it may already know. */
export const KNOWN_NAMES_MAX = 60;

export interface RecordFiling {
  /** The record kind ("me", "person", "company", "project", "decision", "promise"), or omit for nothing to file. */
  record: string;
  /** The record's title, one or two words: the person, the company, the project, the decision. */
  name: string;
  /** Other names of that record, when the conversation named them. */
  aliases?: string[];
  /** When another record may be the same one. */
  maybe?: string;
  /** A promise: who owes it, to whom, and for when (YYYY-MM-DD). */
  owed?: string;
  to?: string;
  due?: string;
  /** The decision this one stands in for: its name. */
  replaces?: string;
  /** The decision it stands in for was named in another conversation. */
  replacesFrom?: number;
  /** When this decision stops standing. */
  superseded?: string;
}

export interface RawFiling extends RecordFiling {
  from?: number;
  /** The capture answer's own number for this fact ("id" in the capture
   * prompt): the key facts and records are paired by. A filing whose id
   * matches no fact files nothing. */
  id?: number;
}

export function parseRecordFilings(text: string, max = MAX_FILED): RawFiling[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { return []; }
  const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray((parsed as { facts?: unknown }).facts) ? (parsed as { facts: unknown[] }).facts : [];
  const out: RawFiling[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const { record, name, aliases, maybe, owed, to, due, replaces, replacesFrom, superseded, from, id: rawId } = item as Record<string, unknown>;
    if (typeof record !== "string" || !FILED_KINDS.includes(record as RecordHeaderKind)) continue;
    if (typeof name !== "string" || !name.trim()) continue;
    const filing: RawFiling = { record: record as RecordHeaderKind, name: name.replace(/\s+/g, " ").trim().slice(0, 120) };
    if (Array.isArray(aliases)) filing.aliases = aliases.filter((a): a is string => typeof a === "string").map((a) => a.replace(/[\r\n,[\]]+/g, " ").trim().slice(0, 60)).filter(Boolean).slice(0, 8);
    const word = (value: unknown, limit: number) => (typeof value === "string" && value.trim() ? value.replace(/\s+/g, " ").trim().slice(0, limit) : undefined);
    const other = word(maybe, 120);
    if (other) filing.maybe = other;
    const owing = word(owed, 120);
    if (owing) filing.owed = owing;
    const recipient = word(to, 120);
    if (recipient) filing.to = recipient;
    if (typeof due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(due.trim())) filing.due = due.trim();
    const standing = word(replaces, 120);
    if (standing) {
      filing.replaces = standing;
      const fromNumber = typeof replacesFrom === "number" && Number.isInteger(replacesFrom) && replacesFrom >= 1 ? replacesFrom : undefined;
      if (fromNumber !== undefined) filing.replacesFrom = fromNumber;
    }
    const supersedes = word(superseded, 40);
    if (supersedes) filing.superseded = supersedes;
    if (typeof from === "number" && Number.isInteger(from) && from >= 1) filing.from = from;
    const factId = typeof rawId === "number" && Number.isInteger(rawId) && rawId >= 1 ? rawId : undefined;
    if (factId !== undefined) filing.id = factId;
    out.push(filing);
    if (out.length >= max) break;
  }
  return out;
}

/** Whether this capture call must say where each item goes. */
export function filingsNeedFrom(conversations: number): boolean {
  return conversations > 1;
}

const clip = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 300);

/** The second half of the capture prompt: which record each fact goes to.
 * Shown beside the same conversation the capture call read. */
export function recordFilingPrompt(input: {
  botName: string;
  conversations: readonly (readonly CaptureTurn[])[];
  today: string;
  known: ReadonlyArray<{ kind: string; title: string; aliases: readonly string[] }>;
  recordsText: string;
  /** The facts just captured for these conversations, each with the number
   * the capture answer gave it. A filing may only name one of these keys. */
  facts?: readonly { id: number; text: string; from?: number }[];
}): string {
  const { conversations } = input;
  const many = conversations.length > 1;
  const transcript = (turns: readonly CaptureTurn[]) => turns
    .flatMap((turn) => [
      ...(turn.room ? turn.room.filter((line) => line.text.trim()).map((line) =>
        line.by === "person" ? `Person: ${clip(line.text)}`
        : line.by === "other" ? `${clip(line.name).slice(0, 40)} (another person): ${clip(line.text)}`
        : `${clip(line.name).slice(0, 40)} (another bot): ${clip(line.text)}`)
      : [turn.person.trim() ? `Person: ${clip(turn.person)}` : ""]),
      turn.bot.trim() ? `${input.botName}: ${clip(turn.bot)}` : "",
    ])
    .filter(Boolean)
    .join("\n");
  const conversation = many
    ? conversations.map((turns, i) => `Conversation ${i + 1}:\n${transcript(turns) || "(nothing)"}`).join("\n\n")
    : transcript(conversations[0] ?? []);
  const known = input.known.length
    ? input.known.slice(0, KNOWN_NAMES_MAX).map((record) => `- ${record.kind}: ${record.title}${record.aliases.length ? ` (also called ${record.aliases.join(", ")})` : ""}`).join("\n")
    : "(none yet)";
  const room = conversations.some((turns) => turns.some((turn) => turn.room));
  const factKeys = (input.facts ?? []).slice(0, MAX_FILED).map((fact) => `${fact.id}. ${clip(fact.text)}`);
  return [
    `${RECORD_MARKER} for an assistant named ${input.botName}. You have no tools. Read only what is below.`,
    "",
    many
      ? `${conversations.length} separate conversations, each oldest first. The Person in one may not be the Person in another, so never combine what was said in two of them into one item:`
      : "The conversation, oldest first:",
    conversation || "(nothing)",
    "",
    "Where each fact goes: one record of the Person's Memory. Every item you list is one fact that was just filed there, so answer only about what the conversation itself said.",
    '- record: "me" for a lasting fact about the Person themselves; "person" for another person; "company" for a company or client; "project" for a project or a client\'s file; "decision" for a decision someone made; "promise" for someone committing to do something by a date.',
    '- name: the record\'s title, one or two words as the conversation says it ("Jane Doe", "Example Furniture", "Order portal"). For a decision, name it by what it is ("Keep the old catalogue"); for a promise, by what is promised ("Send the revised quote").',
    "- aliases: other names the conversation used for that record, two at most.",
    "- maybe: another record that may be the same one (two records with a similar name), and you are not sure. Never guess between them: name the one said, and say maybe.",
    '- owed, to, due: only for a promise. Who owes it ("the Person" or their name), to whom, and for when as YYYY-MM-DD computed from today. Omit "due" when no date was said.',
    '- replaces: only for a decision, the name of the decision it stands in for when the conversation says the older one is set aside. It may name a decision from any of the conversations below; then give "replacesFrom": its number.',
    "- superseded: when this decision stops standing and when (YYYY-MM-DD): the day the conversation says, or when it names no day the day it was said (today).",
    "- A question, a request for this one task, a pleasantry and a plain preference (how to reply, a taste) go to no record: omit the item.",
    ...(room ? ["- In a room, only the Person's own words (lines marked Person) file a fact about them; another person's words file facts about the shared work, in their name."] : []),
    "",
    "Records already known (reuse the title when one fits):",
    known,
    "",
    input.recordsText.trim(),
    ...(many ? ['Give every item "from": the number of the conversation it came from.'] : []),
    // The facts under the numbers the capture answer gave them, so facts and
    // records are paired by that key and never by position.
    ...(factKeys.length
      ? [`The facts just filed, each under its number. Give every item "id": the number of the fact it is about. A number that matches no fact files nothing.`, ...factKeys]
      : []),
    `Answer with a JSON list and nothing else, at most ${MAX_FILED} items. Answer [] when the conversation says nothing for the records:`,
    many
      ? '[{"id": 1, "from": 1, "record": "me|person|company|project|decision|promise", "name": "...", "aliases": ["..."], "maybe": "omit or a name", "owed": "omit", "to": "omit", "due": "omit or YYYY-MM-DD", "replaces": "omit", "superseded": "omit"}]'
      : '[{"id": 1, "record": "me|person|company|project|decision|promise", "name": "...", "aliases": ["..."], "maybe": "omit or a name", "owed": "omit", "to": "omit", "due": "omit or YYYY-MM-DD", "replaces": "omit", "superseded": "omit"}]',
  ].join("\n");
}

// ── the right record ──────────────────────────────────────────────────

export interface KnownRecord {
  id: string;
  kind: RecordHeaderKind;
  title: string;
  aliases: readonly string[];
}

/** A name as a record matches it: case, width and accents aside, and the
 * leading article dropped (twice: "The old" carries two). */
export function foldName(name: string): string {
  const article = /^(?:the|a|an)\s+/;
  let text = name.normalize("NFKC").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
  for (let pass = 0; pass < 2; pass += 1) {
    const next = text.replace(article, "");
    if (next === text) break;
    text = next;
  }
  return text;
}

const NAME_WORDS = (name: string) => foldName(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The records a name matches, best first: its title or another name whole
 * (rank 0), then every word of the name held by that record's title or
 * another name (rank 2): "Keep the old catalogue" matches the decision that
 * says "The old catalogue closes on 2026-12-15". A one-word name matches on
 * the whole word only. */
export function matchRecords<T extends KnownRecord>(names: readonly string[], records: readonly T[]): T[] {
  const wanted = names.map(foldName).filter(Boolean);
  if (!wanted.length) return [];
  const scored: Array<{ rank: number; record: T }> = [];
  for (const record of records) {
    const own = [foldName(record.title), ...record.aliases.map(foldName)].filter(Boolean);
    let rank = 4;
    for (const name of wanted) {
      if (own.some((held) => held === name)) { rank = Math.min(rank, 0); continue; }
      const words = NAME_WORDS(name);
      // an article is nobody's name: dropping it from the name is free
      const whole = own.find((held) => words.length > 1 && words.every((word) => word === "the" || word === "a" || word === "an" || held.includes(word)));
      const partial = !whole && own.find((held) => held && name.length >= 4 && (held.includes(name) || name.includes(held)));
      if (whole || partial) rank = Math.min(rank, 2);
    }
    if (rank < 4) scored.push({ rank, record });
  }
  scored.sort((a, b) => a.rank - b.rank || a.record.title.localeCompare(b.record.title));
  return scored.map((entry) => entry.record);
}

/** The record names a conversation says beside each other ("Jane Doe at
 * Example Furniture"): a name written in an item next to a known record's
 * name, or a capitalised name next to a company name. Used only as context:
 * a name that matches no record and stands alone is a new record, never
 * silently filed under a neighbour. */
export function contextNames(items: readonly (readonly string[])[], known: readonly KnownRecord[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const foldedKnown = known.map((record) => ({ record, names: [foldName(record.title), ...record.aliases.map(foldName)].filter(Boolean) }));
  items.forEach((item, at) => {
    const text = foldName(item.join(" · "));
    const found = new Set<string>();
    for (const { record, names } of foldedKnown) {
      for (const name of names) {
        const index = name ? text.indexOf(name) : -1;
        if (index < 0) continue;
        // the words of the item around this name, up to punctuation
        const around = item.join(" · ").slice(Math.max(0, index - 40), index + name.length + 40);
        for (const candidate of around.match(/[\p{Lu}][\p{L}'-]+(?:\s+[\p{Lu}][\p{L}'-]+)*/gu) ?? []) {
          const folded = foldName(candidate);
          if (folded && !names.includes(folded) && folded !== foldName(record.title)) found.add(folded);
        }
      }
    }
    if (found.size) out.set(at, [...found]);
  });
  return out;
}

// ── planning ──────────────────────────────────────────────────────────

export interface FilingPlanEntry {
  candidate: Candidate;
  filing: RecordFiling;
}

/** Where one captured item goes, decided:
 * - an existing record whose title or another name it matches (best first);
 * - context: a name said beside a known record's name in the same item;
 * - the record's name said in the item itself, as a new record;
 * - otherwise nothing: a wrong record is worse than no record.
 * `maybe` names another record that may be the same one. */
export function resolveFiling(entry: FilingPlanEntry, options: { known: readonly KnownRecord[]; context: ReadonlyMap<number, string[]>; at: number }): { id: string | null; title: string; kind: RecordHeaderKind; aliases: string[]; maybe: string | null } | null {
  const { filing } = entry;
  const kind = filing.record as RecordHeaderKind;
  const name = filing.name.replace(/\s+/g, " ").trim();
  if (!name) return null;
  const aliases = (filing.aliases ?? []).map((alias) => alias.trim()).filter((alias) => alias && foldName(alias) !== foldName(name));
  const sameKind = options.known.filter((record) => record.kind === kind);
  const matched = matchRecords([name, ...aliases], sameKind);
  if (matched.length) {
    // the record that may be the same one, other than this one: by another
    // name, or by the same title (two people of the same name never merge)
    const sameTitle = matched[0]!.title;
    const byAnotherName = filing.maybe ? matchRecords([filing.maybe], options.known).find((record) => record.id !== matched[0]!.id) : undefined;
    const bySameTitle = byAnotherName ? undefined : options.known.find((record) => record.id !== matched[0]!.id && record.kind === kind && record.title === sameTitle);
    const maybe = byAnotherName ?? bySameTitle;
    return { id: matched[0]!.id, title: matched[0]!.title, kind: matched[0]!.kind, aliases, maybe: maybe?.id ?? null };
  }
  // context: the conversation said this name beside a record it already knows
  for (const name2 of options.context.get(options.at) ?? []) {
    const around = matchRecords([name2], options.known.filter((record) => record.kind === kind));
    const first = around[0];
    const second = around[1];
    if (!first) continue;
    return { id: first.id, title: first.title, kind: first.kind, aliases: [name, ...aliases], maybe: filing.maybe?.trim() || (second && second.id !== first.id ? second.id : null) };
  }
  // a new record, created only when the item itself says the name: the
  // model may have named a record the conversation never mentions, and a
  // fact filed under a record the words never said is the wrong record.
  const itemText = foldName(entry.candidate.text);
  const saidName = foldName(name);
  if (!saidName || !itemText.includes(saidName)) return null;
  const maybe = filing.maybe ? matchRecords([filing.maybe], options.known).find((record) => record.id) : undefined;
  return { id: null, title: name, kind, aliases, maybe: maybe?.id ?? null };
}

// ── writing plans ─────────────────────────────────────────────────────

/** The header line that marks "may be the same as" without a second grammar:
 * an unknown line is kept as written, and reads in the file itself. */
export const MAYBE_LINE = (id: string) => `may be the same as: ${id}`;

/** The free file id a new record of this kind and title gets, `taken` the
 * ids the call will have. */
export function plannedFreeId(kind: RecordKind, title: string, taken: ReadonlySet<string>): string {
  const folder = { person: "people", company: "companies", project: "projects", decision: "decisions", promise: "promises", document: "documents", group: "groups" }[kind];
  const base = recordSlug(title);
  let name = base;
  for (let n = 2; taken.has(`${folder}/${name}`) || (kind === "person" && name === "me"); n += 1) name = `${base}-${n}`;
  return `${folder}/${name}`;
}

/** The file id of a promise or a decision with today's date in it, as the
 * plan's folder says (`decisions/<date>-<name>.md`): decided here, because
 * two decisions about the same thing on two days are two records. */
export function datedFreeId(kind: "decision" | "promise", title: string, today: string, taken: ReadonlySet<string>): string {
  return plannedFreeId(kind, `${today} ${title}`, taken);
}

/** One captured item, placed: what the writer writes and what the report
 * counts. `supersede` is the live decision this one stands in for. */
export interface FilingWrite {
  record: { id: string; kind: RecordHeaderKind; title: string; aliases: string[]; maybe: string | null };
  fact: { text: string; date: string };
  /** For a promise the header says: who owes it, to whom, for when. */
  promise?: { owed: string; to?: string; due?: string };
  /** The live decision this one replaces, struck and marked. */
  supersede?: { id: string; title: string };
}

// ── the decisions one replaces ────────────────────────────────────────

/** The live decisions of one record's text, read as they stand. */
export function liveDecisionTitles(text: string): string[] {
  return parseRecord(text).facts.flatMap((item) => (item.kind === "fact" && !item.struck ? [item.text] : []));
}

/** The decisions a filed decision stands in for: the one the model named by
 * its title, in that conversation or any other (the model is told which
 * conversation names it). Never two. */
export function decisionsReplaced(known: readonly KnownRecord[], filing: RecordFiling): Array<{ id: string; title: string }> {
  const named = filing.replaces ? matchRecords([filing.replaces], known.filter((record) => record.kind === "decision")) : [];
  return named.length ? [{ id: named[0]!.id, title: named[0]!.title }] : [];
}

/** Identity of an already-written fact, so a second call never refiles it. */
export const filedIdentity = (text: string) => factIdentity(text);
