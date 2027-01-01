import type { BigIntStats } from "node:fs";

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
