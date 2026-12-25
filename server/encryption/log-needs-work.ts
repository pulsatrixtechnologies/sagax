// Whether a sealed log holds something the at-rest migration should rewrite
// (server/encryption/content-at-rest.ts), read in chunks from an offset. No
// key is opened here: the caller says which key ids the log's lines take now.
import { lstat, open as openHandle } from "node:fs/promises";

import { BLOCK_PREFIX, parseBlockLine } from "./content-file-crypto.ts";

/** A migration rewrites a log into blocks of this many records. */
export const BLOCK_COMPACT = 64;

/** The key ids a log's lines take now (encryption on). */
export interface LogKeys {
  /** A log with one key (a conversation's or a bot's own): that key, null while it is missing. */
  own?: string | null;
  /** A log of many conversations: the workspace's key, under which a row waits while its own is missing. */
  shared?: string | null;
  /** The key a row takes, from its clear fields: undefined for a row of the
   * workspace's own, null while that key is missing. */
  rowKey?(clear: Record<string, unknown>): string | null | undefined;
}

export async function* linesOfFrom(file: string, start: number, end: number): AsyncGenerator<{ line: string; complete: boolean }> {
  const handle = await openHandle(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let carry = "";
    for (let position = start; position < end;) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, end - position), position);
      if (!bytesRead) break;
      position += bytesRead;
      const parts = (carry + buffer.toString("utf8", 0, bytesRead)).split("\n");
      carry = parts.pop()!;
      for (const line of parts) yield { line, complete: true };
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (carry) yield { line: carry, complete: false };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** A block under the workspace's key in a log of many conversations: "ready"
 * when a row of it waits there and its own key is there now, "locked" while
 * that key is still missing. The rows' clear fields say whose they are. */
function waitingRows(keys: LogKeys, projection: string): "ready" | "locked" | null {
  let rows: unknown;
  try { rows = JSON.parse(projection); } catch { return null; }
  if (!Array.isArray(rows)) return null;
  let locked = false;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const own = keys.rowKey!(row as Record<string, unknown>);
    if (own === null) locked = true;
    else if (own !== undefined && own !== keys.shared) return "ready";
  }
  return locked ? "locked" : null;
}

/** Whether a log file still holds a plain record (on), small blocks to
 * gather (on, once idle), a block under another key (a thread's own log),
 * a row waiting under the workspace's key whose own is there now (a log of
 * many conversations), or a sealed line (off), from `offset`: the migration
 * only rewrites the files that need it. `locked`: a key is still missing, so
 * the pass comes back. */
export async function logNeedsWork(file: string, on: boolean, offset: number, idle: boolean, keys: LogKeys): Promise<{ needs: boolean; size: number; later?: boolean; locked?: boolean }> {
  let size = 0;
  try { size = (await lstat(file)).size; } catch { return { needs: false, size: 0 }; }
  if (size <= offset) return { needs: false, size };
  // its one key is not there yet: nothing of it can be sealed now
  if (on && keys.own === null) return { needs: false, size, locked: true };
  const want = on ? keys.own ?? null : null;
  const shared = on && keys.rowKey ? keys.shared ?? null : null;
  let waiting = false;
  let blocks = 0;
  let records = 0;
  try {
    let first = offset > 0;
    for await (const { line } of linesOfFrom(file, offset, size)) {
      // a check that starts mid-file skips its first (partial) line
      if (first) { first = false; continue; }
      if (!line) continue;
      const block = line.startsWith(BLOCK_PREFIX);
      if (!on && block) return { needs: true, size };
      if (on && !block && line.startsWith("{")) return { needs: true, size };
      if (on && block) {
        records++;
        const parsed = parseBlockLine(line);
        if (parsed?.last) {
          blocks++;
          if (want && parsed.last.keyId !== want) return { needs: true, size };
          if (shared && parsed.last.keyId === shared) {
            const rows = waitingRows(keys, parsed.last.projection);
            if (rows === "ready") return { needs: true, size };
            if (rows === "locked") waiting = true;
          }
        }
      }
    }
  } catch {
    return { needs: false, size: 0 };
  }
  // small blocks (a log appended a line at a time) are gathered once it is quiet
  const fragmented = on && records >= BLOCK_COMPACT && records / Math.max(1, blocks) < 16;
  if (fragmented) return { needs: idle, size, ...(idle ? {} : { later: true }) };
  return { needs: false, size, ...(waiting ? { locked: true } : {}) };
}
