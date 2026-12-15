// Guard: product-branch roots stay free of captures* (M-20261128-208, #5615).
// Durable capture proofs live on pr-assets/shared under path captures/, or
// outside the repo in an agent artifacts folder / tmpdir.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * Fixed allowlist of tracked root entries after removing captures.
 * ADDITIONAL-PERMISSION.md and LICENSES entered with the license layout of
 * #7955: the permission must sit next to the root LICENSE it completes (its
 * own text says so), and LICENSES holds the Apache License 2.0 text and the
 * inventory of the files that carry lines from the original project.
 */
export const ROOT_ALLOWLIST = [
  ".claude",
  ".dockerignore",
  ".env.example",
  ".fast-gate",
  ".gitattributes",
  ".github",
  ".gitignore",
  ".oxlintrc.json",
  "ADDITIONAL-PERMISSION.md",
  "AGENTS.md",
  "CLA.md",
  "CODE_OF_CONDUCT.md",
  "CONTRIBUTING.md",
  "Dockerfile",
  "LICENSE",
  "LICENSES",
  "LICENSING.md",
  "NOTICE",
  "README.fr.md",
  "README.md",
  "ROADMAP.md",
  "SECURITY.md",
  "SETUP_PROMPT.md",
  "TRADEMARKS.md",
  "android",
  "apps",
  "build",
  "business",
  "companion",
  "compose.yaml",
  "deploy",
  "docs",
  "electron",
  "electron-builder.yml",
  "engines.lock.json",
  "evals",
  "index.html",
  "install.sh",
  "ios",
  "knip.jsonc",
  "package.json",
  "page-reader.html",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "public",
  "scripts",
  "server",
  "shared",
  "skills",
  "src",
  "third_party",
  "tsconfig.json",
  "vite.config.ts",
  "vite.gallery.config.ts",
].sort();

const HINT =
  "Put captures on pr-assets/shared (path captures/) or in the agent's artifacts folder outside the repo.";

function trackedRootEntries(): string[] {
  // Index tree (write-tree) so a staged removal of captures is visible before
  // the commit lands; on a clean checkout this matches HEAD.
  const tree = execFileSync("git", ["write-tree"], { encoding: "utf8" }).trim();
  return execFileSync("git", ["ls-tree", "--name-only", tree], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .sort();
}

describe("repo root allowlist (#5615)", () => {
  it("tracks only the allowlisted root entries", () => {
    const tracked = trackedRootEntries();
    const unexpected = tracked.filter((name) => !ROOT_ALLOWLIST.includes(name));
    expect(
      unexpected,
      `Unexpected root entries: ${unexpected.join(", ") || "(none)"}. ${HINT}`,
    ).toEqual([]);
    const missing = ROOT_ALLOWLIST.filter((name) => !tracked.includes(name));
    expect(
      missing,
      `Missing expected root entries: ${missing.join(", ") || "(none)"}`,
    ).toEqual([]);
  });

  it("never tracks a root captures* entry", () => {
    const tracked = trackedRootEntries();
    const captures = tracked.filter((name) => name.startsWith("captures"));
    expect(
      captures,
      `Root captures* must not be tracked: ${captures.join(", ") || "(none)"}. ${HINT}`,
    ).toEqual([]);
  });
});
