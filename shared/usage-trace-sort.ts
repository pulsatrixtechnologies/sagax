// Order of the per-job usage traces. The server sorts the capped period
// before it pages; an older server that still returns the whole list is
// sorted here by the client with the same rules. Default is newest first,
// which is what the list did before a column could be clicked.

export type UsageTraceSortKey = "recent" | "cost" | "duration" | "bot" | "source";
export type UsageTraceSortDir = "asc" | "desc";

export interface UsageTraceSort {
  key: UsageTraceSortKey;
  dir: UsageTraceSortDir;
}

/** The fields both the server job and the client job already carry. */
export interface UsageTraceSortable {
  botName: string;
  triggerLabel: string;
  lastAt: string;
  firstAt: string;
  costUsd: number | null;
  durationMs: number;
  timedTurns: number;
}

const KEYS = new Set<string>(["recent", "cost", "duration", "bot", "source"]);

/** First click: cost and duration open on the largest, bot and source on A to Z. */
export function naturalTraceSortDir(key: Exclude<UsageTraceSortKey, "recent">): UsageTraceSortDir {
  return key === "bot" || key === "source" ? "asc" : "desc";
}

/** Absent, empty, or the default newest-first: the caller keeps today's order. */
export function parseTraceSort(sortRaw: string | null, dirRaw: string | null): UsageTraceSort | undefined {
  if ((sortRaw === null || sortRaw === "") && (dirRaw === null || dirRaw === "")) return undefined;
  const key: UsageTraceSortKey = KEYS.has(sortRaw ?? "") ? sortRaw as UsageTraceSortKey : "recent";
  const dir: UsageTraceSortDir = dirRaw === "asc" || dirRaw === "desc" ? dirRaw : (key === "recent" ? "desc" : naturalTraceSortDir(key));
  if (key === "recent" && dir === "desc") return undefined;
  return { key, dir };
}

export function isDefaultTraceSort(sort: UsageTraceSort | undefined): boolean {
  return !sort || (sort.key === "recent" && sort.dir === "desc");
}

/** First click uses the column's natural direction, the second flips it,
 * the third returns to newest first. */
export function nextTraceSort(current: UsageTraceSort, key: Exclude<UsageTraceSortKey, "recent">): UsageTraceSort {
  const natural = naturalTraceSortDir(key);
  if (current.key !== key) return { key, dir: natural };
  if (current.dir === natural) return { key, dir: natural === "asc" ? "desc" : "asc" };
  return { key: "recent", dir: "desc" };
}

const newestFirst = (a: UsageTraceSortable, b: UsageTraceSortable): number =>
  b.lastAt.localeCompare(a.lastAt) || b.firstAt.localeCompare(a.firstAt);

/** Missing values stay last whichever way the column points. A tie keeps
 * the newest job first so the order does not jump between pages. */
function missingLast(aMissing: boolean, bMissing: boolean, tie: number): number | null {
  if (!aMissing && !bMissing) return null;
  if (aMissing && bMissing) return tie;
  return aMissing ? 1 : -1;
}

export function compareUsageTraces(a: UsageTraceSortable, b: UsageTraceSortable, sort: UsageTraceSort): number {
  const tie = newestFirst(a, b);
  if (sort.key === "recent") return sort.dir === "asc" ? -tie : tie;
  const sign = sort.dir === "asc" ? 1 : -1;
  if (sort.key === "cost") {
    const missing = missingLast(a.costUsd === null, b.costUsd === null, tie);
    if (missing !== null) return missing;
    const diff = (a.costUsd as number) - (b.costUsd as number);
    return diff === 0 ? tie : diff * sign;
  }
  if (sort.key === "duration") {
    const missing = missingLast(a.timedTurns === 0, b.timedTurns === 0, tie);
    if (missing !== null) return missing;
    const diff = a.durationMs - b.durationMs;
    return diff === 0 ? tie : diff * sign;
  }
  const left = sort.key === "bot" ? a.botName : a.triggerLabel;
  const right = sort.key === "bot" ? b.botName : b.triggerLabel;
  const diff = left.localeCompare(right, "en", { sensitivity: "base" });
  return diff === 0 ? tie : diff * sign;
}

export function sortUsageTraces<T extends UsageTraceSortable>(jobs: readonly T[], sort: UsageTraceSort): T[] {
  return [...jobs].sort((a, b) => compareUsageTraces(a, b, sort));
}
