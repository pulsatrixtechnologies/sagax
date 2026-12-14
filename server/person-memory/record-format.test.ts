import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { factIdentity, parseMemoryEntries } from "../memory/memory-entries.ts";
import { parseTopicHeader } from "../memory/memory-topics.ts";
import {
  PROMISE_STATES,
  RECORD_KINDS,
  addFact,
  emptyRecord,
  liveFacts,
  newMark,
  parseRecord,
  recordFacts,
  recordIsEmpty,
  recordSlug,
  recordSources,
  removeFactSource,
  serializeRecord,
  type RecordDoc,
  type RecordFact,
  type RecordSource,
} from "./record-format.ts";

const COMPANY = `---
kind: company
title: Acme Furniture
aliases: [Acme, AF]
links: [people/ada-example, projects/order-portal]
edited: false
shared: []
---
## Facts
- 2026-11-28 · from email · Approves purchases up to 5,000 $ · ^a1f3
- 2026-12-03 · from call notes · The old catalogue stays online until 2027-01-19 · until 2027-01-19 · ^c9d0
- 2026-11-12 · from email · ~~The old catalogue closes on 2026-12-15~~ · ^b7e2 · replaced by ^c9d0

## Sources
^a1f3 · source mail · item msg-41 · read 2026-11-29 · sure 0.9 · "we approve up to 5,000 $ without a second signature"
^c9d0 · source sagax-chat · item thread-7#m-12 · read 2026-12-03 · sure 0.8 · "it stays online · until January 19"
^c9d0 · source calendar · item ev-3 · read 2026-12-03 · sure 0.7
`;

describe("a record's file", () => {
  it("reads every part of a record: header, facts, their marks and their sources", () => {
    const doc = parseRecord(COMPANY);
    expect(doc.header).toMatchObject({ kind: "company", title: "Acme Furniture", aliases: ["Acme", "AF"], links: ["people/ada-example", "projects/order-portal"], edited: false, shared: [] });
    const facts = recordFacts(doc);
    expect(facts.map((fact) => [fact.mark, fact.date, fact.source, fact.text, fact.struck])).toEqual([
      ["a1f3", "2026-11-28", "email", "Approves purchases up to 5,000 $", false],
      ["c9d0", "2026-12-03", "call notes", "The old catalogue stays online until 2027-01-19", false],
      ["b7e2", "2026-11-12", "email", "The old catalogue closes on 2026-12-15", true],
    ]);
    expect(facts[1]!.until).toBe("2027-01-19");
    expect(facts[2]!.replacedBy).toBe("c9d0");
    expect(liveFacts(doc)).toHaveLength(2);
    const sources = recordSources(doc);
    expect(sources).toHaveLength(3);
    expect(sources[0]).toMatchObject({ mark: "a1f3", source: "mail", item: "msg-41", read: "2026-11-29", sure: 0.9, quote: "we approve up to 5,000 $ without a second signature" });
    // the exact words may hold the separator themselves
    expect(sources[1]!.quote).toBe("it stays online · until January 19");
    expect(sources[2]).toMatchObject({ mark: "c9d0", source: "calendar", sure: 0.7, quote: null });
  });

  it("writes back the very text it read", () => {
    expect(serializeRecord(parseRecord(COMPANY))).toBe(COMPANY);
  });

  it("is today's memory file: the topic header and the entry grammar read it unchanged", () => {
    const header = parseTopicHeader(COMPANY);
    expect(header.title).toBe("Acme Furniture");
    expect(header.aliases).toEqual(["Acme", "AF"]);
    // a bot's notes reader sees the same dated lines (the mark rides at the end of the fact)
    const entries = parseMemoryEntries(COMPANY);
    expect(entries.map((entry) => entry.date)).toEqual(["2026-11-28", "2026-12-03", "2026-11-12"]);
    expect(entries[0]!.prefix).toBe("- 2026-11-28 · from email · ");
  });

  it("keeps what it does not know: a header line, the person's own notes, another section, a stray line", () => {
    const text = `---
kind: person
title: Ada Example
color: teal
aliases: [Ada]
links: []
edited: true
shared: []
---
She prefers a call to an email.

## Facts
- 2026-10-02 · from you · Works at Acme · ^1a2b
- a line without a date
  - 2026-10-03 · from email · Leaves on Fridays at noon · ^3c4d

## Timeline
- joined in 2021

## Sources
^1a2b · source you · read 2026-10-02 · sure 1
^3c4d · source mail · item m-9 · read 2026-10-04 · sure 0.7 · weight high
a note under the sources

## Later
Anything the person adds stays.
`;
    const doc = parseRecord(text);
    expect(doc.header.extra).toEqual(["color: teal"]);
    expect(doc.intro).toEqual(["She prefers a call to an email."]);
    expect(doc.between.join("\n")).toContain("joined in 2021");
    expect(doc.rest.join("\n")).toContain("Anything the person adds stays.");
    expect(recordSources(doc)[1]!.extra).toEqual(["weight high"]);
    const again = serializeRecord(doc);
    for (const line of text.split("\n").filter((value) => value.trim())) expect(again).toContain(line.trim() === "color: teal" ? "color: teal" : line);
    // and the second pass changes nothing more
    expect(serializeRecord(parseRecord(again))).toBe(again);
    expect(parseRecord(again)).toEqual(doc);
  });

  it("reads a file the person wrote with no header as a record of its folder", () => {
    const doc = parseRecord("Just a few words about the portal.\n", { kind: "project", title: "order portal" });
    expect(doc.header).toMatchObject({ kind: "project", title: "order portal", edited: false });
    expect(doc.intro).toEqual(["Just a few words about the portal."]);
    expect(recordFacts(doc)).toEqual([]);
    expect(recordIsEmpty(doc)).toBe(false);
  });

  it("keeps a promise's header: who owes whom, for when, and its state", () => {
    const doc = emptyRecord("promise", "Send the signed quote");
    Object.assign(doc.header, { owes: "Ada Example", to: "Acme Furniture", due: "2026-12-20", state: "open" });
    const text = serializeRecord(doc);
    expect(parseRecord(text).header).toMatchObject({ kind: "promise", owes: "Ada Example", to: "Acme Furniture", due: "2026-12-20", state: "open" });
    expect(serializeRecord(parseRecord(text))).toBe(text);
  });

  it("keeps a title, another name or a tag whose characters look like syntax", () => {
    const doc = emptyRecord("company", '"Quoted" & Sons: the [best], really');
    doc.header.aliases = ["Smith, Jones and Co", "[bracket]", "plain", 'say "hi"'];
    doc.header.tags = ["a,b"];
    doc.header.description = "'single' start";
    const back = parseRecord(serializeRecord(doc));
    expect(back.header).toEqual(doc.header);
  });
});

describe("a fact of a record", () => {
  it("is added once: the same fact seen again gains a source line, not a second fact", () => {
    const doc = emptyRecord("person", "Ada Example");
    const first = addFact(doc, { date: "2026-12-01", source: "email", text: "Works at Acme.", from: { source: "mail", item: "m-1", read: "2026-12-02", sure: 0.9, quote: "I work at Acme" } });
    const again = addFact(doc, { date: "2026-12-05", source: "conversation", text: "  works at   Acme", from: { source: "sagax-chat", item: "t-1", read: "2026-12-05", sure: 0.7 } });
    const other = addFact(doc, { date: "2026-12-05", source: "conversation", text: "Works at Acme Labs", from: { source: "sagax-chat", item: "t-1", read: "2026-12-05", sure: 0.7 } });
    expect(first.added).toBe(true);
    // case is part of a fact's identity (server/memory/memory-entries.ts): "works" is another wording
    expect(again.added).toBe(true);
    expect(other.mark).not.toBe(first.mark);
    const same = addFact(doc, { date: "2026-12-09", source: "calendar", text: "Works at Acme", from: { source: "calendar", item: "ev-1", read: "2026-12-09", sure: 0.6 } });
    expect(same).toMatchObject({ mark: first.mark, added: false, changed: true });
    expect(recordSources(doc).filter((line) => line.mark === first.mark).map((line) => line.source)).toEqual(["mail", "calendar"]);
    // and reading the same item twice adds nothing
    expect(addFact(doc, { date: "2026-12-09", source: "calendar", text: "Works at Acme", from: { source: "calendar", item: "ev-1", read: "2026-12-10", sure: 0.6 } }).changed).toBe(false);
  });

  it("does not learn a fact again after it was corrected or erased", () => {
    const doc = emptyRecord("person", "Ada Example");
    const { mark } = addFact(doc, { date: "2026-12-01", source: "email", text: "Answers in the morning", from: { source: "mail", item: "m-1", sure: 0.9 } });
    const fact = recordFacts(doc).find((item) => item.mark === mark)!;
    fact.struck = true;
    const again = addFact(doc, { date: "2026-12-13", source: "email", text: "Answers in the morning", from: { source: "mail", item: "m-2", sure: 0.9 } });
    expect(again).toEqual({ mark: "", added: false, changed: false });
    expect(recordFacts(doc).filter((item) => !item.struck)).toHaveLength(0);
    const erased = emptyRecord("company", "Example Furniture");
    addFact(erased, { date: "2026-12-01", source: "email", text: "Pays at 30 days", from: { source: "mail", item: "m-1" } });
    erased.facts = [];
    erased.header.refused = [factIdentity("Pays at 30 days")];
    expect(addFact(erased, { date: "2026-12-13", source: "email", text: "Pays at 30 days", from: { source: "mail", item: "m-9" } }).changed).toBe(false);
    expect(recordFacts(erased)).toHaveLength(0);
    // a new wording is still learned
    expect(addFact(doc, { date: "2026-12-13", source: "you", text: "Answers in the afternoon", from: { source: "you", sure: 1 } }).added).toBe(true);
  });

  it("leaves with its last source line, and a record with no fact left is empty unless the person changed it", () => {
    const doc = emptyRecord("company", "Acme");
    const { mark } = addFact(doc, { date: "2026-12-01", source: "email", text: "Pays at 30 days", from: { source: "mail", item: "m-1" } });
    addFact(doc, { date: "2026-12-01", source: "email", text: "Pays at 30 days", from: { source: "calendar", item: "ev-2" } });
    expect(removeFactSource(doc, mark, { source: "mail", item: "m-1" })).toBe(true);
    expect(recordFacts(doc)).toHaveLength(1);
    expect(removeFactSource(doc, mark, { source: "calendar", item: "ev-2" })).toBe(true);
    expect(recordFacts(doc)).toHaveLength(0);
    expect(recordIsEmpty(doc)).toBe(true);
    doc.header.edited = true;
    expect(recordIsEmpty(doc)).toBe(false);
  });

  it("gets the same mark for the same fact, and another one when that mark is taken", () => {
    const mark = newMark("2026-12-01\nPays at 30 days", new Set());
    expect(mark).toMatch(/^[0-9a-f]{4}$/);
    expect(newMark("2026-12-01\nPays at 30 days", new Set())).toBe(mark);
    expect(newMark("2026-12-01\nPays at 30 days", new Set([mark]))).not.toBe(mark);
  });

  it("names a file from a title, accents and other alphabets included", () => {
    expect(recordSlug("Élodie Côté-Tremblay")).toBe("elodie-cote-tremblay");
    expect(recordSlug("  Order   portal (v2)  ")).toBe("order-portal-v2");
    expect(recordSlug("日本語")).toMatch(/^r-[0-9a-f]{8}$/);
    expect(recordSlug("日本語")).toBe(recordSlug("日本語"));
  });
});

// ── any record survives a write and a read ──────────────────────────────

const word = fc.stringMatching(/^[A-Za-z0-9àéèç$%&'()+,.:;!?@#/-]{1,12}$/);
const phrase = fc.array(word, { minLength: 1, maxLength: 6 }).map((words) => words.join(" ").replace(/\s+/g, " ").trim())
  // a body that ends like a mark of the grammar, or opens like a strike, would be read as one
  .filter((text) => text.length > 0 && !text.startsWith("~~") && !/\^[0-9a-z]{4,12}$/.test(text) && !/^(?:from|readers) /.test(text));
const day = fc.tuple(fc.integer({ min: 2020, max: 2030 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
  .map(([year, month, date]) => `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`);
const markArb = fc.stringMatching(/^[0-9a-f]{4}$/);
const sourceWord = fc.constantFrom("email", "conversation", "you", "calendar", "library", "call notes");

const factArb: fc.Arbitrary<RecordFact> = fc.record({
  kind: fc.constant("fact" as const),
  mark: markArb,
  date: day,
  source: sourceWord,
  text: phrase,
  until: fc.option(day, { nil: null }),
  struck: fc.boolean(),
  replacedBy: fc.option(markArb, { nil: null }),
  more: fc.constant([] as string[]),
}).map((fact) => ({ ...fact, tail: fact.until ? ` · until ${fact.until}` : "" }));

const sourceArb: fc.Arbitrary<RecordSource> = fc.record({
  kind: fc.constant("source" as const),
  mark: markArb,
  source: fc.constantFrom("mail", "sagax-chat", "about-me", "sagax-library", "calendar"),
  item: fc.option(fc.stringMatching(/^[A-Za-z0-9:#_-]{1,20}$/), { nil: null }),
  read: fc.option(day, { nil: null }),
  sure: fc.option(fc.integer({ min: 0, max: 100 }).map((value) => value / 100), { nil: null }),
  quote: fc.option(phrase, { nil: null }),
  extra: fc.constant([] as string[]),
});

const docArb: fc.Arbitrary<RecordDoc> = fc.record({
  header: fc.record({
    kind: fc.constantFrom(...RECORD_KINDS, "me" as const),
    title: phrase,
    description: fc.option(phrase, { nil: undefined }),
    aliases: fc.uniqueArray(phrase, { maxLength: 4 }),
    tags: fc.uniqueArray(word, { maxLength: 3 }),
    links: fc.uniqueArray(fc.stringMatching(/^(people|companies|projects)\/[a-z0-9-]{1,12}$/), { maxLength: 3 }),
    edited: fc.boolean(),
    shared: fc.uniqueArray(fc.stringMatching(/^pr_[a-z0-9]{1,8}$/), { maxLength: 2 }),
    refused: fc.uniqueArray(phrase, { maxLength: 2 }),
    owes: fc.option(phrase, { nil: undefined }),
    to: fc.option(phrase, { nil: undefined }),
    due: fc.option(day, { nil: undefined }),
    state: fc.option(fc.constantFrom(...PROMISE_STATES), { nil: undefined }),
    extra: fc.constant([] as string[]),
  }),
  intro: fc.array(phrase, { maxLength: 2 }),
  facts: fc.array(factArb, { maxLength: 6 }),
  between: fc.constant([] as string[]),
  sources: fc.array(sourceArb, { maxLength: 6 }),
  rest: fc.constant([] as string[]),
});

/** A record as a read gives it: an absent optional field is not a key. */
function settled(doc: RecordDoc): RecordDoc {
  const header = Object.fromEntries(Object.entries(doc.header).filter(([, value]) => value !== undefined)) as RecordDoc["header"];
  return { ...doc, header };
}

describe("round trip", () => {
  it("any record written then read is the same record, and its text is stable", () => {
    fc.assert(fc.property(docArb, (doc) => {
      const text = serializeRecord(doc);
      const back = parseRecord(text);
      expect(back).toEqual(settled(doc));
      expect(serializeRecord(back)).toBe(text);
    }), { numRuns: 300 });
  });
});

it("reads short source labels, a struck dated sentence and exact evidence", () => {
  const doc = parseRecord([
    "## Facts",
    "- ~~2026-01-01 · email · Old~~ · ^abcd · replaced by ^ffff",
    "- 2026-02-01 · call notes · New · ^ffff",
    "## Sources",
    '^ffff · source calls · sure 0.713 · "one   two"',
  ].join("\n"));
  expect(recordFacts(doc)).toMatchObject([
    { source: "email", text: "Old", struck: true, replacedBy: "ffff" },
    { source: "call notes", text: "New", struck: false },
  ]);
  expect(recordSources(parseRecord(serializeRecord(doc)))[0]).toMatchObject({ sure: 0.713, quote: "one   two" });
});

it("round trips literal strikes, date suffixes and small confidence values", () => {
  const doc = emptyRecord("document", "Notes");
  for (const text of ["~~literal~~", "Words · until 2026-12-13"]) {
    addFact(doc, { date: "2026-12-13", text, source: "you", from: { source: "notes", sure: 1e-8 } });
  }
  const parsed = parseRecord(serializeRecord(doc));
  expect(recordFacts(parsed)).toEqual(recordFacts(doc));
  expect(recordSources(parsed)).toEqual(recordSources(doc));
});
