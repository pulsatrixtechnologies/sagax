// What an account deletion read before the person's bots, conversations and
// settings went (server/index-leaves/erasePersonDataNow.ts), kept until that
// deletion is complete.
//
// A deletion that failed part of the way is tried again (the provider's push,
// the next start). By then the roster no longer names their bots and
// conversations and their settings no longer name their browser profiles, so
// a place kept under one of those ids would never be found again.
//
// Opaque ids only, one entry per person, gone when their deletion finishes.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";

/** The ids one deletion read, or still has to finish with. */
export interface ErasureIds {
  /** The bots they owned. */
  ownedBotIds: string[];
  /** Every bot that existed when a try started. */
  botIds: string[];
  /** Their conversations, on their bots and on others'. */
  threadIds: string[];
  /** The browser profiles their settings named. */
  browserProfileIds: string[];
}

const FILE = "account-erasures.json";
const LISTS = ["ownedBotIds", "botIds", "threadIds", "browserProfileIds"] as const;
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

export class PendingErasures {
  private readonly file: string;

  constructor(dataDir: string) {
    this.file = join(dataDir, FILE);
  }

  /** A file that does not read counts as empty: the deletion goes on with what it reads now. */
  private all(): Record<string, ErasureIds> {
    if (!existsSync(this.file)) return {};
    try {
      const people = (JSON.parse(readFileSync(this.file, "utf8")) as { people?: Record<string, Partial<ErasureIds>> }).people ?? {};
      return Object.fromEntries(Object.entries(people).map(([person, ids]) => [person, {
        ownedBotIds: strings(ids.ownedBotIds), botIds: strings(ids.botIds), threadIds: strings(ids.threadIds), browserProfileIds: strings(ids.browserProfileIds),
      }]));
    } catch {
      return {};
    }
  }

  private save(people: Record<string, ErasureIds>): void {
    if (Object.keys(people).length) writeFileAtomic(this.file, JSON.stringify({ version: 1, people }), { mode: 0o600 });
    else rmSync(this.file, { force: true });
  }

  /** Adds what this try read to what earlier ones kept, and answers both. Nothing is written for a person who has
   * no bot, conversation or browser profile left to lose track of. */
  remember(person: string, found: ErasureIds): ErasureIds {
    const people = this.all();
    const kept = people[person];
    const ids = Object.fromEntries(LISTS.map((list) => [list, [...new Set([...(kept?.[list] ?? []), ...found[list]])]])) as unknown as ErasureIds;
    if (!kept && !ids.ownedBotIds.length && !ids.threadIds.length && !ids.browserProfileIds.length) return ids;
    if (JSON.stringify(kept) !== JSON.stringify(ids)) this.save({ ...people, [person]: ids });
    return ids;
  }

  /** Their deletion is complete. */
  done(person: string): void {
    const people = this.all();
    if (!(person in people)) return;
    delete people[person];
    this.save(people);
  }
}
