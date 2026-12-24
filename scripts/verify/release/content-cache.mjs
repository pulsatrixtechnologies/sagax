// Content cache for the pre-push gate (#6408). A green test file is reused
// when nothing it reads has changed: itself, the files it imports
// transitively, the lockfile, the test configuration, and the base the diff
// is compared with. A guard that reads the whole tree hashes that tree.
// An incomplete hash is not reused and does not authorize the OK stamp.
// A test file that reads the wall clock without a fake timer, or that calls
// the network at a host other than the local machine, is never cached.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { SOURCE_TEXT_TESTS, UI_GUARD_TESTS } from "./guard-tests.mjs";

/** Files that change what every vitest run does, hashed into every key. */
export const TEST_CONFIG_FILES = [
  "package.json",
  "pnpm-lock.yaml",
  "vite.config.ts",
  "tsconfig.json",
  "server/testing/setup.ts",
  "server/testing/global-setup.ts",
  "scripts/testing/ci-retry-runner.ts",
  "scripts/testing/known-failures.json",
];

/** Guards that read the tree as text or walk it. Their hash is the tree id,
 * so a change anywhere invalidates them and an unchanged tree reuses them. */
export const WHOLE_TREE_TESTS = new Set([
  ...UI_GUARD_TESTS,
  ...SOURCE_TEXT_TESTS,
  "scripts/stability/portable-paths.test.ts",
  "scripts/testing/cleared-bot-names.guard.test.ts",
  "scripts/testing/file-size-ratchet.test.ts",
  "src/locales/data-keys.test.ts",
  "src/locales/unused-keys.test.ts",
  "src/components/dialogs-close.test.ts",
  // a guard that reads a file its import graph does not link stays stale
  // under the import hash: it reads it by path (new URL, join), outside the
  // closure, so its whole-tree read list is the safe hash (#6408):
  //   view-transitions reads src/styles.css, src/components/GroupView.tsx
  //   and src/App.tsx-parts/, none of it imported;
  //   panel-tabs reads src/components/BotSettingsDialog.tsx;
  //   index-route-ratchet reads server/index.ts;
  //   agents-md reads AGENTS.md and the docs/code/*.md it names;
  //   knowledge reads AGENTS.md, server/self-knowledge/knowledge.generated.json
  //   and what buildKnowledge walks.
  "src/lib/view-transitions.test.ts",
  "src/components/bot-settings/panel-tabs.guard.test.ts",
  "scripts/testing/index-route-ratchet.test.ts",
  "scripts/testing/agents-md.guard.test.ts",
  "scripts/self-knowledge/knowledge.test.ts",
  "scripts/testing/ios-modifier-chain.guard.test.ts",
  "scripts/testing/license-scope.guard.test.ts",
  "scripts/testing/business-boundary.guard.test.ts",
  "scripts/testing/docs-media.guard.test.ts",
  "scripts/testing/jc-rules.guard.test.ts",
  "scripts/testing/message-role.guard.test.mjs",
]);

const TYPE_ONLY = /\b(?:import|export)\s+type\s+[^;]*?\bfrom\s*["'][^"']+["']/g;
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bvi\.(?:mock|doMock|importActual)\s*(?:<[^>]*>)?\s*\(\s*)["']([^"']+)["']/g;
const OPEN_DYNAMIC = /\b(?:import|require)\s*\(\s*(?!["'])/;
const WHOLE_TREE_READ = /\breaddirSync\s*\(|\breaddir\s*\(|\bls-files\b|\bglobSync\s*\(|\bfast-glob\b/;
const CLOCK = /\bDate\.now\s*\(|\bnew Date\s*\(\s*\)/;
const FAKE_CLOCK = /\buseFakeTimers\b|\bsetSystemTime\b/;
const NETWORK_CALL = /\b(?:fetch|axios\.(?:get|post|put|patch|delete|request)|https?\.request|http\.get|https\.get|net\.connect)\s*\(\s*["'`](https?:\/\/[^"'`\s]+)/g;
const RESOLVE_SUFFIXES = ["", ".ts", ".tsx", ".mts", ".mjs", ".js", ".cjs", ".json", "/index.ts", "/index.tsx", "/index.mjs", "/index.js"];

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** True unless this run asks for the cache to stay off (`--no-content-cache`
 * or SAGAX_VERIFY_CONTENT_CACHE=0). One push, not a session switch. */
export function contentCacheEnabled(env = {}, flagOff = false) {
  if (flagOff) return false;
  const value = String(env.SAGAX_VERIFY_CONTENT_CACHE ?? "").trim().toLowerCase();
  return value !== "0" && value !== "off" && value !== "false";
}

const LOCAL_HOST = new Set(["localhost", "127.0.0.1", "::1"]);

/** Why a test file cannot be cached, from its own source. Empty when the
 * file does not read the wall clock, and does not call the network at a
 * host other than the local machine. A URL that only appears as text is
 * not a network read. */
export function externalReadReason(text) {
  const reasons = [];
  if (CLOCK.test(text) && !FAKE_CLOCK.test(text)) reasons.push("clock");
  for (const match of text.matchAll(NETWORK_CALL)) {
    let host = "";
    try { host = new URL(match[1]).hostname; } catch { continue; }
    if (!LOCAL_HOST.has(host)) {
      reasons.push("network");
      break;
    }
  }
  return reasons;
}

/** A file read by path (new URL, join, a bare name) but never imported: the
 * import closure does not link it, so a key from the closure alone stays
 * stale when it changes. */
const PATH_READ = /\breadFileSync\s*\(\s*(?:new URL|join|resolve)\s*\([^)]*\)|\breadFileSync\s*\(\s*["'][^"']+["']/g;

/** True when `text` reads a file by path that `closure` does not cover. */
export function readsOutsideClosure(file, text, closure) {
  const covered = new Set(closure);
  for (const match of text.matchAll(PATH_READ)) {
    const spec = /["']([^"']+)["']/.exec(match[0].replace(/^readFileSync\s*\(\s*(?:new URL|join|resolve)?\s*\(?\s*/, ""))?.[1];
    if (!spec || /^(node:|https?:)/.test(spec)) continue;
    let target = spec;
    if (spec.startsWith("@/")) target = posix.join("src", spec.slice(2));
    else if (spec.startsWith(".")) target = posix.normalize(posix.join(posix.dirname(file), spec));
    else continue;
    const stripped = target.replace(/\.[cm]?jsx?$/, "");
    if ([target, stripped].some((candidate) => covered.has(candidate))) continue;
    return true;
  }
  return false;
}

export function readsWholeTree(file, text) {
  return WHOLE_TREE_TESTS.has(file) || WHOLE_TREE_READ.test(text);
}

/** A relative or `@/` specifier, or null when it is a package (the lockfile
 * covers those). Undefined when it should be a file and none exists. */
export function resolveSpecifier(fromFile, specifier, exists) {
  let target = null;
  if (specifier.startsWith("@/")) target = posix.join("src", specifier.slice(2));
  else if (specifier.startsWith(".")) target = posix.normalize(posix.join(posix.dirname(fromFile), specifier));
  else return null;
  const stripped = target.replace(/\.[cm]?jsx?$/, "");
  const stems = stripped === target ? [target] : [target, stripped];
  for (const stem of stems) {
    for (const suffix of RESOLVE_SUFFIXES) {
      const candidate = stem + suffix;
      if (exists(candidate)) return candidate;
    }
  }
  return undefined;
}

/** Static and literal dynamic imports of `file`, plus whether the test file
 * itself has a computed import (the hash cannot name that target). */
export function importClosure(file, read, exists) {
  const seen = new Set();
  const queue = [file];
  let complete = true;
  let openDynamic = false;
  while (queue.length) {
    const current = queue.pop();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    let text;
    try { text = read(current); } catch { complete = false; continue; }
    if (current === file && OPEN_DYNAMIC.test(text)) openDynamic = true;
    for (const match of text.replace(TYPE_ONLY, "").matchAll(SPECIFIER)) {
      const resolved = resolveSpecifier(current, match[1], exists);
      if (resolved === undefined) { complete = false; continue; }
      if (resolved) queue.push(resolved);
    }
  }
  return { files: [...seen].sort(), complete: complete && !openDynamic };
}

/** Hash of the test configuration files. Null when one of them is missing. */
export function configDigest(entries) {
  if (entries.some((entry) => entry.text == null)) return null;
  const lines = [...entries].sort((a, b) => a.path.localeCompare(b.path)).map((entry) => `${entry.path} ${sha256(entry.text)}`);
  return sha256(lines.join("\n"));
}

export function digestKey({ testFile, base, tree, wholeTree, configHash, files }) {
  const lines = [
    `test ${testFile}`,
    `base ${base ?? ""}`,
    `whole ${wholeTree ? "1" : "0"}`,
    `tree ${wholeTree ? (tree ?? "") : ""}`,
    `config ${configHash ?? ""}`,
  ];
  if (!wholeTree) for (const file of files) lines.push(`${file.path} ${file.digest}`);
  const complete = Boolean(base) && Boolean(configHash) && (wholeTree ? Boolean(tree) : files.length > 0 && files.every((file) => file.digest));
  if (!complete) return { complete: false, hash: null };
  return { complete: true, hash: sha256(lines.join("\n")) };
}

/** The cache key of one test file. `hash` is null when the key is incomplete. */
export function contentKey({ file, read, exists, base, tree, configHash }) {
  let text;
  try { text = read(file); } catch { return { file, complete: false, hash: null, reasons: [] }; }
  const reasons = externalReadReason(text);
  if (readsWholeTree(file, text)) {
    const key = digestKey({ testFile: file, base, tree, wholeTree: true, configHash, files: [] });
    return { file, ...key, reasons };
  }
  const closure = importClosure(file, read, exists);
  // a file the test reads by path and never imports is invisible to the
  // closure hash (#6408): hash the tree instead
  if (closure.complete && !readsWholeTree(file, text) && readsOutsideClosure(file, text, closure.files)) {
    const key = digestKey({ testFile: file, base, tree, wholeTree: true, configHash, files: [] });
    return { file, ...key, reasons };
  }
  const hashed = [];
  let readable = true;
  for (const path of closure.files) {
    try { hashed.push({ path, digest: sha256(read(path)) }); } catch { readable = false; hashed.push({ path, digest: "" }); }
  }
  const key = digestKey({ testFile: file, base, tree, wholeTree: false, configHash, files: hashed });
  const complete = key.complete && closure.complete && readable;
  return { file, complete, hash: complete ? key.hash : null, reasons };
}

/** A light check reads the tree (lint, typecheck, catalogs, terms). */
export function lightKey({ label, base, tree, configHash }) {
  return digestKey({ testFile: `light:${label}`, base, tree, wholeTree: true, configHash, files: [] });
}

/** Split files into those that must run and those a complete green hash covers. */
export function partitionFiles(entries, { enabled, isGreen }) {
  const run = [];
  const reused = [];
  for (const entry of entries) {
    const reasons = entry.reasons ?? [];
    const reusable = Boolean(enabled) && reasons.length === 0 && entry.complete === true && Boolean(entry.hash) && isGreen(entry.hash);
    if (reusable) reused.push(entry);
    else run.push(entry);
  }
  return { run, reused };
}

/** One stage's evidence for the OK stamp. Null when the stage had no files. */
export function stageStep(run, reused) {
  if (run.length === 0 && reused.length === 0) return null;
  if (run.length === 0) return { ran: false, cacheHit: true, hashComplete: reused.every((entry) => entry.complete === true && Boolean(entry.hash)) };
  return { ran: true, cacheHit: false, hashComplete: true };
}

/** The OK stamp is written only when every step ran, or was skipped because
 * its content hash was complete. An incomplete hash is not enough. */
export function mayStamp(steps) {
  return steps.length > 0 && steps.every((step) => step.ran === true || (step.cacheHit === true && step.hashComplete === true));
}

export function greenPath(dir, hash) {
  if (!dir || !/^[0-9a-f]{64}$/.test(hash ?? "")) return null;
  return join(dir, "content", hash);
}

export function writeGreen(dir, hash, file, when = new Date().toISOString()) {
  const path = greenPath(dir, hash);
  if (!path) return false;
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `ok ${when}\n${file}\n`);
  renameSync(tmp, path);
  return true;
}

export function isGreenFile(dir, hash) {
  const path = greenPath(dir, hash);
  if (!path || !existsSync(path)) return false;
  try { return readFileSync(path, "utf8").startsWith("ok "); } catch { return false; }
}

/** Repo-relative files the JSON reporter marked passed. */
export function passedFiles(report, wanted) {
  const results = report?.testResults ?? [];
  const passed = [];
  for (const file of wanted) {
    const hit = results.find((result) => {
      const name = String(result?.name ?? "").split("\\").join("/");
      return name === file || name.endsWith(`/${file}`);
    });
    if (hit?.status === "passed") passed.push(file);
  }
  return passed;
}

/** Green files worth recording. A failed batch keeps only the files the
 * reporter saw pass. A file that reads the clock or the network is never stored. */
export function recordable(entries, { status, report }) {
  const eligible = entries.filter((entry) => entry.complete === true && entry.hash && (entry.reasons?.length ?? 0) === 0);
  if (status === 0) return eligible;
  const passed = new Set(passedFiles(report, eligible.map((entry) => entry.file)));
  return eligible.filter((entry) => passed.has(entry.file));
}
