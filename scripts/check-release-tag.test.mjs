import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { previousTag } from "./check-release-notes-coverage.mjs";
import { checkReleaseTag } from "./check-release-tag.mjs";

const MAIN = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ON_MAIN = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const OFF_MAIN = "cccccccccccccccccccccccccccccccccccccccc";

function gitStub(map, options = {}) {
  const fail = options.fail ?? new Set();
  return (args) => {
    const key = args.join(" ");
    if (fail.has(key)) {
      const error = new Error(`failed: ${key}`);
      error.stderr = `fatal: ${key}`;
      throw error;
    }
    if (args[0] === "rev-parse" && args[1] === "HEAD^{commit}") return map.head;
    if (args[0] === "rev-parse" && args[1] === "origin/main^{commit}") return map.main;
    if (args[0] === "rev-parse" && typeof args[1] === "string" && args[1].endsWith("^{commit}")) {
      const name = args[1].slice(0, -"^{commit}".length);
      if (map[name]) return map[name];
    }
    if (args[0] === "merge-base" && args[1] === "--is-ancestor") {
      const commit = args[2];
      if (map.ancestors?.includes(commit)) return "";
      const error = new Error("not an ancestor");
      error.stderr = "";
      throw error;
    }
    if (args[0] === "for-each-ref" && args.includes("--points-at")) return map.remoteRefs ?? "";
    if (args[0] === "show" && typeof args[1] === "string" && args[1].endsWith(":package.json")) {
      if (map.packageJson == null) {
        const error = new Error("missing package.json");
        error.stderr = "fatal: path package.json does not exist";
        throw error;
      }
      return map.packageJson;
    }
    if (args[0] === "tag" && args[1] === "--list") return (map.tags ?? []).join("\n");
    throw new Error(`unexpected git ${key}`);
  };
}

const VERSION = "0.8.215";
const PREVIOUS = "pulsa-v0.8.214";
const PACKAGE_JSON = JSON.stringify({ name: "sagax", forkVersion: VERSION });

function shortBranchGit(extra) {
  return gitStub({
    head: OFF_MAIN,
    main: MAIN,
    ancestors: extra.ancestors ?? [],
    remoteRefs: extra.remoteRefs,
    packageJson: extra.packageJson ?? PACKAGE_JSON,
    tags: extra.tags,
  });
}

describe("checkReleaseTag", () => {
  it("accepts a commit that is already an ancestor of origin/main", () => {
    const result = checkReleaseTag({
      git: gitStub({
        head: ON_MAIN,
        main: MAIN,
        ancestors: [ON_MAIN, MAIN],
      }),
    });
    expect(result).toEqual({ ok: true, commit: ON_MAIN, base: MAIN });
  });

  it("refuses a release-branch tip that is not on main's history", () => {
    const result = checkReleaseTag({
      git: gitStub({
        head: OFF_MAIN,
        main: MAIN,
        ancestors: [MAIN],
      }),
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain(OFF_MAIN);
    expect(result.message).toContain("not an ancestor of origin/main");
    expect(result.message).toContain("Squash-merge the release PR into main first");
    expect(result.message).toContain("issue #1709");
  });

  it("tells the operator to fetch when origin/main is missing", () => {
    const result = checkReleaseTag({
      git: gitStub(
        { head: ON_MAIN, main: MAIN },
        { fail: new Set(["rev-parse origin/main^{commit}"]) },
      ),
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("git fetch origin main");
  });

  it("checks an explicit commit against a custom base", () => {
    const other = "dddddddddddddddddddddddddddddddddddddddd";
    const result = checkReleaseTag({
      commit: other,
      base: "origin/release",
      git: gitStub({
        [other]: other,
        "origin/release": MAIN,
        ancestors: [other],
      }),
    });
    expect(result).toEqual({ ok: true, commit: other, base: MAIN });
  });

  it("accepts the pushed head of release/<version> when it descends from the previous tag", () => {
    const result = checkReleaseTag({
      git: shortBranchGit({
        ancestors: [PREVIOUS],
        remoteRefs: [
          "refs/remotes/origin/release/0.8.215-hotfix",
          "refs/remotes/origin/release/0.8.215",
        ].join("\n"),
        tags: ["pulsa-v0.8.200", PREVIOUS, "pulsa-v0.8.215", "pulsa-v0.9.0", "pulsa-v0.8"],
      }),
    });
    expect(result).toEqual({
      ok: true,
      commit: OFF_MAIN,
      base: MAIN,
      branch: "release/0.8.215",
      previousTag: PREVIOUS,
    });
  });

  it("accepts the pushed head of release/<version>-<word>", () => {
    const result = checkReleaseTag({
      git: shortBranchGit({
        ancestors: [PREVIOUS],
        remoteRefs: "refs/remotes/origin/release/0.8.215-hotfix",
        tags: [PREVIOUS],
      }),
    });
    expect(result).toEqual({
      ok: true,
      commit: OFF_MAIN,
      base: MAIN,
      branch: "release/0.8.215-hotfix",
      previousTag: PREVIOUS,
    });
  });

  it("refuses a branch whose name is not a short release branch", () => {
    const result = checkReleaseTag({
      git: shortBranchGit({
        remoteRefs: [
          "refs/heads/release/0.8.215",
          "refs/remotes/origin/fix/cut-the-release",
          "refs/remotes/origin/release/v0.8.215",
        ].join("\n"),
      }),
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("not an ancestor of origin/main");
    expect(result.message).toContain("Squash-merge the release PR into main first");
    expect(result.message).toContain("release/<forkVersion>");
    expect(result.message).toContain("issue #1709");
  });

  it("refuses a release branch that does not descend from the previous published tag", () => {
    const result = checkReleaseTag({
      git: shortBranchGit({
        ancestors: ["pulsa-v0.8.200"],
        remoteRefs: "refs/remotes/origin/release/0.8.215",
        tags: ["pulsa-v0.8.200", PREVIOUS, "pulsa-v0.9.0"],
      }),
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain(PREVIOUS);
    expect(result.message).toContain("not an ancestor");
    expect(result.message).toContain("previous published tag");
    expect(result.message).toContain("Merge the short release branch");
    expect(result.message).toContain("into main");
    expect(result.message).toContain("version files");
    expect(result.message).not.toContain("pulsa-v0.8.200");
  });

  it("refuses a main ancestor when the previous published tag is not in its history", () => {
    const result = checkReleaseTag({
      git: gitStub({
        head: ON_MAIN,
        main: MAIN,
        ancestors: [ON_MAIN, MAIN],
        packageJson: PACKAGE_JSON,
        tags: [PREVIOUS, "pulsa-v0.8.200"],
      }),
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain(ON_MAIN);
    expect(result.message).toContain(PREVIOUS);
    expect(result.message).toContain("not an ancestor");
    expect(result.message).toContain("Merge the short release branch");
    expect(result.message).toContain("into main");
    expect(result.message).toContain("version files");
    expect(result.message).not.toContain("pulsa-v0.8.200");
  });

  it("accepts a main ancestor that descends from the previous published tag", () => {
    const result = checkReleaseTag({
      git: gitStub({
        head: ON_MAIN,
        main: MAIN,
        ancestors: [ON_MAIN, MAIN, PREVIOUS],
        packageJson: PACKAGE_JSON,
        tags: ["pulsa-v0.8.200", PREVIOUS, "pulsa-v0.9.0"],
      }),
    });
    expect(result).toEqual({ ok: true, commit: ON_MAIN, base: MAIN });
  });

  it("refuses a release branch whose version is not forkVersion", () => {
    const result = checkReleaseTag({
      git: shortBranchGit({
        remoteRefs: "refs/remotes/origin/release/0.8.216-hotfix",
        tags: [PREVIOUS],
      }),
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("release/0.8.216-hotfix");
    expect(result.message).toContain(VERSION);
    expect(result.message).toContain("does not match the version in the branch name");
    expect(result.message).toContain("release/0.8.215");
  });
});

const repos = [];
afterAll(() => {
  for (const repo of repos.splice(0)) rmSync(repo, { recursive: true, force: true });
});

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function writeRepoFile(repo, path, text) {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function commitAll(repo, message) {
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", message);
}

function packageAt(forkVersion) {
  return `${JSON.stringify({ name: "sagax", version: "0.1.107", forkVersion }, null, 2)}\n`;
}

describe("a short release comes back onto main before the next cut", () => {
  it("refuses the next cut until the short branch is merged, then accepts it", () => {
    const repo = mkdtempSync(join(tmpdir(), "sagax-short-release-"));
    repos.push(repo);
    git(repo, "init", "-q", "-b", "main");
    git(repo, "config", "user.email", "test@example.invalid");
    git(repo, "config", "user.name", "Test");
    git(repo, "config", "commit.gpgsign", "false");

    writeRepoFile(repo, "package.json", packageAt("0.8.214"));
    commitAll(repo, "release: Sagax 0.8.214");
    git(repo, "tag", "pulsa-v0.8.214");

    git(repo, "branch", "release/0.8.215");
    git(repo, "checkout", "-q", "release/0.8.215");
    writeRepoFile(repo, "package.json", packageAt("0.8.215"));
    writeRepoFile(repo, "src/chat.ts", "export {};\n");
    commitAll(repo, "fix(chat): keep the draft (#8010)");
    git(repo, "tag", "pulsa-v0.8.215");
    const releaseHead = git(repo, "rev-parse", "HEAD").trim();

    git(repo, "checkout", "-q", "main");
    writeRepoFile(repo, "src/other.ts", "export {};\n");
    commitAll(repo, "feat(memory): a search field (#8020)");
    const beforeCut = git(repo, "rev-parse", "HEAD").trim();

    writeRepoFile(repo, "package.json", packageAt("0.8.216"));
    writeRepoFile(repo, "docs/releases/0.8.216.md", "notes\n");
    commitAll(repo, "release: Sagax 0.8.216");
    git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(repo, "update-ref", "refs/remotes/origin/release/0.8.215", releaseHead);

    const blocked = checkReleaseTag({ cwd: repo });
    expect(blocked.ok).toBe(false);
    expect(blocked.message).toContain("pulsa-v0.8.215");
    expect(blocked.message).toContain("Merge the short release branch");
    expect(blocked.message).toContain("version files");

    const skipped = previousTag({ version: "0.8.216", to: "HEAD", cwd: repo });
    expect(skipped.ok).toBe(false);
    expect(skipped.message).toContain("pulsa-v0.8.215");
    expect(skipped.message).toContain("release/0.8.215");
    expect(skipped.message).not.toContain("pulsa-v0.8.214");

    git(repo, "reset", "-q", "--hard", beforeCut);
    git(repo, "merge", "-q", "--no-ff", "-m", "Merge release/0.8.215 into main", "release/0.8.215");
    writeRepoFile(repo, "package.json", packageAt("0.8.216"));
    writeRepoFile(repo, "docs/releases/0.8.216.md", "notes\n");
    commitAll(repo, "release: Sagax 0.8.216");
    git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");

    const allowed = checkReleaseTag({ cwd: repo });
    expect(allowed.ok).toBe(true);
    expect(allowed.branch).toBeUndefined();
    const covered = previousTag({ version: "0.8.216", to: "HEAD", cwd: repo });
    expect(covered).toEqual({ ok: true, tag: "pulsa-v0.8.215" });
  }, 30_000);
});
