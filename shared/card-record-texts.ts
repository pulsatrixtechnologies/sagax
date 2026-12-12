// A card's words with their record links (M-20261210-001, D-20261210-001),
// beside the card's own fields, the way a message carries `recordText`
// beside `text` (shared/wire.ts WireMessage).
//
// A card's fields (its title, its question, a row, a detail, a fact's value,
// its closing reason, an approval's arguments) are plain words exactly as an
// app released before this change reads them: no record address in them,
// ever. Every reader that is not a card drawn by an updated app (the watch,
// the iPhone's Updates sheet, a notification, the API, the learned "always"
// answers, the text keys of a card) reads those plain words and nothing
// else. `recordTexts` holds the linked copy of some of them, each one the
// same words with their record links (`[#481516](sagax://record/...)`): an
// updated app draws a field from the copy whose plain words
// (withoutRecordLinks) are exactly that field, and the field itself
// otherwise. A copy that no longer matches (the card's words replaced) is
// never drawn.
//
// What a field that shows what is sent or run draws (a command line, an
// argument's value, a raw payload) is its own words whole, character for
// character; a record it names is offered as a chip beside those words
// (`literalRecordRefs`), never in place of one of them.
import { mentionsRecordScheme, parseRecordLink, recordKey, validRecordId, withoutRecordLinks, withoutRecordLinksIn, type RecordRef } from "./record-cards.ts";
import { redactSecretsInText } from "./redact.ts";

/** The most linked copies one card carries. */
export const CARD_RECORD_TEXTS_MAX = 64;
/** The longest linked copy kept (a field's longest words, with their addresses). */
export const CARD_RECORD_TEXT_MAX = 12_000;

/** `[label](sagax://record/...)`, the label as Markdown writes it. */
const RECORD_LINK = /\[((?:\\.|[^\]\\\n])*)\]\(\s*(sagax:\/\/record\/[^)\s]*)\s*\)/gi;

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

export interface CardRecordRef {
  label: string;
  record: RecordRef;
}

/** Every record link a text holds, where it stands, whether it is a chip or
 * not: `record` is null when its address does not parse, or when it has no
 * words to show (`A[](sagax://...)` would be an empty chip). */
function recordLinksOf(text: string): Array<{ at: number; whole: string; label: string; record: RecordRef | null }> {
  if (!mentionsRecordScheme(text)) return [];
  return [...text.matchAll(RECORD_LINK)].map((match) => {
    const label = match[1]!.replace(/\\([\\[\]])/g, "$1");
    return { at: match.index ?? 0, whole: match[0], label, record: label.trim() ? parseRecordLink(match[2]) : null };
  });
}

/** One part of a card's plain field: its words, or a record it names. */
export type CardRecordPart = string | CardRecordRef;

/** A plain field's parts, for every app (src/components/CardRecordText.tsx;
 * the phone's RecordLinks.parts): its words, and each record link it holds
 * that is a chip. Any other link, one whose address does not parse or one
 * without words, stays its whole text, character for character. */
export function cardRecordParts(text: string): CardRecordPart[] {
  const parts: CardRecordPart[] = [];
  let last = 0;
  for (const link of recordLinksOf(text)) {
    if (!link.record) continue;
    if (link.at > last) parts.push(text.slice(last, link.at));
    parts.push({ label: link.label, record: link.record });
    last = link.at + link.whole.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length ? parts : [text];
}

/** A linked copy worth keeping: at least one record link, every one of them
 * parsing, and nothing but those links told apart from its plain words. */
export function validLinkedCopy(text: unknown): text is string {
  if (typeof text !== "string" || !text.trim() || text.length > CARD_RECORD_TEXT_MAX) return false;
  const links = recordLinksOf(text);
  if (!links.length || links.some((link) => !link.record)) return false;
  // a bare address, or an autolink, is not a link a card draws
  let rest = text;
  for (const link of links) rest = rest.replace(link.whole, link.label);
  return !mentionsRecordScheme(rest);
}

/** Never let truncation make an ambiguous field look unique. A closing
 * reason shares this same limit with the original fields. */
export function boundedRecordTexts(entries: readonly string[]): string[] {
  const unique = [...new Set(entries)];
  if (unique.length <= CARD_RECORD_TEXTS_MAX) return unique;
  const byWords = new Map<string, string | null>();
  for (const entry of unique) {
    const words = withoutRecordLinks(entry);
    byWords.set(words, byWords.has(words) ? null : entry);
  }
  return [...byWords.values()].filter((entry): entry is string => entry !== null).slice(0, CARD_RECORD_TEXTS_MAX);
}

/** The linked copies a card keeps: valid ones whose plain words are one of
 * the card's fields (`fields`), each once, at most CARD_RECORD_TEXTS_MAX,
 * with a secret masked the way the store masks the field itself
 * (server/store.ts), so a copy never carries what its field does not.
 * Undefined when none is left. */
export function cardRecordTexts(given: unknown, fields: readonly (string | undefined)[]): string[] | undefined {
  if (!Array.isArray(given) || !given.length) return undefined;
  const plain = new Set(fields.filter((field): field is string => typeof field === "string" && field.length > 0));
  const kept: string[] = [];
  const seen = new Set<string>();
  for (const entry of given) {
    if (!validLinkedCopy(entry) || seen.has(entry)) continue;
    const words = withoutRecordLinks(entry);
    if (words === entry || !plain.has(words)) continue;
    seen.add(entry);
    const masked = redactSecretsInText(entry);
    if (validLinkedCopy(masked)) kept.push(masked);
  }
  const copies = boundedRecordTexts(kept);
  return copies.length ? copies : undefined;
}

/** `[[#1](sagax://record/...)]`, a reference the bot wrote between
 * brackets: the chip stands without them. */
const BRACKETED_LINK = /\[(\[(?:\\.|[^\]\\\n])*\]\(\s*sagax:\/\/record\/[^)\s]*\s*\))\]/gi;

/** A prose field's record references without the brackets the bot wrote
 * around them ("[#29185] E-commerce" reads "#29185 E-commerce" as a chip). */
export function unbracketedRecords(text: string): string {
  if (!mentionsRecordScheme(text)) return text;
  return text.replace(BRACKETED_LINK, (whole, link: string) => recordLinksOf(link)[0]?.record ? link : whole);
}

/** The words a card draws for one of its prose fields: the field's linked
 * copy when the card carries one whose plain words are exactly the field,
 * the field itself otherwise. */
export function linkedCopyOf(text: string, recordTexts: readonly string[] | undefined): string {
  if (!text || !recordTexts?.length) return text;
  let match: string | undefined;
  for (const entry of recordTexts) {
    if (typeof entry !== "string" || !validLinkedCopy(entry) || withoutRecordLinks(entry) !== text) continue;
    if (match && match !== entry) return text;
    match = entry;
  }
  return match ? unbracketedRecords(match) : text;
}

/** Whether `words` stand in `text` as whole words: never the inside of a
 * longer number or name ("48151" is not in "1481517"). */
function holdsWords(text: string, words: string): boolean {
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) {
    const before = text.slice(0, at);
    const after = text.slice(at + words.length);
    if (!/[\p{L}\p{N}_]$/u.test(before) && !/^[\p{L}\p{N}_]/u.test(after)) return true;
  }
  return false;
}

/** The records a field that shows what is sent or run names, offered beside
 * its words: each record link written in it whose address parses, and the
 * records of a linked copy whose plain words stand in it as whole words (an
 * approval's argument the server recognised). Each record once. */
export function literalRecordRefs(text: string | undefined, recordTexts?: readonly string[]): CardRecordRef[] {
  if (!text) return [];
  const out: CardRecordRef[] = [];
  const seen = new Set<string>();
  const add = (label: string, ref: RecordRef | null) => {
    if (!ref || seen.has(recordKey(ref))) return;
    seen.add(recordKey(ref));
    out.push({ label, record: ref });
  };
  for (const link of recordLinksOf(text)) add(link.label, link.record);
  for (const entry of recordTexts ?? []) {
    if (!validLinkedCopy(entry)) continue;
    const words = withoutRecordLinks(entry).trim();
    if (!words || !holdsWords(text, words)) continue;
    for (const link of recordLinksOf(entry)) add(link.label, link.record);
  }
  return out;
}

// ── ask_choice ────────────────────────────────────────────────────────────

/** The fields of an ask_choice call that may carry a linked copy: its
 * question, its title, its closing reason, every detail, a row's question,
 * a fact's value. Never what answers the card or names it elsewhere (an
 * option, an action, a label, a row's header, the key, the addressee). */
export function askChoiceProse(call: unknown): string[] {
  const input = record(call);
  if (!input) return [];
  const out: string[] = [];
  const add = (value: unknown) => { if (typeof value === "string" && value.trim()) out.push(value); };
  const each = (value: unknown, read: (row: Record<string, unknown>) => void) => {
    if (Array.isArray(value)) for (const row of value) { const fields = record(row); if (fields) read(fields); }
  };
  add(input.question);
  add(input.title);
  add(input.reason);
  if (Array.isArray(input.details)) input.details.forEach(add);
  each(input.options, (option) => add(option.detail));
  each(input.items, (item) => add(item.detail));
  each(input.facts, (fact) => add(fact.value));
  each(input.questions, (row) => {
    add(row.question);
    if (Array.isArray(row.details)) row.details.forEach(add);
    each(row.options, (option) => add(option.detail));
  });
  return out;
}

/** The linked copy of each of a call's prose fields that holds a record
 * link, trimmed the way the card's parser trims the field (a closing
 * reason on one line). */
function proseCopies(call: unknown, link?: (text: string) => string): string[] {
  const input = record(call);
  const reason = typeof input?.reason === "string" ? input.reason : undefined;
  const copies: string[] = [];
  for (const words of askChoiceProse(call)) {
    const linked = link ? link(words) : words;
    if (linked === words && link) continue;
    const shaped = (words === reason ? linked.replace(/\s+/g, " ") : linked).trim();
    if (withoutRecordLinks(shaped) !== shaped) copies.push(shaped);
  }
  return copies;
}

/** An ask_choice call as the dispatcher hands it on: every field reduced to
 * its plain words, exactly as before cards drew records (an app released
 * before, the watch, the learned answers and the text keys read the same
 * words), and the linked copy of its prose in `recordTexts`. The copies an
 * earlier pass already made (the Claude CLI's permission proxy, then the
 * agents server) are kept. */
export function askChoiceArguments<T>(args: T): T {
  const fields = record(args);
  if (!fields) return withoutRecordLinksIn(args);
  const copies = proseCopies(args);
  const { recordTexts: given, ...rest } = fields;
  if (!copies.length && given === undefined && withoutRecordLinksIn(fields) === fields) return args;
  const plain = withoutRecordLinksIn(rest);
  const kept = [...(Array.isArray(given) ? given.filter(validLinkedCopy) : []), ...copies.filter(validLinkedCopy)];
  const recordTexts = boundedRecordTexts(kept);
  return (recordTexts.length ? { ...plain, recordTexts } : plain) as T;
}

/** M-20261210-001: the records an ask_choice call's prose names in plain
 * words, linked by the conversation's own rule (`link`,
 * server/perspicax/record-links.ts finishReply), the way a reply's are: a
 * linked copy beside each field, the field itself untouched. A field that
 * already has a copy (the bot wrote the link) keeps the bot's. */
export function askChoiceRecordsRecognised<T>(input: T, link: (text: string) => string): T {
  const call = record(input);
  if (!call || input === null) return input;
  const given = Array.isArray(call.recordTexts) ? call.recordTexts.filter(validLinkedCopy) : [];
  const covered = new Set(given.map((entry) => withoutRecordLinks(entry)));
  const fresh = proseCopies(call, (text) => covered.has(text.trim()) ? text : link(text)).filter(validLinkedCopy);
  if (!fresh.length) return input;
  return { ...call, recordTexts: boundedRecordTexts([...given, ...fresh]) } as T;
}

// ── an approval's arguments ──────────────────────────────────────────────

const ID_VALUE = /^#?\d+$/;

/** A name as its words, lower case, one form: `scheduleEntries`,
 * `schedule_entry` and `service/tickets` (its last part) read "schedule
 * entry" and "ticket". */
function kindWords(name: string): string {
  const last = name.split("/").filter(Boolean).at(-1) ?? "";
  const words = last.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const tail = words.at(-1);
  if (tail && tail.length > 3) words[words.length - 1] = tail.endsWith("ies") ? `${tail.slice(0, -3)}y` : tail.endsWith("s") && !tail.endsWith("ss") ? tail.slice(0, -1) : tail;
  return words.join(" ");
}

/** The keys of a call that name the kind its bare `id` is. */
const KIND_KEYS = ["resource", "kind", "type", "entity", "object"];

/** Whether the tool and the field tell the kind of record an argument's id
 * is, and it is `kind` (M-20261210-001: an approval never guesses). The
 * field names it (`ticketId`, `ticket_id`, `ticket`); a bare `id` (or
 * `ids`) is told by the call's `resource` (or kind, type, entity, object),
 * else by the tool's own name (`update_ticket`). Any other field (an
 * `objectId`, a `parentId`, a `recordId`) tells no kind: no reference. */
export function argumentKindTold(tool: string | undefined, key: string, args: Record<string, unknown>, kind: string): boolean {
  const wanted = kindWords(kind);
  if (!wanted) return false;
  const stem = /^ids?$/i.test(key) ? "" : key.replace(/(?:[_-]ids?|Ids?|IDs?)$/, "");
  if (stem) return kindWords(stem) === wanted;
  const named = KIND_KEYS.map((name) => args[name]).filter((value): value is string => typeof value === "string" && value.trim() !== "");
  if (named.length) return named.some((value) => kindWords(value) === wanted);
  // the tool's own name, its server's prefix aside: every word in one form
  const name = (tool ?? "").replace(/^mcp__.*?__/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  const words = name.split(/[^a-z0-9]+/).filter(Boolean).map((word) => kindWords(word));
  return ` ${words.join(" ")} `.includes(` ${wanted} `);
}

/** The linked copy of an approval's argument values that are a record's id
 * by the conversation's own rule (`link`: a number the conversation's tool
 * results hold for exactly one kind, read by the turn's person), when the
 * tool and the field tell that same kind (argumentKindTold): the whole value
 * is the id, never a number inside other words. The values are the ones the
 * card lists (each top-level scalar, each id in a list separately); a
 * value the rule does not link, links to another id, or whose kind the tool
 * and field do not tell, has no copy. */
export function argumentRecordTexts(input: unknown, link: (text: string) => string, tool?: string): string[] | undefined {
  let args: unknown = input;
  if (typeof input === "string") {
    try { args = JSON.parse(input); } catch { return undefined; }
  }
  const fields = record(args);
  if (!fields) return undefined;
  const idCopy = (key: string, value: unknown): string | null => {
    const words = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : typeof value === "string" ? value : null;
    if (!words || !ID_VALUE.test(words) || !validRecordId(words.replace(/^#/, ""))) return null;
    let linked: string;
    try { linked = link(words); } catch { return null; }
    if (!validLinkedCopy(linked) || redactSecretsInText(linked) !== linked) return null;
    const links = recordLinksOf(linked);
    const only = links.length === 1 ? links[0]! : null;
    if (!only?.record || only.whole !== linked || only.label !== words || only.record.id !== words.replace(/^#/, "")) return null;
    return argumentKindTold(tool, key, fields, only.record.kind) ? linked : null;
  };
  const copies = new Set<string>();
  for (const [key, value] of Object.entries(fields)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      const linked = idCopy(key, item);
      if (linked) copies.add(linked);
      if (copies.size === CARD_RECORD_TEXTS_MAX) return [...copies];
    }
  }
  return copies.size ? [...copies] : undefined;
}
