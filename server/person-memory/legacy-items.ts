// Today's memory, read as the entries a person's records are filled from.
//
// Each function here takes what one of today's stores holds and names, for
// every entry of it, the record it belongs to and the fact it becomes. Pure:
// nothing reads a store or the disk, and nothing is written. The copy itself,
// its table and its undo are record-migration.ts.
//
// - About me and what bots added to it: the person's own record.
// - The entries bots saved for the person (people, places, decisions,
//   terms): a person, a document, a decision, another name or a word of the
//   vocabulary.
// - company.md of the person's bots: the record of their organization.
// - A group's memory: the group's record.
// - The Library of the person's bots and rooms: a document per file name.
import { createHash } from "node:crypto";

import { MIN_CONFIDENCE } from "../memory/memory-capture.ts";
import { factIdentity, parseMemoryEntries } from "../memory/memory-entries.ts";
import { topicBody } from "../memory/memory-topics.ts";
import type { NewFact, RecordHeaderKind } from "./record-format.ts";

export const LEGACY_STORES = ["about-me", "person-entries", "company", "groups", "library", "console"] as const;
export type LegacyStore = (typeof LEGACY_STORES)[number];

/** The sources a copied fact names, as the person's list of sources shows them. */
export const SOURCE_ABOUT_ME = "about-me";
export const SOURCE_CHAT = "sagax-chat";
export const SOURCE_NOTES = "sagax-notes";
export const SOURCE_LIBRARY = "sagax-library";

export interface LegacyTarget {
  kind: RecordHeaderKind;
  title: string;
  /** What tells two records of one title apart (a group's id); absent: the title. */
  uniq?: string;
  /** Leads the file name of a dated record (a decision's day). */
  prefix?: string;
  aliases?: string[];
  tags?: string[];
}

export interface LegacyItem {
  store: LegacyStore;
  /** The entry's own id in its store: the same on every reading. */
  key: string;
  /** Original content key when a plain line follows an earlier revision. */
  revision?: string;
  target: LegacyTarget;
  /** What the entry becomes: a fact of the record, another name of it, the
   * record alone, a word to place (another name of the record it names,
   * else a line of the vocabulary), or nothing yet (it waits on a card). */
  as: "fact" | "alias" | "record" | "term" | "waiting";
  fact?: NewFact;
  alias?: string;
  linkKeys?: string[];
  term?: { name: string; detail: string };
}

const short = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
/** A fact's fingerprint: the one test of "the same fact", hashed. */
export const factFingerprint = (text: string): string => short(factIdentity(text));
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const LEARNED = /^\s*-\s*(\d{4}-\d{2}-\d{2}) · learned by ([^·\n]*) · (.+)$/;
/** A confidence nobody measured: today's floor for a kept fact, never more. */
const UNMEASURED = MIN_CONFIDENCE;

export interface AboutMeInput {
  /** The person's name, the title of their own record. */
  title: string;
  text: string;
  learned: ReadonlyArray<{ id: string; text: string; line: string; botId: string; at: number }>;
  today: string;
}

/** About me, line by line: a line a bot added keeps its day and its bot; a
 * line the person wrote is theirs, sure 1. Keep headings and give each line its section path. */
export function aboutMeItems(input: AboutMeInput): LegacyItem[] {
  const target: LegacyTarget = { kind: "me", title: input.title };
  const byLine = new Map(input.learned.map((fact) => [fact.line, fact]));
  const occurrences = new Map<string, number>();
  const sections: string[] = [];
  const out: LegacyItem[] = [];
  for (const raw of input.text.split("\n")) {
    if (!raw.trim()) continue;
    const heading = /^(#{1,6})\s+(.+)$/.exec(raw.trim());
    if (heading) {
      sections.length = heading[1]!.length - 1;
      sections.push(oneLine(heading[2]!));
    }
    const known = byLine.get(raw);
    const learned = LEARNED.exec(raw);
    const line = oneLine(known?.text ?? learned?.[3] ?? raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "")) || raw.trim();
    const path = sections.filter(Boolean).join(" / ");
    const text = heading || !path ? line : path + ": " + line;
    const base = known ? `learned:${known.id}` : `line:${short(text)}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    const key = occurrence === 1 ? base : `${base}:${occurrence}`;
    const fact: NewFact = learned
      ? { date: learned[1]!, source: "conversation", text, from: { source: SOURCE_ABOUT_ME, item: known ? `bot:${known.botId}` : null, read: input.today, sure: UNMEASURED } }
      : { date: input.today, source: "you", text, from: { source: SOURCE_ABOUT_ME, read: input.today, sure: 1 } };
    out.push({ store: "about-me", key, target, as: "fact", fact });
  }
  return out;
}

export interface PersonEntryInput {
  id: string;
  kind: "person" | "place" | "decision" | "term";
  name: string;
  detail: string;
  aliases: readonly string[];
  status: "accepted" | "proposed";
  source: { botId: string; threadId: string; at: number };
  updatedAt: number;
}

/** What bots saved for the person. An entry still on its card is not memory
 * yet: it is counted and left where it is. */
export function personEntryItems(input: { entries: readonly PersonEntryInput[]; dayOf: (ms: number) => string; today: string }): LegacyItem[] {
  const out: LegacyItem[] = [];
  for (const entry of input.entries) {
    const name = oneLine(entry.name);
    const detail = oneLine(entry.detail);
    const day = input.dayOf(entry.source.at || entry.updatedAt);
    const from: NewFact["from"] = { source: SOURCE_CHAT, item: entry.source.threadId ? `thread:${entry.source.threadId}` : null, read: input.dayOf(entry.updatedAt || entry.source.at), sure: UNMEASURED };
    if (entry.kind === "decision") from.quote = entry.detail || entry.name;
    const base = { store: "person-entries" as const, key: entry.id };
    if (entry.status !== "accepted") {
      out.push({ ...base, target: { kind: "document", title: name }, as: "waiting" });
    } else if (entry.kind === "term") {
      out.push({ ...base, target: { kind: "document", title: "Vocabulary" }, as: "term", term: { name, detail }, fact: { date: day, source: "conversation", text: detail ? `${name}: ${detail}` : name, from } });
    } else {
      const kind = entry.kind === "person" ? "person" : entry.kind === "decision" ? "decision" : "document";
      const target: LegacyTarget = { kind, title: name, aliases: [...entry.aliases], ...(kind === "decision" ? { prefix: `${day}-` } : {}) };
      // a person known by name only is still a record
      if (!detail && kind === "person") out.push({ ...base, target, as: "record" });
      else out.push({ ...base, target, as: "fact", fact: { date: day, source: "conversation", text: detail || name, from } });
    }
  }
  return out;
}

/** The dated entries and the plain lines of a notes file, each as a fact. */
function noteFacts(text: string, today: string, from: (sure: number) => NewFact["from"], fallbackSource: string): Array<{ identity: string; fact: NewFact }> {
  const body = topicBody(text);
  const lines = body.split("\n");
  const entries = parseMemoryEntries(body);
  const owned = new Set<number>();
  const out: Array<{ identity: string; fact: NewFact }> = [];
  for (const entry of entries) {
    for (let line = entry.line; line < entry.end; line += 1) owned.add(line);
    const more = lines.slice(entry.line + 1, entry.end).map((line) => line.trim()).filter(Boolean).join(" ");
    const said = oneLine(more ? `${entry.body} ${more}` : entry.body);
    if (!said) continue;
    const source = /· from ([^·\n]*) · /.exec(entry.prefix)?.[1]?.trim() || fallbackSource;
    out.push({ identity: factIdentity(said), fact: { date: entry.date, source, text: said, until: entry.until, struck: entry.struck, from: from(UNMEASURED) } });
  }
  lines.forEach((raw, index) => {
    if (owned.has(index) || !raw.trim() || /^\s*#{1,6}\s/.test(raw) || raw.trim().startsWith("```")) return;
    const said = oneLine(raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""));
    if (said) out.push({ identity: factIdentity(said), fact: { date: today, source: fallbackSource, text: said, from: from(UNMEASURED) } });
  });
  return out.filter((entry) => entry.identity);
}

/** company.md of each of the person's bots, as the record of their
 * organization. A line two bots hold is one fact. */
export function companyItems(input: { title: string; bots: ReadonlyArray<{ id: string; text: string }>; today: string }): LegacyItem[] {
  const target: LegacyTarget = { kind: "company", title: input.title, uniq: "own-organization" };
  const seen = new Set<string>();
  const out: LegacyItem[] = [];
  for (const bot of input.bots) {
    for (const { identity, fact } of noteFacts(bot.text, input.today, (sure) => ({ source: SOURCE_NOTES, item: `bot:${bot.id}:memory/company.md`, read: input.today, sure }), "notes")) {
      const key = `${fact.struck ? "struck:" : ""}${short(identity)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ store: "company", key, target, as: "fact", fact });
    }
  }
  return out;
}

/** A group's memory, as the group's record in a member's Memory. */
export function groupItems(input: { groups: ReadonlyArray<{ id: string; name: string; text: string }>; today: string }): LegacyItem[] {
  const out: LegacyItem[] = [];
  for (const group of input.groups) {
    const target: LegacyTarget = { kind: "group", title: oneLine(group.name) || "Group", uniq: group.id };
    const seen = new Set<string>();
    for (const { identity, fact } of noteFacts(group.text, input.today, (sure) => ({ source: SOURCE_CHAT, item: `group:${group.id}`, read: input.today, sure }), "group conversation")) {
      const key = `${group.id}:${fact.struck ? "struck:" : ""}${short(identity)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ store: "groups", key, target, as: "fact", fact });
    }
  }
  return out;
}

export interface LibraryFileInput {
  threadId: string;
  id: string;
  name: string;
  at: number;
  /** The bot or the room whose Library holds the file. */
  holder: string;
}

/** The Library, as the first documents the Memory knows: one record per
 * file name, one fact per place the file is kept. The file itself stays
 * where it is. */
export function libraryItems(input: { files: readonly LibraryFileInput[]; dayOf: (ms: number) => string; today: string }): LegacyItem[] {
  const seen = new Set<string>();
  const out: LegacyItem[] = [];
  for (const file of input.files) {
    const key = `${file.threadId}:${file.id}`;
    const title = oneLine(file.name);
    if (!title || seen.has(key)) continue;
    seen.add(key);
    out.push({
      store: "library",
      key,
      target: { kind: "document", title },
      as: "fact",
      fact: { date: input.dayOf(file.at), source: "library", text: `Kept in the Library of ${oneLine(file.holder) || "a conversation"}`, from: { source: SOURCE_LIBRARY, item: key, read: input.today, sure: 1 } },
    });
  }
  return out;
}
