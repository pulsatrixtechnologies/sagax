// What an account deletion read before the person's bots, conversations and
// settings went (server/index-leaves/erasePersonDataNow.ts), kept until that
// deletion is complete.
//
// A deletion that stopped part of the way is tried again (the provider's
// push, the next start). By then the roster no longer names their bots and
// conversations and their settings no longer name their browser profiles, so
// what is kept under one of those ids would never be found again, and what a
// conversation's removal needs (the stored files its lines pointed at, what
// finds its engine files, the files staged for its sends) can no longer be
// read from it.
//
// Opaque ids and store names only, one entry per person, gone when their
// deletion finishes. The file names every person whose deletion started and
// is not complete: a start goes on with each of them. Once only their content
// keys are left to destroy, they are named apart (`keys`): nothing else of
// theirs is erased again, so an account in use again keeps what it made since.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";

/** One conversation of theirs, with what its removal needs. */
export interface ErasureThread {
  botId: string;
  threadId: string;
  /** On a bot they owned (it goes with the bot), else on someone else's. */
  own: boolean;
  confidential: boolean;
  /** The stored files its lines pointed at, by their names in the store. */
  attachments: string[];
  /** What finds its engine files. */
  engineKeys: string[];
  /** The files staged for its sends, in the bot's inbox. */
  staged: string[];
}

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
  /** The same conversations, each with what its removal needs. */
  threads: ErasureThread[];
}

const FILE = "account-erasures.json";
const LISTS = ["ownedBotIds", "botIds", "threadIds", "browserProfileIds"] as const;
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

function threads(value: unknown): ErasureThread[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const row = entry as Partial<ErasureThread> | null;
    if (!row || typeof row.botId !== "string" || typeof row.threadId !== "string") return [];
    return [{ botId: row.botId, threadId: row.threadId, own: row.own === true, confidential: row.confidential === true, attachments: strings(row.attachments), engineKeys: strings(row.engineKeys), staged: strings(row.staged) }];
  });
}

/** One record per conversation: what a later try reads of one it already knew is added to it. */
function mergeThreads(kept: readonly ErasureThread[], found: readonly ErasureThread[]): ErasureThread[] {
  const byId = new Map(kept.map((row) => [row.threadId, row]));
  for (const row of found) {
    const earlier = byId.get(row.threadId);
    byId.set(row.threadId, earlier ? {
      ...earlier, own: earlier.own || row.own, confidential: earlier.confidential || row.confidential,
      attachments: [...new Set([...earlier.attachments, ...row.attachments])], engineKeys: [...new Set([...earlier.engineKeys, ...row.engineKeys])], staged: [...new Set([...earlier.staged, ...row.staged])],
    } : row);
  }
  return [...byId.values()];
}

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
        ownedBotIds: strings(ids.ownedBotIds), botIds: strings(ids.botIds), threadIds: strings(ids.threadIds), browserProfileIds: strings(ids.browserProfileIds), threads: threads(ids.threads),
      }]));
    } catch {
      return {};
    }
  }

  private save(people: Record<string, ErasureIds>, keys = this.keys()): void {
    if (Object.keys(people).length || keys.length) writeFileAtomic(this.file, JSON.stringify({ version: 1, people, ...(keys.length ? { keys } : {}) }), { mode: 0o600 });
    else rmSync(this.file, { force: true });
  }

  /** The people whose deletion is complete but for their content keys. */
  keys(): string[] {
    if (!existsSync(this.file)) return [];
    try { return strings((JSON.parse(readFileSync(this.file, "utf8")) as { keys?: unknown }).keys); } catch { return []; }
  }

  /** Only their content keys are left (server/messages/message-db.ts destroyKeysSetAside). */
  onlyKeysLeft(person: string): void {
    const { [person]: _complete, ...people } = this.all();
    this.save(people, [...new Set([...this.keys(), person])]);
  }

  /** Their earlier content keys are gone. A deletion of theirs that started since is not: it keeps what it read. */
  keysGone(person: string): void {
    const keys = this.keys();
    if (keys.includes(person)) this.save(this.all(), keys.filter((id) => id !== person));
  }

  /** The people whose deletion started and has more than their keys left. */
  people(): string[] {
    return Object.keys(this.all());
  }

  /** Adds what this try read to what earlier ones kept, and answers both. `erased`: their account was already marked
   * erased before this try (the pass over erased accounts at a start); nothing is written for such a person who has
   * no bot, conversation or browser profile left to lose track of. Any other try is written down before it removes
   * anything, so a start finds it if a stop cuts it. */
  remember(person: string, found: ErasureIds, erased = false): ErasureIds {
    const people = this.all();
    const kept = people[person];
    const ids = {
      ...Object.fromEntries(LISTS.map((list) => [list, [...new Set([...(kept?.[list] ?? []), ...found[list]])]])),
      threads: mergeThreads(kept?.threads ?? [], found.threads),
    } as unknown as ErasureIds;
    if (!kept && erased && !ids.ownedBotIds.length && !ids.threadIds.length && !ids.browserProfileIds.length) return ids;
    if (JSON.stringify(kept) !== JSON.stringify(ids)) this.save({ ...people, [person]: ids });
    return ids;
  }

  /** Their deletion is complete. */
  done(person: string): void {
    const people = this.all();
    const keys = this.keys();
    if (!(person in people) && !keys.includes(person)) return;
    delete people[person];
    this.save(people, keys.filter((id) => id !== person));
  }
}
