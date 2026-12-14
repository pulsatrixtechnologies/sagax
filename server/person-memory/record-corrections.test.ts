import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { hashMemoryText } from "../memory/memory-store.ts";
import { factIdentity } from "../memory/memory-entries.ts";
import type { ConsoleAccess } from "./console-items.ts";
import { consoleWriter } from "./console-items.ts";
import { addFact, emptyRecord, liveFacts, parseRecord, recordFacts, serializeRecord } from "./record-format.ts";
import { correctionSummary, planRecordCorrection, strikeNoteFact } from "./record-corrections.ts";
import { PersonRecords } from "./record-store.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const OLD = "Approves purchases up to 5,000 $";
const NEXT = "Approves purchases up to 2,000 $";

describe("a fact corrected once", () => {
  it("strikes the note's own line and keeps its mark, without swapping the mark and the words", () => {
    const plain = `- 2026-12-01 · from chat "Budget" · ${OLD}`;
    const marked = `${plain} · ^a1f3`;
    const struck = strikeNoteFact(marked, OLD, { date: "2026-12-13", text: NEXT });
    expect(struck).toContain(`~~${OLD}~~ · ^a1f3`);
    expect(struck).toContain(`- 2026-12-13 · from you · ${NEXT}`);
    expect(struck).not.toContain("· ^Approves");
    expect(strikeNoteFact(plain, OLD, null)).toBe(`- 2026-12-01 · from chat "Budget" · ~~${OLD}~~`);
    expect(strikeNoteFact(plain, "a different fact", { date: "2026-12-13", text: NEXT })).toBeNull();
  });

  it("strikes a note line that carries an until date, a readers prefix or no source word, read with the shared entry grammar", () => {
    // A note line the shared parser reads as one entry line, however the
    // line is written, must strike the same as a plain one.
    const dated = `- 2026-12-01 · from chat · ${OLD} · until 2026-12-31`;
    expect(strikeNoteFact(dated, OLD, null)).toBe(`- 2026-12-01 · from chat · ~~${OLD}~~ · until 2026-12-31`);
    const readers = `- 2026-12-01 · from chat · readers person · ${OLD}`;
    expect(strikeNoteFact(readers, OLD, null)).toBe(`- 2026-12-01 · from chat · readers person · ~~${OLD}~~`);
    const short = `- 2026-12-01 · ${OLD}`;
    expect(strikeNoteFact(short, OLD, null)).toBe(`- 2026-12-01 · ~~${OLD}~~`);
    // The correction writes the new wording under the struck line in each case.
    const planned = strikeNoteFact(dated, OLD, { date: "2026-12-13", text: NEXT });
    expect(planned).toContain(`- 2026-12-13 · from you · ${NEXT}`);
  });

  it("is one journal row and one undo, and the corrected wording is not learned again", () => {
    const dir = mkdtempSync(join(tmpdir(), "record-correction-"));
    dirs.push(dir);
    const note = join(dir, "nimbus", "MEMORY.md");
    const store = new PersonRecords({
      root: join(dir, "memory"),
      noteFile: (botId, path) => join(dir, botId, path),
    });
    const doc = emptyRecord("company", "Example Furniture");
    addFact(doc, { date: "2026-12-01", source: "email", text: OLD, from: { source: "mail", item: "m-1", read: "2026-12-02", sure: 0.9, quote: "up to 5,000" } });
    const saved = store.save("companies/example-furniture", serializeRecord(doc), { actor: "upkeep", via: "capture", machine: true }).record;
    mkdirSync(join(dir, "nimbus"), { recursive: true });
    writeFileSync(note, `- 2026-12-01 · from email · ${OLD} · ^b2c3\n`, { mode: 0o600 });
    const noteId = "bot:nimbus|MEMORY.md";
    const noteText = store.noteBytes(noteId)!;
    const planned = planRecordCorrection(saved.text, { mark: saved.doc ? recordFacts(parseRecord(saved.text))[0]!.mark : "", text: NEXT, date: "2026-12-13" }, [{ id: noteId, text: noteText }]);
    expect(planned.changed).toBe(true);
    const change = store.apply([
      { id: "companies/example-furniture", text: planned.recordText, expectedHash: saved.hash },
      { id: noteId, text: planned.notes[0]!.text, expectedHash: hashMemoryText(noteText) },
    ], { actor: "person", via: "ui", label: planned.label });
    expect(change!.files.map((file) => file.path)).toEqual(["companies/example-furniture", noteId]);
    expect(store.journal.list()).toHaveLength(2);
    const corrected = parseRecord(store.read("companies/example-furniture")!.text);
    expect(liveFacts(corrected).map((fact) => fact.text)).toEqual([NEXT]);
    expect(recordFacts(corrected).some((fact) => fact.struck && fact.text === OLD)).toBe(true);
    expect(readFileSync(note, "utf8")).toContain(`~~${OLD}~~`);
    expect(readFileSync(note, "utf8")).toContain(`- 2026-12-13 · from you · ${NEXT}`);
    expect(addFact(corrected, { date: "2026-12-14", source: "email", text: OLD, from: { source: "mail", item: "m-2" } })).toMatchObject({ added: false, changed: false });

    expect(store.undo().ok).toBe(true);
    expect(store.read("companies/example-furniture")!.text).toBe(saved.text);
    expect(readFileSync(note, "utf8")).toBe(`- 2026-12-01 · from email · ${OLD} · ^b2c3\n`);
    expect(addFact(parseRecord(saved.text), { date: "2026-12-14", source: "email", text: OLD, from: { source: "mail", item: "m-2" } }).changed).toBe(true);
  });

  it("records an erased fact so it is not learned again, until the erase is undone", () => {
    const doc = emptyRecord("person", "Ada Example");
    addFact(doc, { date: "2026-12-01", source: "email", text: "Answers in the morning", from: { source: "mail", item: "m-1" } });
    const text = serializeRecord(doc);
    const mark = recordFacts(parseRecord(text))[0]!.mark;
    const erased = planRecordCorrection(text, { mark, erase: true, date: "2026-12-13" }, []);
    expect(erased.changed).toBe(true);
    const back = parseRecord(erased.recordText);
    expect(liveFacts(back)).toEqual([]);
    expect(back.header.refused).toEqual([factIdentity("Answers in the morning")]);
    expect(serializeRecord(back)).toContain("refused:");
    expect(addFact(back, { date: "2026-12-14", source: "email", text: "Answers in the morning", from: { source: "mail", item: "m-2" } }).changed).toBe(false);
    expect(serializeRecord(emptyRecord("person", "Ada Example"))).not.toContain("refused:");
  });

  it("treats a correction that adds a word as a change, not the same fact", () => {
    // Dropping up to two words is the same fact, but a wording with words
    // added is a correction even when every old word is kept.
    const doc = emptyRecord("person", "Ada Example");
    addFact(doc, { date: "2026-12-01", source: "email", text: "Ada is vegetarian", from: { source: "mail", item: "m-1" } });
    const before = serializeRecord(doc);
    const mark = recordFacts(parseRecord(before))[0]!.mark;
    const planned = planRecordCorrection(before, { mark, text: "Ada is not vegetarian", date: "2026-12-13" }, []);
    expect(planned.changed).toBe(true);
    expect(liveFacts(parseRecord(planned.recordText)).map((fact) => fact.text)).toEqual(["Ada is not vegetarian"]);
    const dropped = planRecordCorrection(before, { mark, text: "Ada vegetarian", date: "2026-12-13" }, []);
    expect(dropped.changed).toBe(false);
  });

  it("names the old and the new wording for the changes window", () => {
    const doc = emptyRecord("person", "Ada Example");
    addFact(doc, { date: "2026-12-01", source: "email", text: OLD, from: { source: "mail", item: "m-1" } });
    const before = serializeRecord(doc);
    const planned = planRecordCorrection(before, { previous: OLD, text: NEXT, date: "2026-12-13" }, []);
    expect(correctionSummary(before, planned.recordText)).toEqual({ from: OLD, to: NEXT });
    expect(JSON.stringify(correctionSummary(before, planned.recordText))).not.toContain("\"before\"");
  });
});

it("a console copy of a correction does not forget the bot note", async () => {
  const root = mkdtempSync(join(tmpdir(), "record-console-note-"));
  dirs.push(root);
  const records = new PersonRecords({ root });
  const doc = emptyRecord("person", "Ada Example");
  addFact(doc, { date: "2026-12-01", source: "email", text: OLD, from: { source: "mail", item: "m-1" } });
  records.save("people/ada-example", serializeRecord(doc), { actor: "person", via: "ui" });
  const push = vi.fn(async (_principal: string, _key: string) => ({ ok: true as const, id: "copied", scope: "me" }));
  const forget = vi.fn(async (_principal: string, _key: string) => {});
  const access: ConsoleAccess = {
    issuer: "https://example.test",
    linked: () => true,
    mirror: { push, forget },
    client: { call: async () => ({ ok: true, status: 200, body: {} }) },
  };
  consoleWriter(access)("pr_ada", records, ["people/ada-example", "bot:nimbus|MEMORY.md"]);
  await vi.waitFor(() => expect(push).toHaveBeenCalled());
  expect(forget).not.toHaveBeenCalled();
  expect(push.mock.calls.map((call) => call[1])).toEqual(["record:people/ada-example"]);
});
