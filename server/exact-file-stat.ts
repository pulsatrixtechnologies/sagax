import { statSync, type BigIntStats, type Stats } from "node:fs";

// Match node:fs by converting the seconds and the fractional part separately.
export function statMilliseconds(ns: bigint): number {
  const fraction = (ns % 1_000_000_000n + 1_000_000_000n) % 1_000_000_000n;
  return Number((ns - fraction) / 1_000_000_000n) * 1000 + Number(fraction) / 1e6;
}

// Keep identifiers lossless through JSON caches. Buffer lengths, modes and
// fractional millisecond timestamps retain the units used by the fs APIs.
export function exactFileStat(stat: BigIntStats) {
  return {
    dev: String(stat.dev),
    ino: String(stat.ino),
    size: Number(stat.size),
    mode: Number(stat.mode),
    nlink: Number(stat.nlink),
    mtimeNs: String(stat.mtimeNs),
    mtimeMs: statMilliseconds(stat.mtimeNs),
    ctimeMs: statMilliseconds(stat.ctimeNs),
    atimeMs: statMilliseconds(stat.atimeNs),
    isFile: () => stat.isFile(),
  };
}

export type ExactFileStat = ReturnType<typeof exactFileStat>;

export function sameFileVersion(a: ExactFileStat, b: ExactFileStat): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs;
}

/** A directory listing can round a large file id. Check the exact id only
 * for a possible cache hit, without reopening the file to read its header. */
export function matchesListedFile(
  path: string,
  listed: Pick<Stats, "ino" | "size" | "mtimeMs">,
  cached: Pick<ExactFileStat, "ino" | "size" | "mtimeMs" | "ctimeMs">,
): boolean {
  if (cached.size !== listed.size || cached.mtimeMs !== listed.mtimeMs) return false;
  if (Number.isSafeInteger(listed.ino)) return cached.ino === String(listed.ino);
  try {
    const current = exactFileStat(statSync(path, { bigint: true }));
    return cached.ino === current.ino && cached.size === current.size && cached.mtimeMs === current.mtimeMs && cached.ctimeMs === current.ctimeMs;
  } catch {
    return false;
  }
}
