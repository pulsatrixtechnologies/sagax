import { createSecretKey, type KeyObject } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { BlindTokenizer, ContentSealError, bloomHas, deriveSubkey, gramCodesOf, messageAad, openText } from "../encryption/content-crypto.ts";
import { outsideWriter, readMessageRole, type MessageRole } from "../../shared/outside-line.ts";
import { WEBHOOK_AUTHOR } from "../peers/peer-provenance.ts";
import { serverAttachmentLabels } from "../approvals/approval-words.ts";
import { drawnWords, type DrawnLine } from "../../shared/peer-line.ts";
import { markdownToPlainText, matchingLinkAddress, shownPlace, typedTextAsShown } from "../../shared/plain-text.ts";

/** Whose line a stored row is, and its author: an outside one always has a name. */
export function recalledAuthor(row: { role: string; from_name: string | null }): { role: MessageRole; from?: string } {
  const role = readMessageRole(row.role);
  return role === "outside" ? { role, from: outsideWriter(row.from_name) } : { role, ...(row.from_name ? { from: row.from_name } : {}) };
}

/** Who wrote a stored line: its bot, the application a person authorized (#9826), or the name an outside line was
 * stored with; read it through recalledAuthor. */
export const authorNameSql = (row: "" | "m.") =>
  `coalesce(json_extract(${row}json, '$.from.name'), json_extract(${row}json, '$.application'), CASE WHEN ${row}role NOT IN ('bot', 'user') THEN json_extract(${row}json, '$.sender.name') END)`;

/** An unwrapped content key, as the search needs it (content-keys.ts LiveKey). */
export interface OpenKey {
  keyId: string;
  owner: string;
  dek: KeyObject;
  tokenizer(): BlindTokenizer;
}

/** A key as it crosses to the search worker (same process, never disk). */
export interface SealedKeyMaterial {
  keyId: string;
  owner: string;
  raw: Uint8Array;
}

/** Keys rebuilt in the worker, kept across requests: one HKDF per key. */
const rebuilt = new Map<string, OpenKey>();
export function openKeysFrom(material: readonly SealedKeyMaterial[]): OpenKey[] {
  const out: OpenKey[] = [];
  for (const entry of material) {
    let key = rebuilt.get(entry.keyId);
    if (!key) {
      const raw = Buffer.from(entry.raw);
      let tokenizer: BlindTokenizer | null = null;
      key = { keyId: entry.keyId, owner: entry.owner, dek: createSecretKey(raw), tokenizer: () => (tokenizer ??= new BlindTokenizer(deriveSubkey(raw, "sagax content index v1"))) };
      if (rebuilt.size >= 10_000) rebuilt.clear();
      rebuilt.set(entry.keyId, key);
    }
    out.push(key);
  }
  return out;
}

/** The sealed half of a search: keys in scope, and whether plaintext rows
 * may remain (a migration under way, or encryption off). */
export interface SealedSearch {
  keys: readonly OpenKey[];
  plaintext: boolean;
}

export interface SearchHit {
  threadId: string;
  messageId: string;
  at: number;
  role: MessageRole;
  kind: string;
  /** the matched text, trimmed to a window around the first hit */
  snippet: string;
  /** where the match sits inside `snippet`, for highlighting */
  matchStart: number;
  matchLength: number;
  /** room messages: which member said it; on a user-role line, the application that wrote it (#9826) */
  from?: string;
}

/** Shared query and snippet logic; the worker never calls the write-side open(). */
/** 2026-11-03 (audit S-5): the threads whose stored messages mention each
 * fragment, in ONE pass over messages (the CROSS JOIN keeps messages as the
 * outer loop), where the tidy used to run one full scan per fragment.
 * Literal substring semantics, like threadsReferencing. */
export function threadsReferencingInDatabase(database: DatabaseSync, fragments: readonly string[]): Map<string, string[]> {
  const wanted = [...new Set(fragments.filter((fragment) => fragment.length > 0))];
  const out = new Map<string, string[]>(wanted.map((fragment) => [fragment, []]));
  for (let start = 0; start < wanted.length; start += 500) {
    const chunk = wanted.slice(start, start + 500);
    const values = chunk.map(() => "(?)").join(", ");
    const rows = database.prepare(`WITH f(x) AS (VALUES ${values}) SELECT DISTINCT f.x AS fragment, m.thread_id AS thread_id FROM messages m CROSS JOIN f WHERE instr(m.json, f.x) > 0`)
      .all(...chunk) as Array<{ fragment: string; thread_id: string }>;
    for (const row of rows) out.get(row.fragment)?.push(row.thread_id);
  }
  return out;
}

/** #5343: MAX(at) per thread, same statements as message-db newestAts, for
 * the search worker so boot repair never runs them on the server's thread. */
export type NewestAtsMode = "all" | "personLine";

const PERSON_LINE_WHERE =
  "AND role = 'user' AND kind = 'text' AND json_extract(json, '$.sendId') IS NOT NULL " +
  "AND json_extract(json, '$.peerAsk') IS NULL AND json_extract(json, '$.relayed') IS NULL";

export function newestAtsInDatabase(
  database: DatabaseSync,
  threadIds: readonly string[],
  mode: NewestAtsMode = "all",
): Map<string, number> {
  const ids = [...new Set(threadIds.filter((id) => id.length > 0))];
  const out = new Map<string, number>();
  const where = mode === "personLine" ? PERSON_LINE_WHERE : "";
  const chunk = 400;
  for (let i = 0; i < ids.length; i += chunk) {
    const slice = ids.slice(i, i + chunk);
    const placeholders = slice.map(() => "?").join(", ");
    const rows = database
      .prepare(`SELECT thread_id, MAX(at) AS at FROM messages WHERE thread_id IN (${placeholders}) ${where} GROUP BY thread_id`)
      .all(...slice) as Array<{ thread_id: string; at: number }>;
    for (const row of rows) {
      if (typeof row.at === "number" && Number.isFinite(row.at)) out.set(row.thread_id, row.at);
    }
  }
  return out;
}

/** #5343: every thread that has at least one message, for the search worker. */
export function messageThreadIdsInDatabase(database: DatabaseSync): string[] {
  return (database.prepare("SELECT DISTINCT thread_id FROM messages").all() as Array<{ thread_id: string }>).map((row) => row.thread_id);
}

function matchSpan(text: string, needle: string): { start: number; length: number } | null {
  const folded = text.toLowerCase();
  const hit = folded.indexOf(needle);
  if (hit < 0) return null;
  if (folded.length === text.length) return { start: hit, length: needle.length };
  let at = 0, foldedAt = 0, start: number | undefined;
  for (const character of text) {
    const next = at + character.length;
    const foldedNext = foldedAt + character.toLowerCase().length;
    if (start === undefined && hit < foldedNext) start = at;
    if (hit + needle.length <= foldedNext) return { start: start!, length: next - start! };
    at = next;
    foldedAt = foldedNext;
  }
  return null;
}

/** `before`: only rows at or before that time, so a search can go on into
 * older messages from the oldest row of the page it already has. */
export function searchMessagesInDatabase(database: DatabaseSync, query: string, limit = 40, threadId?: string, sealed?: SealedSearch, before?: number): SearchHit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  // escape LIKE wildcards so a literal % or _ in the query stays literal
  const pattern = `%${needle.replace(/([\\%_])/g, "\\$1")}%`;
  // text messages by their text; activity chips by the tool name — "which
  // bot ran that migration" is a tool-name question. The chip's name lives
  // in the row's json; a JSON1 extract keeps this one query.
  // every row sealed: the plaintext scan has nothing left to find
  const plain = sealed && !sealed.plaintext ? [] : plainHits(database, needle, pattern, limit, threadId, before);
  if (!sealed?.keys.length) return plain;
  const hidden = sealedHits(database, needle, limit, threadId, sealed.keys, before);
  if (!hidden.length) return plain;
  return [...plain, ...hidden].sort((a, b) => b.at - a.at).slice(0, limit);
}

function plainHits(database: DatabaseSync, needle: string, pattern: string, limit: number, threadId: string | undefined, before: number | undefined): SearchHit[] {
  // SQLite's built-in lower() folds ASCII only; match the query and snippet's Unicode lowercase rules.
  database.function("sagax_search_lower", { deterministic: true }, (value) => typeof value === "string" ? value.toLowerCase() : null);
  const scope = (threadId ? "thread_id = ? AND " : "") + (before === undefined ? "" : "at <= ? AND ");
  const statement = database.prepare(
    `SELECT thread_id, id, at, role, kind, text, json_extract(json, '$.tool.name') AS tool_name, ${authorNameSql("")} AS from_name, json_extract(json, '$.webhookPost') AS webhook_post, ` +
      "json_extract(json, '$.peerAsk.name') AS peer_name, json_extract(json, '$.aiClient') AS ai_client, json_extract(json, '$.application') AS application FROM messages " +
      `WHERE ${scope}((kind = 'text' AND text IS NOT NULL AND sagax_search_lower(text) LIKE ? ESCAPE '\\') ` +
      "   OR (kind = 'activity' AND tool_name IS NOT NULL AND sagax_search_lower(tool_name) LIKE ? ESCAPE '\\')) " +
      "ORDER BY at DESC LIMIT ?",
  );
  const bounds = [...(threadId ? [threadId] : []), ...(before === undefined ? [] : [before])];
  const rows = statement.all(...bounds, pattern, pattern, limit) as Array<{
    thread_id: string;
    id: string;
    at: number;
    role: string;
    kind: string;
    text: string | null;
    tool_name: string | null;
    from_name: string | null;
    webhook_post: number | null;
    peer_name: string | null;
    ai_client: number | null;
    application: string | null;
  }>;
  return rows.map((row) => row.kind === "activity" ? hitOf(row, row.tool_name ?? "", needle) : hitOf(row, row.text ?? "", needle, {
    ...(row.peer_name ? { peerAsk: { botId: "", name: row.peer_name } } : {}),
    ...(row.ai_client ? { aiClient: true } : {}),
    ...(row.application ? { application: row.application } : {}),
  }));
}

/** The fields of a line, beside its role, that change how its bubble draws it. */
type LineMarks = Omit<DrawnLine, "role" | "text">;

/** #10224, #11262: a snippet reads as the bubble does (drawnWords). Markdown
 * loses its marks; a line drawn as typed keeps them, only its links and
 * attachment tags read as their labels. The match ran on the stored text, the
 * snippet re-finds the needle in these words. Plain and sealed rows alike. */
function shownWords(text: string, markdown: boolean): string {
  const attachmentLabels = serverAttachmentLabels();
  return markdown ? markdownToPlainText(text, { attachmentLabels }) : typedTextAsShown(text, attachmentLabels);
}

/** Where to cut when the shown words lack the needle (it was in a link's
 * address, or in the note the bubble leaves out): at the words that stand for
 * the place it was found. */
function hiddenPlace(body: string, markdown: boolean, shown: string, needle: string): number {
  const found = matchSpan(body, needle);
  return found ? Math.min(shown.length, shownWords(body.slice(0, shownPlace(body, found.start)), markdown).length) : 0;
}

interface HitRow {
  thread_id: string;
  id: string;
  at: number;
  role: string;
  kind: string;
  from_name: string | null;
  webhook_post: number | null;
}

/** `marks`: a text row's; without them (a tool's name) `stored` reads as it is. */
function hitOf(row: HitRow, stored: string, needle: string, marks?: LineMarks): SearchHit {
  const drawn = marks && drawnWords({ ...marks, role: readMessageRole(row.role), text: stored });
  const words = drawn ? shownWords(drawn.body, drawn.markdown) : stored;
  const visible = matchSpan(words, needle);
  const address = drawn && !visible ? matchingLinkAddress(drawn.body, needle) : undefined;
  const haystack = address ?? words;
  const hit = visible ?? (address ? matchSpan(address, needle) : null) ?? { start: drawn ? hiddenPlace(drawn.body, drawn.markdown, haystack, needle) : 0, length: 0 };
  let start = Math.max(0, hit.start - 60);
  let end = Math.min(haystack.length, hit.start + hit.length + 90);
  // A code point above the BMP spans the proposed cut if it starts one unit before it.
  if ((haystack.codePointAt(start - 1) ?? 0) > 0xffff) start--;
  if ((haystack.codePointAt(end - 1) ?? 0) > 0xffff) end++;
  const head = start > 0 ? "…" : "";
  const body = haystack.slice(start, end).replace(/\s+/g, " ").trim();
  const snippet = head + body + (end < haystack.length ? "…" : "");
  // whitespace folding can shift the offset; find the match again inside
  const folded = needle.replace(/\s+/g, " ");
  const match = matchSpan(snippet, folded);
  return {
    threadId: row.thread_id,
    messageId: row.id,
    at: row.at,
    kind: row.kind,
    snippet,
    // Nothing to mark: the place alone, so a narrow row still cuts around it.
    matchStart: match?.start ?? Math.min(snippet.length, head.length + haystack.slice(start, hit.start).replace(/\s+/g, " ").trimStart().length),
    matchLength: match?.length ?? 0,
    ...recalledAuthor(row),
    ...(row.webhook_post ? { from: WEBHOOK_AUTHOR } : {}),
  };
}

/** Sealed rows: each one's keyed Bloom filter (message_index) narrows them
 * to rows that may hold every three-character window of the needle (a
 * needle under three characters keeps them all); the candidates are opened
 * newest first and the substring confirmed on the text, until `limit`. */
function sealedHits(database: DatabaseSync, needle: string, limit: number, threadId: string | undefined, keys: readonly OpenKey[], before?: number): SearchHit[] {
  const byId = new Map(keys.map((key) => [key.keyId, key]));
  const codes = gramCodesOf(needle);
  const hashes = new Map<string, Uint32Array>();
  const candidates: Array<{ rowid: number; at: number }> = [];
  const scan = database.prepare(`SELECT rowid AS rowid, at, key_id, bloom FROM message_index WHERE ${threadId ? "thread_id = ? AND " : ""}bloom IS NOT NULL`);
  for (const row of (threadId ? scan.iterate(threadId) : scan.iterate()) as Iterable<{ rowid: number; at: number; key_id: string; bloom: Uint8Array }>) {
    if (before !== undefined && row.at > before) continue;
    if (codes.length) {
      let needleHashes = hashes.get(row.key_id);
      if (!needleHashes) {
        const key = byId.get(row.key_id);
        if (!key) continue;
        needleHashes = key.tokenizer().gramHashes(codes);
        hashes.set(row.key_id, needleHashes);
      }
      if (!bloomHas(row.bloom, needleHashes)) continue;
    } else if (!byId.has(row.key_id)) continue;
    candidates.push({ rowid: row.rowid, at: row.at });
  }
  candidates.sort((a, b) => b.at - a.at);
  const read = database.prepare(`SELECT m.thread_id, m.id, m.at, m.role, m.kind, m.sealed, m.key_id, ${authorNameSql("m.")} AS from_name, json_extract(m.json, '$.webhookPost') AS webhook_post FROM messages m WHERE m.rowid = ?`);
  const out: SearchHit[] = [];
  for (const candidate of candidates) {
    const row = read.get(candidate.rowid) as (HitRow & { sealed: Uint8Array | null; key_id: string | null }) | undefined;
    if (!row?.sealed || !row.key_id || (row.kind !== "text" && row.kind !== "activity")) continue;
    const key = byId.get(row.key_id);
    if (!key) continue;
    let message: LineMarks & { text?: unknown; tool?: { name?: unknown } };
    try { message = JSON.parse(openText(key.dek, row.sealed, messageAad(key.keyId, key.owner, row.thread_id, row.id))) as typeof message; }
    catch (error) { if (error instanceof ContentSealError || error instanceof SyntaxError) continue; throw error; }
    const haystack = row.kind === "activity" ? (typeof message.tool?.name === "string" ? message.tool.name : "") : (typeof message.text === "string" ? message.text : "");
    if (!haystack.toLowerCase().includes(needle)) continue;
    // the marks come from the message just opened: its cleartext columns do not hold them all
    out.push(hitOf(row, haystack, needle, row.kind === "activity" ? undefined : message));
    if (out.length >= limit) break;
  }
  return out;
}
