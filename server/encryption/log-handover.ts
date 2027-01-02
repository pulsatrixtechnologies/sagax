// Which key each line of a sealed log takes when the log is rewritten
// (server/encryption/content-at-rest.ts): by the background pass, at a change
// of hands, and before a key is destroyed. A line that is on the disk stays
// there: with no other key open it keeps the one it has (or stays plain, from
// before encryption).
import { exactFileStat } from "../exact-file-stat.ts";
import { closeSync, fsyncSync, lstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import { open as openHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { BLOCK_PREFIX, parseBlockLine, PLACEHOLDER_LENGTH, sealBlock, type FileKey } from "./content-file-crypto.ts";
import { contentPlacedOwner } from "../messages/message-db.ts";

export type ContentScope = { thread: string } | { bot: string } | { owner: string };

/** The parts of a log's declaration (registerSealedLog) used here. */
export interface LogFolder {
  dir: string;
  perFile?: boolean;
  scope(record: Record<string, unknown>, file: string): ContentScope;
  projection(record: Record<string, unknown>): Record<string, unknown>;
}

export interface LogItem {
  raw: string;
  /** what the line says, opened; null: erased, locked or torn */
  original: string | null;
  record: Record<string, unknown> | null;
  /** the key it is sealed under, null for a plain line */
  keyId: string | null;
}

/** Who a scope belongs to now; null: its conversation or bot is gone. */
export const placedOwner = (scope: ContentScope): string | null => ("owner" in scope ? scope.owner : contentPlacedOwner(scope));

/** Whether a physical line ends its block (or is no block's line): a cut after it splits none. */
export const endsBlock = (raw: string) => !raw.startsWith(BLOCK_PREFIX) || raw.length !== PLACEHOLDER_LENGTH;

export interface RowToSeal {
  line: string;
  record: Record<string, unknown>;
  /** null: `line` is written as it is */
  key: FileKey | null;
}

/** Rows as physical lines: neighbours under one key in one block of at most `max`. */
export function sealRows(spec: LogFolder, context: string, rows: readonly RowToSeal[], max: number, sealed?: (lines: string[], originals: string[]) => void): string[] {
  const out: string[] = [];
  for (let i = 0; i < rows.length;) {
    const { key, line } = rows[i]!;
    if (!key) { out.push(line); i++; continue; }
    let end = i + 1;
    while (end < rows.length && end - i < max && rows[end]!.key?.keyId === key.keyId) end++;
    const run = rows.slice(i, end);
    const originals = run.map((row) => row.line);
    const lines = sealBlock(key, context, originals, run.map((row) => spec.projection(row.record)));
    sealed?.(lines, originals);
    out.push(...lines);
    i = end;
  }
  return out;
}

export interface RewriteKeys {
  /** The key a scope takes now, null while it does not open. */
  own(scope: ContentScope): FileKey | null;
  /** The workspace's, where a line waits for its own. */
  shared(): FileKey | null;
  byId(keyId: string): FileKey | null;
}

/** The lines of a log as a rewrite writes them, one for one. A line takes its
 * own key. While that is missing it keeps the key it has, or at a change of
 * hands (`handover`) waits under the workspace's if that opens. A line of a
 * conversation that is gone keeps its key too: the workspace never inherits
 * it. `keep.plain`: a line still waits, the log is looked at again. */
export function rewriteLines(spec: LogFolder, file: string, context: string, items: readonly LogItem[], keys: RewriteKeys, max: number, keep: { plain: boolean }, handover: boolean): string[] {
  const out: string[] = [];
  let run: RowToSeal[] = [];
  const flush = () => { out.push(...sealRows(spec, context, run, max)); run = []; };
  let shared: FileKey | null | undefined;
  let whole: { own: FileKey | null; gone: boolean } | undefined;
  const target = (record: Record<string, unknown>, now: FileKey | null): { key: FileKey | null; waits: boolean } => {
    let found = whole;
    if (!found) {
      const scope = spec.scope(record, file);
      found = { own: keys.own(scope), gone: placedOwner(scope) === null };
      if (spec.perFile) whole = found;
    }
    if (found.gone && now) return { key: now, waits: false };
    if (found.own) return { key: found.own, waits: false };
    if (handover) shared ??= keys.shared();
    return { key: (handover ? shared : null) ?? now, waits: true };
  };
  for (let i = 0; i < items.length;) {
    let end = i;
    while (end < items.length - 1 && !endsBlock(items[end]!.raw)) end++;
    const block = items.slice(i, end + 1);
    i = end + 1;
    let waits = false;
    let moves = false;
    const rows = block.map((item): RowToSeal => {
      // a plain line that is no JSON object is copied; a sealed one is sealed again, never opened to the disk
      const known = item.record !== null && typeof item.record === "object";
      if (item.original === null || (!known && item.keyId === null)) return { line: item.raw, record: {}, key: null };
      const now = item.keyId === null ? null : keys.byId(item.keyId);
      const record = known ? item.record! : {};
      const to = target(record, now);
      waits ||= to.waits;
      moves ||= to.key?.keyId !== now?.keyId;
      return { line: item.original, record, key: to.key };
    });
    keep.plain ||= waits;
    // nothing to gain yet: byte for byte
    if (waits && !moves) { flush(); out.push(...block.map((item) => item.raw)); } else run.push(...rows);
  }
  flush();
  return out;
}

/** The log files of `threads` and `bots`. */
export function transferredLogs(logs: readonly LogFolder[], threads: ReadonlySet<string>, bots: readonly string[]): string[] {
  const out: string[] = [];
  for (const spec of logs) {
    if (!spec.perFile) {
      for (const file of logFiles(spec, () => undefined)) {
        try { const text = readFileSync(file, "utf8"); if ([...threads].some((id) => text.includes(`"threadId":"${id}"`))) out.push(file); } catch { /* gone */ }
      }
      continue;
    }
    for (const id of new Set([...threads, ...bots])) {
      const file = join(spec.dir, `${id}.ndjson`);
      try {
        const scope = spec.scope({}, file);
        const theirs = ("thread" in scope && threads.has(scope.thread)) || ("bot" in scope && bots.includes(scope.bot));
        if (theirs && exactFileStat(lstatSync(file, { bigint: true })).isFile()) out.push(file);
      } catch { /* absent */ }
    }
  }
  return out;
}

const absent = (error: unknown) => (error as { code?: string }).code === "ENOENT";

function logFiles(spec: LogFolder, unreadable: (error: unknown) => void): string[] {
  let names: string[] = [];
  try { names = readdirSync(spec.dir); } catch (error) { if (!absent(error)) unreadable(error); }
  return names.filter((name) => /\.ndjson(\.\d+)?$/.test(name)).map((name) => join(spec.dir, name));
}

/** The keys each log file was last seen under: an unchanged file is not read again when a key waits. */
const keysSeen = new Map<string, { ino: string; size: number; mtimeMs: number; keyIds: ReadonlySet<string> }>();

function keysOfLog(file: string): ReadonlySet<string> {
  const stat = exactFileStat(lstatSync(file, { bigint: true }));
  if (!stat.isFile()) return new Set();
  const known = keysSeen.get(file);
  if (known && known.ino === stat.ino && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.keyIds;
  const keyIds = new Set(Array.from(readFileSync(file, "utf8").matchAll(/"sealed":"([^":]+):/g), (match) => match[1]!));
  keysSeen.set(file, { ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, keyIds });
  return keyIds;
}

const KEY_SCAN_BYTES = 1024 * 1024;

/** Reads ahead, off the event loop, what logsUnder asks of every log: it then opens only the ones written since. */
export async function readLogKeys(logs: readonly LogFolder[]): Promise<void> {
  const buffer = Buffer.allocUnsafe(KEY_SCAN_BYTES);
  for (const file of logs.flatMap((spec) => logFiles(spec, () => undefined))) {
    try {
      const handle = await openHandle(file, "r");
      try {
        const stat = exactFileStat(await handle.stat({ bigint: true }));
        const known = keysSeen.get(file);
        if (!stat.isFile() || (known && known.ino === stat.ino && known.size === stat.size && known.mtimeMs === stat.mtimeMs)) continue;
        const keyIds = new Set<string>();
        let carry = "";
        for (let position = 0; position < stat.size;) {
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
          if (!bytesRead) break;
          position += bytesRead;
          const text = carry + buffer.toString("latin1", 0, bytesRead);
          for (const match of text.matchAll(/"sealed":"([^":]+):/g)) keyIds.add(match[1]!);
          // a key id cut in two by the read
          carry = text.slice(-256);
        }
        keysSeen.set(file, { ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, keyIds });
      } finally { await handle.close(); }
    } catch { /* logsUnder reads it itself, and says so */ }
  }
}

/** The log files that hold a block under one of `keyIds` (`threads`: in these conversations' own logs and the shared
 * ones). Throws when a log cannot be read. */
export function logsUnder(logs: readonly LogFolder[], keyIds: ReadonlySet<string>, threads?: readonly string[]): string[] {
  if (!keyIds.size) return [];
  const files = logs.flatMap((spec) => logFiles(spec, (error) => { throw error; }).filter((file) => !threads || !spec.perFile || threads.includes(basename(file).replace(/\.ndjson(\.\d+)?$/, ""))));
  const there = new Set(files);
  if (!threads) for (const file of keysSeen.keys()) if (!there.has(file)) keysSeen.delete(file);
  return files.filter((file) => {
    try { return [...keysOfLog(file)].some((id) => keyIds.has(id)); } catch (error) { if (absent(error)) return false; throw error; }
  });
}

/** What of a log leaves the keys `doomed` before they are destroyed: the rows
 * that stay (a conversation or a bot that is there, and not `erased`'s). The
 * others leave with the key; in a block that moves, their lines are emptied.
 * `moving`: the keys the rewrite frees; `stuck`: the ones a row that stays
 * cannot leave now (`canMove`, or its key does not open). */
export function survivorsOf(spec: LogFolder, file: string, items: readonly LogItem[], doomed: ReadonlySet<string>, erased: string | null, opens: (keyId: string) => boolean, canMove: (scope: ContentScope) => boolean) {
  const out: LogItem[] = items.map((item) => ({ ...item, original: null, record: null }));
  const moving = new Set<string>();
  const stuck = new Set<string>();
  const stays = (scope: ContentScope) => { const owner = placedOwner(scope); return owner !== null && owner !== erased; };
  for (let end = 0; end < items.length; end++) {
    const last = parseBlockLine(items[end]!.raw)?.last;
    if (!last || !doomed.has(last.keyId) || last.n < 1) continue;
    // a log cut to its newest lines can start inside a block
    const start = Math.max(0, end + 1 - last.n);
    const cut = last.n - (end + 1 - start);
    const block = items.slice(start, end + 1);
    const locked = !opens(last.keyId);
    // the clear fields say whose a row is while its key is locked
    let clear: Array<Record<string, unknown> | null> = [];
    if (locked) { try { clear = JSON.parse(last.projection) as typeof clear; } catch { /* unknown: they stay */ } }
    // damaged: it does not open with its key either
    if (!locked && block.some((item) => item.original === null)) continue;
    const scopes = block.map((item, i) => spec.scope((locked ? clear[cut + i] : item.record) ?? {}, file));
    const keep = scopes.map(stays);
    if (!keep.includes(true)) continue;
    if (locked || !scopes.every((scope, i) => !keep[i] || canMove(scope))) { stuck.add(last.keyId); continue; }
    moving.add(last.keyId);
    block.forEach((item, i) => { out[start + i] = keep[i] ? item : { raw: "", original: null, record: null, keyId: null }; });
  }
  return { items: out, moving, stuck };
}

/** The rename itself on the disk, before the key of what it replaced goes. */
export function syncFolderOf(file: string): void {
  if (process.platform === "win32") return; // a folder does not open there
  const fd = openSync(dirname(file), "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
