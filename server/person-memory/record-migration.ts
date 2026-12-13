// Today's memory copied into a person's records, with nothing lost.
//
// A copy, never a move: the old stores are only read here, and their own
// routes keep answering from them. Each old entry lands once: the table
// `.state/migration.json` says, for every entry of every store, the record
// it went to and the fact it became, so a second run copies only what is
// new and a count can be checked (read = landed + waiting on a card).
//
// It runs in the background, one store after the other, and gives the
// server back between two files. One store is one journal row. A stop in
// the middle (a restart) loses nothing: the next run reads the stores again
// and finds, by its mark, every fact already written.
//
// Undo takes back what the copy wrote and only that: a copied fact the
// person has not reworded leaves, a record left with no fact leaves too
// unless the person changed it by hand, and the copy does not start again
// on its own afterwards.
import { foldForMatch } from "../memory/memory-entries.ts";
import { factFingerprint, LEGACY_STORES, type LegacyItem, type LegacyStore } from "./legacy-items.ts";
import {
  OWN_RECORD_ID,
  addFact,
  emptyRecord,
  parseRecord,
  recordFacts,
  recordIsEmpty,
  removeFactSource,
  serializeRecord,
  type RecordDoc,
} from "./record-format.ts";
import type { PersonMemoryChange } from "./record-journal.ts";
import { memorySources, renderSourcesFile } from "./record-sources.ts";
import { parseRecordId, type PersonRecords } from "./record-store.ts";

const TABLE = "migration.json";

export type MigrationState = "idle" | "running" | "done" | "undone";

interface TableEntry {
  /** The record the entry went to; null while it waits on a card. */
  to: string | null;
  as: "fact" | "alias" | "record" | "waiting";
  mark?: string;
  /** The fact's fingerprint as written, to tell a fact the person reworded. */
  fp?: string;
  source?: string;
  item?: string | null;
  alias?: string;
  /** False when the record already held the fact and the copy only added where it was seen. */
  added?: boolean;
}

interface MigrationTable {
  version: 1;
  state: MigrationState;
  startedAt?: number;
  finishedAt?: number;
  /** Which record a title of a kind was given, so it stays the same. */
  targets: Record<string, string>;
  entries: Record<string, TableEntry>;
  stores: Partial<Record<LegacyStore, { read: number; at: number }>>;
}

export interface MigrationStoreStatus {
  store: LegacyStore;
  /** Entries the old store holds. */
  read: number;
  /** Entries that are in a record. */
  landed: number;
  /** Entries left where they are on purpose: still on a card. */
  waiting: number;
  /** Every entry of the store is accounted for. */
  matches: boolean;
}

export interface MigrationStatus {
  state: MigrationState;
  startedAt: number | null;
  finishedAt: number | null;
  stores: MigrationStoreStatus[];
  read: number;
  landed: number;
  waiting: number;
  matches: boolean;
}

export type LegacyReaders = Partial<Record<LegacyStore, () => Promise<LegacyItem[]> | LegacyItem[]>>;

const emptyTable = (state: MigrationState = "idle"): MigrationTable => ({ version: 1, state, targets: {}, entries: {}, stores: {} });
const entryKey = (store: LegacyStore, key: string) => `${store}\t${key}`;
const fold = (text: string) => foldForMatch(text).normalize("NFD").replace(/[̀-ͯ]/g, "");
const LABELS: Record<LegacyStore, string> = {
  "about-me": "Copy of About me",
  "person-entries": "Copy of what the bots saved",
  company: "Copy of the organization's notes",
  groups: "Copy of the groups' memory",
  library: "Copy of the Library",
};

/** The names records answer to (title and other names), folded, so an old
 * entry finds the record that already exists for it. */
class RecordNames {
  private readonly byName = new Map<string, Array<{ id: string; kind: string }>>();
  private readonly ids = new Set<string>();

  constructor(records: ReadonlyArray<{ id: string; kind: string; names: readonly string[] }>) {
    for (const record of records) this.add(record.id, record.kind, record.names);
  }

  add(id: string, kind: string, names: readonly string[]): void {
    this.ids.add(id);
    for (const name of names) {
      const key = fold(name);
      if (!key) continue;
      const list = this.byName.get(key) ?? [];
      if (!list.some((entry) => entry.id === id)) list.push({ id, kind });
      this.byName.set(key, list);
    }
  }

  /** The record called so: of one kind, or of any kind but the person's own. */
  find(name: string, kind?: string): string | undefined {
    return (this.byName.get(fold(name)) ?? []).find((entry) => (kind ? entry.kind === kind : entry.kind !== "me"))?.id;
  }

  taken(id: string): boolean {
    return this.ids.has(id);
  }
}

export class RecordMigration {
  private readonly records: PersonRecords;
  private readonly now: () => number;
  private running: Promise<MigrationStatus> | null = null;
  private lastRun = 0;

  constructor(records: PersonRecords, options: { now?: () => number } = {}) {
    this.records = records;
    this.now = options.now ?? Date.now;
  }

  private table(): MigrationTable {
    const stored = this.records.readState<MigrationTable>(TABLE);
    if (!stored || stored.version !== 1 || typeof stored.entries !== "object" || stored.entries === null) return emptyTable();
    return { ...emptyTable(), ...stored, targets: stored.targets ?? {}, stores: stored.stores ?? {} };
  }

  status(): MigrationStatus {
    const table = this.table();
    const stores: MigrationStoreStatus[] = [];
    for (const store of LEGACY_STORES) {
      const seen = table.stores[store];
      if (!seen) continue;
      const mine = Object.entries(table.entries).filter(([key]) => key.startsWith(`${store}\t`)).map(([, entry]) => entry);
      const landed = mine.filter((entry) => entry.to !== null).length;
      const waiting = mine.length - landed;
      // an entry that left its old store since stays in its record: at least what is read is there
      stores.push({ store, read: seen.read, landed, waiting, matches: landed + waiting >= seen.read });
    }
    const sum = (pick: (status: MigrationStoreStatus) => number) => stores.reduce((total, status) => total + pick(status), 0);
    return {
      state: table.state === "running" && !this.running ? "idle" : table.state,
      startedAt: table.startedAt ?? null,
      finishedAt: table.finishedAt ?? null,
      stores,
      read: sum((status) => status.read),
      landed: sum((status) => status.landed),
      waiting: sum((status) => status.waiting),
      matches: stores.every((status) => status.matches),
    };
  }

  /** Starts the copy when it is due and returns at once: the first time, a
   * copy a restart cut short, and now and then for what the old stores
   * gained since. Never after an undo: the person starts it again. */
  kick(readers: () => LegacyReaders, everyMs = 10 * 60_000): void {
    if (this.running) return;
    const table = this.table();
    if (table.state === "undone") return;
    if (table.state === "done" && this.now() - this.lastRun < everyMs) return;
    void this.run(readers()).catch(() => { /* the next opening tries again; the table says where it stopped */ });
  }

  /** The whole copy, store by store. One run at a time. */
  run(readers: LegacyReaders): Promise<MigrationStatus> {
    if (this.running) return this.running;
    const running = this.copy(readers).finally(() => {
      if (this.running === running) this.running = null;
    });
    this.running = running;
    return running;
  }

  private async copy(readers: LegacyReaders): Promise<MigrationStatus> {
    this.lastRun = this.now();
    let table = this.table();
    table = { ...table, state: "running", startedAt: table.startedAt ?? this.now() };
    delete table.finishedAt;
    this.records.writeState(TABLE, table);
    for (const store of LEGACY_STORES) {
      const reader = readers[store];
      if (!reader) continue;
      let items: LegacyItem[];
      try {
        items = await reader();
      } catch {
        // a store that cannot be read now is read at the next run
        continue;
      }
      await this.copyStore(store, items, table);
      this.records.writeState(TABLE, table);
    }
    table.state = "done";
    table.finishedAt = this.now();
    this.records.writeState(TABLE, table);
    this.records.writeSourcesList(renderSourcesFile(memorySources(this.records.list())));
    return this.status();
  }

  /** The record a target names: the one it was given before, else a record
   * of that kind already called so, else a new one. */
  private targetId(item: LegacyItem, table: MigrationTable, names: RecordNames): string {
    if (item.target.kind === "me") return OWN_RECORD_ID;
    const kind = item.target.kind;
    const key = `${kind}|${item.target.uniq ?? fold(item.target.title)}`;
    const known = table.targets[key];
    if (known && parseRecordId(known)) return known;
    let id = item.target.uniq ? undefined : names.find(item.target.title, kind);
    if (!id) {
      const free = this.records.freeId(kind, item.target.title, item.target.prefix ?? "");
      id = free;
      for (let n = 2; names.taken(id); n += 1) id = `${free}-${n}`;
    }
    table.targets[key] = id;
    return id;
  }

  private async copyStore(store: LegacyStore, read: LegacyItem[], table: MigrationTable): Promise<void> {
    const unique = new Map<string, LegacyItem>();
    for (const item of read) if (!unique.has(item.key)) unique.set(item.key, item);
    table.stores[store] = { read: unique.size, at: this.now() };
    const fresh = [...unique.values()].filter((item) => !table.entries[entryKey(store, item.key)]);
    if (!fresh.length) return;
    const docs = new Map<string, { doc: RecordDoc; hash: string | undefined; before: string | null }>();
    const names = new RecordNames(this.records.list().map((record) => ({ id: record.id, kind: record.kind, names: [record.title, ...record.aliases] })));
    const open = (id: string, item: LegacyItem) => {
      let entry = docs.get(id);
      if (!entry) {
        const stored = this.records.read(id);
        entry = stored
          ? { doc: parseRecord(stored.text, { kind: stored.kind, title: stored.title }), hash: stored.hash, before: stored.text }
          : { doc: emptyRecord(item.target.kind, item.target.title), hash: undefined, before: null };
        docs.set(id, entry);
        names.add(id, parseRecordId(id)?.kind ?? item.target.kind, [entry.doc.header.title]);
      }
      return entry.doc;
    };
    const addAlias = (id: string, doc: RecordDoc, alias: string): boolean => {
      const name = alias.replace(/\s+/g, " ").trim();
      if (!name || [doc.header.title, ...doc.header.aliases].some((known) => fold(known) === fold(name))) return false;
      doc.header.aliases.push(name);
      names.add(id, parseRecordId(id)?.kind ?? doc.header.kind, [name]);
      return true;
    };
    const pending = new Map<string, TableEntry>();
    for (const item of fresh) {
      const key = entryKey(store, item.key);
      if (item.as === "waiting") {
        pending.set(key, { to: null, as: "waiting" });
        continue;
      }
      // a word that is another name of a record already known goes on that record
      const named = item.as === "term" && item.term?.detail ? names.find(item.term.detail) : undefined;
      if (named && item.term) {
        const added = addAlias(named, open(named, item), item.term.name);
        pending.set(key, { to: named, as: "alias", ...(added ? { alias: item.term.name } : {}) });
        continue;
      }
      const id = this.targetId(item, table, names);
      const doc = open(id, item);
      for (const alias of item.target.aliases ?? []) addAlias(id, doc, alias);
      if (item.as === "alias" && item.alias) {
        const added = addAlias(id, doc, item.alias);
        pending.set(key, { to: id, as: "alias", ...(added ? { alias: item.alias } : {}) });
      } else if (item.fact) {
        const { mark, added } = addFact(doc, item.fact);
        pending.set(key, { to: id, as: "fact", mark, fp: factFingerprint(item.fact.text), source: item.fact.from.source, item: item.fact.from.item ?? null, added });
      } else {
        pending.set(key, { to: id, as: "record" });
      }
    }
    const changes = [...docs].map(([id, entry]) => ({ id, text: serializeRecord(entry.doc), expectedHash: entry.hash, before: entry.before }))
      .filter((change) => change.text !== change.before)
      .map(({ id, text, expectedHash }) => ({ id, text, ...(expectedHash !== undefined ? { expectedHash } : {}) }));
    const { skipped } = await this.records.applyInBackground(changes, { actor: "migration", via: "migration", label: LABELS[store] });
    // a record the person changed meanwhile is taken up again at the next run
    const missed = new Set(skipped);
    for (const [key, entry] of pending) if (entry.to === null || !missed.has(entry.to)) table.entries[key] = entry;
  }

  /** Takes the copy back, as one change of the journal. `kept` counts the
   * facts and records that stay because the person changed them. */
  async undo(): Promise<{ change: PersonMemoryChange | null; removed: number; kept: number }> {
    if (this.running) await this.running.catch(() => undefined);
    const table = this.table();
    const docs = new Map<string, { doc: RecordDoc; before: string; edited: boolean }>();
    let removed = 0;
    let kept = 0;
    for (const entry of Object.values(table.entries)) {
      if (!entry.to) continue;
      let opened = docs.get(entry.to);
      if (!opened) {
        const stored = this.records.read(entry.to);
        if (!stored) continue;
        opened = { doc: parseRecord(stored.text, { kind: stored.kind, title: stored.title }), before: stored.text, edited: stored.edited };
        docs.set(entry.to, opened);
      }
      if (entry.as === "alias" && entry.alias) {
        const alias = fold(entry.alias);
        opened.doc.header.aliases = opened.doc.header.aliases.filter((name) => fold(name) !== alias);
      } else if (entry.as === "fact" && entry.mark) {
        const fact = recordFacts(opened.doc).find((candidate) => candidate.mark === entry.mark);
        if (!fact) continue;
        if (factFingerprint(fact.text) !== entry.fp) kept += 1;
        else if (removeFactSource(opened.doc, entry.mark, { source: entry.source ?? "", item: entry.item ?? null }, entry.added === false)) removed += 1;
      }
    }
    const changes: Array<{ id: string; text: string | null }> = [];
    for (const [id, opened] of docs) {
      const empty = recordIsEmpty(opened.doc) && !opened.edited;
      if (!empty && recordFacts(opened.doc).length === 0) kept += 1;
      const text = empty ? null : serializeRecord(opened.doc);
      if (text !== opened.before) changes.push({ id, text });
    }
    const { change } = await this.records.applyInBackground(changes, { actor: "migration", via: "migration-undo", label: "Undo of the copy of the earlier memory" });
    this.records.writeState(TABLE, { ...emptyTable("undone"), finishedAt: this.now() });
    this.records.writeSourcesList(renderSourcesFile(memorySources(this.records.list())));
    return { change, removed, kept };
  }

  /** Lets the copy run again after an undo. */
  allow(): void {
    const table = this.table();
    if (table.state === "undone") this.records.writeState(TABLE, { ...table, state: "idle" });
    this.lastRun = 0;
  }
}
