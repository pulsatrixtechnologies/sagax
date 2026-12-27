#!/usr/bin/env node
// The local gate before a merge: `pnpm verify:merge`. A few minutes, not the
// 20-minute suite (that one runs once, at the version cut). Nothing runs in
// CI for a private PR, so this is the only barrier between a branch and main.
//
//   pnpm verify:merge                 what the diff against origin/main needs
//   pnpm verify:merge --base main     another base
//   pnpm verify:merge --list          print the plan, run nothing
//   pnpm verify:merge --ios           run the full Swift suite and simulator build
//
// A working push does not run this script (#6438). The pre-push hook runs the
// light gate for it (lint, typecheck, locale catalogs, source terms, the
// changed test files and the tests beside a changed source) and writes no
// stamp. The merge queue's push is a working push, so it runs that light
// gate too. A rebase that changes no patch never reaches this script either
// (#6407): the hook runs lint, typecheck, catalogs and terms, and writes no
// stamp. This script stays the whole gate: a hand run of `pnpm verify:merge`,
// a push whose environment is SAGAX_GATE=merge (accepted, and nothing sets
// it), and a push to main or to a release/* branch.
//
// Stages, in order:
//   1. light checks, always: lint, typecheck, locale catalogs, source terms,
//      skin contrast, unused files (about 30 s together)
//   2. guard tests, always: the ratchets, goldens and source scans that break
//      main silently when another PR lands (about 30 s)
//   3. the tests of the diff: every changed test file, the tests beside a
//      changed source (same folder, same stem: foo.test.ts, foo.*.test.ts,
//      foo.e2e.test.ts), the tests beside a changed route's module, the
//      tests that directly import a changed source and fit the time ceiling
//      below, and the tests of an area the diff touches (AREA_TESTS: the
//      connector matrix and the hosts' launch contract for the connector
//      paths; catalogPlan of guard-tests.mjs: the catalog budget and wire
//      tests for a file that feeds the tool list)
//   3b. the related tests: the tests that reach a changed source through
//      other files, under a time ceiling (#4316). The tests that directly
//      import a changed source have the same ceiling, 150 s estimated, as
//      their own pool (#6407). Both lists come from scripts/fast-gate.sh,
//      the one selection of both gates: a shared list, a locale key, a menu
//      or a server module merged green here and broke the tests that depend
//      on it, found only by the run after the merge. The summary says how
//      many each ceiling cut; they run after the merge.
//      A push that is only a rebase with no content change never reaches
//      this script (#6407). The pre-push hook runs lint, typecheck, catalogs
//      and terms, and writes no stamp. The merge queue does not run this
//      gate in its place: its push is a working push.
//   4. Compile the changed Swift package, app or watch target. Select the
//      changed test suites and the package suites beside changed sources,
//      and the package suites that read a changed desktop file (the parity
//      tests: swiftTestInputs derives what each one reads from its code).
//      Xcode runs only the selected app or UI suites. Full tests run after merge.
//      Explicit --ios runs the full suite and the generic simulator build.
//      A missing Swift binary is reported. Every other probe failure or
//      nonzero build/test result fails the gate.
//
// Exit 1 on the first stage that fails; the summary names it. SAGAX_SKIP_HOOKS=1
// skips the pre-push hook that runs this, never the gate itself.
//
// The result goes on the branch's pull request when there is one (a comment
// "verify:merge" kept up to date, through `gh`): OK or the failed stage, with
// the commit it ran on. A PR whose head commit has no OK comment was pushed
// around the gate (`--no-verify`), and that shows. Nothing on GitHub blocks
// a merge: no CI runs on a private PR. `--no-report` keeps it local.
//
// It verifies the commit, never the working tree (#3684): the changed files
// come from the commit (merge base to HEAD), and the gate refuses to run while
// a tracked file differs from HEAD (staged or not) or while a file of the diff
// imports an untracked file, naming them. Ignored files and untracked scratch
// files nothing imports never block. So the OK stamp, keyed on HEAD, means HEAD.
// The HEAD it started on (#5908): it refuses to start on another commit than
// the one the pre-push hook names (SAGAX_VERIFY_SHA), and a HEAD that moved
// by the end fails the gate with no stamp; the report names that same commit.
//
// On OK, writes a stamp under the common git dir (`sagax-verify-merge/ok-<sha>`;
// its first line is "ok <time>", the rest names any stage skipped on the host)
// so the pre-push hook can skip a re-run for the same HEAD. The hook trusts
// only that first line (#4316): a stamp written by anything else (an empty
// file) still runs the test side of the fast gate. The stamp is written only
// when every step ran or was skipped on a complete content hash (#6408).
// Strips every GIT_* from the process env before any stage so a leaked hook
// GIT_DIR cannot make a test commit into the branch being pushed (issue #1705).
//
// A green test file is reused when the hash of what it reads is unchanged
// (#6408): the file, the files it imports transitively, the lockfile, the
// test configuration, and the base the diff is compared with. A guard that
// reads the whole tree hashes that tree. An incomplete hash is never reused
// and never authorizes the stamp. SAGAX_VERIFY_CONTENT_CACHE=0 or
// --no-content-cache turns the cache off for one run. A test file that reads
// the wall clock without a fake timer, or that calls the network at a host
// other than the local machine, is not cached.
import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pruneTestTemps } from "../../testing/test-temp.mjs";
import { configDigest, contentCacheEnabled, contentKey, externalReadReason, isGreenFile, lightKey, mayStamp, partitionFiles, recordable, stageStep, TEST_CONFIG_FILES, writeGreen } from "./content-cache.mjs";
import { catalogPlan, existingGuardTests } from "./guard-tests.mjs";

const ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const VITEST = join(ROOT, "node_modules", "vitest", "vitest.mjs");
const STAMP_FOLDER = "sagax-verify-merge";

/** Strip every GIT_* key so a hook's GIT_DIR (worktree) cannot leak into
 * tests that run git commit / init. Same idea as server/checkpoints gitEnv. */
export function sanitizeGitEnv(env = process.env) {
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  return env;
}

/** The seconds this push waited for a lane and picked its base before the
 * gate started, as the pre-push hook exports them (SAGAX_VERIFY_QUEUED_SECS,
 * #9622): a non-negative whole number, or undefined when absent or malformed.
 * A hand run of the gate has no wait to name. */
export function queuedSeconds(raw) {
  const text = String(raw ?? "");
  if (!/^\d+$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : undefined;
}

/** Absolute stamp path for a HEAD sha under the common git dir, or null. */
export function stampPathFor(commonDir, sha, root = ROOT) {
  if (!commonDir || !sha || /[^0-9a-f]/.test(sha)) return null;
  const common = isAbsolute(commonDir) ? commonDir : join(root, commonDir);
  return join(common, STAMP_FOLDER, `ok-${sha}`);
}

/** Tests that hold a whole area: they run when the diff touches any of its
 * paths (a folder ending with "/", or a file). #3354: the connector matrix
 * (every engine row by every provider, on fakes) and the hosts' launch
 * contract, for any change to the paths a connector call crosses. */
export const AREA_TESTS = [
  {
    paths: ["server/connectors/", "server/drivers/", "server/turns/", "server/approvals/", "server/runtime-events/", "server/harness/", "shared/engine-connectors.ts"],
    tests: ["server/connectors/connector-matrix.e2e.test.ts", "server/connectors/launch-profile.contract.test.ts"],
  },
];

/** The area tests a set of changed files needs. */
export function areaTests(changed, areas = AREA_TESTS) {
  const out = new Set();
  for (const area of areas) {
    if (changed.some((file) => area.paths.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path)))) {
      for (const test of area.tests) out.add(test);
    }
  }
  return [...out].sort();
}

const LIGHT_CHECKS = [
  ["lint", ["pnpm", "lint"]],
  ["typecheck", ["pnpm", "typecheck"]],
  ["locale catalogs", ["pnpm", "i18n:check"]],
  ["source terms", ["pnpm", "check:terms"]],
  ["skin contrast", ["pnpm", "check:contrast"]],
  ["unused files", ["pnpm", "check:unused"]],
];

function parseArgs(argv) {
  const options = { base: "origin/main", list: false, ios: false, report: true, noContentCache: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--base") options.base = argv[++i];
    else if (arg === "--list") options.list = true;
    else if (arg === "--ios") options.ios = true;
    else if (arg === "--no-report") options.report = false;
    else if (arg === "--no-content-cache") options.noContentCache = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function git(args, cwd = ROOT) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

const lines = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** HEAD's sha, or "" when git cannot say. */
function headSha() {
  try {
    return git(["rev-parse", "HEAD"]);
  } catch {
    return "";
  }
}

/** The commit the gate runs on (#5908). The pre-push hook names it in
 * SAGAX_VERIFY_SHA (its HEAD when the push started); the gate reads HEAD once
 * at its start, refuses to start on another commit than the one asked for,
 * and reads HEAD again before the stamp. Null while HEAD is `expected`, else
 * why the gate refuses: a commit that lands during the gate was never gated,
 * and an OK stamped for it would let its push through without one. */
export function headMoved(expected, head) {
  if (!expected || expected === head) return null;
  return `HEAD is ${head ? head.slice(0, 10) : "unknown"}, not ${expected.slice(0, 10)}: a commit landed while the gate waited or ran. No stamp: push again, the gate runs on the new commit`;
}

/** The OK stamp for `sha`, the commit the gate started on. */
function writeOkStamp(sha, notes = []) {
  let common;
  try {
    common = git(["rev-parse", "--git-common-dir"]);
  } catch {
    return;
  }
  const path = stampPathFor(common, sha);
  if (!path) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `ok ${new Date().toISOString()}\n${notes.map((note) => `${note}\n`).join("")}`);
  console.log(`verify:merge: stamped OK for ${sha.slice(0, 7)} (${path})`);
}

/** Files the commit changes since the merge base with `base` (#3684: the
 * commit only, never the uncommitted or untracked files beside it). */
export function changedFiles(base, root = ROOT) {
  let since;
  try { since = git(["merge-base", "HEAD", base], root); } catch { return []; }
  return [...new Set(lines(git(["diff", "--name-only", "--no-renames", since, "HEAD"], root)))].sort();
}

const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;
const RESOLVE_SUFFIXES = ["", ".ts", ".tsx", ".mts", ".mjs", ".js", ".cjs", ".json", "/index.ts", "/index.tsx", "/index.mjs", "/index.js"];

/** The repo paths a relative or `@/` import of `file` may resolve to. */
function importCandidates(file, specifier) {
  let target;
  if (specifier.startsWith("@/")) target = join("src", specifier.slice(2));
  else if (specifier.startsWith(".")) target = join(dirname(file), specifier);
  else return [];
  target = target.split("\\").join("/");
  const stems = [target, target.replace(/\.[cm]?jsx?$/, "")];
  return [...new Set(stems.flatMap((stem) => RESOLVE_SUFFIXES.map((suffix) => stem + suffix)))];
}

/** What keeps the working tree from being the commit (#3684): the tracked
 * files that differ from HEAD (staged or not), and the untracked files one of
 * `scanned` (the files of the diff and their tests) imports. Ignored files and
 * untracked files nothing of the diff imports are left out. */
export function commitDrift(root, scanned) {
  // One `git status` gives both sets (a third of the time of three calls).
  // Entries are "XY path", a rename or copy followed by its source path.
  const changed = new Set();
  const untracked = new Set();
  const entries = execFileSync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0");
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    if (code === "??") { untracked.add(path); continue; }
    changed.add(path);
    if (code.includes("R") || code.includes("C")) changed.add(entries[++i]);
  }
  const tracked = [...changed].sort();
  const imported = new Set();
  if (untracked.size) {
    for (const file of scanned) {
      let text;
      try { text = readFileSync(join(root, file), "utf8"); } catch { continue; }
      for (const match of text.matchAll(IMPORT_SPECIFIER)) {
        for (const candidate of importCandidates(file, match[1])) if (untracked.has(candidate)) imported.add(candidate);
      }
    }
  }
  return { tracked, untrackedImported: [...imported].sort() };
}

/** The refusal for a drift, or "" when the working tree is the commit. */
export function driftMessage({ tracked, untrackedImported }) {
  if (!tracked.length && !untrackedImported.length) return "";
  return "verify:merge refused: the gate verifies the commit (HEAD), and the working tree is not it. Commit or restore these files, then run it again.\n"
    + (tracked.length ? `  tracked files that differ from HEAD (staged or not):\n${tracked.map((file) => `    ${file}\n`).join("")}` : "")
    + (untrackedImported.length ? `  untracked files the diff imports (add them to the commit):\n${untrackedImported.map((file) => `    ${file}\n`).join("")}` : "");
}

const isElectronTest = (file) => file.endsWith(".node-test.mjs");
const isTest = (file) => /\.(test|e2e\.test)\.[cm]?[jt]sx?$/.test(file) || isElectronTest(file);
const isVitestFile = (file) => /^(evals|server|electron|src|shared|companion|scripts)\//.test(file) && /\.test\.(ts|mjs)$/.test(file) && !isElectronTest(file);

/** Electron node tests that always run in verify:merge (not only when the
 * sibling source changed). packaged-imports: every relative import from the
 * desktop entry points must exist, sit under electron-builder.yml `files:`,
 * and never end in `.ts` (0.8.177 start crash). */
export const ALWAYS_ELECTRON_TESTS = [
  "electron/packaged-imports.node-test.mjs",
];

/** The tests beside a changed source: same folder, same stem. */
function siblingTests(file) {
  const dir = join(ROOT, dirname(file));
  if (!existsSync(dir)) return [];
  const stem = basename(file).replace(/\.(tsx?|mjs|js)$/, "");
  return readdirSync(dir)
    .filter((name) => (name.startsWith(`${stem}.`) && /\.test\.(ts|mjs)$/.test(name)) || name === `${stem}.node-test.mjs`)
    .map((name) => relative(ROOT, join(dir, name)).split("\\").join("/"));
}

/** The tests that depend on the commit's changed sources, as
 * scripts/fast-gate.sh selects them (#4316, #6407): `tests` (the tests of a
 * changed source's stem, and the tests that import it and fit the 150 s
 * ceiling), `related` (the tests that reach it through other files, within
 * the same ceiling, its own pool), `cut` (the related tests the ceiling left
 * to the run after the merge), `directCut` (the direct importers that the
 * ceiling left out) and the gate's own lines about its choice. One
 * selection for both gates: this asks the fast gate for its plan (--dry-run)
 * and runs nothing itself. */
export function dependentTests(base, root = ROOT, spawn = spawnSync) {
  const empty = { tests: [], related: [], cut: [], directCut: [], notes: [] };
  const script = join(root, "scripts", "fast-gate.sh");
  if (!existsSync(script)) return empty;
  const logDir = mkdtempSync(join(tmpdir(), "verify-merge-related-"));
  try {
    const result = spawn("bash", [script, "--base", base, "--only", "tests,related", "--dry-run"], { cwd: root, encoding: "utf8", env: { ...process.env, FAST_GATE_LOG_DIR: logDir }, stdio: ["ignore", "pipe", "pipe"] });
    const read = (name) => { try { return lines(readFileSync(join(logDir, name), "utf8")); } catch { return []; } };
    const notes = lines(`${result.stdout ?? ""}\n${result.stderr ?? ""}`).filter((line) => line.startsWith("fast-gate: ") && !/ touched file\(s\) since /.test(line));
    return { tests: read("tests.txt").filter(isVitestFile), related: read("related.txt").filter(isVitestFile), cut: read("related-cut.txt"), directCut: read("direct-cut.txt"), notes };
  } finally {
    rmSync(logDir, { recursive: true, force: true });
  }
}

const CORE_TESTS = "ios/Tests/CompanionCoreTests/";
// Suites covering multiple source files can live under a different filename.
const coreTestFiles = new Map([
  ["ios/Sources/CompanionCore/VoiceCall/VoiceModeSettings.swift", "VoiceCallTests.swift"],
  ["ios/Sources/CompanionCore/CardScanReading.swift", "VaultLoginCardTests.swift"],
]);
const nativeTestTargets = { AppTests: "SagaxAppTests", UITests: "SagaxUITests" };

/** One test file may declare multiple suites, with names different from its stem. */
function collectSuites(root, file, into, prefix = "") {
  const path = join(root, file);
  if (!existsSync(path)) return;
  for (const match of readFileSync(path, "utf8").matchAll(/^[ \t]*(?:(?:final|public|private|internal|open)\s+)*class\s+(\w+)\s*:\s*(?:XCTest\.)?XCTestCase\b/gm)) {
    into.add(prefix + match[1]);
  }
}

/** A literal passed to a path API: `.appendingPathComponent("shared")`,
 * `.appending(path: "App")`, `.appending(component: "x")`. */
const SWIFT_PATH_ARGUMENT = /(?:appendingPathComponent\(|appending\(\s*(?:path|component)\s*:)\s*$/;

/** The plain string literals of a Swift source, comments, raw strings
 * (#"..."#) and multi-line strings left out. An interpolated literal
 * ("src/locales/\(name).json") keeps the text before its first
 * interpolation, with `cut` set and `tail` the text after its last one;
 * `pathArgument` says the literal is passed to a path API. */
export function swiftStringLiterals(text) {
  const out = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") { const end = text.indexOf("\n", i); i = end < 0 ? n : end; continue; }
    if (c === "/" && text[i + 1] === "*") { const end = text.indexOf("*/", i + 2); i = end < 0 ? n : end + 2; continue; }
    if (c !== "#" && c !== "\"") { i += 1; continue; }
    let hashes = 0;
    while (text[i + hashes] === "#") hashes += 1;
    if (text[i + hashes] !== "\"") { i += hashes; continue; }
    const multi = text.startsWith("\"\"\"", i + hashes);
    const open = i + hashes + (multi ? 3 : 1);
    if (hashes || multi) {
      const close = (multi ? "\"\"\"" : "\"") + "#".repeat(hashes);
      const end = text.indexOf(close, open);
      i = end < 0 ? n : end + close.length;
      continue;
    }
    let value = "";
    let tail = "";
    let cut = false;
    let j = open;
    while (j < n && text[j] !== "\"" && text[j] !== "\n") {
      if (text[j] === "\\" && text[j + 1] === "(") {
        cut = true;
        tail = "";
        let depth = 1;
        j += 2;
        while (j < n && depth) { if (text[j] === "(") depth += 1; else if (text[j] === ")") depth -= 1; j += 1; }
        continue;
      }
      const step = text[j] === "\\" ? 2 : 1;
      if (cut) tail += text.slice(j, j + step);
      else value += text.slice(j, j + step);
      j += step;
    }
    out.push({ value, cut, tail, pathArgument: SWIFT_PATH_ARGUMENT.test(text.slice(Math.max(0, i - 64), i)) });
    i = j + 1;
  }
  return out;
}

/** A Swift test that opens a file of the repository: it climbs from its own
 * path (#filePath) or starts from the working folder (`swift test` runs in ios/). */
const SWIFT_READS_REPO = /URL\(\s*(?:fileURLWithPath|filePath)\s*:\s*#file(?:Path)?\b|currentDirectoryPath/;

/** "file", "dir" or null for a repository path, with its exact case (a
 * case-insensitive disk would otherwise find "ios/shared" for "ios/Shared"). */
function repoPathKind(root) {
  const listings = new Map();
  const list = (dir) => {
    if (!listings.has(dir)) {
      let entries;
      try { entries = new Map(readdirSync(join(root, dir), { withFileTypes: true }).map((entry) => [entry.name, entry.isDirectory()])); } catch { entries = new Map(); }
      listings.set(dir, entries);
    }
    return listings.get(dir);
  };
  return (path) => {
    const parts = path.split("/").filter(Boolean);
    let dir = "";
    for (let k = 0; k < parts.length; k += 1) {
      const entries = list(dir);
      if (!entries.has(parts[k])) return null;
      if (k === parts.length - 1) return entries.get(parts[k]) ? "dir" : "file";
      if (!entries.get(parts[k])) return null;
      dir = dir ? `${dir}/${parts[k]}` : parts[k];
    }
    return null;
  };
}

const FILE_NAME = /\.[A-Za-z][A-Za-z0-9]*$/;

/** Text that is never a repository path: spaces, a URL, an absolute path, a
 * "." or ".." step after one leading "../" (the traversal strings of the
 * security tests: "../../etc/passwd", "a/../b"). */
const notRepoPath = (value) => /\s|:\/\/|^\//.test(value) || /(^|\/)\.\.?(\/|$)/.test(value.replace(/^\.\.\//, ""));

/** A literal written as a repository path: a "/" in it and a file name at
 * its end ("App/Foo.swift", "src/locales/\(name).json"), or a path API's
 * argument. Data such as "acme/app", "America/Toronto" or "HTTP/1.1" is not,
 * nor a leading "../" outside a path API's argument (a security test's
 * traversal string, "../x/name.ext", that no read can carry). */
function pathLike({ value, cut, tail, pathArgument }) {
  return value.includes("/") && !notRepoPath(value) && !(!pathArgument && value.startsWith("../")) && (pathArgument || FILE_NAME.test(cut ? tail : value));
}

/** The repository paths a literal names, from the repository root or from
 * ios/ (where the tests climb to): a file, or a folder ending with "/" (an
 * interpolated literal names the folder before its interpolation). A word
 * without "/" names a path only as a path API's argument ("shared" in
 * `.appendingPathComponent("shared")`), never as data ("server", "apps"). */
function literalPaths(literal, kind, removedDesktop) {
  const { value, cut, pathArgument } = literal;
  if (!value || notRepoPath(value)) return [];
  if (!value.includes("/") && !pathArgument) return [];
  const text = cut ? value.slice(0, value.lastIndexOf("/") + 1) : value;
  if (!text) return [];
  const found = [];
  for (const base of ["", "ios/"]) {
    const path = posix.normalize(base + text).replace(/\/$/, "");
    if (!path || path === "." || path === ".." || path.startsWith("../")) continue;
    const type = kind(path);
    if (type === "dir") found.push(`${path}/`);
    else if (!cut && (type === "file" || (removedDesktop.has(path) && pathLike(literal)))) found.push(path);
  }
  return found;
}

/** What each package test file reads in the repository, derived from its
 * own code (no table to keep): for a test that opens repository files, the
 * paths its string literals name. A folder named alone ("shared", then
 * shared(name) with "permissions.ts") is the base of the bare names beside
 * it when they name its files, and stays the input otherwise (or when a
 * computed name such as "\(name).json" may sit under it).
 * A full desktop path in the diff still counts when the file was removed.
 * `unresolved`: path literals that match neither the tree nor such a removal.
 * The guard test keeps it empty. */
export function swiftTestInputs(root = ROOT, changed = []) {
  const testDir = join(root, CORE_TESTS);
  if (!existsSync(testDir)) return [];
  const kind = repoPathKind(root);
  const removedDesktop = new Set(changed.filter((file) => !file.startsWith("ios/") && !kind(file)));
  const out = [];
  for (const entry of readdirSync(testDir, { recursive: true })) {
    const name = String(entry).split("\\").join("/");
    if (!name.endsWith(".swift") || name.startsWith("Fixtures/")) continue;
    const text = readFileSync(join(testDir, name), "utf8");
    if (!SWIFT_READS_REPO.test(text)) continue;
    const literals = swiftStringLiterals(text);
    const computed = literals.some((literal) => literal.cut && !literal.value.includes("/") && (literal.pathArgument || FILE_NAME.test(literal.tail)));
    const bare = literals.filter((literal) => !literal.cut && literal.value && !literal.value.includes("/") && !notRepoPath(literal.value));
    const inputs = new Set();
    // Folders whose bare file names narrowed the inputs: a file that is
    // deleted or renamed away from one of them no longer resolves on this
    // tree, yet the suite still reads that folder.
    const folders = new Set();
    const unresolved = new Set();
    for (const literal of literals) {
      const paths = literalPaths(literal, kind, removedDesktop);
      if (!paths.length && pathLike(literal)) unresolved.add(literal.cut ? `${literal.value}\\(...)${literal.tail}` : literal.value);
      for (const path of paths) {
        const under = path.endsWith("/") && !literal.cut && !literal.value.includes("/") && !computed
          ? bare.filter((other) => kind(path + other.value) === "file").map((other) => path + other.value)
          : [];
        if (under.length) folders.add(path);
        for (const input of under.length ? under : [path]) inputs.add(input);
      }
    }
    const suites = new Set();
    collectSuites(root, CORE_TESTS + name, suites);
    out.push({ file: CORE_TESTS + name, suites: [...suites].sort(), inputs: [...inputs].sort(), folders: [...folders].sort(), unresolved: [...unresolved].sort() });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** [D-20261202-005] The package suites that read a changed desktop file
 * (outside ios/): the desktop, iPhone and iPad parity tests. Only those. */
export function paritySuites(changed, root = ROOT) {
  const desktop = changed.filter((file) => !file.startsWith("ios/"));
  if (!desktop.length) return [];
  const out = new Set();
  for (const { suites, inputs, folders } of swiftTestInputs(root, desktop)) {
    const reads = inputs.filter((input) => !input.startsWith("ios/"));
    const readFolders = folders.filter((folder) => !folder.startsWith("ios/"));
    // A file gone from the tree (deleted, or the old name of a rename) is an
    // input of the suite that reads its folder, even when it is not a bare
    // name the suite still resolves.
    const gone = (file) => !existsSync(join(root, file)) && readFolders.some((folder) => file.startsWith(folder));
    if (desktop.some((file) => gone(file) || reads.some((input) => (input.endsWith("/") ? file.startsWith(input) : file === input)))) {
      for (const suite of suites) out.add(suite);
    }
  }
  return [...out].sort();
}

export function iosPlan(changed, full, root = ROOT) {
  if (full) return { full: true };
  const suites = new Set();
  const nativeSuites = new Set();
  const sourceSuiteNames = new Set();
  let core = false;
  let app = false;
  let watch = false;
  for (const file of changed) {
    if (file.startsWith("ios/Sources/") || file.startsWith("ios/Tests/") || file === "ios/Package.swift") {
      core = true;
      if (file.startsWith(CORE_TESTS) && file.endsWith(".swift")) collectSuites(root, file, suites);
      if (file.startsWith("ios/Sources/CompanionCore/") && file.endsWith(".swift")) {
        const name = basename(file, ".swift") + "Tests";
        sourceSuiteNames.add(name);
        collectSuites(root, CORE_TESTS + name + ".swift", suites);
        const related = coreTestFiles.get(file);
        if (related) collectSuites(root, CORE_TESTS + related, suites);
      }
      continue;
    }
    const [, folder] = file.split("/");
    if (!file.startsWith("ios/")) continue;
    if (Object.hasOwn(nativeTestTargets, folder)) {
      app = true;
      if (file.endsWith(".swift")) collectSuites(root, file, nativeSuites, nativeTestTargets[folder] + "/");
    } else if (/^Watch(App|Cards|Resources|Session|Shared|Widget)$/.test(folder)) {
      watch = true;
    } else if (/^(App|AppShared|Shared|ShareExtension|NotificationService|Widgets|project\.yml|Sagax\.xcodeproj)$/.test(folder)) {
      app = true;
    }
  }
  // A source can have a matching XCTestCase in a differently named file.
  // Scan the target once per diff and select just the requested classes.
  const missingNames = [...sourceSuiteNames].filter((name) => !suites.has(name));
  const testDir = join(root, CORE_TESTS);
  if (missingNames.length && existsSync(testDir)) {
    const declared = new Set();
    for (const file of readdirSync(testDir, { recursive: true })) {
      if (file.endsWith(".swift") && !/^Fixtures[/\\]/.test(file)) collectSuites(root, CORE_TESTS + file, declared);
    }
    for (const name of missingNames) if (declared.has(name)) suites.add(name);
  }
  // [D-20261202-005] the parity suites that read a changed desktop file;
  // `swift test` builds what they need, so no package build stage of its own
  const parity = paritySuites(changed, root);
  for (const suite of parity) suites.add(suite);
  if (!core && !app && !watch && !suites.size) return null;
  return { full: false, core, suites: [...suites].sort(), parity, scheme: app ? "Sagax" : watch ? "SagaxWatch" : null, nativeSuites: [...nativeSuites].sort() };
}

/** Pick a type and runtime for a new simulator. Older simctl versions list
 * device types separately and provide their minimum and maximum runtime. */
function simulatorTemplate(spawn) {
  const list = (kind) => {
    const result = spawn("xcrun", ["simctl", "list", kind, "--json"], { encoding: "utf8" });
    if (result.status !== 0 || result.error) return [];
    return JSON.parse(result.stdout)[kind] ?? [];
  };
  const compare = (a, b) => a.localeCompare(b, "en", { numeric: true });
  const runtimes = list("runtimes").filter((r) => r.isAvailable && r.identifier?.startsWith("com.apple.CoreSimulator.SimRuntime.iOS-"))
    .sort((a, b) => compare(b.version, a.version));
  let installedTypes;
  for (const runtime of runtimes) {
    const types = runtime.supportedDeviceTypes ?? (installedTypes ??= list("devicetypes"));
    const phones = types.filter((d) => d.identifier?.startsWith("com.apple.CoreSimulator.SimDeviceType.iPhone-")
      && (!d.minRuntimeVersionString || compare(runtime.version + ".0", d.minRuntimeVersionString) >= 0)
      && (!d.maxRuntimeVersionString || compare(runtime.version, d.maxRuntimeVersionString) <= 0));
    const device = phones.find((d) => d.name === "iPhone 17 Pro") ?? phones.at(-1);
    if (device) return [device.identifier, runtime.identifier];
  }
  return null;
}

function plan(options) {
  const changed = changedFiles(options.base);
  const tests = new Set();
  const electronTests = new Set();
  for (const test of ALWAYS_ELECTRON_TESTS) {
    if (existsSync(join(ROOT, test))) electronTests.add(test);
  }
  for (const file of changed) {
    if (!existsSync(join(ROOT, file))) continue;
    const candidates = isTest(file) ? [file] : siblingTests(file);
    for (const test of candidates) {
      if (isElectronTest(test)) electronTests.add(test);
      else if (isVitestFile(test)) tests.add(test);
    }
  }
  for (const test of areaTests(changed)) if (existsSync(join(ROOT, test))) tests.add(test);
  // #4518: the catalog budget and wire tests for any file that feeds the tool list
  for (const test of catalogPlan(changed, ROOT).tests) tests.add(test);
  const dependent = dependentTests(options.base);
  for (const test of dependent.tests) tests.add(test);
  const related = dependent.related.filter((test) => !tests.has(test));
  const ios = iosPlan(changed, options.ios);
  return { changed, tests: [...tests].sort(), related, cut: dependent.cut, directCut: dependent.directCut ?? [], dependentNotes: dependent.notes, electronTests: [...electronTests].sort(), ios };
}

function run(label, command, { cwd = ROOT, env = process.env } = {}) {
  const started = Date.now();
  process.stdout.write(`\n== ${label}\n`);
  const result = spawnSync(command[0], command.slice(1), { cwd, stdio: "inherit", env: { ...env, FORCE_COLOR: "0", NO_COLOR: "1" } });
  const seconds = ((Date.now() - started) / 1000).toFixed(0);
  const ok = result.status === 0;
  process.stdout.write(`${ok ? "ok" : "FAILED"}: ${label} (${seconds}s)\n`);
  return { label, ok, seconds };
}

const REPORT_MARK = "<!-- verify:merge -->";

/** What the gate says, in its summary and in the report, when the iOS stage
 * did not run because the host has no Swift (#3639). */
export const IOS_NOT_RUN_NOTE = "iOS stage not run on this host: swift is not installed, so the Swift tests (CompanionCore) were not run here; they run after the merge";
export const IOS_SKIPPED_LINE = `\n== iOS stage: skipped, swift is not installed on this host (the Swift tests were not run here; they run after the merge)`;

/** The probe of `swift --version`: "missing" only when the binary is not on
 * the PATH (ENOENT); "ok" on status 0; "failed" for anything else (a shim that
 * exits non-zero, a timeout, EACCES...) with the reason. A host that has Swift
 * must never lose the Swift tests because the probe stumbled. Bounded, no
 * shell. The bound is 120 s: a cold Swift under nice on a busy machine can
 * take far longer than a few seconds to answer. */
export function swiftProbe(spawn = spawnSync) {
  const result = spawn("swift", ["--version"], { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", timeout: 120000 });
  if (result.error?.code === "ENOENT") return { state: "missing" };
  if (!result.error && result.status === 0) return { state: "ok" };
  const stderr = String(result.stderr ?? "").trim().split("\n")[0];
  const why = result.error ? `error ${result.error.code ?? result.error.message}` : `status ${result.status}${result.signal ? ` (signal ${result.signal})` : ""}`;
  return { state: "failed", why: stderr ? `${why}: ${stderr}` : why };
}

/** The iOS stage. Swift missing (and only that): one explicit line, a note for
 * the summary, the stamp and the report, and nothing else. A probe that fails
 * any other way fails the gate. Returns the notes. */
export function runIosStage({ iosDir, selection, stop, run: runStage = run, spawn = spawnSync, log = console.log }) {
  const probe = swiftProbe(spawn);
  if (probe.state === "missing") {
    log(IOS_SKIPPED_LINE);
    return [IOS_NOT_RUN_NOTE];
  }
  if (probe.state === "failed") {
    log(`\n== iOS stage: FAILED, the Swift probe (swift --version) failed: ${probe.why}. the Swift tests are not skipped, fix the probe or the toolchain`);
    stop({ label: "swift probe (swift --version)", ok: false, seconds: "0" });
    return [];
  }
  if (!selection.full) {
    if (selection.core) stop(runStage("swift build (CompanionCore)", ["swift", "build"], { cwd: iosDir }));
    if (selection.suites.length) {
      const filter = `^CompanionCoreTests\\.(${selection.suites.join("|")})/`;
      stop(runStage("swift test (selected suites)", ["swift", "test", "--filter", filter], { cwd: iosDir }));
    }
    if (selection.scheme) {
      stop(runStage("xcodegen generate", ["xcodegen", "generate"], { cwd: iosDir }));
      const platform = selection.scheme === "SagaxWatch" ? "watchOS Simulator" : "iOS Simulator";
      const options = ["-project", "Sagax.xcodeproj", "-scheme", selection.scheme, "-quiet", "CODE_SIGNING_ALLOWED=NO"];
      if (selection.nativeSuites.length) {
        const template = simulatorTemplate(spawn);
        if (!template) {
          stop({ label: "select an iOS runtime and device type for changed native tests", ok: false, seconds: "0" });
          return [];
        }
        stop(runStage(`Xcode ${selection.scheme} selected tests`, ["bash", join(ROOT, "scripts/verify/release/test-on-fresh-simulator.sh"),
          ...template, ...options, "-parallel-testing-enabled", "NO", ...selection.nativeSuites.map((suite) => `-only-testing:${suite}`), "test"], { cwd: iosDir }));
      } else {
        stop(runStage(`Xcode ${selection.scheme} build`, ["xcodebuild", ...options, "-destination", `generic/platform=${platform}`, "build"], { cwd: iosDir }));
      }
    }
    return [];
  }
  stop(runStage("swift test (CompanionCore)", ["swift", "test"], { cwd: iosDir }));
  if (spawn("xcodegen", ["--version"], { stdio: "ignore" }).status === 0 && spawn("xcodebuild", ["-version"], { stdio: "ignore" }).status === 0) {
    stop(runStage("xcodegen generate", ["xcodegen", "generate"], { cwd: iosDir }));
    stop(runStage("iOS build (Sagax scheme, generic simulator)", ["xcodebuild", "-project", "Sagax.xcodeproj", "-scheme", "Sagax",
      "-destination", "generic/platform=iOS Simulator", "-quiet", "CODE_SIGNING_ALLOWED=NO", "build"], { cwd: iosDir }));
  } else {
    log("\n== iOS build: skipped, xcodegen or xcodebuild is not installed (swift test ran)");
  }
  return [];
}

/** The text of the pull request comment. */
export function reportBody(outcome, head, when) {
  const notes = outcome.notes ?? [];
  const queued = typeof outcome.queued === "number" ? `, ${outcome.queued}s queued before the gate` : "";
  return `${REPORT_MARK}\n**verify:merge ${outcome.ok ? "OK" : "FAILED"}** on ${head} (${when}, ${outcome.seconds}s${queued})`
    + (outcome.ok ? `\n\n${outcome.stages.map((r) => `${r.label} ${r.seconds}s`).join(" · ")}` : `\n\nFailed at **${outcome.failed}**; the stages before it passed.`)
    + (notes.length ? `\n\n${notes.map((note) => `**Not run: ${note}.**`).join("\n")}` : "")
    + "\n\nA head commit with no OK here was pushed around the local gate (`pnpm verify:merge`).";
}

/** The open pull request of the current branch, through `gh`, or null. */
function pullRequest() {
  const result = spawnSync("gh", ["pr", "view", "--json", "number,headRefOid,url"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  if (result.status !== 0) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

/** Writes the result on the branch's pull request: one comment, updated in
 * place, naming `sha`, the commit the gate ran on. Never fails the gate: no
 * gh, no PR or no network only prints why. */
function report(outcome, sha) {
  const pr = pullRequest();
  if (!pr) { console.log("verify:merge: no open pull request for this branch, nothing to report"); return; }
  const head = git(["rev-parse", "--short", sha || "HEAD"]);
  const when = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const body = reportBody(outcome, head, when);
  const api = (method, path, data) => spawnSync("gh", ["api", "-X", method, path, ...(data ? ["-f", `body=${data}`] : [])], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const repo = spawnSync("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).stdout?.trim();
  if (!repo) { console.log("verify:merge: gh cannot name the repository, nothing reported"); return; }
  const listed = api("GET", `repos/${repo}/issues/${pr.number}/comments?per_page=100`);
  let existing = null;
  try { existing = (JSON.parse(listed.stdout || "[]")).find((c) => typeof c.body === "string" && c.body.startsWith(REPORT_MARK)) ?? null; } catch { existing = null; }
  const written = existing
    ? api("PATCH", `repos/${repo}/issues/comments/${existing.id}`, body)
    : api("POST", `repos/${repo}/issues/${pr.number}/comments`, body);
  console.log(written.status === 0 ? `verify:merge: result on ${pr.url}` : `verify:merge: could not write on ${pr.url} (${(written.stderr || "").trim().split("\n")[0]})`);
}

function readRepo(file) {
  return readFileSync(join(ROOT, file), "utf8");
}

function repoHas(file) {
  return existsSync(join(ROOT, file));
}

/** The content cache for this run. A missing base, tree or config file makes
 * keys incomplete, so those tests run and a green one is not stored. */
function openContentCache(options) {
  const enabled = contentCacheEnabled(process.env, options.noContentCache);
  let dir = null;
  try { dir = join(git(["rev-parse", "--git-common-dir"]), STAMP_FOLDER); } catch { dir = null; }
  let base = "";
  try { base = git(["merge-base", "HEAD", options.base]); } catch { base = ""; }
  let tree = "";
  try { tree = git(["rev-parse", "HEAD^{tree}"]); } catch { tree = ""; }
  const configHash = configDigest(TEST_CONFIG_FILES.map((file) => {
    try { return { path: file, text: readRepo(file) }; } catch { return { path: file, text: null }; }
  }));
  const textCache = new Map();
  const read = (file) => {
    if (textCache.has(file)) return textCache.get(file);
    const text = readRepo(file);
    textCache.set(file, text);
    return text;
  };
  const keyFor = (file) => contentKey({ file, read, exists: repoHas, base, tree, configHash });
  const isGreen = (hash) => (enabled && dir ? isGreenFile(dir, hash) : false);
  const remember = (entries) => {
    if (!enabled || !dir) return;
    for (const entry of entries) writeGreen(dir, entry.hash, entry.file);
  };
  return { enabled, base, tree, configHash, keyFor, isGreen, remember };
}

function logExclusions(files) {
  const lines = [];
  for (const file of files) {
    let text;
    try { text = readRepo(file); } catch { continue; }
    const reasons = externalReadReason(text);
    if (reasons.length) lines.push(`${file} (${reasons.join("+")})`);
  }
  if (!lines.length) return;
  console.log(`  not cached, the test file reads the clock or the network (${lines.length}):`);
  for (const line of lines) console.log(`    ${line}`);
}

function main() {
  // Before any git call or child process: a pre-push hook exports GIT_DIR and
  // friends; leaving them set lets a test commit into the branch being pushed.
  sanitizeGitEnv(process.env);
  pruneTestTemps();
  const options = parseArgs(process.argv.slice(2));
  // #9622: what the push waited before the gate started, named by the hook.
  const queued = queuedSeconds(process.env.SAGAX_VERIFY_QUEUED_SECS);
  const waited = queued !== undefined ? ` (${queued}s waited before the gate)` : "";
  const startSha = headSha();
  const moved = headMoved((process.env.SAGAX_VERIFY_SHA ?? "").trim(), startSha);
  const { changed, tests, related: relatedAll, cut, directCut, dependentNotes, electronTests, ios } = plan(options);
  const guards = existingGuardTests(ROOT);
  const diffTests = tests.filter((file) => !guards.includes(file));
  const related = relatedAll.filter((file) => !guards.includes(file));
  console.log(`verify:merge against ${options.base}: ${changed.length} changed file(s)`);
  console.log(`  light checks: ${LIGHT_CHECKS.map(([label]) => label).join(", ")}`);
  console.log(`  guard tests: ${guards.length}`);
  console.log(`  tests of the diff: ${diffTests.length ? diffTests.join(", ") : "none"}`);
  console.log(`  related tests (reach a changed source through imports): ${related.length ? related.join(", ") : "none"}`);
  if (cut.length) console.log(`  related tests cut by the time ceiling, left to the run after the merge (${cut.length}): ${cut.slice(0, 10).join(", ")}${cut.length > 10 ? ` and ${cut.length - 10} more` : ""}`);
  if (directCut.length) console.log(`  tests that import a changed file, cut by the time ceiling, left to the run after the merge (${directCut.length}): ${directCut.slice(0, 10).join(", ")}${directCut.length > 10 ? ` and ${directCut.length - 10} more` : ""}`);
  for (const note of dependentNotes) console.log(`  ${note}`);
  if (electronTests.length) console.log(`  electron tests: ${electronTests.join(", ")}`);
  if (!ios) console.log("  iOS: skipped (no iOS build inputs changed)");
  else if (ios.full) console.log("  iOS: full Swift suite and simulator build (--ios)");
  else {
    if (ios.core || ios.suites.length) console.log(`  iOS: ${ios.core ? "swift build, " : ""}selected Swift suites: ${ios.suites.join(", ") || "none"}`);
    if (ios.parity.length) console.log(`  iOS parity: these suites read a changed desktop file: ${ios.parity.join(", ")}`);
    if (ios.scheme) console.log(`  Xcode: ${ios.scheme}, ${ios.nativeSuites.length ? ios.nativeSuites.join(", ") : "build"}`);
  }
  const refusal = driftMessage(commitDrift(ROOT, [...changed, ...tests, ...electronTests]));
  if (options.list) {
    if (refusal) console.log(`\n${refusal}`);
    if (moved) console.log(`\nverify:merge: ${moved}`);
    return;
  }
  if (refusal) {
    console.error(`\n${refusal}`);
    process.exit(1);
  }
  if (moved) {
    console.error(`\nverify:merge: ${moved}`);
    process.exit(1);
  }

  const cache = openContentCache(options);
  if (!cache.enabled) console.log("verify:merge: content cache off for this run");
  else logExclusions([...guards, ...diffTests, ...related, ...electronTests]);

  const started = Date.now();
  const results = [];
  const steps = [];
  const stop = (result, extra = {}) => {
    results.push(result);
    if (extra.step) steps.push(extra.step);
    if (extra.record?.length) cache.remember(extra.record);
    if (!result.ok) {
      const seconds = ((Date.now() - started) / 1000).toFixed(0);
      console.log(`\nverify:merge FAILED at "${result.label}" after ${seconds}s${waited}`);
      if (options.report) report({ ok: false, failed: result.label, seconds, stages: results, queued }, startSha);
      process.exit(1);
    }
  };
  for (const [label, command] of LIGHT_CHECKS) {
    const key = { file: `light:${label}`, ...lightKey({ label, base: cache.base, tree: cache.tree, configHash: cache.configHash }), reasons: [] };
    const { run: misses, reused } = partitionFiles([key], { enabled: cache.enabled, isGreen: cache.isGreen });
    const step = stageStep(misses, reused);
    if (misses.length === 0) {
      console.log(`\n== ${label}\nok: ${label} (reused, content hash) (0s)`);
      stop({ label: `${label} (reused)`, ok: true, seconds: "0" }, { step });
      continue;
    }
    const result = run(label, command);
    stop(result, { step, record: result.ok ? recordable([key], { status: 0, report: null }) : [] });
  }
  // a source scan (data-keys, dialogs-close) reads the whole tree: under
  // load (the full suite beside it) 20 s is not enough, 60 s is
  const vitest = [process.execPath, VITEST, "run", "--reporter=dot", "--testTimeout=60000"];
  const vitestOptions = { env: { ...process.env, SAGAX_VERIFY_BASE: options.base } };
  // a test of scripts/testing/known-failures.json is red on main already: a lot that did not make it red
  // does not stop on it (the same rule as the fast gate); vitest names a test "<describe> > <test>"
  const knownSkip = (files) => {
    try {
      const listed = JSON.parse(readFileSync(join(ROOT, "scripts/testing/known-failures.json"), "utf8")).tests ?? [];
      const names = listed.filter((t) => files.includes(t.file) && t.test !== "(whole file)" && t.test !== "exited non-zero with no failing test").map((t) => t.test.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      return names.length ? ["-t", `^(?!(?:.* )?(?:${names.join("|")})$)`] : [];
    } catch {
      return [];
    }
  };
  const runCachedVitest = (label, files, extra) => {
    if (!files.length) return;
    const entries = files.map((file) => cache.keyFor(file));
    const { run: misses, reused } = partitionFiles(entries, { enabled: cache.enabled, isGreen: cache.isGreen });
    const step = stageStep(misses, reused);
    if (reused.length) console.log(`  content cache: ${label} reuses ${reused.length} of ${files.length}`);
    if (misses.length === 0) {
      console.log(`\n== ${label}\nok: ${label} (reused ${reused.length}, content hash) (0s)`);
      stop({ label: `${label} (reused)`, ok: true, seconds: "0" }, { step });
      return;
    }
    const jsonDir = mkdtempSync(join(tmpdir(), "verify-merge-cache-"));
    const jsonFile = join(jsonDir, "results.json");
    const result = run(
      `${label} (${misses.length} file${misses.length === 1 ? "" : "s"}${reused.length ? `, ${reused.length} reused` : ""})`,
      [...vitest, "--reporter=json", `--outputFile.json=${jsonFile}`, ...extra, ...misses.map((entry) => entry.file)],
      vitestOptions,
    );
    let report = null;
    try { report = JSON.parse(readFileSync(jsonFile, "utf8")); } catch { report = null; }
    rmSync(jsonDir, { recursive: true, force: true });
    stop(result, { step, record: recordable(misses, { status: result.ok ? 0 : 1, report }) });
  };
  runCachedVitest("guard tests", guards, []);
  if (diffTests.length) runCachedVitest("tests of the diff", diffTests, knownSkip(diffTests));
  if (related.length) runCachedVitest(cut.length ? `related tests, ${cut.length} cut by the time ceiling` : "related tests", related, ["--passWithNoTests", ...knownSkip(related)]);
  for (const test of electronTests) {
    const entry = cache.keyFor(test);
    const { run: misses, reused } = partitionFiles([entry], { enabled: cache.enabled, isGreen: cache.isGreen });
    const step = stageStep(misses, reused);
    if (misses.length === 0) {
      console.log(`\n== electron ${test}\nok: electron ${test} (reused, content hash) (0s)`);
      stop({ label: `electron ${test} (reused)`, ok: true, seconds: "0" }, { step });
      continue;
    }
    const result = run(`electron ${test}`, [process.execPath, "--test", test]);
    stop(result, { step, record: result.ok ? recordable([entry], { status: 0, report: null }) : [] });
  }
  const notes = ios ? runIosStage({ iosDir: join(ROOT, "ios"), selection: ios, stop }) : [];
  if (ios) steps.push({ ran: true, cacheHit: false, hashComplete: true, label: "iOS" });
  const seconds = ((Date.now() - started) / 1000).toFixed(0);
  const movedDuring = headMoved(startSha, headSha());
  if (movedDuring) {
    console.log(`\nverify:merge FAILED after ${seconds}s${waited}: ${movedDuring}`);
    if (options.report) report({ ok: false, failed: "HEAD moved during the gate", seconds, stages: results, queued }, startSha);
    process.exit(1);
  }
  console.log(`\nverify:merge OK in ${seconds}s${waited}: ${results.map((r) => `${r.label} ${r.seconds}s`).join("; ")}`);
  for (const note of notes) console.log(`verify:merge NOTE: ${note}`);
  if (mayStamp(steps)) writeOkStamp(startSha, notes);
  else console.log("verify:merge: no OK stamp: a step did not run and its content hash is incomplete");
  if (options.report) report({ ok: true, seconds, stages: results, notes, queued }, startSha);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
