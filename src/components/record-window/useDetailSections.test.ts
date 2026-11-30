// The session's record cache, the part of a record window that costs no read
// (M-20261129-031, M-20261129-035): what was read of a record is kept and
// shown again, a record that did not move is not read again inside the card's
// time to live and is read again once behind what is on screen after it (what
// its tabs list changes without its stamp moving), one that moved is read
// again behind what is on screen at once, and a section someone already read
// (the bot with its own tool, a write's answer) needs no read at all. What is
// kept is keyed by who reads, the language and the record, so one plugin's
// page is never shown for the console's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RECORD_CARD_TTL_MS } from "@/lib/record-cards";
import {
  DETAIL_CACHE_MAX,
  forgetDetailSections,
  peekDetailSection,
  prefetchDetailSections,
  readDetailSection,
  resetDetailSections,
  seedDetailSection,
  type DetailScope,
} from "./useDetailSections";

const NOW = Date.parse("2026-11-29T13:50:00-05:00");
const TICKET: DetailScope = { record: { product: "nimbus_desk", kind: "ticket", id: "481516" }, space: "console", lang: "en" };
const STAMP = "2026-11-29T18:00:00Z";

/** The reads asked of the console, by section. A read of one section takes no
 * name (the caller knows it); a warm of several sections is handed each one. */
let asked: string[];
const reader = (page: string, name: string) => () => {
  asked.push(name);
  return Promise.resolve(page);
};
const warmer = (page: string) => (name: string) => {
  asked.push(name);
  return Promise.resolve(page + ":" + name);
};
/** Every promise the reads above started, settled. */
const settle = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  resetDetailSections();
  asked = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe("what a window owes the console", () => {
  it("reads a section once, then answers from what is kept, with no read at all (M-20261129-031)", async () => {
    await readDetailSection(TICKET, "notes", STAMP, false, reader("first", "notes"));
    expect(peekDetailSection<string>(TICKET, "notes")).toBe("first");
    prefetchDetailSections(TICKET, STAMP, ["notes", "time"], warmer("again"));
    await settle();
    expect(asked).toEqual(["notes", "time"]);
    expect(peekDetailSection<string>(TICKET, "time")).toBe("again:time");
    prefetchDetailSections(TICKET, STAMP, ["notes", "time"], warmer("thrice"));
    await settle();
    expect(asked).toEqual(["notes", "time"]);
  });

  it("never reads twice the same section, even asked by two windows at once", async () => {
    const first = readDetailSection(TICKET, "notes", STAMP, false, reader("one", "notes"));
    const second = readDetailSection(TICKET, "notes", STAMP, false, reader("two", "notes"));
    expect(await Promise.all([first, second])).toEqual(["one", "one"]);
    expect(asked).toEqual(["notes"]);
  });

  it("reads again what the record changed since, and keeps the new page under the new stamp (M-20261129-035)", async () => {
    prefetchDetailSections(TICKET, STAMP, ["notes"], warmer("old"));
    await settle();
    // the card says the ticket moved: the kept page is no longer the answer
    prefetchDetailSections(TICKET, "2026-11-29T19:30:00Z", ["notes"], warmer("new"));
    await settle();
    expect(asked).toEqual(["notes", "notes"]);
    prefetchDetailSections(TICKET, "2026-11-29T19:30:00Z", ["notes"], warmer("again"));
    await settle();
    expect(asked).toEqual(["notes", "notes"]);
  });

  it("holds its peace for a whole time to live when neither side has a stamp to compare", async () => {
    prefetchDetailSections(TICKET, undefined, ["notes"], warmer("one"));
    await settle();
    vi.setSystemTime(NOW + RECORD_CARD_TTL_MS - 1000);
    prefetchDetailSections(TICKET, undefined, ["notes"], warmer("two"));
    await settle();
    expect(asked).toEqual(["notes"]);
    // older than the card's time to live: the page is shown, and read again behind it
    vi.setSystemTime(NOW + RECORD_CARD_TTL_MS + 1000);
    prefetchDetailSections(TICKET, undefined, ["notes"], warmer("three"));
    await settle();
    expect(asked).toEqual(["notes", "notes"]);
  });

  it("needs no read for a section the bot already read with its own tool (M-20261129-035)", async () => {
    seedDetailSection(TICKET, "notes", "the bot's own page", STAMP);
    prefetchDetailSections(TICKET, STAMP, ["notes"], warmer("window"));
    await settle();
    expect(asked).toEqual([]);
    expect(peekDetailSection<string>(TICKET, "notes")).toBe("the bot's own page");
    // the same record 40 seconds later, unmoved and inside the card's time to live: still nothing asked
    vi.setSystemTime(NOW + 40_000);
    prefetchDetailSections(TICKET, STAMP, ["notes"], warmer("window"));
    await settle();
    expect(asked).toEqual([]);
  });

  it("shows a page kept under an unchanged stamp at once past the time to live, and reads it again once behind it (M-20261129-035)", async () => {
    // the record's own stamp does not move when what a tab lists changes elsewhere (a new ticket, a time entry)
    seedDetailSection(TICKET, "notes", "kept", STAMP);
    vi.setSystemTime(NOW + RECORD_CARD_TTL_MS + 1000);
    // the hover, then the window's open: one read in flight for both, what is kept shown meanwhile
    prefetchDetailSections(TICKET, STAMP, ["notes"], warmer("new"));
    prefetchDetailSections(TICKET, STAMP, ["notes"], warmer("twice"));
    expect(peekDetailSection<string>(TICKET, "notes")).toBe("kept");
    await settle();
    expect(asked).toEqual(["notes"]);
    expect(peekDetailSection<string>(TICKET, "notes")).toBe("new:notes");
    // read again, the page is current for another time to live
    vi.setSystemTime(NOW + 2 * RECORD_CARD_TTL_MS);
    prefetchDetailSections(TICKET, STAMP, ["notes"], warmer("thrice"));
    await settle();
    expect(asked).toEqual(["notes"]);
  });

  it("reads nothing for a page kept under an unchanged stamp while it is younger than the time to live", async () => {
    seedDetailSection(TICKET, "notes", "kept", STAMP);
    vi.setSystemTime(NOW + RECORD_CARD_TTL_MS - 1000);
    prefetchDetailSections(TICKET, STAMP, ["notes"], warmer("new"));
    await settle();
    expect(asked).toEqual([]);
    expect(peekDetailSection<string>(TICKET, "notes")).toBe("kept");
  });

  it("reads a seeded section again once its record moves, like any other page", async () => {
    seedDetailSection(TICKET, "notes", "the bot's own page", STAMP);
    prefetchDetailSections(TICKET, "2026-11-29T20:00:00Z", ["notes"], warmer("window"));
    await settle();
    expect(asked).toEqual(["notes"]);
  });
});

describe("who the kept page answers for", () => {
  it("keeps one plugin's page apart from the console's, and one language apart from the other", async () => {
    readDetailSection(TICKET, "notes", STAMP, false, reader("console", "notes"));
    const plugin = { ...TICKET, space: "nimbus_desk" };
    const french = { ...TICKET, lang: "fr" };
    expect(peekDetailSection<string>(plugin, "notes")).toBeUndefined();
    expect(peekDetailSection<string>(french, "notes")).toBeUndefined();
    readDetailSection(plugin, "notes", STAMP, false, reader("plugin", "notes"));
    readDetailSection(french, "notes", STAMP, false, reader("french", "notes"));
    await settle();
    expect(peekDetailSection<string>(TICKET, "notes")).toBe("console");
    expect(peekDetailSection<string>(plugin, "notes")).toBe("plugin");
    expect(peekDetailSection<string>(french, "notes")).toBe("french");
  });

  it("forgets one record, or one record in one language, and nothing else", async () => {
    const other = { ...TICKET, record: { product: "nimbus_desk", kind: "ticket", id: "481517" } };
    const french = { ...TICKET, lang: "fr" };
    readDetailSection(TICKET, "notes", STAMP, false, reader("this", "notes"));
    readDetailSection(other, "notes", STAMP, false, reader("that", "notes"));
    readDetailSection(french, "notes", STAMP, false, reader("french", "notes"));
    await settle();
    forgetDetailSections(TICKET.record, "en");
    expect(peekDetailSection<string>(TICKET, "notes")).toBeUndefined();
    expect(peekDetailSection<string>(french, "notes")).toBe("french");
    expect(peekDetailSection<string>(other, "notes")).toBe("that");
    // both languages of a record gone: the window closes, the chat keeps nothing of it
    forgetDetailSections(TICKET.record);
    expect(peekDetailSection<string>(french, "notes")).toBeUndefined();
    expect(peekDetailSection<string>(other, "notes")).toBe("that");
  });

  it("drops the oldest sections when the session has read more than it keeps", async () => {
    for (let index = 0; index < DETAIL_CACHE_MAX + 1; index++) {
      seedDetailSection({ ...TICKET, record: { ...TICKET.record, id: `1${index}` } }, "notes", `page ${index}`, STAMP);
    }
    expect(peekDetailSection<string>({ ...TICKET, record: { ...TICKET.record, id: "10" } }, "notes")).toBeUndefined();
    expect(peekDetailSection<string>({ ...TICKET, record: { ...TICKET.record, id: `1${DETAIL_CACHE_MAX}` } }, "notes")).toBe(`page ${DETAIL_CACHE_MAX}`);
    // a page shown again is kept again, so a record people go back to stays while an old one goes
    seedDetailSection({ ...TICKET, record: { ...TICKET.record, id: "11" } }, "notes", "again", STAMP);
    seedDetailSection({ ...TICKET, record: { ...TICKET.record, id: "999" } }, "notes", "newest", STAMP);
    expect(peekDetailSection<string>({ ...TICKET, record: { ...TICKET.record, id: "12" } }, "notes")).toBeUndefined();
    expect(peekDetailSection<string>({ ...TICKET, record: { ...TICKET.record, id: "11" } }, "notes")).toBe("again");
  });
});
