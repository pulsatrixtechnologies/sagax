// docs/releases/<forkVersion>.md is the body of the pulsa-vX.Y.Z GitHub
// release and the notes the desktop updater shows. A pull request merged
// between the previous tag and the commit that gets tagged can still be
// missing from it: 0.8.178 shipped the Watch pill (#5630) with no line,
// because that merge landed after the release branch was cut and the note was
// written from the branch (D-20261129-003). This check lists the pull requests
// merged in that range and refuses a note that forgot one.
//
// Run it on the squash commit of the release PR, before the tag, next to
// scripts/check-release-notes.mjs and scripts/check-release-tag.mjs
// (docs/releasing.md step 5). It reads git only: no network, no `gh`.
//
// A pull request is covered when its number is cited in the notes, in the
// French part and in the "## English" part. A pull request that ships no user
// surface is marked in the notes with one hidden line GitHub does not draw:
// `<!-- internal: #5665 #5686 -->`. Commits whose Conventional Commit type is
// test, docs, chore, ci, build or style are internal work and are skipped, and
// so is the version cut commit, which its own "Version" bullet describes. The
// cut is known by its subject (`release:`) or by what it changes, because the
// merge queue can land it under its own batch subject (versionCutCommits).
//
// The range starts at the previous tag. The app shows only the notes of the
// version it installs, so when the releases before this one were pre-releases
// that were never promoted, the notes carry one more hidden line,
// `<!-- since: X.Y.Z -->`, and the range starts at the tag of that version,
// the last official release (coverageStart).
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { releaseNotesFile } from "./check-release-notes.mjs";
import { compareVersions, versionParts } from "./release-versions.mjs";

const VERSION = /^\d+\.\d+\.\d+$/;
const ENGLISH = /^## English[ \t]*$/m;
const TAG = /^pulsa-v(\d+)\.(\d+)\.(\d+)$/;
const PR_TAIL = /\(#(\d+)\)\s*$/;
const MERGE_PR = /^Merge pull request #(\d+)\b/;
const CONVENTIONAL_TYPE = /^([a-z]+)(\([^)]*\))?!?:/;
const INTERNAL_LINE = /<!--\s*internal:([^>]*?)-->/gi;
const SINCE_LINE = /<!--\s*since:([^>]*?)-->/gi;
const SHORT_RELEASE_REF = /^refs\/remotes\/([^/]+)\/release\/(\d+\.\d+\.\d+)(?:-([A-Za-z0-9]+))?$/;
const NOTES_FILE = /^docs\/releases\/(\d+\.\d+\.\d+)\.md$/;
/** What a version cut changes: the version fields and the notes with their images. */
const VERSION_FILES = /^(package\.json|ios\/project\.yml|docs\/releases\/.+)$/;

/** Work that never shows in the app, so it needs no line for a person. */
export const INTERNAL_TYPES = new Set(["build", "chore", "ci", "docs", "style", "test", "tests"]);

/**
 * @param {string[]} args
 * @param {{ cwd?: string }} [options]
 * @returns {string}
 */
function defaultGit(args, options = {}) {
  return execFileSync("git", args, {
    cwd: options.cwd,
    encoding: "utf8",
    timeout: 60_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * The pull request a commit brought in. A squash merge carries its number in
 * the last parenthetical; other numbers in the subject are issue references.
 * @param {string} subject
 * @returns {number | null}
 */
export function pullRequestOfSubject(subject) {
  const text = String(subject || "");
  const merge = MERGE_PR.exec(text);
  if (merge) return Number(merge[1]);
  const tail = PR_TAIL.exec(text);
  return tail ? Number(tail[1]) : null;
}

/** The merge queue's squash subject: "Integrate approved Sagax changes (#a #b) (#n)". */
const QUEUE_BATCH = /^Integrate approved\b.*\(((?:#\d+\s*)+)\)\s*\(#\d+\)\s*$/;

/**
 * Every pull request a commit brought in. A merge queue batch carries the
 * approved pull requests in its first parenthetical and its own integration
 * pull request last; the notes describe the approved ones, never the batch.
 * Any other commit brings in the one pull request of pullRequestOfSubject.
 * @param {string} subject
 * @returns {number[]}
 */
export function pullRequestsOfSubject(subject) {
  const text = String(subject || "");
  const batch = QUEUE_BATCH.exec(text);
  if (batch) return [...batch[1].matchAll(/#(\d+)/g)].map((hit) => Number(hit[1]));
  const one = pullRequestOfSubject(text);
  return one == null ? [] : [one];
}

/**
 * True when the commit is tests, docs or internal tooling, or the version cut.
 * @param {string} subject
 * @returns {boolean}
 */
export function isInternalSubject(subject) {
  const type = CONVENTIONAL_TYPE.exec(String(subject || ""));
  if (!type) return false;
  if (type[1] === "release") return true;
  return INTERNAL_TYPES.has(type[1]);
}

/**
 * Pull request numbers the notes mark as not a user surface.
 * @param {string} notes
 * @returns {Set<number>}
 */
export function markedInternal(notes) {
  const found = new Set();
  for (const line of String(notes || "").match(INTERNAL_LINE) || []) {
    for (const ref of line.match(/#?\d+/g) || []) {
      const n = Number(ref.replace("#", ""));
      if (Number.isFinite(n) && n > 0) found.add(n);
    }
  }
  return found;
}

/**
 * True when the text cites that pull request number, and not a longer one.
 * @param {string} text
 * @param {number} pr
 * @returns {boolean}
 */
export function citesPullRequest(text, pr) {
  return new RegExp(`(^|[^\\d])#${pr}(?!\\d)`).test(String(text || ""));
}

/**
 * The version the notes ask the coverage range to start from, with the hidden
 * line `<!-- since: X.Y.Z -->`. No line means the previous tag, as before.
 * @param {string} notes
 * @returns {{ ok: true, since: string | null } | { ok: false, message: string }}
 */
export function sinceOfNotes(notes) {
  const lines = [...String(notes || "").matchAll(SINCE_LINE)];
  if (!lines.length) return { ok: true, since: null };
  if (lines.length > 1) {
    return { ok: false, message: `has ${lines.length} "since" lines. Keep one, right after the date line.` };
  }
  const since = lines[0][1].trim();
  if (!VERSION.test(since)) {
    return { ok: false, message: `has a "since" line that names no version (${JSON.stringify(since)}). Write it as <!-- since: X.Y.Z -->.` };
  }
  return { ok: true, since };
}

/**
 * Remote short-release branch that still contains `tag` for this version.
 * Prefer the exact release/<version> name, and origin over another remote.
 * @param {(args: string[]) => string} run
 * @param {string} tag
 * @param {string} version
 * @returns {string | null}
 */
function shortReleaseHolding(run, tag, version) {
  let raw;
  try {
    raw = run(["for-each-ref", "--contains", tag, "--format=%(refname)", "refs/remotes"]);
  } catch {
    return null;
  }
  const branches = raw.split("\n").map((line) => line.trim()).filter(Boolean).flatMap((ref) => {
    const match = SHORT_RELEASE_REF.exec(ref);
    if (!match || match[2] !== version) return [];
    const word = match[3] || null;
    return [{
      remote: match[1],
      word,
      name: word ? `release/${version}-${word}` : `release/${version}`,
    }];
  });
  if (!branches.length) return null;
  const rank = (branch) => (branch.word ? 2 : 0) + (branch.remote === "origin" ? 0 : 1);
  return [...branches].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))[0].name;
}

/**
 * The greatest canonical tag below `version` whose commit is inside `to`.
 * A published short-branch tag that is not in `to` is a refusal, not a tag
 * to skip: the notes would otherwise start at an older release and ask again
 * for pull requests that tag already covered. A stray tag with no short
 * release branch is still skipped (issue #1709).
 * @param {{ version: string, to?: string, cwd?: string, git?: (args: string[], options?: { cwd?: string }) => string }} input
 * @returns {{ ok: true, tag: string } | { ok: false, message: string }}
 */
export function previousTag({ version, to = "HEAD", cwd, git = defaultGit }) {
  const run = (args) => git(args, { cwd });
  let tags;
  try {
    tags = run(["tag", "--list", "pulsa-v*"]).split("\n").map((line) => line.trim()).filter(Boolean);
  } catch (error) {
    return { ok: false, message: `Cannot read the release tags (${error.message}).` };
  }
  const want = versionParts(version);
  const below = tags
    .map((tag) => {
      const m = TAG.exec(tag);
      return m ? { tag, parts: [Number(m[1]), Number(m[2]), Number(m[3])] } : null;
    })
    .filter((entry) => entry && (entry.parts[0] < want[0]
      || (entry.parts[0] === want[0] && entry.parts[1] < want[1])
      || (entry.parts[0] === want[0] && entry.parts[1] === want[1] && entry.parts[2] < want[2])))
    .sort((a, b) => b.parts[0] - a.parts[0] || b.parts[1] - a.parts[1] || b.parts[2] - a.parts[2]);
  for (const entry of below) {
    try {
      run(["merge-base", "--is-ancestor", entry.tag, `${to}^{commit}`]);
      return { ok: true, tag: entry.tag };
    } catch {
      const version = `${entry.parts[0]}.${entry.parts[1]}.${entry.parts[2]}`;
      const branch = shortReleaseHolding(run, entry.tag, version);
      if (branch) {
        return {
          ok: false,
          message: [
            `${entry.tag} is the previous published tag, and it is not an ancestor of ${to}.`,
            `Merge the short release branch ${branch} into main before the next cut, so the repair commits and ${entry.tag} are in main's history.`,
            `Do not start the notes at an older tag: that asks again for pull requests ${entry.tag} already covered.`,
            "Copying only the version files and the notes does not bring the tag back.",
          ].join(" "),
        };
      }
      // A tag off this history (issue #1709): keep looking further back.
    }
  }
  return {
    ok: false,
    message: `No pulsa-vX.Y.Z tag below ${version} is an ancestor of ${to}. Pass --from <rev> with the previous release tag.`,
  };
}

/**
 * Where the coverage range starts: the previous tag, or the tag of the version
 * the notes name with `<!-- since: X.Y.Z -->`. That line can only move the
 * start further back, to a release that exists in this history.
 * @param {{ version: string, notes: string, to?: string, cwd?: string, git?: (args: string[], options?: { cwd?: string }) => string }} input
 * @returns {{ ok: true, from: string, since: string | null } | { ok: false, message: string }}
 */
export function coverageStart({ version, notes, to = "HEAD", cwd, git = defaultGit }) {
  const label = `docs/releases/${version}.md`;
  const parsed = sinceOfNotes(notes);
  if (!parsed.ok) return { ok: false, message: `Cannot tag pulsa-v${version}: ${label} ${parsed.message}` };
  const previous = previousTag({ version, to, cwd, git });
  const since = parsed.since;
  if (since == null) return previous.ok ? { ok: true, from: previous.tag, since: null } : previous;

  const tag = `pulsa-v${since}`;
  const refuse = (why) => ({
    ok: false,
    message: `Cannot tag pulsa-v${version}: ${label} says <!-- since: ${since} -->, but ${why}`,
  });
  if (since === version) {
    return refuse("that is the version being cut. Name the last official release, the one these notes start from.");
  }
  let known;
  try {
    known = git(["tag", "--list", tag], { cwd }).split("\n").some((line) => line.trim() === tag);
  } catch (error) {
    return { ok: false, message: `Cannot read the release tags (${error.message}).` };
  }
  if (!known) return refuse(`there is no ${tag} tag. Name a version that was released.`);
  if (!previous.ok) return previous;
  if (compareVersions(since, previous.tag.replace("pulsa-v", "")) > 0) {
    return refuse(`the previous tag is ${previous.tag}, which is older. "since" can only start the notes further back: name ${previous.tag.replace("pulsa-v", "")} or an older release, or remove the line.`);
  }
  try {
    git(["merge-base", "--is-ancestor", tag, `${to}^{commit}`], { cwd });
  } catch {
    return refuse(`${tag} is not in the history of ${to}. Name a release this commit is built on.`);
  }
  return { ok: true, from: tag, since };
}

/**
 * The version cut commits of a range, known by what they change and not by
 * their subject: the merge queue landed the 0.8.205 cut alone under
 * "Integrate approved Sagax changes (#7919) (#7926)", and the check asked for a
 * line about #7919. A first-parent commit is a cut when it sets package.json's
 * forkVersion to X.Y.Z, adds docs/releases/X.Y.Z.md, and changes nothing but
 * the version files. A commit that also changes another file of the app is
 * not one, so a batch that carries the cut with other work is still read.
 * @param {string} range `<from>..<to>`
 * @param {{ cwd?: string, git?: (args: string[], options?: { cwd?: string }) => string }} [options]
 * @returns {Set<string>} full commit ids
 */
export function versionCutCommits(range, { cwd, git = defaultGit } = {}) {
  const cuts = new Set();
  const forkVersionAt = (rev) => {
    try {
      return String((JSON.parse(git(["show", `${rev}:package.json`], { cwd })) || {}).forkVersion ?? "");
    } catch {
      return "";
    }
  };
  // -m with --first-parent: a merge commit is compared with its first parent too.
  const adding = git(["log", "--first-parent", "-m", "--diff-filter=A", "--format=%H", range, "--", "docs/releases"], { cwd })
    .split("\n").map((line) => line.trim()).filter(Boolean);
  for (const sha of adding) {
    let changed;
    try {
      changed = git(["diff", "--no-renames", "--name-status", `${sha}^1`, sha], { cwd })
        .split("\n").filter(Boolean).map((line) => {
          const [status, ...path] = line.split("\t");
          return { status, path: path.join("\t") };
        });
    } catch {
      continue; // no parent: the first commit of a history is not a cut
    }
    if (!changed.every((entry) => VERSION_FILES.test(entry.path))) continue;
    if (!changed.some((entry) => entry.path === "package.json")) continue;
    const version = forkVersionAt(sha);
    if (!VERSION.test(version) || forkVersionAt(`${sha}^1`) === version) continue;
    if (changed.some((entry) => entry.status === "A" && (NOTES_FILE.exec(entry.path) || [])[1] === version)) cuts.add(sha);
  }
  return cuts;
}

/**
 * @param {{
 *   version: string,
 *   notes: string,
 *   commits: { sha?: string, subject: string, versionCut?: boolean }[],
 *   from?: string,
 *   to?: string,
 * }} input
 * @returns {{
 *   ok: true,
 *   covered: number,
 *   internal: { pr: number, subject: string, marked: boolean }[],
 * } | { ok: false, message: string, missing: { pr: number, subject: string }[] }}
 */
export function checkReleaseNotesCoverage({ version, notes, commits, from, to }) {
  const got = version == null || version === "" ? "nothing" : String(version);
  if (!VERSION.test(got)) {
    return {
      ok: false,
      missing: [],
      message: `package.json forkVersion must be X.Y.Z before a release can be tagged (got ${JSON.stringify(version ?? "")}).`,
    };
  }
  const body = String(notes == null ? "" : notes).replace(/\r\n/g, "\n");
  const split = ENGLISH.exec(body);
  if (!split) {
    return {
      ok: false,
      missing: [],
      message: `Cannot tag pulsa-v${got}: docs/releases/${got}.md has no "## English" section, so its coverage cannot be read.`,
    };
  }
  const french = body.slice(0, split.index);
  const english = body.slice(split.index);
  const marked = markedInternal(body);

  const missing = [];
  const internal = [];
  const seen = new Set();
  for (const commit of commits || []) {
    const subject = String(commit && commit.subject ? commit.subject : "");
    for (const pr of pullRequestsOfSubject(subject)) {
      if (seen.has(pr)) continue;
      seen.add(pr);
      if (marked.has(pr)) {
        internal.push({ pr, subject, marked: true });
        continue;
      }
      if (isInternalSubject(subject) || (commit && commit.versionCut === true)) {
        internal.push({ pr, subject, marked: false });
        continue;
      }
      if (citesPullRequest(french, pr) && citesPullRequest(english, pr)) continue;
      missing.push({ pr, subject });
    }
  }

  if (missing.length) {
    const range = from && to ? ` between ${from} and ${to}` : "";
    const label = `docs/releases/${got}.md`;
    const lines = [`Cannot tag pulsa-v${got}: ${label} does not cover ${missing.length === 1 ? "one pull request" : missing.length + " pull requests"} merged${range}:`];
    for (const entry of missing) {
      lines.push(`  #${entry.pr} ${entry.subject}`);
    }
    lines.push(`Add a line for each one in the French part and in the "## English" part of ${label},`);
    lines.push("with where to see it in the app. A pull request that ships no user surface is");
    lines.push(`marked in ${label} with one hidden line GitHub does not draw:`);
    lines.push(`  <!-- internal: ${missing.map((entry) => "#" + entry.pr).join(" ")} -->`);
    lines.push(`A pull request whose commit starts with ${[...INTERNAL_TYPES].sort().join(", ")} or release: is internal work`);
    lines.push("and is skipped without a mark, and so is the version cut (the commit that only sets");
    lines.push("forkVersion and adds its notes file).");
    return { ok: false, message: lines.join("\n"), missing };
  }
  return { ok: true, covered: seen.size, internal };
}

/**
 * @param {string} range `<from>..<to>`
 * @param {{ cwd?: string, git?: (args: string[], options?: { cwd?: string }) => string }} [options]
 * @returns {{ sha: string, subject: string }[]}
 */
export function mergedCommits(range, { cwd, git = defaultGit } = {}) {
  const raw = git(["log", "--format=%H%x1f%s%x1e", range], { cwd });
  return raw
    .split("\x1e")
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [sha, ...rest] = record.split("\x1f");
      return { sha, subject: rest.join("\x1f") };
    });
}

/**
 * The whole check on a repository: where the range starts, the commits in it,
 * which of them are version cuts, then the coverage of the notes.
 * @param {{
 *   version: string,
 *   notes: string,
 *   to?: string,
 *   from?: string | null,
 *   cwd?: string,
 *   git?: (args: string[], options?: { cwd?: string }) => string,
 * }} input
 * @returns {ReturnType<typeof checkReleaseNotesCoverage> & { from?: string, to: string }}
 */
export function releaseCoverage({ version, notes, to = "HEAD", from = null, cwd, git = defaultGit }) {
  let start = from;
  if (!start) {
    const found = coverageStart({ version, notes, to, cwd, git });
    if (!found.ok) return { ok: false, message: found.message, missing: [], to };
    start = found.from;
  }
  let commits;
  try {
    const cuts = versionCutCommits(`${start}..${to}`, { cwd, git });
    commits = mergedCommits(`${start}..${to}`, { cwd, git })
      .map((commit) => (cuts.has(commit.sha) ? { ...commit, versionCut: true } : commit));
  } catch (error) {
    return { ok: false, message: `Cannot read the commits ${start}..${to}: ${error.message}`, missing: [], from: start, to };
  }
  return { ...checkReleaseNotesCoverage({ version, notes, commits, from: start, to }), from: start, to };
}

function parseArgs(argv) {
  const out = { to: "HEAD", from: null, version: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--to" || arg === "--from" || arg === "--version") out[arg.slice(2)] = argv[++i];
    else if (arg.startsWith("--to=")) out.to = arg.slice(5);
    else if (arg.startsWith("--from=")) out.from = arg.slice(6);
    else if (arg.startsWith("--version=")) out.version = arg.slice(10);
    else throw new Error(`unknown argument ${JSON.stringify(arg)}`);
  }
  return out;
}

function main(argv = process.argv.slice(2)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  let flags;
  try {
    flags = parseArgs(argv);
  } catch (error) {
    console.error(`${error.message}\n${usage()}`);
    process.exit(2);
  }
  if (flags.help) {
    console.log(usage());
    return;
  }
  const run = (args) => {
    try {
      return defaultGit(args, { cwd: root }).trim();
    } catch (error) {
      const detail = error && typeof error === "object" && "stderr" in error
        ? String(error.stderr || error.message || error).trim()
        : String(error);
      throw new Error(detail || `git ${args.join(" ")} failed`);
    }
  };

  const version = flags.version
    || (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) || {}).forkVersion;
  if (!VERSION.test(String(version || ""))) {
    console.error(`package.json forkVersion must be X.Y.Z before a release can be tagged (got ${JSON.stringify(version ?? "")}).`);
    process.exit(1);
  }
  const file = releaseNotesFile(root, String(version));
  if (!existsSync(file)) {
    console.error(`docs/releases/${version}.md is missing. Write the notes and run scripts/check-release-notes.mjs first.`);
    process.exit(1);
  }
  const notes = readFileSync(file, "utf8");

  let to;
  try {
    to = run(["rev-parse", "--short", `${flags.to}^{commit}`]);
  } catch (error) {
    console.error(`Cannot resolve ${flags.to}: ${error.message}`);
    process.exit(1);
  }
  const result = releaseCoverage({ version: String(version), notes, from: flags.from, to, cwd: root, git: (args) => run(args) });
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  const from = result.from;
  const marks = result.internal.length;
  console.log(`docs/releases/${version}.md covers ${result.covered - marks} pull request${result.covered - marks === 1 ? "" : "s"} merged between ${from} and ${to}${marks ? ` (${marks} internal)` : ""}.`);
}

function usage() {
  return [
    "Usage: node scripts/check-release-notes-coverage.mjs [--version X.Y.Z] [--from <tag>] [--to <rev>]",
    "",
    "Refuses a release note that forgets a pull request merged between the previous",
    "pulsa-v tag and the commit about to be tagged. Defaults: --version package.json",
    "forkVersion, --to HEAD, --from the greatest pulsa-v tag below that version, or",
    "the tag of the version the notes name with <!-- since: X.Y.Z -->.",
  ].join("\n");
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) main();
