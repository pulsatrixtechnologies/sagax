// A transfer may span a restart. Discover outstanding blocks on disk before
// a key goes away, including monthly logs shared by multiple conversations.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ContentScope } from "./content-at-rest.ts";
import { parseBlockLine } from "./content-file-crypto.ts";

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
