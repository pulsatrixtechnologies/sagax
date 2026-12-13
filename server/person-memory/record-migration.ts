// Today's memory copied into a person's records, with nothing lost.
//
// A copy, never a move: the old stores are only read here, and their own
// routes keep answering from them. Each old entry lands once: the table
// `.state/migration.json` says, for every entry of every store, the record
// it went to and the fact it became, so later runs can follow edits
// and withdrawals and a count can be checked (read = landed + waiting on a card).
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
import { memoryDate } from "../workspace/workspace.ts";
import { redactSecretsInText } from "../redact.ts";
import { hashMemoryText } from "../memory/memory-store.ts";
import { foldForMatch } from "../memory/memory-entries.ts";
import { factFingerprint, LEGACY_STORES, type LegacyItem, type LegacyStore } from "./legacy-items.ts";
import {
  OWN_RECORD_ID,
  RECORD_FOLDERS,
  recordSlug,
  addFact,
  emptyRecord,
  parseRecord,
  recordFacts,
  recordIsEmpty,
  recordSources,
  renderFact,
  type RecordFact,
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
  written?: string;
  content?: string;
  revision?: string;
  retired?: boolean;
  /** The old entry still exists, but no longer supplies a live fact. */
  withdrawn?: "record" | "waiting";
  source?: string;
  item?: string | null;
  alias?: string;
  /** False when the record already held the fact and the copy only added where it was seen. */
  added?: boolean;
  aliases?: string[];
  unchanged?: boolean;
}

interface MigrationTable {
  version: 1;
  state: MigrationState;
  startedAt?: number;
  finishedAt?: number;
  /** Which record a title of a kind was given, so it stays the same. */
  targets: Record<string, string>;
  pending?: { hashes: Record<string, string>; entries: Record<string, TableEntry> };
  entries: Record<string, TableEntry>;
  stores: Partial<Record<LegacyStore, { read: number; at: number; keys?: string[]; failed?: boolean }>>;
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
  console: "Copy of personal notes and collections",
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
    this.ids.add(id.toLowerCase());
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
    return this.ids.has(id.toLowerCase()) || id === OWN_RECORD_ID;
  }
}

// Read dates can change on every run. Only a change to the source material
// should replace a fact or its quote.
function contentHash(fact: NonNullable<LegacyItem["fact"]>): string {
  return hashMemoryText(JSON.stringify([fact.text, fact.struck, fact.until, fact.from.quote, fact.from.item]));
}

function untouched(fact: RecordFact, entry: TableEntry): boolean {
  return entry.written ? hashMemoryText(renderFact(fact)) === entry.written : factFingerprint(fact.text) === entry.fp;
}

// Plain lines have no permanent ids. Match unchanged occurrences first, then
// pair corrections between common lines. Inserting a line must not move a
// person's edit onto the following line.
function alignLines(store: LegacyStore, items: LegacyItem[], table: MigrationTable): LegacyItem[] {
  if (store !== "about-me" && store !== "company" && store !== "groups") return items;
  const prefix = store + "\t";
  const previous = table.stores[store]?.keys ?? [];
  const slots = new Map<string, string>();
  for (const key of Object.keys(table.entries)) {
    if (key.startsWith(prefix)) slots.set(table.entries[key]!.revision ?? key.slice(prefix.length), key);
  }
  const matched = items.map(item => slots.get(item.key));
  const reserved = new Set(matched);
  const positions = new Map(previous.map((key, i) => [key, i]));
  let start = 0;
  let first = 0;
  for (let end = 0; end <= items.length; end++) {
    if (end < items.length && !matched[end]) continue;
    const last = end === items.length ? previous.length : positions.get(matched[end]!);
    if (last !== undefined && last >= first) {
      // Never pair lines from different rooms, bots or learned entries.
      const old = new Map<string, string[]>();
      const fresh = new Map<string, number[]>();
      for (const key of previous.slice(first, last)) {
        if (reserved.has(key) || !table.entries[key] || (store === "about-me" && !key.startsWith(prefix + "line:"))) continue;
        const source = table.entries[key]!.item ?? "";
        if (!old.has(source)) old.set(source, []);
        old.get(source)!.push(key);
      }
      for (let i = start; i < end; i++) {
        const item = items[i]!;
        if (store === "about-me" && !item.key.startsWith("line:")) continue;
        const source = item.fact?.from.item ?? "";
        if (!fresh.has(source)) fresh.set(source, []);
        fresh.get(source)!.push(i);
      }
      // Ambiguous additions and removals stay separate.
      for (const [source, indices] of fresh) {
        const keys = old.get(source);
        if (keys?.length === indices.length) indices.forEach((index, i) => { matched[index] = keys[i]; });
      }
      first = last + 1;
    }
    start = end + 1;
  }
  return items.map((item, i) => {
    let key = matched[i]?.slice(prefix.length) ?? item.key;
    if (!matched[i]) {
      for (let n = 1; table.entries[prefix + key] || reserved.has(prefix + key); n++) key = item.key + ":new:" + n;
    }
    return { ...item, key, revision: item.key };
  });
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
    const ids = this.records.recordIds();
    for (const store of LEGACY_STORES) {
      const seen = table.stores[store];
      if (!seen) continue;
      const mine = seen.keys ? seen.keys.flatMap((key) => table.entries[key] ?? []) : Object.entries(table.entries).filter(([key]) => key.startsWith(`${store}\t`)).map(([, entry]) => entry);
      const landed = mine.filter((entry) => entry.to !== null && entry.withdrawn !== "waiting" && !entry.retired && ids.has(entry.to)).length;
      const waiting = mine.filter((entry) => !entry.retired && (entry.as === "waiting" || entry.withdrawn === "waiting")).length;
      stores.push({ store, read: seen.read, landed, waiting, matches: !seen.failed && landed + waiting === seen.read });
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
    if (this.running || this.undoing) return;
    const table = this.table();
    if (table.state === "undone") return;
    if (this.lastRun && this.now() - this.lastRun < everyMs) return;
    void this.run(readers()).catch(() => { /* the next opening tries again; the table says where it stopped */ });
  }

  /** The whole copy, store by store. One run at a time. */
  run(readers: LegacyReaders): Promise<MigrationStatus> {
    if (this.undoing) return this.undoing.then(() => this.status());
    if (this.running) return this.running;
    const running = this.copy(readers).finally(() => {
      if (this.running === running) this.running = null;
    });
    this.running = running;
    return running;
  }

  private resumeTable(): MigrationTable {
    const table = this.table();
    if (table.pending) {
      const written = this.records.recoverWritten(table.pending.hashes);
      for (const [key, entry] of Object.entries(table.pending.entries)) {
        if (entry.to && written.has(entry.to)) table.entries[key] = entry;
      }
      delete table.pending;
    }
    return table;
  }

  private async copy(readers: LegacyReaders): Promise<MigrationStatus> {
    this.lastRun = this.now();
    let table = this.resumeTable();
    table = { ...table, state: "running", startedAt: table.startedAt ?? this.now() };
    delete table.finishedAt;
    this.records.writeState(TABLE, table);
    await new Promise<void>((resolve) => setImmediate(resolve));
    for (const store of LEGACY_STORES) {
      const reader = readers[store];
      if (!reader) continue;
      let items: LegacyItem[];
      try {
        items = await reader();
      } catch {
        table.stores[store] = { ...table.stores[store], read: table.stores[store]?.read ?? 0, at: this.now(), failed: true };
        continue;
      }
      await this.copyStore(store, items, table);
      this.records.writeState(TABLE, table);
    }
    table.state = Object.values(table.stores).some((row) => row.failed) ? "idle" : "done";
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
    const key = hashMemoryText(JSON.stringify(kind === "person"
      ? [kind, item.store, item.key]
      : [kind, item.target.uniq ?? null, item.target.uniq ? null : fold(item.target.title)]));
    const known = table.targets[key];
    if (known && parseRecordId(known)) return known;
    let id = item.target.uniq ? undefined : names.find(item.target.title, kind);
    if (kind === "person" && id && Object.values(table.targets).includes(id)) id = undefined;
    if (!id) {
      const free = `${RECORD_FOLDERS[kind]}/${item.target.prefix ?? ""}${recordSlug(redactSecretsInText(item.target.title))}`;
      id = free;
      for (let n = 2; names.taken(id); n += 1) id = `${free}-${n}`;
    }
    table.targets[key] = id;
    return id;
  }

  private async copyStore(store: LegacyStore, read: LegacyItem[], table: MigrationTable): Promise<void> {
    const unique = new Map<string, LegacyItem>();
    for (const item of alignLines(store, read, table)) {
      if (unique.has(item.key)) continue;
      const clean = (value: string) => redactSecretsInText(value);
      unique.set(item.key, {
        ...item,
        target: { ...item.target, title: clean(item.target.title), aliases: item.target.aliases?.map(clean) },
        ...(item.alias ? { alias: clean(item.alias) } : {}),
        ...(item.term ? { term: { name: clean(item.term.name), detail: clean(item.term.detail) } } : {}),
        ...(item.fact ? { fact: { ...item.fact, text: clean(item.fact.text) } } : {}),
      });
    }
    const keys = [...unique.keys()].map((key) => entryKey(store, key));
    table.stores[store] = { read: unique.size, at: this.now(), keys };
    const current = new Set(keys);
    const removed = Object.entries(table.entries).filter(([key, entry]) =>
      key.startsWith(store + "\t") && !current.has(key) && !entry.retired && entry.as !== "waiting");
    const fresh = [...unique.values()].filter((item) => {
      const prior = table.entries[entryKey(store, item.key)];
      if (!prior || prior.retired) return true;
      if (prior.withdrawn) return prior.withdrawn !== item.as;
      if (prior.as === "waiting") return item.as !== "waiting";
      if (prior.as === "record") return Boolean(item.fact);
      if (prior.as === "alias") return false;
      return !item.fact || prior.content !== contentHash(item.fact);
    }).sort((a, b) => Number(a.as === "term") - Number(b.as === "term"));
    if (!fresh.length && !removed.length) return;
    const docs = new Map<string, { doc: RecordDoc; hash: string | undefined; before: string | null }>();
    const names = new RecordNames(this.records.list().map((record) => ({ id: record.id, kind: record.kind, names: [record.title, ...record.aliases] })));
    const open = (id: string, item?: LegacyItem) => {
      let entry = docs.get(id);
      if (!entry) {
        const stored = this.records.read(id);
        if (!stored && !item) return null;
        entry = stored
          ? { doc: parseRecord(stored.text, { kind: stored.kind, title: stored.title }), hash: stored.hash, before: stored.text }
          : { doc: emptyRecord(item!.target.kind, item!.target.title), hash: undefined, before: null };
        if (stored?.edited) entry.doc.header.edited = true;
        docs.set(id, entry);
        names.add(id, entry.doc.header.kind, [entry.doc.header.title]);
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
    // All copied sources share ownership of a fact created by this import.
    // Whichever one leaves last must be able to strike it or undo the copy.
    const owned = new Set<string>();
    for (const entry of Object.values(table.entries)) {
      if (entry.added && !entry.unchanged) owned.add(entry.to + "^" + entry.mark);
    }
    const pending = new Map<string, TableEntry>();
    // A journal restore can return the files without their import table.
    // Claim each restored About me occurrence at most once, even for equal text.
    const claimed = new Set(Object.entries(table.entries)
      .filter(([key]) => key.startsWith("about-me\t")).map(([, entry]) => entry.mark));
    const today = memoryDate(new Date(this.now()));
    const retire = (prior: TableEntry) => {
      const retired = { ...prior, retired: true };
      const doc = prior.to && open(prior.to);
      if (!doc || prior.unchanged) return retired;
      if (prior.alias) doc.header.aliases = doc.header.aliases.filter(alias => alias !== prior.alias);
      const fact = recordFacts(doc).find(f => f.mark === prior.mark);
      if (!fact || !untouched(fact, prior) || fact.struck) return retired;
      if (!owned.has(prior.to + "^" + fact.mark) || recordSources(doc).filter(s => s.mark === fact.mark).length > 1) {
        removeFactSource(doc, fact.mark, { source: prior.source ?? "", item: prior.item }, true);
        return { ...retired, unchanged: true };
      }
      fact.struck = true;
      fact.tail += " · superseded " + today;
      return { ...retired, added: true, written: hashMemoryText(renderFact(fact)) };
    };
    let index = 0;
    for (const [key, prior] of removed) {
      if (++index % 50 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
      pending.set(key, retire(prior));
    }
    for (const item of fresh) {
      if (++index % 50 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
      const key = entryKey(store, item.key);
      const prior = Object.hasOwn(table.entries, key) ? table.entries[key] : undefined;
      const revision = item.revision;
      const content = item.fact && contentHash(item.fact);
      if (prior?.as === "fact" && prior.to && prior.mark) {
        const doc = open(prior.to);
        const fact = doc && recordFacts(doc).find(f => f.mark === prior.mark);
        if (!item.fact) {
          pending.set(key, { ...retire(prior), retired: false, withdrawn: item.as === "waiting" ? "waiting" : "record" });
          continue;
        }
        if (!doc || !fact || !untouched(fact, prior)) {
          // An edit (including a deletion) belongs to the person.
          pending.set(key, { ...prior, retired: false, withdrawn: undefined, revision, content });
          continue;
        }
        if (!prior.unchanged) {
          removeFactSource(doc, prior.mark, { source: prior.source ?? "", item: prior.item }, prior.added === false);
        }
      }
      if (item.as === "waiting") {
        pending.set(key, { to: null, as: "waiting" });
        continue;
      }
      // a word that is another name of a record already known goes on that record
      const named = item.as === "term" && item.term?.detail ? names.find(item.term.detail) : undefined;
      if (named && item.term) {
        const added = addAlias(named, open(named, item)!, item.term.name);
        pending.set(key, { to: named, as: "alias", ...(added ? { alias: item.term.name } : {}) });
        continue;
      }
      const id = prior?.to ?? this.targetId(item, table, names);
      const doc = open(id, item)!;
      const aliases = [...(prior?.aliases ?? []), ...(item.target.aliases ?? []).filter((alias) => addAlias(id, doc, alias))];
      for (const tag of item.target.tags ?? []) if (!doc.header.tags.includes(tag)) doc.header.tags.push(tag);
      for (const link of item.linkKeys ?? []) {
        const ref = entryKey(store, link);
        const to = (pending.get(ref) ?? table.entries[ref])?.to;
        if (to && !doc.header.links.includes(to)) doc.header.links.push(to);
      }
      if (item.as === "alias" && item.alias) {
        const added = addAlias(id, doc, item.alias);
        pending.set(key, { to: id, as: "alias", ...(added ? { alias: item.alias } : {}) });
      } else if (item.fact) {
        const restored = store === "about-me" && !prior && recordFacts(doc).find(fact =>
          !claimed.has(fact.mark) && !fact.struck && fact.text === item.fact!.text &&
          recordSources(doc).some(source => source.mark === fact.mark && source.source === item.fact!.from.source && source.item === (item.fact!.from.item ?? null)));
        const { mark, added, changed } = restored
          ? { mark: restored.mark, added: false, changed: false }
          : addFact(doc, item.fact, store === "about-me" ? key : undefined);
        if (store === "about-me") claimed.add(mark);
        if (added) owned.add(id + "^" + mark);
        const fact = recordFacts(doc).find(f => f.mark === mark)!;
        const written = hashMemoryText(renderFact(fact));
        pending.set(key, {
          to: id, as: "fact", mark, aliases, revision, content, written, unchanged: !changed,
          source: item.fact.from.source, item: item.fact.from.item ?? null, added: owned.has(id + "^" + mark),
        });
      } else {
        pending.set(key, { to: id, as: "record", aliases });
      }
    }
    // Restore the order of headings and lines after an insertion or correction.
    // Only reorder slots owned by the copy, leaving handwritten lines in place.
    const own = store === "about-me" && docs.get(OWN_RECORD_ID)?.doc;
    if (own) {
      const byMark = new Map(recordFacts(own).map(fact => [fact.mark, fact]));
      const ordered: RecordFact[] = [];
      for (const key of keys) {
        const entry = pending.get(key) ?? table.entries[key];
        const fact = entry?.mark && byMark.get(entry.mark);
        if (fact && untouched(fact, entry)) ordered.push(fact);
      }
      const copied = new Set(ordered);
      let next = 0;
      own.facts = own.facts.map(line => line.kind === "fact" && copied.has(line) ? ordered[next++]! : line);
    }
    const changes = [...docs].map(([id, entry]) => ({ id, text: serializeRecord(entry.doc), expectedHash: entry.hash, before: entry.before }))
      .filter((change) => change.text !== change.before)
      .map(({ id, text, expectedHash }) => ({ id, text, expectedHash: expectedHash ?? hashMemoryText("") }));
    // Persist both target names and undo ownership before the first file.
    table.pending = {
      hashes: Object.fromEntries(changes.map(({ id, text }) => [id, hashMemoryText(redactSecretsInText(text))])),
      entries: Object.fromEntries(pending),
    };
    this.records.writeState(TABLE, table);
    const { skipped } = await this.records.applyInBackground(changes, { actor: "migration", via: "migration", label: LABELS[store] });
    // a record the person changed meanwhile is taken up again at the next run
    delete table.pending;
    const missed = new Set(skipped);
    if (missed.size) table.stores[store]!.failed = true;
    for (const [key, entry] of pending) if (entry.to === null || !missed.has(entry.to)) table.entries[key] = entry;
  }

  /** Takes the copy back, as one change of the journal. `kept` counts the
   * facts and records that stay because the person changed them. */
  undo() {
    if (!this.undoing) this.undoing = this.removeCopy().finally(() => { this.undoing = null; });
    return this.undoing;
  }

  private undoing: Promise<{ change: PersonMemoryChange | null; removed: number; kept: number }> | null = null;

  private async removeCopy() {
    if (this.running) await this.running.catch(() => undefined);
    const table = this.resumeTable();
    const docs = new Map<string, { doc: RecordDoc; before: string; edited: boolean }>();
    let removed = 0;
    let kept = 0;
    for (const entry of Object.values(table.entries).reverse()) {
      if (!entry.to) continue;
      let opened = docs.get(entry.to);
      if (!opened) {
        const stored = this.records.read(entry.to);
        if (!stored) continue;
        opened = { doc: parseRecord(stored.text, { kind: stored.kind, title: stored.title }), before: stored.text, edited: stored.edited };
        docs.set(entry.to, opened);
      }
      if (entry.aliases?.length) opened.doc.header.aliases = opened.doc.header.aliases.filter((name) => !entry.aliases!.includes(name));
      if (entry.as === "alias" && entry.alias) {
        const alias = fold(entry.alias);
        opened.doc.header.aliases = opened.doc.header.aliases.filter((name) => fold(name) !== alias);
      } else if (entry.as === "fact" && entry.mark && !entry.unchanged) {
        const fact = recordFacts(opened.doc).find((candidate) => candidate.mark === entry.mark);
        if (!fact) continue;
        if (!untouched(fact, entry)) kept += 1;
        else if (removeFactSource(opened.doc, entry.mark, { source: entry.source ?? "", item: entry.item ?? null }, entry.added === false)) removed += 1;
      }
    }
    const changes: Array<{ id: string; text: string | null; expectedHash: string }> = [];
    for (const [id, opened] of docs) {
      const empty = recordIsEmpty(opened.doc) && !opened.edited;
      if (!empty && recordFacts(opened.doc).length === 0) kept += 1;
      const text = empty ? null : serializeRecord(opened.doc);
      if (text !== opened.before) changes.push({ id, text, expectedHash: hashMemoryText(opened.before) });
    }
    const { change, skipped } = await this.records.applyInBackground(changes, { actor: "migration", via: "migration-undo", label: "Undo of the copy of the earlier memory" });
    this.records.writeState(TABLE, { ...emptyTable("undone"), finishedAt: this.now() });
    this.records.writeSourcesList(renderSourcesFile(memorySources(this.records.list())));
    return { change, removed, kept: kept + skipped.length };
  }

  /** Lets the copy run again after an undo. */
  allow(): void {
    const table = this.table();
    if (table.state === "undone") this.records.writeState(TABLE, { ...table, state: "idle" });
    this.lastRun = 0;
  }
}
