import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { aboutMeItems, companyItems, groupItems, libraryItems, personEntryItems, type LegacyItem, type PersonEntryInput } from "./legacy-items.ts";
import { parseRecord, recordFacts, recordSources, serializeRecord } from "./record-format.ts";
import { RecordMigration, type LegacyReaders } from "./record-migration.ts";
import { PersonRecords } from "./record-store.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fresh(): { records: PersonRecords; migration: RecordMigration } {
  const dir = mkdtempSync(join(tmpdir(), "person-migration-"));
  dirs.push(dir);
  const records = new PersonRecords({ root: join(dir, "memory") });
  return { records, migration: new RecordMigration(records) };
}

const TODAY = "2026-12-13";
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const at = (day: string) => Date.parse(`${day}T12:00:00Z`);

const LEARNED = [
  { id: "l-1", text: "Is vegetarian", line: "- 2026-11-02 · learned by Nimbus · Is vegetarian", botId: "bot-nimbus", botName: "Nimbus", at: at("2026-11-02") },
];
const ABOUT_ME = ["# About me", "", "I run the support desk at Acme.", "- Prefers short answers", "- 2026-11-02 · learned by Nimbus · Is vegetarian", "I run the support desk at Acme."].join("\n");

const entry = (id: string, kind: PersonEntryInput["kind"], name: string, detail: string, extra: Partial<PersonEntryInput> = {}): PersonEntryInput => ({
  id, kind, name, detail, aliases: [], status: "accepted", source: { botId: "bot-nimbus", threadId: "t-9", at: at("2026-11-20") }, updatedAt: at("2026-11-21"), ...extra,
});
const ENTRIES: PersonEntryInput[] = [
  entry("e-1", "person", "Ada Example", "Leads purchasing at Acme Furniture", { aliases: ["Ada"] }),
  entry("e-2", "person", "Bo Sample", ""),
  entry("e-3", "decision", "New supplier", "We order chairs from Nimbus Wood from January"),
  entry("e-4", "place", "Client contracts", "Shared drive, Legal, Contracts"),
  entry("e-5", "term", "AEx", "Ada Example"),
  entry("e-6", "term", "RMA", "Return merchandise authorization"),
  entry("e-7", "person", "Cy Pending", "Still on a card", { status: "proposed" }),
];

const COMPANY_A = ["---", "title: Company", "---", "", "- 2026-10-01 · from chat \"Setup\" · The office closes at 5 pm", "We bill on the first of the month", "- 2026-09-01 · from chat \"Old\" · ~~The office closes at 6 pm~~ · superseded 2026-10-01"].join("\n");
const COMPANY_B = ["- 2026-10-01 · from chat \"Other\" · The office closes at 5 pm", "- 2026-10-09 · from chat \"Other\" · Invoices go to billing@example.com"].join("\n");

const GROUPS = [
  { id: "g-1", name: "Launch", text: "- 2026-11-05 · from chat \"Launch\" · The launch is on 2027-02-01\nBring the demo unit" },
  { id: "g-2", name: "Launch", text: "- 2026-11-06 · from chat \"Launch\" · A second room of the same name keeps its own record" },
];

const FILES = [
  { threadId: "t-1", id: "a".repeat(24), name: "Quote 2026.pdf", at: at("2026-11-10"), holder: "Nimbus" },
  { threadId: "t-2", id: "b".repeat(24), name: "Quote 2026.pdf", at: at("2026-11-12"), holder: "Launch" },
  { threadId: "t-1", id: "c".repeat(24), name: "plan.md", at: at("2026-11-11"), holder: "Nimbus" },
];

function stores(overrides: Partial<{ aboutMe: string; entries: PersonEntryInput[]; files: typeof FILES }> = {}): { readers: LegacyReaders; all(): LegacyItem[] } {
  const items = {
    "about-me": () => aboutMeItems({ title: "Dana Owner", text: overrides.aboutMe ?? ABOUT_ME, learned: LEARNED, today: TODAY }),
    "person-entries": () => personEntryItems({ entries: overrides.entries ?? ENTRIES, dayOf, today: TODAY }),
    company: () => companyItems({ title: "My organization", bots: [{ id: "bot-nimbus", text: COMPANY_A }, { id: "bot-ember", text: COMPANY_B }], today: TODAY }),
    groups: () => groupItems({ groups: GROUPS, today: TODAY }),
    library: () => libraryItems({ files: overrides.files ?? FILES, dayOf, today: TODAY }),
  };
  return { readers: items, all: () => Object.values(items).flatMap((read) => read()) };
}

/** Every fact of every record, as `id^mark`. */
function allFacts(records: PersonRecords): string[] {
  return records.list().flatMap((record) => recordFacts(record.doc).map((fact) => `${record.id}^${fact.mark}`));
}

describe("today's memory copied into records", () => {
  it("lands every old entry once, and the counts match", async () => {
    const { records, migration } = fresh();
    const { readers, all } = stores();
    const status = await migration.run(readers);

    expect(status.state).toBe("done");
    expect(status.matches).toBe(true);
    // every entry the old stores hold is accounted for: in a record, or waiting on its card
    expect(status.read).toBe(all().length);
    expect(status.landed + status.waiting).toBe(all().length);
    expect(status.waiting).toBe(1);
    expect(Object.fromEntries(status.stores.map((store) => [store.store, [store.read, store.landed, store.waiting]]))).toEqual({
      "about-me": [3, 3, 0],
      "person-entries": [7, 6, 1],
      company: [4, 4, 0],
      groups: [3, 3, 0],
      library: [3, 3, 0],
    });

    // About me is the person's own record: their lines are theirs, a bot's line keeps its day and its bot
    const me = records.read("people/me")!;
    expect(me).toMatchObject({ kind: "me", title: "Dana Owner", factCount: 3, edited: false });
    expect(recordFacts(me.doc).map((fact) => [fact.date, fact.source, fact.text])).toEqual([
      [TODAY, "you", "I run the support desk at Acme."],
      [TODAY, "you", "Prefers short answers"],
      ["2026-11-02", "conversation", "Is vegetarian"],
    ]);
    expect(recordSources(me.doc).map((line) => [line.source, line.item, line.sure])).toEqual([["about-me", null, 1], ["about-me", null, 1], ["about-me", "bot:bot-nimbus", 0.6]]);

    // what the bots saved: a person with her other names, a decision under its day, a place as a document
    const ada = records.read("people/ada-example")!;
    expect(ada.aliases).toEqual(["Ada", "AEx"]);
    expect(recordFacts(ada.doc).map((fact) => [fact.date, fact.text])).toEqual([["2026-11-20", "Leads purchasing at Acme Furniture"]]);
    expect(recordSources(ada.doc)[0]).toMatchObject({ source: "sagax-chat", item: "thread:t-9", read: "2026-11-21" });
    expect(records.read("people/bo-sample")).toMatchObject({ title: "Bo Sample", factCount: 0 });
    expect(records.read("decisions/2026-11-20-new-supplier")).toMatchObject({ kind: "decision", title: "New supplier", latest: "2026-11-20", factCount: 1 });
    expect(records.read("documents/client-contracts")!.text).toContain("Shared drive, Legal, Contracts");
    // a word that names nothing known goes to the vocabulary
    expect(records.read("documents/vocabulary")!.text).toContain("RMA: Return merchandise authorization");
    // an entry still on its card is not memory yet
    expect(records.read("people/cy-pending")).toBeNull();

    // the organization's notes of two bots are one record, a line both hold is one fact
    const company = records.read("companies/my-organization")!;
    expect(recordFacts(company.doc).map((fact) => [fact.date, fact.source, fact.text, fact.struck])).toEqual([
      ["2026-10-01", "chat \"Setup\"", "The office closes at 5 pm", false],
      ["2026-09-01", "chat \"Old\"", "The office closes at 6 pm", true],
      [TODAY, "notes", "We bill on the first of the month", false],
      ["2026-10-09", "chat \"Other\"", "Invoices go to billing@example.com", false],
    ]);

    // two groups of one name are two records
    expect(records.list("group").map((record) => [record.id, record.title, record.factCount])).toEqual([["groups/launch", "Launch", 2], ["groups/launch-2", "Launch", 1]]);

    // the Library: one document per file name, one fact per place it is kept
    const quote = records.read("documents/quote-2026-pdf")!;
    expect(recordFacts(quote.doc).map((fact) => fact.text)).toEqual(["Kept in the Library of Nimbus", "Kept in the Library of Launch"]);
    expect(recordSources(quote.doc).map((line) => line.item)).toEqual([`t-1:${"a".repeat(24)}`, `t-2:${"b".repeat(24)}`]);

    // no fact is written twice anywhere
    const facts = allFacts(records);
    expect(new Set(facts).size).toBe(facts.length);
    expect(records.counts()).toMatchObject({ me: 1, person: 2, company: 1, decision: 1, document: 4, group: 2 });
    expect(records.sourcesText()).toContain("- sagax-chat · on · last read");
  });

  it("is one journal row per store", async () => {
    const { records, migration } = fresh();
    await migration.run(stores().readers);
    expect(records.journal.list().map((row) => [row.actor, row.label]).reverse()).toEqual([
      ["migration", "Copy of About me"],
      ["migration", "Copy of what the bots saved"],
      ["migration", "Copy of the organization's notes"],
      ["migration", "Copy of the groups' memory"],
      ["migration", "Copy of the Library"],
    ]);
  });

  it("copies nothing twice when it runs again, and only what is new since", async () => {
    const { records, migration } = fresh();
    await migration.run(stores().readers);
    const before = records.list().map((record) => [record.id, record.hash]);
    const rows = records.journal.list().length;
    await migration.run(stores().readers);
    expect(records.list().map((record) => [record.id, record.hash])).toEqual(before);
    expect(records.journal.list()).toHaveLength(rows);

    // a bot learns one more thing and one more file arrives
    const more = stores({
      aboutMe: `${ABOUT_ME}\nWorks from Montreal`,
      entries: [...ENTRIES, entry("e-8", "person", "Ada Example", "Is away in August")],
      files: [...FILES, { threadId: "t-3", id: "d".repeat(24), name: "plan.md", at: at("2026-12-01"), holder: "Ember" }],
    });
    const status = await migration.run(more.readers);
    expect(status.matches).toBe(true);
    expect(status.read).toBe(more.all().length);
    expect(recordFacts(records.read("people/me")!.doc).map((fact) => fact.text)).toContain("Works from Montreal");
    expect(recordFacts(records.read("people/ada-example")!.doc).map((fact) => fact.text)).toEqual(["Leads purchasing at Acme Furniture", "Is away in August"]);
    expect(records.read("documents/plan-md")!.factCount).toBe(2);
    const facts = allFacts(records);
    expect(new Set(facts).size).toBe(facts.length);
  });

  it("resumes after a stop in the middle without writing a fact twice", async () => {
    const { records, migration } = fresh();
    const { readers, all } = stores();
    // the first run stops when it reaches the groups: the server goes down there
    await expect(migration.run({ ...readers, groups: () => { throw new Error("stopped"); }, library: () => { throw new Error("stopped"); } })).resolves.toMatchObject({ state: "idle", matches: false });
    expect(records.list("group")).toEqual([]);
    // worse: a record was written but the table never heard of it
    const table = join(records.root, ".state", "migration.json");
    const stored = JSON.parse(readFileSync(table, "utf8"));
    for (const key of Object.keys(stored.entries)) if (key.startsWith("company\t")) delete stored.entries[key];
    stored.state = "running";
    writeFileSync(table, JSON.stringify(stored));

    const again = new RecordMigration(records);
    expect(again.status().state).toBe("idle");
    const status = await again.run(readers);
    expect(status.matches).toBe(true);
    expect(status.landed + status.waiting).toBe(all().length);
    expect(records.read("companies/my-organization")!.factCount).toBe(3);
    expect(recordFacts(records.read("companies/my-organization")!.doc)).toHaveLength(4);
    expect(records.list("group")).toHaveLength(2);
    const facts = allFacts(records);
    expect(new Set(facts).size).toBe(facts.length);
  });

  it("starts by itself, once, and gives the hand back at once", async () => {
    const { records, migration } = fresh();
    let reads = 0;
    const readers = () => { reads += 1; return stores().readers; };
    migration.kick(readers);
    migration.kick(readers);
    // nothing was awaited: the copy runs behind
    expect(migration.status().state).toBe("running");
    await migration.run({});
    expect(migration.status().state).toBe("done");
    expect(reads).toBe(1);
    expect(records.read("people/me")).not.toBeNull();
    // done a moment ago: the next opening does not read every store again
    migration.kick(readers);
    expect(reads).toBe(1);
  });

  it("keeps what the person already wrote: an entry joins the record that exists for it", async () => {
    const { records, migration } = fresh();
    const mine = parseRecord("", { kind: "person", title: "Ada Example" });
    mine.header.edited = true;
    mine.intro = ["Met at the fair in 2024."];
    records.save("people/ada", serializeRecord(mine), { actor: "person", via: "ui" });
    await migration.run(stores().readers);
    expect(records.read("people/ada-example")).toBeNull();
    const ada = records.read("people/ada")!;
    expect(ada.text).toContain("Met at the fair in 2024.");
    expect(recordFacts(ada.doc).map((fact) => fact.text)).toEqual(["Leads purchasing at Acme Furniture"]);
  });
});

describe("undo of the copy", () => {
  it("takes back everything the copy wrote, as one change, and the old stores are as they were", async () => {
    const { records, migration } = fresh();
    const { readers, all } = stores();
    const before = JSON.stringify(all());
    await migration.run(readers);
    expect(records.list().length).toBeGreaterThan(8);

    const undone = await migration.undo();
    expect(records.list()).toEqual([]);
    expect(undone.kept).toBe(0);
    expect(undone.removed).toBeGreaterThan(10);
    expect(undone.change).toMatchObject({ actor: "migration", via: "migration-undo" });
    expect(migration.status()).toMatchObject({ state: "undone", read: 0, landed: 0 });
    // the old stores were only read
    expect(JSON.stringify(all())).toBe(before);

    // it does not start again on its own
    migration.kick(() => readers);
    expect(migration.status().state).toBe("undone");
    expect(records.list()).toEqual([]);

    // the undo is itself one change the person can take back
    expect(records.undo().ok).toBe(true);
    expect(records.read("people/me")!.factCount).toBe(3);

    // and the person may run the copy again
    migration.allow();
    const status = await migration.run(readers);
    expect(status.matches).toBe(true);
    const facts = allFacts(records);
    expect(new Set(facts).size).toBe(facts.length);
  });

  it("keeps what the person changed since: a reworded fact, a record they wrote in", async () => {
    const { records, migration } = fresh();
    await migration.run(stores().readers);
    const me = records.read("people/me")!;
    records.save("people/me", me.text.replace("Prefers short answers", "Prefers short answers, in French"), { actor: "person", via: "ui", expectedHash: me.hash });
    const contracts = records.read("documents/client-contracts")!;
    const doc = parseRecord(contracts.text);
    doc.header.edited = true;
    doc.intro = ["Ask Legal before sharing one."];
    records.save("documents/client-contracts", serializeRecord(doc), { actor: "person", via: "ui", expectedHash: contracts.hash });

    const undone = await migration.undo();
    expect(undone.kept).toBe(2);
    expect(records.list().map((record) => record.id).sort()).toEqual(["documents/client-contracts", "people/me"]);
    expect(recordFacts(records.read("people/me")!.doc).map((fact) => fact.text)).toEqual(["Prefers short answers, in French"]);
    const kept = records.read("documents/client-contracts")!;
    expect(kept.factCount).toBe(0);
    expect(kept.text).toContain("Ask Legal before sharing one.");
  });
});

it("resolves a term before its person, revisits accepted proposals and keeps counts exact when a source shrinks", async () => {
  const { migration, records } = fresh();
  const pending = entry("p", "decision", "Launch", "Ship in June", { status: "proposed" });
  const entries = [ENTRIES[4]!, ENTRIES[0]!, pending];
  await migration.run(stores({ entries }).readers);
  expect(records.read("people/ada-example")!.aliases).toContain("AEx");
  pending.status = "accepted";
  const result = await migration.run(stores({ entries: [pending] }).readers);
  expect(result.stores.find((row) => row.store === "person-entries")).toMatchObject({ read: 1, landed: 1, waiting: 0, matches: true });
  expect(recordSources(records.list("decision")[0]!.doc)[0]!.quote).toBe("Ship in June");
  expect(records.read("people/ada-example")).not.toBeNull();
});

it("removes a fact with two copied sources but preserves a source already on disk", async () => {
  const { migration, records } = fresh();
  const files = [FILES[0]!, { ...FILES[1]!, holder: FILES[0]!.holder }];
  await migration.run(stores({ files }).readers);
  const doc = records.read("documents/quote-2026-pdf")!;
  expect(doc.factCount).toBe(1);
  expect(recordSources(doc.doc)).toHaveLength(2);
  await migration.undo();
  expect(records.list()).toEqual([]);
  records.save(doc.id, doc.text, { actor: "person", via: "ui" });
  migration.allow();
  await migration.run(stores({ files }).readers);
  await migration.undo();
  expect(recordSources(records.read(doc.id)!.doc)).toHaveLength(2);
});

it("recovers the first of two same-name records after a restart between writes and can undo both", async () => {
  const { records, migration } = fresh();
  const apply = records.applyInBackground.bind(records);
  records.applyInBackground = async (changes, meta) => {
    await apply(changes.slice(0, 1), meta);
    throw new Error("restart");
  };
  const readers = { groups: stores().readers.groups! };
  await expect(migration.run(readers)).rejects.toThrow("restart");
  const reopened = new PersonRecords({ root: records.root });
  const resumed = new RecordMigration(reopened);
  expect(await resumed.run(readers)).toMatchObject({ matches: true, landed: 3 });
  expect(reopened.list("group").map((record) => record.factCount)).toEqual([2, 1]);
  await resumed.undo();
  expect(reopened.list()).toEqual([]);
});
