// Whose Memory a request reads, and where it lives.
//
// The Memory belongs to a person. A request reaches exactly one: the person
// signed in behind it. Nothing in this module or in the routes above it
// takes a person's id from the request, so there is no way to name another
// person's Memory: not for another member, not for another person's bot,
// not for an organization administrator.
//
// Where the files are:
// - the operator at this computer (and a personal server's one person):
//   `<data folder>/memory/`, beside their About me and their own settings;
// - anyone else signed in on a server several people use:
//   `<data folder>/principals/<person id>/memory/`, the private space their
//   own settings and About me already use (server/people/person-settings.ts).
import { join } from "node:path";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { ContentScope } from "../encryption/content-at-rest.ts";
import { personSettingsPrincipal } from "../people/person-settings.ts";
import { RecordMigration, type LegacyReaders } from "./record-migration.ts";
import { PersonRecords } from "./record-store.ts";

/** Whose Memory: `person` null is the operator's, else a person's principal id. */
export interface MemoryOwner {
  person: string | null;
}

/** The person behind a request, or nobody: a bot's shell or a service has
 * no Memory, and neither has a session with no person behind it. */
export function memoryOwnerOf(auth: RequestAuth, viewer: { operator(auth: RequestAuth): boolean; principal(auth: RequestAuth): string | null | undefined }): MemoryOwner | null {
  if (auth.kind === "loopback" && (auth.trust === "service" || auth.relay === "worker")) return null;
  if (viewer.operator(auth)) return { person: null };
  if (auth.kind !== "session") return null;
  const person = personSettingsPrincipal(viewer.principal(auth));
  return person ? { person } : null;
}

/** The folder of a person's Memory. An id that is not a person's names none. */
export function memoryRoot(dataDir: string, owner: MemoryOwner): string | null {
  if (owner.person === null) return join(dataDir, "memory");
  const id = personSettingsPrincipal(owner.person);
  return id ? join(dataDir, "principals", id, "memory") : null;
}

/** One file of a bot's own working notes, listed where it is. */
export interface BotNoteFile {
  botId: string;
  botName: string;
  /** The file's path in the bot's memory (`MEMORY.md`, `memory/<topic>.md`). */
  path: string;
  title: string;
  bytes: number;
  updatedAt: number;
}

export interface PersonMemory {
  owner: MemoryOwner;
  records: PersonRecords;
  migration: RecordMigration;
}

export interface PersonMemoryHubDeps {
  dataDir: string;
  ownerOf(auth: RequestAuth): MemoryOwner | null;
  /** Whose key seals this person's files at rest. */
  sealScope(owner: MemoryOwner): ContentScope;
  /** Today's stores of this person, each read when the copy reaches it. */
  legacy(owner: MemoryOwner, auth: RequestAuth): LegacyReaders;
  /** The working notes of this person's own bots, never another person's. */
  notes(owner: MemoryOwner): BotNoteFile[];
  /** The text of one of those files, for a search by words. */
  noteText(owner: MemoryOwner, botId: string, path: string): string;
  /** The file itself, for a correction that also strikes the note. Only a
   * bot this person owns. Unset in a test that does not write notes. */
  noteFile?(owner: MemoryOwner, botId: string, path: string): string;
  /** Sources outside the records that exist for this person today (the
   * organization console's notes when the server is linked to one). */
  otherSources?(owner: MemoryOwner, auth: RequestAuth): string[];
  changed?(memory: PersonMemory, auth: RequestAuth, paths: string[]): void;
  now?: () => number;
}

export interface PersonMemoryHub {
  /** The Memory of the person behind this request; null when there is none. */
  of(auth: RequestAuth): PersonMemory | null;
  /** The same Memory, opened for a turn by the bot's own person. One cache. */
  ofOwner(owner: MemoryOwner): PersonMemory | null;
  deps: PersonMemoryHubDeps;
}

export function createPersonMemoryHub(deps: PersonMemoryHubDeps): PersonMemoryHub {
  const open = new Map<string, PersonMemory>();
  const openOwner = (owner: MemoryOwner): PersonMemory | null => {
    const root = memoryRoot(deps.dataDir, owner);
    if (!root) return null;
    let memory = open.get(root);
    if (!memory) {
      const records = new PersonRecords({
        root,
        seal: { scope: deps.sealScope(owner), label: owner.person ?? "operator" },
        ...(deps.now ? { now: deps.now } : {}),
        ...(deps.noteFile ? { noteFile: (botId: string, path: string) => deps.noteFile!(owner, botId, path) } : {}),
      });
      memory = { owner, records, migration: new RecordMigration(records, deps.now ? { now: deps.now } : {}) };
      open.set(root, memory);
    }
    return memory;
  };
  return {
    deps,
    of(auth) {
      const owner = deps.ownerOf(auth);
      return owner ? openOwner(owner) : null;
    },
    ofOwner: openOwner,
  };
}
