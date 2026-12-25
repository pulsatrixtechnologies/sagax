// A Sagax release tag (pulsa-vX.Y.Z) must point at one of two commits:
// an ancestor of origin/main that descends from the previous published tag,
// or the pushed head of a short release branch named release/<forkVersion>
// or release/<forkVersion>-<word>. That head must descend from the previous
// published tag. After the tag is published, the short branch is merged into
// main before the next cut, so the repairs and the tag are ancestors of main.
// Any other commit is refused.
//
// Tagging a commit outside both leaves the tag off the history tools walk
// (issue #1709). Run before `gh release create` (docs/releasing.md).
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compareVersions } from "./release-versions.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/i;
const VERSION = /^\d+\.\d+\.\d+$/;
const RELEASE_REF = /^refs\/remotes\/([^/]+)\/release\/(\d+\.\d+\.\d+)(?:-([A-Za-z0-9]+))?$/;
const PUBLISHED_TAG = /^pulsa-v(\d+)\.(\d+)\.(\d+)$/;

/**
 * @param {string[]} args
 * @param {{ cwd?: string }} [options]
 * @returns {string}
 */
function defaultGit(args, options = {}) {
  return execFileSync("git", args, {
    cwd: options.cwd,
    encoding: "utf8",
    timeout: 30_000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/**
 * @param {string} ref
 * @returns {{ remote: string, version: string, word: string | null, name: string } | null}
 */
function parseReleaseRef(ref) {
  const match = RELEASE_REF.exec(ref.trim());
  if (!match) return null;
  const version = match[2];
  const word = match[3] || null;
  return {
    remote: match[1],
    version,
    word,
    name: word ? `release/${version}-${word}` : `release/${version}`,
  };
}

/**
 * Prefer the exact release/<version> name, and origin over another remote.
 * @param {{ remote: string, word: string | null, name: string }[]} branches
 */
function pickBranch(branches) {
  const rank = (branch) => (branch.word ? 2 : 0) + (branch.remote === "origin" ? 0 : 1);
  return [...branches].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))[0];
}

/**
 * @param {(args: string[]) => string} run
 * @param {string} sha
 */
function listReleaseBranches(run, sha) {
  let raw;
  try {
    raw = run(["for-each-ref", "--points-at", sha, "--format=%(refname)", "refs/remotes"]);
  } catch (error) {
    return {
      ok: false,
      message: `Cannot tag: could not list remote branches at ${sha} (${error.message}). Fetch first: git fetch origin.`,
    };
  }
  const branches = raw.split("\n").map(parseReleaseRef).filter((branch) => branch !== null);
  return { ok: true, branches };
}

/**
 * @param {(args: string[]) => string} run
 * @param {string} sha
 */
function readForkVersion(run, sha) {
  let text;
  try {
    text = run(["show", `${sha}:package.json`]);
  } catch (error) {
    return { ok: false, message: `Cannot tag: could not read package.json at ${sha} (${error.message}).` };
  }
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    return { ok: false, message: `Cannot tag: package.json at ${sha} is not valid JSON.` };
  }
  const version = pkg && typeof pkg === "object" ? pkg.forkVersion : undefined;
  if (typeof version !== "string" || !VERSION.test(version)) {
    return {
      ok: false,
      message: `Cannot tag: package.json forkVersion at ${sha} must be X.Y.Z (got ${JSON.stringify(version ?? "")}).`,
    };
  }
  return { ok: true, version };
}

/**
 * The greatest pulsa-v tag strictly below `version`. Unlike the notes coverage
 * helper, a tag that is not an ancestor is not skipped: the short branch must
 * descend from this one.
 * @param {(args: string[]) => string} run
 * @param {string} version
 */
function previousPublishedTag(run, version) {
  let raw;
  try {
    raw = run(["tag", "--list", "pulsa-v*"]);
  } catch (error) {
    return { ok: false, message: `Cannot tag: could not list pulsa-v tags (${error.message}).` };
  }
  const below = raw.split("\n").map((line) => line.trim()).filter(Boolean).flatMap((tag) => {
    const match = PUBLISHED_TAG.exec(tag);
    if (!match) return [];
    return [{ tag, version: `${match[1]}.${match[2]}.${match[3]}` }];
  }).filter((entry) => compareVersions(entry.version, version) < 0)
    .sort((a, b) => compareVersions(b.version, a.version));
  if (!below.length) {
    return {
      ok: false,
      kind: "no-previous",
      message: `Cannot tag: no published pulsa-v tag is older than ${version}. A short release branch has to descend from the previous published tag. Tag an ancestor of origin/main, or fetch the tags.`,
    };
  }
  return { ok: true, tag: below[0].tag };
}

/**
 * A commit on main still has to descend from the previous published tag.
 * Copying the version files back does not make that tag an ancestor.
 * No published tag yet: nothing to bring back.
 * @param {(args: string[]) => string} run
 * @param {string} sha
 * @param {string} base
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
function mainCarriesPreviousTag(run, sha, base) {
  let raw;
  try {
    raw = run(["tag", "--list", "pulsa-v*"]);
  } catch (error) {
    return { ok: false, message: `Cannot tag: could not list pulsa-v tags (${error.message}).` };
  }
  if (!raw.trim()) return { ok: true };

  const versionAt = readForkVersion(run, sha);
  if (!versionAt.ok) return versionAt;
  const previous = previousPublishedTag(run, versionAt.version);
  if (!previous.ok) {
    if (previous.kind === "no-previous") return { ok: true };
    return { ok: false, message: previous.message };
  }
  try {
    run(["merge-base", "--is-ancestor", previous.tag, sha]);
    return { ok: true };
  } catch {
    return {
      ok: false,
      message: [
        `Cannot tag: ${sha} is an ancestor of ${base}, but ${previous.tag} is not an ancestor of that commit.`,
        `Merge the short release branch that carries ${previous.tag} into main before the next cut, so the repair commits and ${previous.tag} are ancestors of main.`,
        "Copying only the version files and the notes leaves the repairs and the tag off main.",
      ].join(" "),
    };
  }
}

/**
 * @param {(args: string[]) => string} run
 * @param {string} sha
 * @returns {{ ok: true, branch: string, previousTag: string } | { ok: false, kind?: string, message?: string }}
 */
function checkShortReleaseBranch(run, sha) {
  const listed = listReleaseBranches(run, sha);
  if (!listed.ok) return listed;
  if (!listed.branches.length) return { ok: false, kind: "none" };

  const versionAt = readForkVersion(run, sha);
  if (!versionAt.ok) return versionAt;

  const matching = listed.branches.filter((branch) => branch.version === versionAt.version);
  if (!matching.length) {
    const names = listed.branches.map((branch) => branch.name).join(", ");
    return {
      ok: false,
      kind: "version",
      message: [
        `Cannot tag: ${sha} is the head of ${names}, but package.json forkVersion there is ${versionAt.version}, which does not match the version in the branch name.`,
        `Rename and push the branch as release/${versionAt.version} or release/${versionAt.version}-<word>, or tag a commit that is an ancestor of origin/main.`,
      ].join(" "),
    };
  }

  const branch = pickBranch(matching);
  const previous = previousPublishedTag(run, versionAt.version);
  if (!previous.ok) return previous;

  let descends = false;
  try {
    run(["merge-base", "--is-ancestor", previous.tag, sha]);
    descends = true;
  } catch {
    descends = false;
  }
  if (!descends) {
    return {
      ok: false,
      kind: "ancestry",
      message: [
        `Cannot tag: ${sha} is the head of ${branch.name}, but ${previous.tag} is not an ancestor of that commit.`,
        "A short release branch must descend from the previous published tag.",
        `Merge the short release branch that carries ${previous.tag} into main first, then cut this branch from that main.`,
        "Copying only the version files and the notes does not bring the tag or the repairs back.",
      ].join(" "),
    };
  }
  return { ok: true, branch: branch.name, previousTag: previous.tag };
}

/**
 * @param {string} resolvedCommit
 * @param {string} base
 * @param {string} resolvedBase
 * @returns {string}
 */
function notOnMainMessage(resolvedCommit, base, resolvedBase) {
  return [
    `Cannot tag: ${resolvedCommit} is not an ancestor of ${base} (${resolvedBase}).`,
    "Squash-merge the release PR into main first, check out that squash commit, then tag it.",
    "Or push a short release branch, named release/<forkVersion> or release/<forkVersion>-<word>, that contains only repairs, and tag its head.",
    "That head must descend from the previous pulsa-v tag. After the tag is published, merge that short branch into main before the next cut, so the repair commits and the tag are ancestors of main. The version files and the notes come back with that merge.",
    "Any other commit is refused: tagging it leaves pulsa-vX.Y.Z off the history tools walk, so mid-flight merges are counted in the next version (issue #1709).",
  ].join(" ");
}

/**
 * @param {{
 *   commit?: string,
 *   base?: string,
 *   cwd?: string,
 *   git?: (args: string[], options?: { cwd?: string }) => string,
 * }} [input]
 * @returns {{ ok: true, commit: string, base: string, branch?: string, previousTag?: string } | { ok: false, message: string }}
 */
export function checkReleaseTag({
  commit = "HEAD",
  base = "origin/main",
  cwd,
  git = defaultGit,
} = {}) {
  const run = (args) => {
    try {
      return git(args, { cwd });
    } catch (error) {
      const detail = error && typeof error === "object" && "stderr" in error
        ? String(error.stderr || error.message || error).trim()
        : String(error);
      throw new Error(detail || `git ${args.join(" ")} failed`);
    }
  };

  let resolvedCommit;
  let resolvedBase;
  try {
    resolvedCommit = run(["rev-parse", `${commit}^{commit}`]);
  } catch (error) {
    return {
      ok: false,
      message: `Cannot tag: could not resolve commit ${JSON.stringify(commit)} (${error.message}).`,
    };
  }
  try {
    resolvedBase = run(["rev-parse", `${base}^{commit}`]);
  } catch (error) {
    return {
      ok: false,
      message: `Cannot tag: could not resolve ${base} (${error.message}). Fetch main first: git fetch origin main.`,
    };
  }
  if (!FULL_SHA.test(resolvedCommit) || !FULL_SHA.test(resolvedBase)) {
    return {
      ok: false,
      message: `Cannot tag: git returned an unexpected sha for ${commit} or ${base}.`,
    };
  }

  let ancestor;
  try {
    run(["merge-base", "--is-ancestor", resolvedCommit, resolvedBase]);
    ancestor = true;
  } catch {
    ancestor = false;
  }
  if (ancestor) {
    const carried = mainCarriesPreviousTag(run, resolvedCommit, base);
    if (!carried.ok) return carried;
    return { ok: true, commit: resolvedCommit, base: resolvedBase };
  }

  const short = checkShortReleaseBranch(run, resolvedCommit);
  if (short.ok) {
    return {
      ok: true,
      commit: resolvedCommit,
      base: resolvedBase,
      branch: short.branch,
      previousTag: short.previousTag,
    };
  }
  if (short.kind !== "none") {
    return { ok: false, message: short.message };
  }
  return { ok: false, message: notOnMainMessage(resolvedCommit, base, resolvedBase) };
}

function main(argv = process.argv.slice(2)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const commit = argv[0] && !argv[0].startsWith("-") ? argv[0] : "HEAD";
  const baseFlag = argv.indexOf("--base");
  const base = baseFlag >= 0 && argv[baseFlag + 1] ? argv[baseFlag + 1] : "origin/main";
  const result = checkReleaseTag({ commit, base, cwd: root });
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  if (result.branch) {
    console.log(`${result.commit} is the head of ${result.branch} and descends from ${result.previousTag}`);
    return;
  }
  console.log(`${result.commit} is an ancestor of ${base} (${result.base})`);
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) main();
