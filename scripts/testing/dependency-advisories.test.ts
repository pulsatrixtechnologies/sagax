// The packages whose security fixes a transitive range or an old lockfile
// could undo without a word: the lockfile holds no version of them under the
// release that carries the last fix known here. Raise a minimum with its
// package; drop an entry with the package.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const MINIMUM: Record<string, readonly [number, number, number]> = {
  "cross-spawn": [7, 1, 2],
  dompurify: [3, 5, 1],
  "js-yaml": [4, 3, 3],
  tar: [8, 2, 3],
};

function atLeast(version: string, minimum: readonly number[]): boolean {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false; // a prerelease comes before its release
  const parts = version.split(".").map(Number);
  const first = minimum.findIndex((part, index) => part !== parts[index]);
  return first < 0 || parts[first]! > minimum[first]!;
}

/** Every version of each package the lockfile resolves: `  name@1.2.3:`, quoted when scoped. */
function lockedVersions(lockfile: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const [, name, version] of lockfile.matchAll(/^ {2}'?((?:@[^/\s]+\/)?[^@\s']+)@(\d[^:'(]*)(?:\([^:]*)?'?:/gmu)) {
    found.set(name!, (found.get(name!) ?? new Set()).add(version!));
  }
  return found;
}

describe("the packages the app ships with", () => {
  const locked = lockedVersions(readFileSync(new URL("../../pnpm-lock.yaml", import.meta.url), "utf8"));

  it.each(Object.entries(MINIMUM))("holds no %s under its last fix", (name, minimum) => {
    const versions = [...locked.get(name) ?? []];
    expect(versions, "no longer in the lockfile: drop its entry").not.toEqual([]);
    expect(versions.filter((version) => !atLeast(version, minimum))).toEqual([]);
  });

  it("compares whole versions and counts a prerelease as older", () => {
    expect(["8.2.3", "8.2.10", "8.3.0", "9.0.0"].every((version) => atLeast(version, MINIMUM.tar!))).toBe(true);
    expect(["7.5.22", "8.0.99", "8.1.12", "8.2.2", "8.2.3-beta"].some((version) => atLeast(version, MINIMUM.tar!))).toBe(false);
    expect(["4.3.3", "4.3.10", "5.0.0"].every((version) => atLeast(version, MINIMUM["js-yaml"]!))).toBe(true);
    expect(["4.2.99", "4.3.2", "4.3.3-beta"].some((version) => atLeast(version, MINIMUM["js-yaml"]!))).toBe(false);
    expect([...lockedVersions("  tar@7.5.22:\n    x: 1\n\n  '@scope/tar@1.0.0':\n\n  tar@8.1.12: {}\n").get("tar")!]).toEqual(["7.5.22", "8.1.12"]);
  });
});
