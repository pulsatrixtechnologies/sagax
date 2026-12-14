// The record filing step's pure half (lot 4): which record a captured fact
// goes to, decided by title and other names first, by context second, and
// never by a guess: a name that matches nothing and is said nowhere in the
// item files nothing. Two records that may be the same one are never merged:
// the new record is made and marked.
import { describe, expect, it } from "vitest";

import type { Candidate } from "./memory-capture.ts";
import { capturePrompt } from "./memory-capture.ts";
import {
  MAYBE_LINE,
  contextNames,
  decisionsReplaced,
  matchRecords,
  parseRecordFilings,
  recordFilingPrompt,
  resolveFiling,
  type KnownRecord,
} from "./record-capture-filing.ts";

const TODAY = "2026-12-13";
const said = (text: string): Candidate => ({ text, kind: "fact", aboutUser: false, evidence: text });
const person = (id: string, title: string, aliases: string[] = []): KnownRecord => ({ id, kind: "person", title, aliases });

describe("the right record", () => {
  it("matches a name to a record by its title, then by another name", () => {
    const records = [person("people/jane-doe", "Jane Doe"), person("people/ada-example", "Ada Example", ["Addy"])];
    expect(matchRecords(["Jane Doe"], records)[0]!.id).toBe("people/jane-doe");
    expect(matchRecords(["addY"], records)[0]!.id).toBe("people/ada-example");
    // case and accents aside
    expect(matchRecords(["jane  doe"], records)[0]!.id).toBe("people/jane-doe");
    // a name that matches nothing stays unmatched
    expect(matchRecords(["Nobody Here"], records)).toEqual([]);
  });

  it("never merges two people of the same name: both stand, the new one may be the same as the other", () => {
    const records = [person("people/jane-doe", "Jane Doe")];
    const known = [person("people/jane-doe", "Jane Doe"), person("companies/jane-doe", "Jane Doe Furniture", ["JDF"])];
    expect(known).toHaveLength(2);
    // a fact about the person said by their title goes to the person's record
    const placed = resolveFiling({ candidate: said("Jane Doe approves purchases"), filing: { record: "person", name: "Jane Doe" } }, { known: records, context: new Map(), at: 0 });
    expect(placed?.id).toBe("people/jane-doe");
    // a new record may be marked as the same one
    const newOne = resolveFiling({ candidate: said("Janie Doe"), filing: { record: "person", name: "Janie Doe", maybe: "Jane Doe" } }, { known: records, context: new Map(), at: 0 });
    expect(newOne?.id).toBeNull();
    expect(newOne?.maybe).toBe("people/jane-doe");
    expect(MAYBE_LINE("people/jane-doe")).toBe("may be the same as: people/jane-doe");
  });

  it("reads context: a name said beside a record the conversation already knows", () => {
    const records = [person("people/jane-doe", "Jane Doe"), { id: "companies/example-furniture", kind: "company" as const, title: "Example Furniture", aliases: [] }];
    const context = contextNames([["Jane Doe at Example Furniture said yes"]], records);
    // the name beside a known record is kept as context for a new record
    const placed = resolveFiling({ candidate: said("Example Furniture renewed"), filing: { record: "company", name: "Example" } }, { known: records, context, at: 0 });
    expect(placed).not.toBeNull();
  });

  it("files nothing when the name is said nowhere and matches nothing", () => {
    const placed = resolveFiling({ candidate: said("The quote goes out"), filing: { record: "company", name: "Northwind" } }, { known: [], context: new Map(), at: 0 });
    expect(placed).toBeNull();
  });

  it("finds the decision a new decision replaces, by its name", () => {
    const known: KnownRecord[] = [{ id: "decisions/keep-the-old-catalogue", kind: "decision", title: "Keep the old catalogue", aliases: [] }];
    expect(decisionsReplaced(known, { record: "decision", name: "Close the old catalogue", replaces: "Keep the old catalogue" })).toEqual([{ id: "decisions/keep-the-old-catalogue", title: "Keep the old catalogue" }]);
    expect(decisionsReplaced(known, { record: "decision", name: "Something else" })).toEqual([]);
  });
});

describe("the filing call", () => {
  it("parses the model's list, drops an item that is not a record, and keeps at most MAX_FILED", () => {
    const answer = JSON.stringify([
      { record: "person", name: "Jane Doe", aliases: ["Addy"] },
      { record: "not-a-kind", name: "x" },
      { record: "promise", name: "Send the quote", owed: "the Person", to: "Jane Doe", due: "2026-12-20" },
      ...Array.from({ length: 20 }, (_, i) => ({ record: "company", name: `Company ${i}` })),
    ]);
    const filings = parseRecordFilings(answer);
    expect(filings).toHaveLength(16);
    expect(filings[0]).toEqual({ record: "person", name: "Jane Doe", aliases: ["Addy"] });
    expect(filings[1]).toEqual({ record: "promise", name: "Send the quote", owed: "the Person", to: "Jane Doe", due: "2026-12-20" });
    expect(parseRecordFilings("no json here")).toEqual([]);
    expect(parseRecordFilings(JSON.stringify({ facts: [{ record: "me", name: "Me" }] }))).toEqual([{ record: "me", name: "Me" }]);
  });

  it("the facts are listed with their numbers, and a filing pairs with its fact by that key, never by position", () => {
    const prompt = recordFilingPrompt({
      botName: "Scout",
      conversations: [[{ person: "Jane Doe at Example Furniture approved 5,000 $.", bot: "Noted." }]],
      today: TODAY,
      known: [],
      recordsText: "(none yet)",
      facts: [{ id: 1, text: "Jane Doe approves purchases up to 5,000 dollars" }, { id: 2, text: "Example Furniture renewed its contract" }],
    });
    expect(prompt).toContain("1. Jane Doe approves purchases up to 5,000 dollars");
    expect(prompt).toContain("2. Example Furniture renewed its contract");
    expect(prompt).toContain('Give every item "id": the number of the fact it is about. A number that matches no fact files nothing.');
    // no facts: no listing, and no key asked
    const bare = recordFilingPrompt({ botName: "Scout", conversations: [[{ person: "x", bot: "y" }]], today: TODAY, known: [], recordsText: "(none yet)" });
    expect(bare).not.toContain("The facts just filed");
    // the capture prompt asks for the key only when the records file the facts too
    const capture = capturePrompt({ botName: "Scout", turns: [{ person: "x", bot: "y" }], notebook: "", today: TODAY, filesFacts: true });
    expect(capture).toContain('"id": its number in your answer, counting from 1');
    expect(capturePrompt({ botName: "Scout", turns: [{ person: "x", bot: "y" }], notebook: "", today: TODAY }).split("filesFacts").length).toBe(1);
    expect(capturePrompt({ botName: "Scout", turns: [{ person: "x", bot: "y" }], notebook: "", today: TODAY })).not.toContain("counts from 1");
  });

  it("the prompt shows the conversation, the known records, and asks for one record per fact", () => {
    const prompt = recordFilingPrompt({
      botName: "Scout",
      conversations: [[{ person: "Jane Doe at Example Furniture approved 5,000 $.", bot: "Noted." }]],
      today: TODAY,
      known: [{ kind: "company", title: "Example Furniture", aliases: ["Example"] }],
      recordsText: "(none yet)",
    });
    expect(prompt).toContain("Person: Jane Doe at Example Furniture approved 5,000 $.");
    expect(prompt).toContain("- company: Example Furniture (also called Example)");
    expect(prompt).toContain("maybe: another record that may be the same one");
    expect(prompt).toContain("replacesFrom");
    expect(prompt).toContain('"record": "me|person|company|project|decision|promise"');
    // one conversation asks no "from"
    expect(prompt).not.toContain('"from"');
  });
});
