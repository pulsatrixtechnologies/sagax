import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { MemoryStoreError, hashMemoryText } from "../memory/memory-store.ts";
import { addFact, emptyRecord, serializeRecord } from "./record-format.ts";
import { PersonRecords, parseRecordId } from "./record-store.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function records(): PersonRecords {
  const dir = mkdtempSync(join(tmpdir(), "person-records-"));
  dirs.push(dir);
  return new PersonRecords({ root: join(dir, "memory") });
}

function company(title: string, facts: string[]): string {
  const doc = emptyRecord("company", title);
  for (const text of facts) addFact(doc, { date: "2026-12-01", source: "email", text, from: { source: "mail", item: "m-1", read: "2026-12-02", sure: 0.9 } });
  return serializeRecord(doc);
}

const PERSON = { actor: "person", via: "ui" } as const;
const MACHINE = { actor: "upkeep", via: "capture", machine: true } as const;

describe("a record's id", () => {
  it("names one file of one kind's folder and nothing else", () => {
    expect(parseRecordId("people/ada-example")).toMatchObject({ folder: "people", name: "ada-example", kind: "person" });
    expect(parseRecordId("people/me")?.kind).toBe("me");
    expect(parseRecordId("decisions/2026-12-01-new-supplier")?.kind).toBe("decision");
    for (const bad of ["", "ada", "people/", "people/../me", "people/a/b", "../people/ada", "secrets/ada", ".state/migration", "people/.hidden", "people/a\\b", "people/ ada", 7, null]) {
      expect(parseRecordId(bad), String(bad)).toBeNull();
    }
  });
});

describe("the folder of a person's Memory", () => {
  it("is empty before anything is written, and never made by a read", () => {
    const store = records();
    expect(store.list()).toEqual([]);
    expect(store.counts()).toMatchObject({ person: 0, company: 0, project: 0, decision: 0, promise: 0, document: 0, group: 0, me: 0 });
    expect(store.read("people/ada-example")).toBeNull();
    expect(store.search("ada")).toEqual([]);
    expect(store.journal.list()).toEqual([]);
    expect(() => readdirSync(store.root)).toThrow();
  });

  it("writes a record where its kind says, owner-only, and reads it back with its hash", () => {
    const store = records();
    const text = company("Acme Furniture", ["Pays at 30 days"]);
    const { record, change } = store.save("companies/acme-furniture", text, MACHINE);
    expect(readFileSync(join(store.root, "companies", "acme-furniture.md"), "utf8")).toBe(text);
    expect(record).toMatchObject({ id: "companies/acme-furniture", kind: "company", title: "Acme Furniture", factCount: 1, latest: "2026-12-01", edited: false, hash: hashMemoryText(text) });
    expect(change).toMatchObject({ actor: "upkeep", via: "capture", canRevert: true, added: text.split("\n").length - 1 });
    expect(change!.files).toEqual([expect.objectContaining({ path: "companies/acme-furniture", kind: "created", before: null })]);
    expect(store.counts().company).toBe(1);
  });

  it("refuses a save over a file that changed since it was read", () => {
    const store = records();
    const first = store.save("companies/acme", company("Acme", ["Pays at 30 days"]), MACHINE).record;
    store.save("companies/acme", company("Acme", ["Pays at 30 days", "Closed on Fridays"]), { ...MACHINE, expectedHash: first.hash });
    let refusal: unknown;
    try {
      store.save("companies/acme", company("Acme", ["Pays at 60 days"]), { ...PERSON, expectedHash: first.hash });
    } catch (error) { refusal = error; }
    expect(refusal).toBeInstanceOf(MemoryStoreError);
    expect(refusal).toMatchObject({ status: 409, code: "conflict" });
    // what the other writer saved is still there
    expect(store.read("companies/acme")!.text).toContain("Closed on Fridays");
    expect(store.read("companies/acme")!.text).not.toContain("60 days");
    // a new record presents the hash of nothing
    expect(() => store.save("companies/acme", "x", { ...PERSON, expectedHash: hashMemoryText("") })).toThrow(MemoryStoreError);
  });

  it("refuses an id that leaves the folder, and never follows a link", () => {
    const store = records();
    for (const id of ["../outside", "people/../../outside", "elsewhere/ada"]) {
      expect(() => store.save(id, "x", PERSON)).toThrow(MemoryStoreError);
    }
    store.save("people/ada", serializeRecord(emptyRecord("person", "Ada")), MACHINE);
    const outside = join(store.root, "..", "outside.md");
    writeFileSync(outside, "another person's file");
    symlinkSync(outside, join(store.root, "people", "linked.md"));
    expect(store.list().map((record) => record.id)).toEqual(["people/ada"]);
    expect(() => store.read("people/linked")).toThrow(MemoryStoreError);
    expect(() => store.save("people/linked", "overwritten", PERSON)).toThrow(MemoryStoreError);
    expect(readFileSync(outside, "utf8")).toBe("another person's file");
  });

  it("masks a secret before the file or the journal keeps it", () => {
    const store = records();
    const token = `ghp_${"a1B2c3D4e5".repeat(4)}`;
    store.save("companies/acme", company("Acme", [`Their deploy token is ${token}`]), MACHINE);
    expect(readFileSync(join(store.root, "companies", "acme.md"), "utf8")).not.toContain(token);
    expect(JSON.stringify(store.journal.list())).not.toContain(token);
  });

  it("knows a file the person changed in an editor from one the Memory wrote", () => {
    const store = records();
    store.save("companies/acme", company("Acme", ["Pays at 30 days"]), MACHINE);
    expect(store.read("companies/acme")!.edited).toBe(false);
    const path = join(store.root, "companies", "acme.md");
    writeFileSync(path, `${readFileSync(path, "utf8")}\nA line typed in an editor.\n`);
    expect(store.read("companies/acme")!.edited).toBe(true);
    // a file the person made by hand is theirs too, header or not
    mkdirSync(join(store.root, "projects"), { recursive: true });
    writeFileSync(join(store.root, "projects", "Order portal.md"), "Notes about the portal.\n");
    expect(store.read("projects/Order portal")).toMatchObject({ kind: "project", title: "Order portal", edited: true, factCount: 0 });
  });

  it("lists by kind with the person's own record apart, and counts without opening a file", () => {
    const store = records();
    store.apply([
      { id: "people/me", text: serializeRecord(emptyRecord("me", "Me")) },
      { id: "people/zoe", text: serializeRecord(emptyRecord("person", "Zoe")) },
      { id: "people/ada", text: serializeRecord(emptyRecord("person", "ada")) },
      { id: "companies/acme", text: company("Acme", ["Pays at 30 days"]) },
    ], MACHINE);
    expect(store.counts()).toMatchObject({ person: 2, me: 1, company: 1, project: 0 });
    expect(store.list("person").map((record) => record.title)).toEqual(["ada", "Zoe"]);
    expect(store.list("me").map((record) => record.id)).toEqual(["people/me"]);
    expect(store.list().map((record) => record.id).sort()).toEqual(["companies/acme", "people/ada", "people/me", "people/zoe"]);
    expect(store.freeId("person", "Ada")).toBe("people/ada-2");
    expect(store.freeId("person", "Me")).toBe("people/me-2");
    expect(store.freeId("decision", "New supplier", "2026-12-01-")).toBe("decisions/2026-12-01-new-supplier");
  });

  it("finds by words, whatever the case or the accents, a title before a fact", () => {
    const store = records();
    const elodie = emptyRecord("person", "Élodie Côté");
    elodie.header.aliases = ["Elo"];
    addFact(elodie, { date: "2026-12-02", source: "email", text: "Signs the purchase orders at Acme", from: { source: "mail" } });
    store.apply([
      { id: "people/elodie-cote", text: serializeRecord(elodie) },
      { id: "companies/acme", text: company("Acme Furniture", ["Pays at 30 days", "Élodie signs for them"]) },
    ], MACHINE);
    expect(store.search("elodie").map((hit) => [hit.id, hit.where])).toEqual([["people/elodie-cote", "title"], ["companies/acme", "fact"]]);
    expect(store.search("ACME furniture").map((hit) => hit.id)).toEqual(["companies/acme"]);
    expect(store.search("elo")[0]).toMatchObject({ id: "people/elodie-cote" });
    expect(store.search("purchase orders")[0]!.facts).toEqual([expect.objectContaining({ text: "Signs the purchase orders at Acme", date: "2026-12-02" })]);
    expect(store.search("acme", { kind: "person" }).map((hit) => hit.id)).toEqual(["people/elodie-cote"]);
    expect(store.search("nothing here")).toEqual([]);
    expect(store.search("  ")).toEqual([]);
  });
});

describe("the journal of a person's Memory", () => {
  it("keeps one row per change and takes the last change back", () => {
    const store = records();
    const first = store.save("companies/acme", company("Acme", ["Pays at 30 days"]), MACHINE).record;
    store.save("companies/acme", company("Acme", ["Pays at 60 days"]), { ...PERSON, expectedHash: first.hash });
    expect(store.journal.list().map((row) => [row.actor, row.files[0]!.kind])).toEqual([["person", "edited"], ["upkeep", "created"]]);

    const undone = store.undo();
    expect(undone.ok).toBe(true);
    expect(store.read("companies/acme")!.text).toBe(first.text);
    // the file is again what the Memory wrote: it does not read as changed by hand
    expect(store.read("companies/acme")!.edited).toBe(false);
    // the undo is a row of its own, and the next undo walks one change further back
    expect(store.journal.list()[0]).toMatchObject({ via: "revert", undoes: store.journal.list()[1]!.id });
    expect(store.undo().ok).toBe(true);
    expect(store.read("companies/acme")).toBeNull();
    expect(store.undo()).toMatchObject({ ok: false, status: 404 });
  });

  it("brings back a change whose undo is undone", () => {
    const store = records();
    store.save("people/ada", serializeRecord(emptyRecord("person", "Ada")), PERSON);
    const undo = store.undo();
    expect(store.read("people/ada")).toBeNull();
    if (!undo.ok) throw new Error("undo failed");
    expect(store.undo(undo.change!.id).ok).toBe(true);
    expect(store.read("people/ada")).not.toBeNull();
    // the change stands again, so it is the one a plain undo takes back
    expect(store.journal.lastStanding()!.id).toBe(undo.undone.id);
  });

  it("writes several records as one change, undone in one step", () => {
    const store = records();
    store.save("people/ada", serializeRecord(emptyRecord("person", "Ada")), MACHINE);
    const before = store.read("people/ada")!.text;
    const row = store.apply([
      { id: "people/ada", text: before.replace("title: Ada", "title: Ada Example") },
      { id: "companies/acme", text: company("Acme", ["Pays at 30 days"]) },
      { id: "projects/portal", text: serializeRecord(emptyRecord("project", "Portal")) },
    ], { ...MACHINE, label: "A source read" });
    expect(row).toMatchObject({ label: "A source read" });
    expect(row!.files.map((file) => [file.path, file.kind])).toEqual([["people/ada", "edited"], ["companies/acme", "created"], ["projects/portal", "created"]]);
    expect(store.journal.list()).toHaveLength(2);
    expect(store.undo().ok).toBe(true);
    expect(store.read("people/ada")!.text).toBe(before);
    expect(store.read("companies/acme")).toBeNull();
    expect(store.read("projects/portal")).toBeNull();
  });

  it("changes nothing when one file of several is refused", () => {
    const store = records();
    store.save("people/ada", serializeRecord(emptyRecord("person", "Ada")), MACHINE);
    expect(() => store.apply([
      { id: "companies/acme", text: company("Acme", ["Pays at 30 days"]) },
      { id: "people/ada", text: "changed", expectedHash: "not-the-hash" },
    ], PERSON)).toThrow(MemoryStoreError);
    expect(store.read("companies/acme")).toBeNull();
    expect(store.journal.list()).toHaveLength(1);
  });

  it("writes no row for a save that changes nothing, and keeps the history in the person's own folder", () => {
    const store = records();
    const text = company("Acme", ["Pays at 30 days"]);
    store.save("companies/acme", text, MACHINE);
    expect(store.save("companies/acme", text, MACHINE).change).toBeNull();
    expect(store.journal.list()).toHaveLength(1);
    expect(readdirSync(join(store.root, ".journal"))).toEqual(["changes.ndjson"]);
  });

  it("skips a file the person changed meanwhile in a long background write, and still writes one row", async () => {
    const store = records();
    const ada = store.save("people/ada", serializeRecord(emptyRecord("person", "Ada")), MACHINE).record;
    store.save("people/ada", ada.text.replace("title: Ada", "title: Ada E."), { ...PERSON, expectedHash: ada.hash });
    const result = await store.applyInBackground([
      { id: "people/ada", text: ada.text.replace("title: Ada", "title: Stale"), expectedHash: ada.hash },
      { id: "companies/acme", text: company("Acme", ["Pays at 30 days"]) },
    ], { actor: "migration", via: "migration", label: "Copy" });
    expect(result.skipped).toEqual(["people/ada"]);
    expect(result.change!.files.map((file) => file.path)).toEqual(["companies/acme"]);
    expect(store.read("people/ada")!.title).toBe("Ada E.");
  });
});

it("refuses a named undo over a later edit", () => {
  const store = records();
  const first = store.save("companies/acme", company("Acme", ["First"]), MACHINE);
  const later = store.save("companies/acme", company("Acme", ["Second"]), PERSON);
  expect(store.undo(first.change!.id)).toMatchObject({ ok: false, status: 409 });
  expect(store.read("companies/acme")!.text).toBe(later.record.text);
});

it("checks the memory root before counts, state, journal and sources access", () => {
  const store = records();
  const other = records();
  other.save("companies/acme", company("Acme", ["Example"]), MACHINE);
  symlinkSync(other.root, store.root);
  expect(store.counts().company).toBe(0);
  expect(() => store.journal.list()).toThrow(MemoryStoreError);
  expect(() => store.readState("written.json")).toThrow(MemoryStoreError);
  expect(() => store.writeState("migration.json", {})).toThrow(MemoryStoreError);
  expect(() => store.writeSourcesList("Example")).toThrow(MemoryStoreError);
});
