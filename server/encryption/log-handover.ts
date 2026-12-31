// A transfer may span a restart. Discover outstanding blocks on disk before
// a key goes away, including monthly logs shared by multiple conversations.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseBlockLine } from "./content-file-crypto.ts";

export type ContentScope = { thread: string } | { bot: string } | { owner: string };

interface LogFolder {
  dir: string;
  perFile?: boolean;
  scope(record: Record<string, unknown>, file: string): ContentScope;
}

export function visitTransferredLogs(logs: readonly LogFolder[], threads: Set<string>, bots: readonly string[], visit: (file: string) => void): void {
  for (const spec of logs) {
    if (spec.perFile) {
      for (const id of new Set([...threads, ...bots])) {
        const file = join(spec.dir, `${id}.ndjson`);
        try {
          if (!lstatSync(file).isFile()) continue;
          const scope = spec.scope({}, file);
          if (("thread" in scope && threads.has(scope.thread)) || ("bot" in scope && bots.includes(scope.bot))) visit(file);
        } catch { /* absent or unavailable */ }
      }
    } else {
      visitMatching(spec, (text) => [...threads].some((id) => text.includes(`"threadId":"${id}"`)), visit);
    }
  }
}

function visitMatching(spec: LogFolder, matches: (text: string) => boolean, visit: (file: string) => void): void {
  let names: string[];
  try { names = readdirSync(spec.dir); } catch { return; }
  for (const name of names) {
    if (!/\.ndjson(\.\d+)?$/.test(name)) continue;
    const file = join(spec.dir, name);
    try {
      if (lstatSync(file).isFile() && matches(readFileSync(file, "utf8"))) visit(file);
    } catch { /* a missing file must not stop other transfers */ }
  }
}

export function visitExpiringLogs(logs: readonly LogFolder[], doomed: ReadonlySet<string>, visit: (file: string) => void): void {
  if (!doomed.size) return;
  const matches = (text: string) => text.split("\n").some((line) => {
    const last = parseBlockLine(line)?.last;
    return last && doomed.has(last.keyId);
  });
  for (const spec of logs) visitMatching(spec, matches, visit);
}

interface LogItem {
  raw: string;
  original: string | null;
  record: Record<string, unknown> | null;
}

// Only open blocks under expiring keys. An absent conversation can resolve
// to the workspace after roster removal, which is not proof of a transfer.
// In a split block leave the erased rows' positions empty. They must never
// enter the retry queue alongside their surviving neighbours.
export function transferredItems(lines: string[], doomed: ReadonlySet<string>, read: (i: number) => LogItem,
  moved: (record: Record<string, unknown>) => boolean): LogItem[] | null {
  const items: LogItem[] = lines.map((raw) => ({ raw, original: null, record: null }));
  let changed = false;
  for (let end = 0; end < lines.length; end++) {
    const last = parseBlockLine(lines[end]!)?.last;
    if (!last || !doomed.has(last.keyId) || last.n > end + 1) continue;
    const start = end + 1 - last.n;
    const block = Array.from({ length: last.n }, (_, i) => read(start + i));
    if (block.some((item) => !item.record)) continue;
    const keep = block.map((item) => moved(item.record!));
    if (!keep.some(Boolean)) continue;
    changed = true;
    block.forEach((item, i) => {
      items[start + i] = keep[i] ? item : { raw: "", original: null, record: null };
    });
  }
  return changed ? items : null;
}

// Key notifications also reach servers where periodic migration is off.
export class TransferredLogs extends Set<string> {
  retry(migrate: (file: string, on: boolean) => Promise<{ plainLeft: boolean }>): void {
    for (const file of this) {
      this.delete(file);
      void migrate(file, true).then(({ plainLeft }) => {
        if (plainLeft) this.add(file);
      }).catch(() => this.add(file));
    }
  }
}
