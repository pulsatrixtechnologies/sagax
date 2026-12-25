// #10505: every *.guard.test.ts file of the repository runs in the gate list
// (discovered by name pattern in guard-tests.mjs) or is named in
// GUARD_EXCLUSIONS with its reason and its time. This test fails when a
// guard file exists that the list neither runs nor excludes, and when an
// exclusion is stale or missing its reason or time.
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { GUARD_EXCLUSIONS, existingGuardTests } from "./guard-tests.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** An independent walk: skips only node_modules and .git, so a guard file in
 * a directory the list's own walk skips is still found and fails here. */
function guardFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      if (!entry.isFile() && !entry.isDirectory()) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(rel, rel);
      else if (rel.endsWith(".guard.test.ts")) found.push(rel);
    }
  };
  walk("", "");
  return found.sort();
}

describe("guard list coverage (#10505)", () => {
  it("runs every *.guard.test.ts file or excludes it by name", () => {
    const listed = existingGuardTests(ROOT);
    const uncovered = guardFiles(ROOT).filter((file) => !listed.includes(file) && !GUARD_EXCLUSIONS[file]);
    expect(uncovered, "guard files the list neither runs nor excludes").toEqual([]);
  });

  it("keeps every exclusion on a file that exists, with its reason and its time", () => {
    for (const [file, entry] of Object.entries(GUARD_EXCLUSIONS)) {
      expect(existsSync(join(ROOT, file)), `stale exclusion: ${file}`).toBe(true);
      expect(typeof entry.reason, `${file} needs a reason`).toBe("string");
      expect(typeof entry.seconds, `${file} needs its time`).toBe("number");
    }
  });
});