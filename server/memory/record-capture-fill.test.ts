// Lot 4 of the single Memory: what a capture reads from a conversation is
// written to the person's records. The bot's notes and the records are fed
// by the same capture; a fact the notes already hold is the bot's working
// fact and stays there. Each new fact carries the conversation as its
// source. A phone call's commitments become open promises. The evidence
// rule holds for every filed fact.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import type { CallResultBody } from "../bots/telephony-event.ts";
import { callCommitments, CALL_SOURCE } from "../person-memory/call-promises.ts";
import { PersonRecords } from "../person-memory/record-store.ts";
import { OWN_RECORD_ID, serializeRecord, emptyRecord, addFact, parseRecord } from "../person-memory/record-format.ts";
import { RECORD_MARKER } from "./record-capture-filing.ts";
import { ORGANIZE_MARKER } from "./memory-organize.ts";
import { createMemoryUpkeep, type UpkeepBot } from "./memory-upkeep.ts";
import { closeMessageDb } from "../messages/message-db.ts";
import { workspaceDir, WORKSPACES_DIR } from "../workspace/workspace.ts";

const TODAY = "2026-12-13";
const ACK = "Got it, I'll keep that in mind.";
const BOT: UpkeepBot = { id: "bot-fill", name: "Scout" };

/** The filing answer for one fact of the prompt, as a model would write it:
 * it names the fact by the number the prompt lists it under. */
const filingOf = (prompt: string, filing: { record: string; name: string }) => {
  const id = /The facts just filed[\s\S]*?\n(\d+)\. /.exec(prompt)?.[1];
  return id ? JSON.stringify([{ id: Number(id), ...filing }]) : "[]";
};
/** The facts the filing question lists: a model reads what is listed, never
 * the words of the conversation above it. */
const filingFacts = (prompt: string) => prompt.split("The facts just filed")[1] ?? "";

describe("a conversation fills the records", () => {
  let root: string;
  let records: PersonRecords;
  let filings: { botId: string; prompt: string }[];
  let captures: { botId: string; prompt: string }[];
  let filingAnswer: (prompt: string) => string;
  let answer: (prompt: string) => string;
  let open: (botId: string, threadId: string) => PersonRecords | null;
  let confidential: Set<string>;
  let engineOff = false;

  const loop = () => createMemoryUpkeep({
    bots: () => [BOT],
    bot: (id) => (id === BOT.id ? BOT : undefined),
    engine: () => (engineOff ? undefined : {
      generateText: async (prompt) => {
        if (prompt.includes(ORGANIZE_MARKER)) return '{"moves": []}';
        if (prompt.includes(RECORD_MARKER)) {
          filings.push({ botId: BOT.id, prompt });
          return filingAnswer(prompt);
        }
        captures.push({ botId: BOT.id, prompt });
        // the bot's own answer names what the person said; the capture step
        // reads the person's words back out of the prompt and quotes them
        return answer(prompt);
      },
    }),
    busy: () => false,
    addToAboutMe: () => 0,
    sourceLabel: (_botId, threadId) => `chat "${threadId}"`,
    capturable: (threadId) => !confidential.has(threadId),
    restoreTurn: () => null,
    records: (botId, threadId) => open(botId, threadId),
    callPromises: (batches) => {
      const found = [];
      for (const batch of batches) {
        const call = pendingCalls.get(batch.threadId);
        if (call) {
          found.push({ threadId: batch.threadId, promises: callCommitments(call, TODAY, "the Person") });
          pendingCalls.delete(batch.threadId);
        }
      }
      return found;
    },
    quietMs: () => 60_000,
    tidyHour: () => 3,
    now: () => new Date(2026, 11, 13, 10, 0),
  });

  const pendingCalls = new Map<string, CallResultBody>();
  const note = (botId: string, path = "MEMORY.md") => {
    try { return readFileSync(join(workspaceDir(botId), path), "utf8"); } catch { return ""; }
  };

  beforeEach(() => {
    closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    rmSync(WORKSPACES_DIR, { recursive: true, force: true });
    root = mkdtempSync(join(tmpdir(), "memory-fill-"));
    records = new PersonRecords({ root });
    filings = [];
    captures = [];
    pendingCalls.clear();
    open = () => records;
    confidential = new Set();
    engineOff = false;
    // the fake answers read what the prompt says, like a model would: the
    // capture numbers its facts, the filing answer names the fact by that
    // number, and a fact about the person themself goes to their own record
    filingAnswer = (prompt) => filingOf(prompt, /keeps bees/.test(filingFacts(prompt)) ? { record: "me", name: "Me" } : { record: "person", name: "Jane Doe" });
    answer = (prompt) => {
      const person = /Person: (.*)/.exec(prompt)?.[1] ?? "";
      return JSON.stringify([{ id: 1, text: person, kind: "fact", evidence: person }]);
    };
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("writes what the chat said to the right record, with the chat as its source", async () => {
    const upkeep = loop();
    upkeep.noteTurn(BOT.id, "chat-1", { person: "Jane Doe approves purchases up to 5,000 dollars, she said it twice.", bot: ACK, at: Date.parse("2026-12-13T09:00:00") });
    upkeep.flushThread("chat-1");
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-1", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars, she said it twice.", bot: ACK }] });
    await upkeep.idle();
    expect(report.records).toBe(1);
    expect(filings).toHaveLength(1);
    // the record exists, under people/
    expect(readdirSync(join(root, "people"))).toEqual(["jane-doe.md"]);
    const text = readFileSync(join(root, "people", "jane-doe.md"), "utf8");
    // the fact, dated today, from the conversation
    expect(text).toContain("- 2026-12-13 · from conversation · Jane Doe approves purchases up to 5,000 dollars");
    // its source is the chat: one source line, the thread as its item
    expect(text).toContain("source sagax-chat");
    expect(text).toContain("item chat-1");
    expect(text).toContain("sure 0.7");
    // and the exact words it rests on
    expect(text).toContain("Jane Doe approves purchases up to 5,000 dollars");
    // the journal carries the row, so one click undoes it
    expect(records.journal.lastStanding()?.via).toBe("capture-records");
  });

  it("the evidence rule: a fact no stated quote holds is not filed, whatever the filing call said", async () => {
    filingAnswer = (prompt) => filingOf(prompt, { record: "person", name: "Jane Doe" });
    answer = (prompt) => {
      const person = /Person: (.*)/.exec(prompt)?.[1] ?? "";
      return JSON.stringify([{ text: `${person} and the fee is 9,999 dollars`, kind: "fact", evidence: person }]);
    };
    const upkeep = loop();
    // the capture answer claims 9,999 dollars; the person never said that number
    const stuck = upkeep.capture({
      botId: BOT.id,
      threadId: "chat-2",
      turns: [{ person: "Jane Doe approves the purchase, she said. The price is 5,000 dollars.", bot: ACK }],
    });
    const report = await stuck;
    await upkeep.idle();
    // the fact failed the quote check: it never reached the filing question,
    // and nothing was filed
    expect(filings).toHaveLength(0);
    expect(report.records).toBeUndefined();
    expect(records.list("person")).toEqual([]);
  });

  it("facts and records are paired by the fact's number, never by position: two facts land in the two records each names", async () => {
    filingAnswer = () => JSON.stringify([
      { id: 2, record: "person", name: "Sam Lee" },
      { id: 1, record: "company", name: "Example Furniture" },
    ]);
    answer = () => JSON.stringify([
      { id: 1, text: "Example Furniture renewed its contract for 2027", kind: "fact", evidence: "Example Furniture renewed its contract for 2027, the manager said" },
      { id: 2, text: "Sam Lee now leads the north region", kind: "fact", evidence: "Sam Lee now leads the north region, the manager said" },
    ]);
    const upkeep = loop();
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-key", turns: [{ person: "Example Furniture renewed its contract for 2027, the manager said. Sam Lee now leads the north region, the manager said.", bot: ACK }] });
    await upkeep.idle();
    expect(report.records).toBe(2);
    // each fact is under the record its filing named, however the two answers
    // were ordered against each other
    const companies = readFileSync(join(root, "companies", "example-furniture.md"), "utf8");
    expect(companies).toContain("Example Furniture renewed its contract for 2027");
    expect(companies).not.toContain("Sam Lee now leads");
    const people = readFileSync(join(root, "people", "sam-lee.md"), "utf8");
    expect(people).toContain("Sam Lee now leads the north region");
    expect(people).not.toContain("renewed its contract");
  });

  it("a filing whose number matches no fact files nothing, never by position", async () => {
    filingAnswer = () => JSON.stringify([{ id: 2, record: "person", name: "Jane Doe" }, { id: 3, record: "company", name: "Example Furniture" }]);
    answer = () => JSON.stringify([
      { id: 1, text: "Jane Doe approves purchases up to 5,000 dollars", kind: "fact", evidence: "Jane Doe approves purchases up to 5,000 dollars" },
      { id: 3, text: "Example Furniture renewed its contract", kind: "fact", evidence: "Example Furniture renewed its contract" },
    ]);
    const upkeep = loop();
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-nomatch", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars. Example Furniture renewed its contract.", bot: ACK }] });
    await upkeep.idle();
    // the filing for number 2 matches no fact: dropped. Position pairing
    // would have filed it against the first fact instead.
    expect(report.records).toBe(1);
    expect(readdirSync(join(root, "companies"))).toEqual(["example-furniture.md"]);
    expect(existsSync(join(root, "people"))).toBe(false);
  });

  it("a record the file already keeps the wording in is not written twice", async () => {
    const doc = emptyRecord("person", "Jane Doe");
    addFact(doc, { date: "2026-12-01", source: "you", text: "Jane Doe approves purchases up to 5,000 dollars", from: { source: "you", read: "2026-12-01", sure: 1 } });
    records.save("people/jane-doe", serializeRecord(doc), { actor: "person", via: "seed", machine: true });
    filingAnswer = (prompt) => filingOf(prompt, { record: "person", name: "Jane Doe" });
    const upkeep = loop();
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-3", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars", bot: ACK }] });
    await upkeep.idle();
    expect(report.records).toBeUndefined();
    // no second source line was added onto the fact the person wrote
    const text = readFileSync(join(root, "people", "jane-doe.md"), "utf8");
    expect(text.match(/source sagax-chat/g) ?? []).toHaveLength(0);
    expect(text.match(/Jane Doe approves purchases up to 5,000 dollars/g)).toHaveLength(1);
    // the record does not read as changed by hand: the Memory wrote it
    expect(records.read("people/jane-doe")!.edited).toBe(false);
  });

  it("two people of the same name are not merged: the second gets a new record marked may be the same as", async () => {
    const seed = (id: string, title: string) => {
      const doc = emptyRecord("person", title);
      doc.header.description = id;
      records.save(id, serializeRecord(doc), { actor: "person", via: "seed", machine: true });
    };
    seed("people/jane-doe", "Jane Doe");
    seed("people/jane-doe-2", "Jane Doe Furniture");
    filingAnswer = (prompt) => {
      const id = /The facts just filed[\s\S]*?\n(\d+)\. /.exec(prompt)?.[1];
      return id ? JSON.stringify([{ id: Number(id), record: "person", name: "Jane Doe", maybe: "Jane Doe Furniture" }]) : "[]";
    };
    const upkeep = loop();
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-4", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars and joined the project last week.", bot: ACK }] });
    await upkeep.idle();
    expect(report.records).toBe(1);
    // both stand; one holds the fact, marked may be the same as the other
    expect(readdirSync(join(root, "people")).sort()).toEqual(["jane-doe-2.md", "jane-doe.md"]);
    const files = readdirSync(join(root, "people")).map((name) => readFileSync(join(root, "people", name), "utf8"));
    const filled = files.find((text) => text.includes("5,000 dollars"));
    expect(filled).toContain("may be the same as:");
    const other = files.find((text) => !text.includes("5,000 dollars"));
    expect(other).not.toContain("may be the same as:");
  });

  it("a decision that is replaced keeps the old one struck, and both are marked", async () => {
    const doc = emptyRecord("decision", "Keep the old catalogue");
    addFact(doc, { date: "2026-11-12", source: "email", text: "The old catalogue closes on 2026-12-15", from: { source: "mail", item: "msg-1", read: "2026-11-12", sure: 0.9 } });
    records.save("decisions/keep-the-old-catalogue", serializeRecord(doc), { actor: "person", via: "seed", machine: true });
    filingAnswer = (prompt) => {
      // the answer names the fact by its number, as the prompt lists it
      const id = /The facts just filed[\s\S]*?\n(\d+)\. We decided to close/.exec(prompt)?.[1];
      return id ? JSON.stringify([{ id: Number(id), record: "decision", name: "Close the old catalogue now", replaces: "Keep the old catalogue" }]) : "[]";
    };
    answer = (prompt) => {
      const person = /Person: (.*)/.exec(prompt)?.[1] ?? "";
      return JSON.stringify([{ id: 1, text: "We decided to close the old catalogue now: the old catalogue closes on 2027-01-19", kind: "decision", evidence: person }]);
    };
    const upkeep = loop();
    const report = await upkeep.capture({
      botId: BOT.id,
      threadId: "chat-5",
      turns: [{ person: "We decided to close the old catalogue now: the old catalogue closes on 2027-01-19.", bot: ACK }],
    });
    await upkeep.idle();
    expect(report.records).toBe(1);
    const files = readdirSync(join(root, "decisions")).map((name) => readFileSync(join(root, "decisions", name), "utf8"));
    const struck = files.find((text) => text.includes("~~") && text.includes("The old catalogue closes on 2026-12-15"));
    expect(struck).toContain("replaced by ^");
    const standing = files.find((text) => text.includes("- 2026-12-13 · from conversation ·"));
    expect(standing).toContain("2027-01-19");
    // the journal is one row for the whole filing
    expect(records.journal.lastStanding()?.files.length).toBeGreaterThanOrEqual(2);
  });

  /** A live decision of the person's, the one a later decision replaces. */
  const seedOldDecision = () => {
    const doc = emptyRecord("decision", "Keep the old catalogue");
    addFact(doc, { date: "2026-11-12", source: "email", text: "The old catalogue closes on 2026-12-15", from: { source: "mail", item: "msg-1", read: "2026-11-12", sure: 0.9 } });
    records.save("decisions/keep-the-old-catalogue", serializeRecord(doc), { actor: "person", via: "seed", machine: true });
  };
  /** The fact line of a record that holds these words. */
  const factLine = (id: string, words: string) => parseRecord(records.read(id)!.text).facts.find((item): item is Extract<typeof item, { kind: "fact" }> => item.kind === "fact" && item.text.includes(words));
  const SAM = { id: 1, text: "Sam Lee now leads the north region", kind: "fact", evidence: "Sam Lee now leads the north region, the manager said" };

  it("the decision a filing replaces is read from that filing, keyed to its fact, however the filings are ordered", async () => {
    seedOldDecision();
    answer = () => JSON.stringify([
      SAM,
      { id: 2, text: "We decided to close the old catalogue now: the old catalogue closes on 2027-01-19", kind: "decision", evidence: "We decided to close the old catalogue now: the old catalogue closes on 2027-01-19" },
    ]);
    // the filings answered in the other order than the facts
    filingAnswer = () => JSON.stringify([
      { id: 2, record: "decision", name: "Close the old catalogue now", replaces: "Keep the old catalogue" },
      { id: 1, record: "person", name: "Sam Lee" },
    ]);
    const report = await loop().capture({
      botId: BOT.id,
      threadId: "chat-order",
      turns: [{ person: "Sam Lee now leads the north region, the manager said. We decided to close the old catalogue now: the old catalogue closes on 2027-01-19.", bot: ACK }],
    });
    expect(report.records).toBe(2);
    const fresh = records.list("decision").find((record) => record.id !== "decisions/keep-the-old-catalogue")!;
    const decision = factLine(fresh.id, "2027-01-19")!;
    const sam = factLine("people/sam-lee", "Sam Lee")!;
    // struck by the new decision's own line, never by the person fact
    expect(factLine("decisions/keep-the-old-catalogue", "2026-12-15")).toMatchObject({ struck: true, replacedBy: decision.mark });
    expect(sam.mark).not.toBe(decision.mark);
  });

  it("a filing whose key matches no fact strikes no decision, even when it names one it replaces", async () => {
    seedOldDecision();
    answer = () => JSON.stringify([SAM]);
    filingAnswer = () => JSON.stringify([
      { id: 9, record: "decision", name: "Close the old catalogue now", replaces: "Keep the old catalogue" },
      { id: 1, record: "person", name: "Sam Lee" },
    ]);
    const report = await loop().capture({ botId: BOT.id, threadId: "chat-stray", turns: [{ person: "Sam Lee now leads the north region, the manager said.", bot: ACK }] });
    expect(report.records).toBe(1);
    expect(factLine("decisions/keep-the-old-catalogue", "2026-12-15")).toMatchObject({ struck: false, replacedBy: null });
    expect(records.list("decision").map((record) => record.id)).toEqual(["decisions/keep-the-old-catalogue"]);
  });

  it("a fact about the person fills their one own record, never a second one beside it", async () => {
    const upkeep = loop();
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-me", turns: [{ person: "The person keeps bees on the roof, they said it twice.", bot: ACK }] });
    await upkeep.idle();
    expect(report.records).toBe(1);
    // the person's own record holds it, whatever the filing called it
    expect(readdirSync(join(root, "people"))).toEqual(["me.md"]);
    const text = readFileSync(join(root, "people", "me.md"), "utf8");
    expect(text).toContain("The person keeps bees on the roof");
    expect(records.read(OWN_RECORD_ID)?.text).toContain("The person keeps bees on the roof");
  });

  it("a fact is kept once: the one a record keeps is not copied into the bot's notes, the one no record takes stays there", async () => {
    filingAnswer = () => JSON.stringify([{ id: 1, record: "person", name: "Jane Doe" }]);
    answer = () => JSON.stringify([
      { id: 1, text: "Jane Doe approves purchases up to 5,000 dollars", kind: "fact", evidence: "Jane Doe approves purchases up to 5,000 dollars" },
      { id: 2, text: "The person prefers short answers", kind: "preference", evidence: "I prefer short answers" },
    ]);
    const upkeep = loop();
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-once", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars. I prefer short answers.", bot: ACK }] });
    await upkeep.idle();
    expect(report.records).toBe(1);
    expect(readFileSync(join(root, "people", "jane-doe.md"), "utf8")).toContain("Jane Doe approves purchases up to 5,000 dollars");
    const notes = note(BOT.id);
    expect(notes).not.toContain("Jane Doe approves");
    expect(notes).toContain("The person prefers short answers");
    expect(report.added).toBe(1);
  });

  it("a conversation another person wrote fills no one's records, never the bot owner's", async () => {
    const upkeep = loop();
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-theirs", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars.", bot: ACK, owner: false }] });
    await upkeep.idle();
    // no filing question, nothing in the records the bot's person keeps
    expect(filings).toHaveLength(0);
    expect(report.records).toBeUndefined();
    expect(records.list()).toEqual([]);
  });

  it("the records are opened per conversation, with its thread: a conversation they do not open fills nothing", async () => {
    const asked: string[] = [];
    open = (botId, threadId) => {
      asked.push(`${botId} ${threadId}`);
      return threadId === "chat-mine" ? records : null;
    };
    const upkeep = loop();
    await upkeep.capture({ botId: BOT.id, threadId: "chat-not-mine", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars.", bot: ACK }] });
    await upkeep.idle();
    expect(asked).toContain(`${BOT.id} chat-not-mine`);
    expect(filings).toHaveLength(0);
    expect(records.list()).toEqual([]);
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-mine", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars.", bot: ACK }] });
    await upkeep.idle();
    expect(report.records).toBe(1);
  });

  it("a conversation that turned confidential while the capture read it is never sent in the filing question", async () => {
    const said = answer;
    answer = (prompt) => {
      confidential.add("chat-secret");
      return said(prompt);
    };
    const upkeep = loop();
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-secret", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars.", bot: ACK }] });
    await upkeep.idle();
    expect(report.note).toBe("the conversation is confidential");
    expect(filings).toHaveLength(0);
    expect(records.list()).toEqual([]);
  });

  it("a conversation that turned confidential while the filing question was out files nothing", async () => {
    const filing = filingAnswer;
    filingAnswer = (prompt) => {
      confidential.add("chat-late");
      return filing(prompt);
    };
    const upkeep = loop();
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-late", turns: [{ person: "Jane Doe approves purchases up to 5,000 dollars.", bot: ACK }] });
    await upkeep.idle();
    expect(filings).toHaveLength(1);
    expect(report.note).toBe("the conversation is confidential");
    expect(records.list()).toEqual([]);
    expect(note(BOT.id)).not.toContain("Jane Doe approves");
  });

  it("a phone call's commitments become open promises, one record each", async () => {
    pendingCalls.set("call-1", {
      ref: "call_0123456789abcdef",
      callSid: "CA0123456789abcdef0123456789ab",
      outcome: "completed",
      endedBy: "goal",
      durationSec: 120,
      points: [],
      commitments: ["Send the revised quote by 2026-12-20"],
    });
    filingAnswer = () => "[]";
    const upkeep = loop();
    const report = await upkeep.capture({
      botId: BOT.id,
      threadId: "call-1",
      turns: [{ person: "", bot: "I will send the revised quote by 2026-12-20." }],
    });
    await upkeep.idle();
    expect(report.records).toBe(1);
    const name = readdirSync(join(root, "promises")).find((file) => file.endsWith(".md"))!;
    const text = readFileSync(join(root, "promises", name), "utf8");
    expect(text).toContain("kind: promise");
    expect(text).toContain("owes: the Person");
    expect(text).toContain("due: 2026-12-20");
    expect(text).toContain("state: open");
    expect(text).toContain(`from ${CALL_SOURCE}`);
    expect(text).toContain("source phone-call");
    expect(text).toContain("item CA0123456789abcdef0123456789ab");
    expect(text).toContain("sure 0.9");
  });

  const CALL: CallResultBody = {
    ref: "call_0123456789abcdef",
    callSid: "CA0123456789abcdef0123456789ab",
    outcome: "completed",
    endedBy: "goal",
    durationSec: 120,
    points: [],
    commitments: ["Send the revised quote by 2026-12-20"],
  };
  const CALL_TURN = [{ person: "", bot: "I will send the revised quote by 2026-12-20." }];

  it("a call result delivered twice makes one promise: a commitment a record already holds is not written again", async () => {
    filingAnswer = () => "[]";
    const upkeep = loop();
    pendingCalls.set("call-1", CALL);
    expect((await upkeep.capture({ botId: BOT.id, threadId: "call-1", turns: CALL_TURN })).records).toBe(1);
    // the same result again, then the next capture
    pendingCalls.set("call-1", CALL);
    const again = await upkeep.capture({ botId: BOT.id, threadId: "call-1", turns: CALL_TURN });
    await upkeep.idle();
    expect(again.records).toBeUndefined();
    expect(readdirSync(join(root, "promises"))).toHaveLength(1);
  });

  it("a capture that stops before the records write leaves a call's commitments for the next capture", async () => {
    filingAnswer = () => "[]";
    pendingCalls.set("call-1", CALL);
    const upkeep = loop();
    engineOff = true;
    const stopped = await upkeep.capture({ botId: BOT.id, threadId: "call-1", turns: CALL_TURN });
    expect(stopped.records).toBeUndefined();
    expect(pendingCalls.has("call-1")).toBe(true);
    engineOff = false;
    const next = await upkeep.capture({ botId: BOT.id, threadId: "call-1", turns: CALL_TURN });
    await upkeep.idle();
    expect(next.records).toBe(1);
    expect(readdirSync(join(root, "promises"))).toHaveLength(1);
  });

  it("no records dep: capture writes the bot's notes only, as before, and asks no filing question", async () => {
    const upkeep = createMemoryUpkeep({
      bots: () => [BOT],
      bot: (id) => (id === BOT.id ? BOT : undefined),
      engine: () => ({
        generateText: async (prompt) => {
          if (prompt.includes(ORGANIZE_MARKER)) return '{"moves": []}';
          if (prompt.includes(RECORD_MARKER)) return "[]";
          return JSON.stringify([{ text: "The person keeps bees on the roof", kind: "fact", evidence: "the person keeps bees on the roof" }]);
        },
      }),
      busy: () => false,
      addToAboutMe: () => 0,
      sourceLabel: (_botId, threadId) => `chat "${threadId}"`,
      capturable: () => true,
      restoreTurn: () => null,
      quietMs: () => 60_000,
      tidyHour: () => 3,
      now: () => new Date(2026, 11, 13, 10, 0),
    });
    const report = await upkeep.capture({ botId: BOT.id, threadId: "chat-6", turns: [{ person: "The person keeps bees on the roof", bot: ACK }] });
    await upkeep.idle();
    expect(report.records).toBeUndefined();
    expect(report.added).toBe(1);
    expect(filings).toHaveLength(0);
    expect(note(BOT.id)).toContain("The person keeps bees on the roof");
  });
});
