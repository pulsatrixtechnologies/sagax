// Guard: no child process in shipped code or build scripts runs through a
// shell. A `shell: true` (or a shell toggled per platform) spawn option hands
// every argument to a shell that re-interprets quoting and metacharacters the
// caller never asked about. Every spawner resolves Windows .cmd/.bat shims to
// the real executable instead (server/env-path.ts): Node throws EINVAL on a
// .cmd spawn without shell:true, so resolveCliSpawn parses the shim down to
// the .exe or node script it wraps.
//
// Files that legitimately cross the line are listed with their reason below;
// everything else under server/, src/, electron/, business/ and scripts/ must
// spawn without a shell. Test files and vendored code are out of scope.
import { execFileSync } from "node:child_process";
import { hostTimeout } from "../../server/testing/host-timeout.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const CODE = /\.(?:[cm]?[jt]sx?)$/;
const SCOPED = /^(?:server|src|electron|business|scripts)\//;
// `shell: true` or `shell: process.platform ...` as a spawn option.
const SHELL_OPTION = /shell:\s*(?:true|process\.platform)\b/;
// Deliberate exceptions, each with its reason.
const ALLOWED: Record<string, string> = {
  // runs an arbitrary command line the developer handed the bisect tool; the
  // shell is the tool.
  "scripts/stability/bisect.mjs": "bisect run executes a developer-supplied command line",
};

function tracked(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\0")
    .filter((file) => file && CODE.test(file) && SCOPED.test(file));
}

function inScope(file: string): boolean {
  if (file in ALLOWED) return false;
  if (file.endsWith(".test.ts") || file.endsWith(".test.mjs") || file.endsWith(".test.tsx")) return false;
  if (file.startsWith("server/testing/") || file.startsWith("scripts/testing/")) return false;
  if (file.split("/").includes("vendor")) return false;
  return true;
}

/** The non-comment lines of a file that pass a shell option to a spawn. */
export function shellSpawnLines(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
    // a `shell: true` on a computer registration is a capability flag, not a spawn
    .filter((line) => !/capabilities/.test(line))
    .filter((line) => SHELL_OPTION.test(line));
}

describe("no child process spawns through a shell", () => {
  it("build scripts and shipped code spawn without a shell option", { timeout: hostTimeout(120_000) }, () => {
    const offenders: string[] = [];
    for (const file of tracked()) {
      if (!inScope(file)) continue;
      const text = readFileSync(join(root, file), "utf8");
      for (const line of shellSpawnLines(text)) offenders.push(`${file}: ${line.trim()}`);
    }
    expect(offenders).toEqual([]);
  });
});
