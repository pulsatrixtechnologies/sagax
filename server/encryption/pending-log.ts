// Only serialized rows are retained. Never keep a writer's closure, an event
// object or a key alive. The key and projection are resolved again on retry.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeFileAtomic } from "../atomic.ts";
import { WORKSPACE_OWNER } from "./content-keys.ts";

const INITIAL_DELAY = 500;
const MAX_DELAY = 30_000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 4096;
/** `owner`: whose the line was while its conversation or bot was there. */
type Row = { line: string; owner: string; index?: number };
type Writer = {
  busy(file: string): boolean;
  forgotten(file: string): boolean;
  /** Whose the line is now; null: its conversation or bot is gone. */
  owner(file: string, line: string): string | null;
  /** One physical line per row, empty while its key is missing. */
  seal(file: string, rows: readonly { line: string; owner: string }[]): string[];
  /** `data` was appended (an empty line where a row still waits). */
  appended(file: string, lines: string[], data: string): void;
  /** These lines are in the file now, appended or in the place kept for them. */
  landed(file: string, lines: string[]): void;
};
const cost = (file: string, line: string) => 2 * (file.length + line.length);

export class PendingLog {
  private files = new Map<string, Row[]>();
  private bytes = 0;
  private count = 0;
  private delay = INITIAL_DELAY;
  private timer?: NodeJS.Timeout;

  private readonly writer: Writer;
  constructor(writer: Writer) { this.writer = writer; }

  forget(file: string): void {
    const rows = this.files.get(file);
    if (!rows) return;
    this.release(file, rows);
  }

  clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.delay = INITIAL_DELAY;
    this.files.clear();
    this.bytes = this.count = 0;
  }

  private hold(file: string, row: Row): boolean {
    const size = cost(file, row.line);
    if (this.count >= MAX_ROWS || this.bytes + size > MAX_BYTES) return false;
    this.bytes += size;
    this.count++;
    const rows = this.files.get(file) ?? [];
    rows.push(row);
    this.files.set(file, rows);
    this.schedule();
    return true;
  }

  // A later append to the same log must not overtake a waiting append.
  append(file: string, lines: readonly string[], seal: () => string[]): string[] | null {
    if (!this.files.has(file)) {
      const result = seal();
      if (!result.includes("")) return result;
    }
    let dropped = false;
    for (const line of lines) if (!this.hold(file, { line, owner: this.ownerOf(file, line) ?? WORKSPACE_OWNER })) dropped = true;
    return dropped ? null : [];
  }

  /** Null too while it cannot be told (a server still starting): the row waits all the same. */
  private ownerOf(file: string, line: string): string | null {
    try { return this.writer.owner(file, line); } catch { return null; }
  }

  /** Something changed hands: a row is its new owner's from now on. */
  refresh(): void {
    for (const [file, rows] of this.files) for (const row of rows) row.owner = this.ownerOf(file, row.line) ?? row.owner;
  }

  /** What waits of an erased person goes, their conversations gone or not. */
  discard(owner: string): void {
    this.refresh();
    for (const [file, rows] of this.files) {
      const removed = rows.filter((row) => row.owner === owner);
      if (removed.length) this.release(file, removed);
    }
  }

  scrub(dir: string, change: (line: string) => string | null): void {
    for (const [file, rows] of this.files) {
      if (dirname(file) !== dir) continue;
      for (const row of rows) {
        const next = change(row.line);
        if (next !== null) {
          this.bytes += cost(file, next) - cost(file, row.line);
          row.line = next;
        }
      }
    }
  }

  wake(): void {
    this.delay = INITIAL_DELAY;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.files.size) this.schedule();
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      for (const [file, rows] of this.files) {
        try {
          if (this.writer.forgotten(file)) this.forget(file);
          else if (!this.writer.busy(file)) this.drain(file, rows);
        } catch { /* keep the bounded queue for a later retry */ }
      }
      if (this.files.size) {
        this.delay = Math.min(this.delay * 2, MAX_DELAY);
        this.schedule();
      } else this.delay = INITIAL_DELAY;
    }, this.delay);
    this.timer.unref();
  }

  private drain(file: string, rows: Row[]): void {
    const slots = rows.filter((row) => row.index !== undefined);
    if (slots.length) {
      if (!existsSync(file)) return this.forget(file);
      // Slots need independent blocks: intervening rows can belong to other keys.
      const ready = slots.map((row) => ({ row, sealed: this.writer.seal(file, [row])[0] }))
        .filter(({ sealed }) => sealed);
      if (ready.length) {
        const disk = readFileSync(file, "utf8").split("\n");
        const placed = ready.filter(({ row }) => disk[row.index!] === "");
        for (const { row, sealed } of placed) disk[row.index!] = sealed!;
        writeFileAtomic(file, disk.join("\n"), { mode: 0o600 });
        this.release(file, ready.map(({ row }) => row));
        this.writer.landed(file, placed.map(({ row }) => row.line));
      }
    }
    const appends = rows.filter((row) => row.index === undefined);
    if (!appends.length) return;
    const lines = appends.map((row) => row.line);
    const sealed = this.writer.seal(file, appends);
    if (!sealed.some(Boolean)) return;
    // Different owners can recover independently in a monthly log. Leave
    // empty slots for those still waiting, preserving the original order.
    const partial = sealed.includes("");
    const first = partial && existsSync(file) ? readFileSync(file, "utf8").split("\n").length - 1 : 0;
    const data = sealed.join("\n") + "\n";
    appendFileSync(file, data, { mode: 0o600 });
    appends.forEach((row, i) => { if (!sealed[i]) row.index = first + i; });
    this.release(file, appends.filter((row) => row.index === undefined));
    this.writer.appended(file, lines.map((line, i) => sealed[i] ? line : ""), data);
    this.writer.landed(file, lines.filter((_line, i) => sealed[i]));
  }

  private release(file: string, done: Row[]): void {
    const written = new Set(done);
    const remaining = this.files.get(file)!.filter((row) => !written.has(row));
    if (remaining.length) this.files.set(file, remaining);
    else this.files.delete(file);
    this.count -= done.length;
    if (!this.count) this.wake();
    for (const row of done) this.bytes -= cost(file, row.line);
  }
}
