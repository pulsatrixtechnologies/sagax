// A turn leans on one person's records: the cards inside the recalled block,
// the budget, a room's audience, a confidential thread, another person's bot,
// and the chips matching what was placed.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { memoryLeanChips } from "../../shared/memory-lean.ts";
import { renderRecall, RECALL_CLOSE, RECALL_MAX_CHARS, RECALL_OPEN, recallQuery } from "../recall/recall.ts";
import { handleMemoryRecord } from "../routes/internal-memory-records.ts";
import { addFact, emptyRecord, serializeRecord } from "./record-format.ts";
import { addRecordFact, cardsFor, fitRecordLines, readRecordFor, recallWithRecords, sharedView, stitchRecall } from "./record-lean.ts";
import { PersonRecords } from "./record-store.ts";
import { mergeLean, noteTurnLean, takeTurnLean } from "./turn-lean.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function records(): PersonRecords {
  const dir = mkdtempSync(join(tmpdir(), "record-lean-"));
  dirs.push(dir);
  return new PersonRecords({ root: join(dir, "memory") });
}

function personRecord() {
  const person = emptyRecord("person", "Ada Example");
  person.header.aliases = ["Ada"];
  addFact(person, {
    date: "2026-12-02", source: "email", text: "Approves purchases up to 5,000",
    from: { source: "mail", item: "m-9", read: "2026-12-02", sure: 0.9, quote: "she approves up to 5,000" },
  });
  addFact(person, {
    date: "2026-12-05", source: "call notes", readers: "room:r-1", text: "Wants the portal live before the holidays",
    from: { source: "chat", item: "t-3", read: "2026-12-05" },
  });
  return person;
}

function companyRecord() {
  const company = emptyRecord("company", "Acme Furniture");
  addFact(company, { date: "2026-11-28", source: "email", text: "Renewal on 2027-01-19", from: { source: "mail" } });
  return company;
}

function filled(): PersonRecords {
  const store = records();
  store.save("people/ada-example", serializeRecord(personRecord()), { actor: "person", via: "ui" });
  store.save("companies/acme-furniture", serializeRecord(companyRecord()), { actor: "person", via: "ui" });
  return store;
}

describe("cards for a turn", () => {
  it("places the records the message names, with the facts that fit and their date", () => {
    const cards = cardsFor(filled(), "what did ada example approve at acme furniture", { today: "2026-12-13" });
    expect(cards.map((card) => card.id)).toEqual(["people/ada-example", "companies/acme-furniture"]);
    const ada = cards[0]!;
    expect(ada.title).toBe("Ada Example");
    expect(ada.facts.map((fact) => fact.text)).toEqual(["Approves purchases up to 5,000", "Wants the portal live before the holidays"]);
    expect(ada.facts[0]).toMatchObject({ date: "2026-12-02", source: "email" });
    expect(cards[1]!.facts.map((fact) => fact.text)).toEqual(["Renewal on 2027-01-19"]);
  });

  it("a word of a longer title does not name the record, and another name does", () => {
    expect(cardsFor(filled(), "renewal at acme furniture", {})).toHaveLength(1);
    expect(cardsFor(filled(), "what does acme do", {})).toEqual([]);
    expect(cardsFor(filled(), "ada example and acme furniture", {})).toHaveLength(2);
    expect(cardsFor(filled(), "what did ADA approve", {})).toHaveLength(1);
    expect(cardsFor(filled(), "ada", {})[0]?.title).toBe("Ada Example");
  });

  it("a name shorter than a recall query still names the record", () => {
    expect(recallQuery("ada")).toBeNull();
    expect(cardsFor(filled(), "ada", {})[0]?.title).toBe("Ada Example");
  });

  it("a room shows only the facts its audience holds", () => {
    const store = records();
    const doc = emptyRecord("company", "Acme Furniture");
    addFact(doc, { date: "2026-12-01", source: "you", text: "My home office is the second floor", readers: "person", from: { source: "you" } });
    addFact(doc, { date: "2026-12-02", source: "email", text: "Renewal on 2027-01-19", readers: "room:r-1", from: { source: "mail" } });
    addFact(doc, { date: "2026-12-03", source: "call", text: "Prefers the phone", readers: "room:r-2", from: { source: "chat" } });
    addFact(doc, { date: "2026-12-04", source: "email", text: "Invoices twice a year", from: { source: "mail" } });
    store.save("companies/acme-furniture", serializeRecord(doc), { actor: "person", via: "ui" });
    // A fact with no mark is its person's own: nothing proves it was said in
    // a room, so no room shows it. It was expected in both rooms before; a
    // fact said in a direct conversation reached every room that way.
    const inThisRoom = cardsFor(store, "acme furniture", { audience: { kind: "room", id: "r-1" } });
    expect(inThisRoom[0]!.facts.map((fact) => fact.text)).toEqual(["Renewal on 2027-01-19"]);
    const inAnotherRoom = cardsFor(store, "acme furniture", { audience: { kind: "room", id: "r-2" } });
    expect(inAnotherRoom[0]!.facts.map((fact) => fact.text)).toEqual(["Prefers the phone"]);
    expect(cardsFor(store, "acme furniture", { audience: { kind: "person" } })[0]!.facts).toHaveLength(4);
  });

  it("places people, companies, projects and open promises, and nothing else", () => {
    const store = records();
    const save = (id: string, kind: "person" | "company" | "project" | "promise" | "decision" | "document" | "group" | "me", title: string, state?: "open" | "done" | "dropped") => {
      const doc = emptyRecord(kind, title);
      if (state) doc.header.state = state;
      addFact(doc, { date: "2026-12-01", source: "email", text: `${title} holds`, from: { source: "mail" } });
      store.save(id, serializeRecord(doc), { actor: "person", via: "ui" });
    };
    save("people/ada-example", "person", "Ada Example");
    save("companies/acme-furniture", "company", "Acme Furniture");
    save("projects/order-portal", "project", "Order Portal");
    save("promises/ship-it", "promise", "Ship It", "open");
    save("promises/old-one", "promise", "Old One", "done");
    save("promises/dropped-one", "promise", "Dropped One", "dropped");
    save("decisions/new-supplier", "decision", "New Supplier");
    save("documents/brief", "document", "Brief Note");
    save("groups/atelier", "group", "Atelier Group");
    save("people/me", "me", "About Me");
    const cards = cardsFor(store, "ada example acme furniture order portal ship it old one dropped one new supplier brief note atelier group about me", {});
    expect(cards.map((card) => card.id).sort()).toEqual(["companies/acme-furniture", "people/ada-example"]);
    const openOnly = cardsFor(store, "ship it", {});
    expect(openOnly.map((card) => card.id)).toEqual(["promises/ship-it"]);
    expect(cardsFor(store, "old one", {})).toEqual([]);
    expect(cardsFor(store, "dropped one", {})).toEqual([]);
    expect(cardsFor(store, "about me", {})).toEqual([]);
    expect(cardsFor(store, "new supplier", {})).toEqual([]);
    expect(cardsFor(store, "brief note", {})).toEqual([]);
    expect(cardsFor(store, "atelier group", {})).toEqual([]);
  });

  it("never places more than two records, and never more than five facts each", () => {
    const store = records();
    for (const title of ["Alpha One", "Alpha Two", "Alpha Three"]) {
      const doc = emptyRecord("company", title);
      for (let n = 0; n < 8; n += 1) addFact(doc, { date: `2026-11-${String(n + 10).padStart(2, "0")}`, source: "email", text: `${title} fact ${n}`, from: { source: "mail" } });
      store.save(`companies/${title.toLowerCase().replace(/\s+/g, "-")}`, serializeRecord(doc), { actor: "person", via: "ui" });
    }
    const cards = cardsFor(store, "alpha one and alpha two and alpha three", { today: "2026-12-13" });
    expect(cards).toHaveLength(2);
    expect(cards[0]!.facts.length).toBeLessThanOrEqual(5);
    expect(cards[0]!.facts[0]!.date).toBe("2026-11-17");
  });
});

describe("the recalled block", () => {
  it("uses the same opening line and stays inside the budget it was given", () => {
    const cards = cardsFor(filled(), "ada example and acme furniture", {});
    const maxChars = 1_500;
    const fitted = fitRecordLines(cards, maxChars);
    const passages = Array.from({ length: 6 }, (_, n) => ({ source: "memory" as const, label: "topic.md", snippet: `note ${n} ${"word ".repeat(30)}` }));
    const recalled = renderRecall(passages, maxChars - fitted.spent);
    const text = stitchRecall(recalled?.text ?? "", fitted.lines);
    expect(text.length).toBeLessThanOrEqual(maxChars);
    expect(text.startsWith(RECALL_OPEN)).toBe(true);
    expect(text.endsWith(RECALL_CLOSE)).toBe(true);
    expect(text).toContain("Ada Example");
    expect(text).toContain("memory_record");
    expect(text).not.toContain("she approves");
    expect(text).not.toContain("m-9");
    for (const entry of fitted.leanedOn) for (const fact of entry.facts) expect(text).toContain(fact.text);
  });

  it("a fact that does not fit is not something the reply leaned on", () => {
    const store = records();
    const doc = emptyRecord("company", "Acme Furniture");
    addFact(doc, { date: "2026-12-01", source: "email", text: "Short renewal", from: { source: "mail" } });
    addFact(doc, { date: "2026-12-02", source: "email", text: `Long ${"detail ".repeat(400)}`, from: { source: "mail" } });
    store.save("companies/acme-furniture", serializeRecord(doc), { actor: "person", via: "ui" });
    const cards = cardsFor(store, "acme furniture", {});
    const fitted = fitRecordLines(cards, 800);
    const text = stitchRecall("", fitted.lines);
    expect(text.length).toBeLessThanOrEqual(800);
    expect(text).toContain("Short renewal");
    expect(text).not.toContain("Long detail");
    expect(fitted.leanedOn.flatMap((entry) => entry.facts).map((fact) => fact.text)).toEqual(["Short renewal"]);
  });

  it("a room's block holds only what the room may see", () => {
    const store = records();
    const doc = emptyRecord("company", "Acme Furniture");
    addFact(doc, { date: "2026-12-01", source: "you", text: "Quiet fact for the person only", readers: "person", from: { source: "you" } });
    // The fact the room sees is marked for that room: a fact with no mark is
    // its person's own and is held back like the quiet one (it was shown before).
    addFact(doc, { date: "2026-12-02", source: "email", text: "Fact said in this room", readers: "room:r-1", from: { source: "mail" } });
    addFact(doc, { date: "2026-12-03", source: "email", text: "Fact with no mark", from: { source: "mail" } });
    store.save("companies/acme-furniture", serializeRecord(doc), { actor: "person", via: "ui" });
    const cards = cardsFor(store, "acme furniture", { audience: { kind: "room", id: "r-1" } });
    const block = recallWithRecords({ recalled: "", cards, maxChars: RECALL_MAX_CHARS });
    expect(block.text).toContain("Fact said in this room");
    expect(block.text).not.toContain("Quiet fact");
    expect(block.text).not.toContain("Fact with no mark");
    expect(block.leanedOn).toEqual([{
      id: "companies/acme-furniture",
      title: "Acme Furniture",
      facts: [{ mark: block.leanedOn[0]!.facts[0]!.mark, date: "2026-12-02", text: "Fact said in this room" }],
    }]);
  });

  it("a confidential thread gets nothing from the records", () => {
    const cards = cardsFor(filled(), "ada example", {});
    const recalled = `${RECALL_OPEN}\n\n[1] topic.md (2026-12-01): a note\n${RECALL_CLOSE}`;
    const block = recallWithRecords({ recalled, cards, maxChars: RECALL_MAX_CHARS, confidential: true });
    expect(block.text).toBe(recalled);
    expect(block.leanedOn).toEqual([]);
    expect(block.text).not.toContain("Approves purchases");
    expect(block.spent).toBe(0);
  });

  it("with no record named, the recalled text is unchanged", () => {
    const recalled = `${RECALL_OPEN}\n\n[1] topic.md (2026-12-01): a note\n${RECALL_CLOSE}`;
    const block = recallWithRecords({ recalled, cards: [], maxChars: RECALL_MAX_CHARS });
    expect(block.text).toBe(recalled);
    expect(block.spent).toBe(0);
  });
});

describe("what a reply leaned on", () => {
  it("keeps the facts that were placed and the facts a tool read", () => {
    const cards = cardsFor(filled(), "ada example", {});
    const placed = fitRecordLines(cards, RECALL_MAX_CHARS).leanedOn;
    const read = [{ id: "companies/acme-furniture", title: "Acme Furniture", facts: [{ mark: "abcd", date: "2026-11-28", text: "Renewal on 2027-01-19" }] }];
    const lean = mergeLean(placed, read);
    expect(lean?.map((entry) => entry.id)).toEqual(["people/ada-example", "companies/acme-furniture"]);
    expect(lean?.[0]!.facts.length).toBe(placed[0]!.facts.length);
    expect(JSON.stringify(lean)).not.toContain("m-9");
    expect(JSON.stringify(lean)).not.toContain("she approves");
  });

  it("an empty lean is null, and a second take is empty", () => {
    expect(mergeLean([])).toBeNull();
    noteTurnLean("thread-a", [{ id: "people/ada-example", title: "Ada Example", facts: [{ mark: "m1", date: "2026-12-02", text: "Approves purchases up to 5,000" }] }]);
    expect(takeTurnLean("thread-b")).toBeNull();
    expect(takeTurnLean("thread-a")).toHaveLength(1);
    expect(takeTurnLean("thread-a")).toBeNull();
  });

  it("chips match the records and the first fact that was placed", () => {
    const fitted = fitRecordLines(cardsFor(filled(), "ada example and acme furniture", {}), RECALL_MAX_CHARS);
    const chips = memoryLeanChips(fitted.leanedOn);
    expect(chips.map((chip) => chip.id)).toEqual(fitted.leanedOn.map((entry) => entry.id));
    for (const chip of chips) {
      const entry = fitted.leanedOn.find((item) => item.id === chip.id)!;
      expect(chip.title).toBe(entry.title);
      expect(chip.mark).toBe(entry.facts[0]!.mark);
      expect(fitted.lines.join("\n")).toContain(entry.title);
      expect(fitted.lines.join("\n")).toContain(entry.facts[0]!.text);
    }
  });
});

describe("the viewer's own record is never a chip", () => {
  /** Ada's store: her own record, a person record it links to (Ada herself,
   * written as a contact), and Cleo, linked from nowhere. */
  function own(): PersonRecords {
    const store = filled();
    const me = emptyRecord("me", "Ada Example");
    me.header.links = ["people/ada-example"];
    addFact(me, { date: "2026-12-03", source: "you", text: "Works from the north office", from: { source: "you" } });
    store.save("people/me", serializeRecord(me), { actor: "person", via: "ui" });
    const cleo = emptyRecord("person", "Cleo Supplier");
    addFact(cleo, { date: "2026-12-04", source: "email", text: "Ships on Fridays", from: { source: "mail" } });
    store.save("people/cleo-supplier", serializeRecord(cleo), { actor: "person", via: "ui" });
    return store;
  }
  const read = (store: PersonRecords, id: string, threadId: string, extra: { roomId?: string; ownersTurn?: boolean } = {}) => handleMemoryRecord({
    action: "read", records: store, confidential: false, memoryEnabled: true, threadId, botId: "bot-ada", body: { id }, ...extra,
  });

  it("a record the bot read answers it, and is not a chip when it is the person's own", () => {
    const store = own();
    const me = read(store, "people/me", "t-own-me");
    expect(me.status).toBe(200);
    expect(JSON.stringify(me.body)).toContain("Works from the north office");
    const linked = read(store, "people/ada-example", "t-own-me");
    expect(JSON.stringify(linked.body)).toContain("Approves purchases up to 5,000");
    read(store, "people/cleo-supplier", "t-own-me");
    expect(takeTurnLean("t-own-me")?.map((entry) => entry.id)).toEqual(["people/cleo-supplier"]);
  });

  it("a colleague the own record links to is still a chip", () => {
    const store = own();
    const bob = emptyRecord("person", "Bob Colleague");
    addFact(bob, { date: "2026-12-05", source: "you", text: "Runs the Monday review", from: { source: "you" } });
    store.save("people/bob-colleague", serializeRecord(bob), { actor: "person", via: "ui" });
    const me = store.read("people/me")!;
    me.doc.header.links = ["people/ada-example", "people/bob-colleague"];
    store.save("people/me", serializeRecord(me.doc), { actor: "person", via: "ui" });
    read(store, "people/ada-example", "t-own-colleague");
    read(store, "people/bob-colleague", "t-own-colleague");
    expect(takeTurnLean("t-own-colleague")?.map((entry) => entry.id)).toEqual(["people/bob-colleague"]);
  });

  it("the same title on a record the own record does not link to is still a chip", () => {
    const store = own();
    const me = store.read("people/me")!;
    me.doc.header.links = [];
    store.save("people/me", serializeRecord(me.doc), { actor: "person", via: "ui" });
    read(store, "people/ada-example", "t-own-unlinked");
    expect(takeTurnLean("t-own-unlinked")?.map((entry) => entry.id)).toEqual(["people/ada-example"]);
  });

  it("in a room, another member's turn still shows the records about the bot's person", () => {
    const store = own();
    // a room reads only the facts said there
    addRecordFact(store, "people/ada-example", { text: "Leads the Monday review", date: "2026-12-13", readers: "room:r-1", meta: { actor: "bot", via: "tool" } });
    read(store, "people/ada-example", "t-room-bob", { roomId: "r-1", ownersTurn: false });
    read(store, "people/ada-example", "t-room-ada", { roomId: "r-1", ownersTurn: true });
    expect(takeTurnLean("t-room-bob")?.map((entry) => entry.id)).toEqual(["people/ada-example"]);
    expect(takeTurnLean("t-room-ada")).toBeNull();
  });
});

describe("another person's bot", () => {
  it("gets nothing of this person's records", () => {
    const mine = filled();
    const theirs = records();
    expect(cardsFor(mine, "ada example", {}).length).toBeGreaterThan(0);
    expect(cardsFor(theirs, "ada example", {})).toEqual([]);
    expect(readRecordFor(theirs, "people/ada-example")).toBeNull();
    const refused = handleMemoryRecord({
      action: "read", records: theirs, confidential: false, memoryEnabled: true,
      threadId: "t-b", botId: "bot-b", body: { id: "people/ada-example" },
    });
    expect(refused).toMatchObject({ status: 404 });
    expect(JSON.stringify(refused.body)).not.toContain("Approves purchases");
  });
});

describe("a shared view", () => {
  it("gives a colleague the facts and one source word, never the excerpt or the item", () => {
    const store = filled();
    const record = store.read("people/ada-example")!;
    record.doc.header.shared = ["viewer-b"];
    expect(sharedView(record, "viewer-b", "viewer-b")).toBeNull();
    expect(sharedView(record, "someone-else", "owner-a")).toBeNull();
    const view = sharedView(record, "viewer-b", "owner-a");
    expect(view).toMatchObject({ id: "shared:owner-a/people/ada-example", shared: true, title: "Ada Example" });
    expect(view!.facts.map((fact) => fact.source).every((source) => !source.includes(" "))).toBe(true);
    const packed = JSON.stringify(view);
    expect(packed).not.toContain("she approves");
    expect(packed).not.toContain("m-9");
    expect(packed).toContain("Approves purchases up to 5,000");
  });

  it("keeps a fact until its last day, and drops it after", () => {
    const store = records();
    const doc = emptyRecord("company", "Acme Furniture");
    doc.header.shared = ["viewer-b"];
    addFact(doc, { date: "2026-12-01", source: "email", text: "Closed for the holidays", until: "2026-12-31", from: { source: "mail" } });
    addFact(doc, { date: "2026-11-01", source: "email", text: "Moving offices this month", until: "2026-11-30", from: { source: "mail" } });
    store.save("companies/acme-furniture", serializeRecord(doc), { actor: "person", via: "ui" });
    const record = store.read("companies/acme-furniture")!;
    expect(sharedView(record, "viewer-b", "owner-a", "2026-12-13")!.facts.map((fact) => fact.text)).toEqual(["Closed for the holidays"]);
    expect(sharedView(record, "viewer-b", "owner-a", "2026-12-31")!.facts.map((fact) => fact.text)).toEqual(["Closed for the holidays"]);
    expect(sharedView(record, "viewer-b", "owner-a", "2027-01-01")).toBeNull();
  });

  it("hides a decision's original sentence", () => {
    const store = records();
    const doc = emptyRecord("decision", "Renew the contract");
    doc.header.description = "Renew the contract";
    doc.header.shared = ["viewer-b"];
    addFact(doc, { date: "2026-12-01", source: "email", text: "The board said the exact sentence", from: { source: "mail", quote: "the exact sentence" } });
    store.save("decisions/renew", serializeRecord(doc), { actor: "person", via: "ui" });
    const view = sharedView(store.read("decisions/renew")!, "viewer-b", "owner-a");
    expect(view!.facts.map((fact) => fact.text)).toEqual(["Renew the contract"]);
    expect(JSON.stringify(view)).not.toContain("exact sentence");
  });
});

describe("memory_record", () => {
  const META = { actor: "bot" as const, via: "tool", botId: "bot-1", threadId: "t-1" };

  function company(): PersonRecords {
    const store = records();
    store.save("companies/acme-furniture", serializeRecord(emptyRecord("company", "Acme Furniture")), { actor: "person", via: "ui" });
    return store;
  }

  it("adds one dated line as one journal row that undoes in one step", () => {
    const store = company();
    const added = addRecordFact(store, "companies/acme-furniture", {
      text: "Orders by phone after January", date: "2026-12-13", source: "conversation", readers: "room:r-1",
      item: "t-1", meta: META,
    });
    expect(added).toMatchObject({ ok: true, id: "companies/acme-furniture", added: true, changed: true });
    const file = readFileSync(join(store.root, "companies", "acme-furniture.md"), "utf8");
    expect(file).toContain("- 2026-12-13 · from conversation · readers room:r-1 · Orders by phone after January · ^");
    const rows = store.journal.list(10).filter((row) => row.via === "tool");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: "bot", via: "tool", botId: "bot-1", threadId: "t-1" });
    expect(cardsFor(new PersonRecords({ root: store.root }), "acme furniture", { audience: { kind: "room", id: "r-2" } })[0]?.facts ?? []).toEqual([]);
    expect(cardsFor(new PersonRecords({ root: store.root }), "acme furniture", { audience: { kind: "room", id: "r-1" } })[0]?.facts.map((fact) => fact.text)).toEqual(["Orders by phone after January"]);
    const undone = new PersonRecords({ root: store.root }).undo(undefined, { actor: "person" });
    expect(undone.ok).toBe(true);
    expect(readFileSync(join(store.root, "companies", "acme-furniture.md"), "utf8")).not.toContain("Orders by phone");
  });

  it("keeps a fact the person wrote as source you", () => {
    const store = company();
    addRecordFact(store, "companies/acme-furniture", { text: "Orders twice a year", date: "2026-12-13", source: "you", meta: META });
    const back = store.read("companies/acme-furniture")!;
    expect(back.doc.facts.some((item) => item.kind === "fact" && item.text === "Orders twice a year" && item.source === "you")).toBe(true);
  });

  it("refuses a record that is not in this store, and a blank fact", () => {
    const store = company();
    expect(addRecordFact(store, "companies/no-such", { text: "x", date: "2026-12-13", meta: META })).toEqual({ ok: false, status: 404, error: "no such record: companies/no-such" });
    expect(addRecordFact(store, "companies/acme-furniture", { text: "   ", date: "2026-12-13", meta: META })).toMatchObject({ ok: false, status: 400 });
  });

  it("a read gives the facts and not the excerpt, and a confidential thread gives nothing", () => {
    const store = filled();
    const read = readRecordFor(store, "people/ada-example");
    expect(read!.facts.map((fact) => fact.text)).toContain("Approves purchases up to 5,000");
    expect(JSON.stringify(read)).not.toContain("she approves");
    expect(JSON.stringify(read)).not.toContain("m-9");
    const blocked = handleMemoryRecord({
      action: "read", records: store, confidential: true, memoryEnabled: true,
      threadId: "t-secret", botId: "bot-1", body: { id: "people/ada-example" },
    });
    expect(blocked.status).toBe(409);
    expect(JSON.stringify(blocked.body)).not.toContain("Approves purchases");
    const write = handleMemoryRecord({
      action: "add", records: store, confidential: true, memoryEnabled: true,
      threadId: "t-secret", botId: "bot-1", body: { id: "companies/acme-furniture", text: "A secret fact" },
    });
    expect(write.status).toBe(409);
    expect(readFileSync(join(store.root, "companies", "acme-furniture.md"), "utf8")).not.toContain("A secret fact");
  });

  it("a room read hides a fact the room may not see", () => {
    const store = filled();
    const read = handleMemoryRecord({
      action: "read", records: store, confidential: false, memoryEnabled: true, roomId: "r-2",
      threadId: "t-room", botId: "bot-1", body: { id: "people/ada-example" },
    });
    expect(read.status).toBe(200);
    const texts = (read.body.facts as Array<{ text: string }>).map((fact) => fact.text);
    expect(texts).not.toContain("Wants the portal live before the holidays");
    // The fact with no mark is its person's own: the room does not read it
    // (it did before, which is how a private fact reached a room).
    expect(texts).not.toContain("Approves purchases up to 5,000");
    const inItsRoom = handleMemoryRecord({
      action: "read", records: store, confidential: false, memoryEnabled: true, roomId: "r-1",
      threadId: "t-room", botId: "bot-1", body: { id: "people/ada-example" },
    });
    expect((inItsRoom.body.facts as Array<{ text: string }>).map((fact) => fact.text)).toEqual(["Wants the portal live before the holidays"]);
  });

  const ACME = "companies/acme-furniture";
  const turn = (store: PersonRecords, action: "read" | "add", body: Record<string, unknown>, roomId?: string) => handleMemoryRecord({
    action, records: store, confidential: false, memoryEnabled: true, threadId: roomId ? "t-room" : "t-own", botId: "bot-1",
    body: { id: ACME, ...body }, ...(roomId !== undefined ? { roomId } : {}),
  });
  const read = (store: PersonRecords, roomId?: string) => ((turn(store, "read", {}, roomId).body.facts ?? []) as Array<{ text: string }>).map((fact) => fact.text);
  const placed = (store: PersonRecords, roomId?: string) => cardsFor(new PersonRecords({ root: store.root }), "acme furniture", roomId ? { audience: { kind: "room", id: roomId } } : {})
    .flatMap((card) => card.facts.map((fact) => fact.text));

  it("a fact said in a direct conversation never reaches a room, and stays with its person", () => {
    const store = company();
    expect(turn(store, "add", { text: "Pays late since the spring", date: "2026-12-13" })).toMatchObject({ status: 200, body: { added: true } });
    expect(readFileSync(join(store.root, "companies", "acme-furniture.md"), "utf8")).toContain("- 2026-12-13 · from conversation · readers person · Pays late since the spring · ^");
    // not in a room's recalled block, not through the room's read
    expect(placed(store, "r-1")).toEqual([]);
    const block = recallWithRecords({ recalled: "", cards: cardsFor(store, "acme furniture", { audience: { kind: "room", id: "r-1" } }), maxChars: RECALL_MAX_CHARS });
    expect(block).toMatchObject({ text: "", leanedOn: [] });
    expect(read(store, "r-1")).toEqual([]);
    // still there for the person, in their own conversation
    expect(placed(store)).toEqual(["Pays late since the spring"]);
    expect(read(store)).toEqual(["Pays late since the spring"]);
  });

  it("a fact said in a room shows in that room and with its person, never in another room", () => {
    const store = company();
    expect(turn(store, "add", { text: "Signs the renewal in January", date: "2026-12-13" }, "r-1").status).toBe(200);
    expect(readFileSync(join(store.root, "companies", "acme-furniture.md"), "utf8")).toContain("· readers room:r-1 · Signs the renewal in January");
    expect(placed(store, "r-1")).toEqual(["Signs the renewal in January"]);
    expect(read(store, "r-1")).toEqual(["Signs the renewal in January"]);
    expect(placed(store, "r-2")).toEqual([]);
    expect(read(store, "r-2")).toEqual([]);
    expect(placed(store)).toEqual(["Signs the renewal in January"]);
  });

  it("a fact already on disk with no mark, or with a mark that names no place, is its person's own", () => {
    const store = records();
    const doc = emptyRecord("company", "Acme Furniture");
    addFact(doc, { date: "2026-12-01", source: "conversation", text: "Written before facts were marked", from: { source: "chat" } });
    addFact(doc, { date: "2026-12-02", source: "conversation", text: "Marked for nobody known", readers: "everyone", from: { source: "chat" } });
    store.save(ACME, serializeRecord(doc), { actor: "person", via: "ui" });
    expect(placed(store, "r-1")).toEqual([]);
    expect(read(store, "r-1")).toEqual([]);
    // the person keeps both; the unknown mark is read as words of the fact, not as a place
    expect(placed(store).sort()).toEqual(["Written before facts were marked", "readers everyone · Marked for nobody known"]);
    expect(read(store).sort()).toEqual(["Written before facts were marked", "readers everyone · Marked for nobody known"]);
  });

  it("a room whose id cannot be written as a mark reads nothing, and what is said there is its person's own", () => {
    const store = company();
    turn(store, "add", { text: "Signs the renewal in January", date: "2026-12-13" }, "r-1");
    for (const unsafe of ["", "r 1", "r-1/../r-2"]) {
      expect(read(store, unsafe)).toEqual([]);
      expect(turn(store, "add", { text: `Said in an unnamed room ${unsafe.length}`, date: "2026-12-13" }, unsafe).status).toBe(200);
    }
    const file = readFileSync(join(store.root, "companies", "acme-furniture.md"), "utf8");
    expect(file.match(/readers person · Said in an unnamed room/g)).toHaveLength(3);
    expect(placed(store, "r-1")).toEqual(["Signs the renewal in January"]);
  });
});
