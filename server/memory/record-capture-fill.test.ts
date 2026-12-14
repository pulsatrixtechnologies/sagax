// Lot 4 of the single Memory: what a capture reads from a conversation is
// written to the person's records. The bot's notes and the records are fed
// by the same capture; a fact the notes already hold is the bot's working
// fact and stays there. Each new fact carries the conversation as its
// source. A phone call's commitments become open promises. The evidence
// rule holds for every filed fact.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import type { CallResultBody } from "../bots/telephony-event.ts";
import { callCommitments, CALL_SOURCE } from "../person-memory/call-promises.ts";
import { PersonRecords } from "../person-memory/record-store.ts";
import { serializeRecord, emptyRecord, addFact } from "../person-memory/record-format.ts";
import { RECORD_MARKER } from "./record-capture-filing.ts";
import { ORGANIZE_MARKER } from "./memory-organize.ts";
import { createMemoryUpkeep, type UpkeepBot } from "./memory-upkeep.ts";
import { closeMessageDb } from "../messages/message-db.ts";
import { workspaceDir, WORKSPACES_DIR } from "../workspace/workspace.ts";

const TODAY = "2026-12-13";
const ACK = "Got it, I'll keep that in mind.";
const BOT: UpkeepBot = { id: "bot-fill", name: "Scout" };

describe("a conversation fills the records", () => {
  let root: string;
  let records: PersonRecords;
  let filings: { botId: string; prompt: string }[];
  let captures: { botId: string; prompt: string }[];
  let filingAnswer: (prompt: string) => string;
  let answer: (prompt: string) => string;

  const loop = () => createMemoryUpkeep({
    bots: () => [BOT],
    bot: (id) => (id === BOT.id ? BOT : undefined),
    engine: () => ({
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
    capturable: () => true,
    restoreTurn: () => null,
    records: () => records,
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
    filingAnswer = () => JSON.stringify([{ record: "person", name: "Jane Doe" }]);
    answer = (prompt) => {
      const person = /Person: (.*)/.exec(prompt)?.[1] ?? "";
      return JSON.stringify([{ text: person, kind: "fact", evidence: person }]);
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
    filingAnswer = () => JSON.stringify([{ record: "person", name: "Jane Doe" }]);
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
    // the filing call was asked, but the fact failed the quote check: nothing was filed
    expect(filings).toHaveLength(1);
    expect(report.records).toBeUndefined();
    expect(records.list("person")).toEqual([]);
  });

  it("a record the file already keeps the wording in is not written twice", async () => {
    const doc = emptyRecord("person", "Jane Doe");
    addFact(doc, { date: "2026-12-01", source: "you", text: "Jane Doe approves purchases up to 5,000 dollars", from: { source: "you", read: "2026-12-01", sure: 1 } });
    records.save("people/jane-doe", serializeRecord(doc), { actor: "person", via: "seed", machine: true });
    filingAnswer = () => JSON.stringify([{ record: "person", name: "Jane Doe" }]);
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
    filingAnswer = () => JSON.stringify([{ record: "person", name: "Jane Doe", maybe: "Jane Doe Furniture" }]);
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
    filingAnswer = () => JSON.stringify([{ record: "decision", name: "Close the old catalogue now", replaces: "Keep the old catalogue" }]);
    answer = (prompt) => {
      const person = /Person: (.*)/.exec(prompt)?.[1] ?? "";
      return JSON.stringify([{ text: "We decided to close the old catalogue now: the old catalogue closes on 2027-01-19", kind: "decision", evidence: person }]);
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
