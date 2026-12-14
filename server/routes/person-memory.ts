// The signed-in person's own Memory: their records, by kind.
//
//   GET    /api/me/memory-records            the kinds with their counts, and the copy's state
//   GET    /api/me/memory-records/list       ?kind=  the records of a kind (or the bots' own notes)
//   GET    /api/me/memory-records/record     ?id=    one record, its facts and where each comes from
//   POST   /api/me/memory-records/record     a new record
//   PUT    /api/me/memory-records/record     a record saved (refused when it changed meanwhile)
//   DELETE /api/me/memory-records/record     ?id=
//   GET    /api/me/memory-records/search     ?q=     by words, in the records and the bots' notes
//   GET    /api/me/memory-records/sources    the sources that exist today
//   GET    /api/me/memory-records/changes    the journal, newest first
//   POST   /api/me/memory-records/record-fact  one fact corrected or erased, once
//   POST   /api/me/memory-records/undo       the last change (or the one named) taken back
//   GET    /api/me/memory-records/migration  the copy of the earlier memory: counts per store
//   POST   /api/me/memory-records/migration  { action: "run" | "undo" }
//
// Every route answers for the person behind the request and nobody else: no
// route takes a person's id, and a record's id names a file of that person's
// own folder (server/person-memory/memory-hub.ts). A member needs no
// administrator for any of it, and an administrator gets their own Memory
// here like anyone, never a member's.
import { z } from "zod";

import { hashMemoryText, MemoryStoreError } from "../memory/memory-store.ts";
import type { BotNoteFile, PersonMemory, PersonMemoryHub } from "../person-memory/memory-hub.ts";
import {
  OWN_RECORD_ID,
  RECORD_KINDS,
  emptyRecord,
  newMark,
  parseRecord,
  recordFacts,
  recordSources,
  serializeRecord,
  type RecordHeaderKind,
  type RecordKind,
} from "../person-memory/record-format.ts";
import type { PersonMemoryChange } from "../person-memory/record-journal.ts";
import { planRecordCorrection } from "../person-memory/record-corrections.ts";
import { memorySources, renderSourcesFile } from "../person-memory/record-sources.ts";
import { parseRecordId, searchWords, type StoredRecord } from "../person-memory/record-store.ts";
import { memoryDate } from "../workspace/workspace.ts";
import { foldForMatch } from "../memory/memory-entries.ts";
import { PASS, type RouteHandler } from "./table.ts";

/** The kinds the opening page counts: the records' kinds, then the working
 * notes each bot keeps for itself, listed where they are. */
export const MEMORY_LIST_KINDS = [...RECORD_KINDS, "notes"] as const;
export const NOTES_SOURCE = "sagax-notes";
const PATHS = new Set(["", "/list", "/record", "/record-fact", "/search", "/sources", "/changes", "/undo", "/migration"].map((suffix) => `/api/me/memory-records${suffix}`));
const TITLE_MAX = 160;

function summaryOf(record: StoredRecord) {
  const { text: _text, hash: _hash, doc: _doc, ...summary } = record;
  return summary;
}

/** One record as the page draws it: each fact with its day, where it comes
 * from and how sure the reading was. The file's text and hash come with it
 * for a save. */
function recordView(record: StoredRecord) {
  const sources = recordSources(record.doc);
  return {
    ...summaryOf(record),
    links: record.doc.header.links,
    shared: record.doc.header.shared,
    ...(record.doc.header.owes ? { owes: record.doc.header.owes } : {}),
    ...(record.doc.header.to ? { to: record.doc.header.to } : {}),
    notes: record.doc.intro.join("\n"),
    facts: recordFacts(record.doc).map((fact) => ({
      mark: fact.mark,
      date: fact.date,
      source: fact.source,
      text: fact.text,
      until: fact.until,
      struck: fact.struck,
      replacedBy: fact.replacedBy,
      sources: sources.filter((line) => fact.mark && line.mark === fact.mark)
        .map((line) => ({ source: line.source, item: line.item, read: line.read, sure: line.sure, quote: line.quote })),
    })),
    text: record.text,
    hash: record.hash,
  };
}

/** A journal row without the earlier texts it keeps for an undo. */
function changeView(change: PersonMemoryChange) {
  return { ...change, files: change.files.map((file) => ({ path: file.path, kind: file.kind })) };
}

function isListKind(value: string | null): value is RecordKind | "me" | "notes" {
  return value === "me" || (MEMORY_LIST_KINDS as readonly string[]).includes(value ?? "");
}

const createBody = z.object({
  kind: z.enum(RECORD_KINDS),
  title: z.string().trim().min(1).max(TITLE_MAX),
  text: z.string().optional(),
});
const saveBody = z.object({ id: z.string().min(1).max(200), text: z.string(), expectedHash: z.string().optional() });
const undoBody = z.object({ id: z.string().min(1).max(80).optional() });
const factBody = z.object({
  id: z.string().trim().min(1).max(200),
  mark: z.string().trim().max(20).optional(),
  previous: z.string().max(4_000).optional(),
  text: z.string().max(4_000).optional(),
  erase: z.boolean().optional(),
});
const migrationBody = z.object({ action: z.enum(["run", "undo"]) });

/** The text the person saved, as a record of this kind marked as theirs:
 * what they wrote is kept, and the header says a hand changed the file. */
function personText(text: string, kind: RecordHeaderKind, title: string): string {
  const doc = parseRecord(text, { kind, title });
  doc.header.kind = kind;
  doc.header.edited = true;
  const marks = new Set(recordFacts(doc).map((fact) => fact.mark));
  const sources = new Set(recordSources(doc).map((line) => line.mark));
  for (const fact of recordFacts(doc)) {
    if (!fact.mark) fact.mark = newMark(fact.date + fact.text, marks);
    marks.add(fact.mark);
    if (!sources.has(fact.mark)) {
      fact.source = "you";
      doc.sources.push({ kind: "source", mark: fact.mark, source: "you", item: null, read: fact.date, sure: 1, quote: null, extra: [] });
    }
  }
  return serializeRecord(doc);
}

function noteHits(notes: readonly BotNoteFile[], read: (note: BotNoteFile) => string, words: readonly string[], limit: number) {
  const fold = (text: string) => foldForMatch(text).normalize("NFD").replace(/[̀-ͯ]/g, "");
  const hits: Array<{ botId: string; botName: string; path: string; title: string; line: string }> = [];
  for (const note of notes) {
    if (hits.length >= limit) break;
    let text: string;
    try { text = read(note); } catch { continue; }
    const line = text.split("\n").find((candidate) => {
      const folded = fold(candidate);
      return words.every((word) => folded.includes(word));
    });
    if (line) hits.push({ botId: note.botId, botName: note.botName, path: note.path, title: note.title, line: line.trim().slice(0, 400) });
  }
  return hits;
}

export function createPersonMemoryRoutes(hub: PersonMemoryHub): RouteHandler {
  const { deps } = hub;
  const startCopy = (memory: PersonMemory, auth: Parameters<PersonMemoryHub["of"]>[0]) => memory.migration.kick(() => deps.legacy(memory.owner, auth));

  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (!PATHS.has(path)) return PASS;
    res.setHeader("cache-control", "no-store");
    const memory = hub.of(auth);
    if (!memory) return json(res, 403, { error: "The Memory belongs to a signed-in person." });
    const { records, migration, owner } = memory;
    const notify = (change: PersonMemoryChange | null) => {
      if (!change) return;
      deps.changed?.(memory, auth, change.files.map((file) => file.path).filter((file) => parseRecordId(file)));
      records.writeSourcesList(renderSourcesFile(memorySources(records.list())));
    };
    try {
      if (path === "/api/me/memory-records" && method === "GET") {
        startCopy(memory, auth);
        const counts = records.counts();
        const notes = deps.notes(owner).length;
        const kinds = MEMORY_LIST_KINDS.map((kind) => ({ kind, count: kind === "notes" ? notes : counts[kind] ?? 0 }));
        const me = records.read(OWN_RECORD_ID);
        return json(res, 200, {
          kinds,
          total: RECORD_KINDS.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0) + (me ? 1 : 0),
          me: me ? summaryOf(me) : null,
          migration: migration.status(),
        });
      }
      if (path === "/api/me/memory-records/list" && method === "GET") {
        startCopy(memory, auth);
        const kind = url.searchParams.get("kind");
        if (kind !== null && !isListKind(kind)) return json(res, 400, { error: "unknown kind" });
        if (kind === "notes") return json(res, 200, { kind, records: [], notes: deps.notes(owner) });
        return json(res, 200, { kind, records: records.list(kind ?? undefined).map(summaryOf), notes: [] });
      }
      if (path === "/api/me/memory-records/record" && method === "GET") {
        const record = records.read(url.searchParams.get("id") ?? "");
        return record ? json(res, 200, { record: recordView(record) }) : json(res, 404, { error: "no such record" });
      }
      if (path === "/api/me/memory-records/record" && method === "POST") {
        const body = createBody.safeParse(await readBody(req));
        if (!body.success) return json(res, 400, { error: "a record needs a kind and a title" });
        const dated = body.data.kind === "decision" || body.data.kind === "promise";
        const id = records.freeId(body.data.kind, body.data.title, dated ? memoryDate() + "-" : "");
        const text = body.data.text?.trim() ? body.data.text : serializeRecord(emptyRecord(body.data.kind, body.data.title));
        const saved = records.save(id, personText(text, body.data.kind, body.data.title), { actor: "person", via: "ui", expectedHash: hashMemoryText("") });
        notify(saved.change);
        return json(res, 201, { record: recordView(saved.record), change: saved.change ? changeView(saved.change) : null });
      }
      if (path === "/api/me/memory-records/record" && method === "PUT") {
        const body = saveBody.safeParse(await readBody(req));
        const ref = body.success ? parseRecordId(body.data.id) : null;
        if (!body.success || !ref) return json(res, 400, { error: "a save needs the record's id and its text" });
        const current = records.read(ref.id);
        const saved = records.save(ref.id, personText(body.data.text, ref.kind, current?.title ?? ref.name), {
          actor: "person",
          via: "ui",
          ...(body.data.expectedHash !== undefined ? { expectedHash: body.data.expectedHash } : {}),
        });
        notify(saved.change);
        return json(res, 200, { record: recordView(saved.record), change: saved.change ? changeView(saved.change) : null });
      }
      if (path === "/api/me/memory-records/record-fact" && method === "POST") {
        const body = factBody.safeParse(await readBody(req));
        if (!body.success) return json(res, 400, { error: "a correction needs the record and the fact" });
        if (!body.data.erase && !body.data.text?.trim()) return json(res, 400, { error: "a correction needs the new wording" });
        const ref = parseRecordId(body.data.id);
        const current = ref ? records.read(ref.id) : null;
        if (!ref || !current) return json(res, 404, { error: "no such record" });
        const notes = deps.notes(owner).flatMap((note) => {
          const id = `bot:${note.botId}|${note.path}`;
          const text = records.noteBytes(id);
          return text === null ? [] : [{ id, text }];
        });
        const planned = planRecordCorrection(current.text, { ...body.data, date: memoryDate() }, notes);
        if (planned.missing) return json(res, 404, { error: "no such fact" });
        if (!planned.changed) return json(res, 200, { changed: false, record: recordView(current) });
        const change = records.apply([
          { id: ref.id, text: planned.recordText, expectedHash: current.hash },
          ...planned.notes.map((note) => ({ id: note.id, text: note.text, expectedHash: hashMemoryText(notes.find((item) => item.id === note.id)?.text ?? "") })),
        ], { actor: "person", via: "ui", label: planned.label, ...(planned.summary ? { summary: planned.summary } : {}) });
        notify(change);
        const saved = records.read(ref.id);
        return json(res, 200, { changed: true, record: saved ? recordView(saved) : null, change: change ? changeView(change) : null });
      }
      if (path === "/api/me/memory-records/record" && method === "DELETE") {
        const ref = parseRecordId(url.searchParams.get("id") ?? "");
        if (!ref || !records.read(ref.id)) return json(res, 404, { error: "no such record" });
        const expectedHash = url.searchParams.get("expectedHash") ?? undefined;
        const change = records.remove(ref.id, { actor: "person", via: "ui", ...(expectedHash !== undefined ? { expectedHash } : {}) });
        notify(change);
        return json(res, 200, { ok: true, change: change ? changeView(change) : null });
      }
      if (path === "/api/me/memory-records/search" && method === "GET") {
        startCopy(memory, auth);
        const query = (url.searchParams.get("q") ?? "").slice(0, 200);
        const kind = url.searchParams.get("kind");
        if (kind !== null && !isListKind(kind)) return json(res, 400, { error: "unknown kind" });
        const limit = Number(url.searchParams.get("limit")) || 50;
        const words = searchWords(query);
        const hits = kind === "notes" ? [] : records.search(query, { ...(kind ? { kind } : {}), limit });
        const notes = words.length && (kind === null || kind === "notes")
          ? noteHits(deps.notes(owner), (note) => deps.noteText(owner, note.botId, note.path), words, 20)
          : [];
        return json(res, 200, { query, hits, notes });
      }
      if (path === "/api/me/memory-records/sources" && method === "GET") {
        startCopy(memory, auth);
        const also = [...(deps.notes(owner).length ? [NOTES_SOURCE] : []), ...(deps.otherSources?.(owner, auth) ?? [])];
        return json(res, 200, { sources: memorySources(records.list(), also) });
      }
      if (path === "/api/me/memory-records/changes" && method === "GET") {
        const limit = Number(url.searchParams.get("limit")) || 50;
        return json(res, 200, { changes: records.journal.list(limit).map(changeView), undoable: records.journal.lastStanding()?.id ?? null });
      }
      if (path === "/api/me/memory-records/undo" && method === "POST") {
        const body = undoBody.safeParse((await readBody(req)) ?? {});
        if (!body.success) return json(res, 400, { error: "an undo names a change by its id, or none for the last one" });
        const result = records.undo(body.data.id);
        if (!result.ok) return json(res, result.status, { error: result.error });
        notify(result.change);
        return json(res, 200, { ok: true, undone: result.undone.id, change: result.change ? changeView(result.change) : null });
      }
      if (path === "/api/me/memory-records/migration" && method === "GET") {
        return json(res, 200, { migration: migration.status() });
      }
      if (path === "/api/me/memory-records/migration" && method === "POST") {
        const body = migrationBody.safeParse(await readBody(req));
        if (!body.success) return json(res, 400, { error: "action is run or undo" });
        if (body.data.action === "undo") {
          const undone = await migration.undo();
          return json(res, 200, { ok: true, removed: undone.removed, kept: undone.kept, change: undone.change ? changeView(undone.change) : null, migration: migration.status() });
        }
        migration.allow();
        return json(res, 200, { ok: true, migration: await migration.run(deps.legacy(owner, auth)) });
      }
    } catch (error) {
      if (!(error instanceof MemoryStoreError)) throw error;
      return json(res, error.status, { error: error.message, code: error.code, ...(error.currentHash ? { currentHash: error.currentHash, current: error.current } : {}) });
    }
    return json(res, 405, { error: "method not allowed" });
  };
}
