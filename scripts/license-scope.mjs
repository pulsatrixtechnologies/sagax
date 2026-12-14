#!/usr/bin/env node
// Writes the inventory of LICENSES/Apache-2.0-SCOPE.md: the files of this
// repository that still carry lines from the original project named in
// NOTICE. Those lines keep the Apache License 2.0; LICENSING.md says what
// covers the rest.
//
// A line counts as coming from the original project when `git blame -w`
// (whitespace changes ignored) gives it to a commit of that project's
// history. The scan blames each tracked text file over the range
// <ORIGINAL_PROJECT_HEAD>..HEAD: blame stops at the edge of that range, so a
// line it leaves on a boundary commit was already there in the original
// project. A binary file has no lines: it is listed when its content is,
// byte for byte, a file of that history. third_party/ is left out, because
// its components keep their own licenses.
//
// The inventory is a public file, read by the term scan like any other
// (scripts/check-source-terms.mjs). A path that scan would refuse is not
// printed: its file is counted in the entry of its closest directory.
//
//   node scripts/license-scope.mjs --json scan.json            scan (about 20 minutes), keep the result
//   node scripts/license-scope.mjs --from scan.json --write    write the inventory from a kept result
//   node scripts/license-scope.mjs --from scan.json --refresh <path>... --json scan.json --write
//                                                              scan only these paths again
//
// Run it on a clean checkout: the scan reads the commit, not the work tree.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadAllowlist, scanEverywhere } from "./npm-package-terms.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The last commit of the original project that was merged into this repository (2026-10-12). */
export const ORIGINAL_PROJECT_HEAD = "295f947dac548af954d0f792b8631269bb423fd0";
export const SCOPE_FILE = "LICENSES/Apache-2.0-SCOPE.md";
export const INVENTORY_START = "<!-- inventory:start (written by scripts/license-scope.mjs, do not edit by hand) -->";
export const INVENTORY_END = "<!-- inventory:end -->";
/** Third-party components keep their own licenses (NOTICE), whoever committed them. */
const LEFT_OUT = ["third_party/"];

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 30 });
}

/** Lines of a `git blame --porcelain` output, and how many of them sit on a boundary commit. */
export function countBlame(porcelain) {
  const perCommit = new Map();
  const boundary = new Set();
  let commit = "";
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("\t")) perCommit.set(commit, (perCommit.get(commit) ?? 0) + 1);
    else if (line === "boundary") boundary.add(commit);
    else {
      const header = /^([0-9a-f]{40,64}) \d+ \d+(?: \d+)?$/.exec(line);
      if (header) commit = header[1];
    }
  }
  let total = 0;
  let original = 0;
  for (const [sha, count] of perCommit) {
    total += count;
    if (boundary.has(sha)) original += count;
  }
  return { total, original };
}

/** Tracked regular files (no link, no submodule), with their blob and whether git reads them as binary. */
function trackedFiles(root) {
  const blobs = new Map();
  for (const entry of git(root, ["ls-files", "-s", "-z"]).split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const [mode, blob] = entry.slice(0, tab).split(" ");
    if (mode.startsWith("100")) blobs.set(entry.slice(tab + 1), blob);
  }
  const files = [];
  for (const entry of git(root, ["ls-files", "--eol", "-z"]).split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const path = entry.slice(tab + 1);
    const blob = blobs.get(path);
    if (!blob || LEFT_OUT.some((prefix) => path.startsWith(prefix))) continue;
    files.push({ path, blob, binary: entry.startsWith("i/-text") });
  }
  return files;
}

/**
 * Scans the commit checked out in `root`. `paths` limits the scan to these
 * files. Returns { date, scanned, text: [{ path, original, total }], binary: [path] }.
 */
export function scan({ root = ROOT, paths, progress } = {}) {
  const head = git(root, ["rev-parse", "HEAD"]).trim();
  const wanted = paths && new Set(paths);
  const files = trackedFiles(root).filter((file) => !wanted || wanted.has(file.path));
  const originalObjects = files.some((file) => file.binary)
    ? new Set(git(root, ["rev-list", "--objects", "--no-object-names", ORIGINAL_PROJECT_HEAD]).split("\n"))
    : new Set();
  const text = [];
  const binary = [];
  files.forEach((file, index) => {
    if (file.binary) {
      if (originalObjects.has(file.blob)) binary.push(file.path);
    } else {
      let counts = { total: 0, original: 0 };
      try {
        counts = countBlame(git(root, ["blame", "-w", "--porcelain", `${ORIGINAL_PROJECT_HEAD}..${head}`, "--", file.path]));
      } catch {
        // a file staged but not committed yet has no history to read
      }
      if (counts.original > 0) text.push({ path: file.path, ...counts });
    }
    progress?.(index + 1, files.length);
  });
  return { date: new Date().toISOString().slice(0, 10), scanned: files.length, text, binary };
}

const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A kept result with `paths` scanned again: the entries of a file that changed, moved or left. */
export function refresh(kept, paths, options = {}) {
  const again = scan({ ...options, paths });
  const stale = new Set(paths);
  return {
    ...kept,
    text: [...kept.text.filter((entry) => !stale.has(entry.path)), ...again.text].sort((a, b) => byPath(a.path, b.path)),
    binary: [...kept.binary.filter((path) => !stale.has(path)), ...again.binary].sort(byPath),
  };
}

const count = (value) => value.toLocaleString("en-US");
const group = (path) => (path.includes("/") ? `${path.slice(0, path.indexOf("/"))}/` : "(root files)");

/** Whether the term scan of the repository lets the scope file print this path. */
function termScan(root = ROOT) {
  const allowlist = loadAllowlist(join(root, "scripts", "npm-package-allowlist.json"));
  return (path) => scanEverywhere(path, allowlist, SCOPE_FILE).every((hit) => hit.allowedBy);
}

/**
 * The entries as the scope file prints them: a file under its own path, and
 * the files whose path may not be printed counted together under their
 * closest directory that may (`files` is their number).
 */
export function printedEntries(entries, printable) {
  const printed = new Map();
  for (const entry of entries) {
    let path = entry.path;
    while (!printable(path)) {
      const parent = path.replace(/\/$/, "");
      path = parent.includes("/") ? `${parent.slice(0, parent.lastIndexOf("/"))}/` : "./";
    }
    const folded = path !== entry.path;
    const at = printed.get(path) ?? { path, original: 0, total: 0, files: 0 };
    printed.set(path, { path, original: at.original + (entry.original ?? 0), total: at.total + (entry.total ?? 0), files: folded ? at.files + 1 : 0 });
  }
  return [...printed.values()].sort((a, b) => byPath(a.path, b.path));
}

/** The inventory section of the scope file, between its two markers. */
export function renderInventory(result, printable = termScan()) {
  const text = printedEntries(result.text, printable);
  const binary = printedEntries(result.binary.map((path) => ({ path })), printable);
  const groups = new Map();
  for (const entry of text) {
    const name = group(entry.path);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(entry);
  }
  const names = [...groups.keys()].sort((a, b) => (a.startsWith("(") ? -1 : b.startsWith("(") ? 1 : byPath(a, b)));
  const sum = (entries, key) => entries.reduce((total, entry) => total + entry[key], 0);
  const files = (entries) => entries.reduce((total, entry) => total + (entry.files || 1), 0);
  const below = (entry) => (entry.files ? `${count(entry.files)} ${entry.files === 1 ? "file" : "files"} below` : "");
  const out = [
    INVENTORY_START,
    "",
    `Scan of ${result.date}. Text files that carry lines from the original project: ${count(result.text.length)} (${count(sum(text, "original"))} lines, counted at that date). Binary files that are, byte for byte, files of the original project: ${count(result.binary.length)}.`,
    "",
    "| Directory | Files | Lines from the original project | Lines in those files |",
    "|---|---:|---:|---:|",
    ...names.map((name) => {
      const entries = groups.get(name);
      return `| ${name.startsWith("(") ? name : `\`${name}\``} | ${count(files(entries))} | ${count(sum(entries, "original"))} | ${count(sum(entries, "total"))} |`;
    }),
  ];
  for (const name of names) {
    out.push("", `## ${name}`, "");
    for (const entry of groups.get(name)) {
      out.push(`- \`${entry.path}\` (${entry.files ? `${below(entry)}, ` : ""}${count(entry.original)} of ${count(entry.total)} lines)`);
    }
  }
  if (binary.length > 0) {
    out.push("", "## Binary files", "");
    for (const entry of binary) out.push(`- \`${entry.path}\`${entry.files ? ` (${below(entry)})` : ""}`);
  }
  out.push("", INVENTORY_END);
  return out.join("\n");
}

/** The scope file's text with its inventory section replaced. */
export function withInventory(scopeText, inventory) {
  const start = scopeText.indexOf(INVENTORY_START);
  const end = scopeText.indexOf(INVENTORY_END);
  if (start < 0 || end < start) throw new Error(`${SCOPE_FILE} has no inventory section to replace`);
  return scopeText.slice(0, start) + inventory + scopeText.slice(end + INVENTORY_END.length);
}

/** The paths the scope file lists, text and binary. */
export function listedPaths(scopeText) {
  return [...scopeText.matchAll(/^- `([^`]+)`/gm)].map((match) => match[1]);
}

function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const from = option("--from");
  // --refresh takes every path up to the next option
  const paths = [];
  for (let at = argv.indexOf("--refresh") + 1; at > 0 && at < argv.length && !argv[at].startsWith("--"); at += 1) paths.push(argv[at]);
  const progress = (done, total) => {
    if (done % 500 === 0 || done === total) console.error(`${done} of ${total} files`);
  };
  let result = from ? JSON.parse(readFileSync(from, "utf8")) : scan({ progress });
  if (from && paths.length > 0) result = refresh(result, paths, { progress });
  const json = option("--json");
  if (json) writeFileSync(json, `${JSON.stringify(result, null, 1)}\n`);
  if (argv.includes("--write")) {
    const file = join(ROOT, SCOPE_FILE);
    writeFileSync(file, withInventory(readFileSync(file, "utf8"), renderInventory(result)));
  }
  const lines = result.text.reduce((total, entry) => total + entry.original, 0);
  console.log(`${result.text.length} text files, ${lines} lines from the original project, ${result.binary.length} binary files`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
