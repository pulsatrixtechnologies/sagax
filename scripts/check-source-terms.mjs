// The npm package scan (scripts/build-npm-package.mjs) refuses a package that
// carries a forbidden term, but only after a full build, on a release tag.
// This runs the same scan, with the same tables and allowlist, on the tracked
// source that ends up in the package with its comments intact (server/ and
// shared/, compiled to dist-server by tsc, and skills/), so a comment or a
// string that names a person or an internal bot fails locally (pre-push)
// instead of on the tag. src/ is not scanned: the web build strips comments,
// and only the built bundle (the package scan) shows what is left.
//
//   node scripts/check-source-terms.mjs
//
// Tests and fixtures are not shipped, but the repository is public: a second
// pass runs the same hashed tables over every tracked test and fixture file
// (*.test.*, *.e2e.*, *.node-test.*, *.spec.*, and anything under tests/,
// testing/, e2e/, fixtures/, __tests__/ or __snapshots__/, in any case, so
// ios/Tests/, ios/UITests/ and Fixtures/ too), plus the whole ios/ tree,
// anywhere in the tree, each under its own path for the allowlist (#2830). Test data uses
// neutral names (Ada, Nimbus, acme, AB); an interop name the app really reads
// is allowlisted for test paths only, with its reason.
//
// A third pass reads the hashed EVERYWHERE_TERMS table (a word stored only as
// a digest) over every tracked text file, not only shipped code and tests.
// LICENSE and NOTICE are exempt from that hashed name check. third_party/
// stays out of both scans. The pass also takes the list of terms from the
// environment exactly as the term-guard CI job reads it (FORBIDDEN_TERMS,
// newline-separated, never committed). That list keeps its earlier file
// scope, so LICENSE and NOTICE are still scanned for it, as whole words,
// case-insensitively. Without FORBIDDEN_TERMS that half is skipped with a
// notice (the CI term-guard job still enforces it on a PR). The place is
// printed with the word masked.
//
//   FORBIDDEN_TERMS="$(cat private-terms.txt)" node scripts/check-source-terms.mjs
//
// The allowlist names built files, so a source file is scanned under the
// path it has in the package (dist-server/ for server/ and shared/).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { environmentTermScanned, everywhereTermScanned, loadAllowlist, scanEverywhere, scanText, secondPassPath } from "./npm-package-terms.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHIPPED = ["server", "shared", "business", "skills"];
// tsc emits only .ts; the skills ship as they are.
const TEXT = (file) => (file.startsWith("skills/") ? /\.(?:md|json|ya?ml|txt|mjs|js|ts|py|sh)$/i.test(file) : /\.tsx?$/.test(file));
const SKIPPED = /(?:\.test\.|\.e2e\.|\.node-test\.|\.generated\.|\/testing\/|\/__tests__\/)/;

const files = execFileSync("git", ["ls-files", "-z", "--", ...SHIPPED], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
  .split("\0")
  .filter((file) => file && TEXT(file) && !SKIPPED.test(file));

const packed = (file) => (/^(?:server|shared|business)\//.test(file) ? `dist-server/${file}` : file).replace(/\.tsx?$/, ".js");
const allowlist = loadAllowlist(join(root, "scripts", "npm-package-allowlist.json"));
let blocked = 0;
for (const file of files) {
  const text = readFileSync(join(root, file), "utf8");
  if (text.includes("\0")) continue;
  for (const hit of scanText(text, allowlist, packed(file))) {
    if (hit.allowedBy) continue;
    blocked++;
    // The context is masked by the scan (first letter, then asterisks), never the word.
    console.error(`${file}: ${hit.term} in ...${hit.context.replace(/\s+/g, " ")}...`);
  }
}
// Second pass: tests, fixtures and the iOS tree, anywhere, same hashed tables.
// Case does not matter (ios/Tests, ios/UITests, Fixtures/), and the iOS tree is
// scanned whole: secondPassPath in npm-package-terms.mjs.
const testFiles = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
  .split("\0")
  .filter(secondPassPath);
for (const file of testFiles) {
  let text;
  try {
    text = readFileSync(join(root, file), "utf8");
  } catch {
    continue;
  }
  if (text.includes("\0")) continue;
  for (const hit of scanText(text, allowlist, file)) {
    if (hit.allowedBy) continue;
    blocked++;
    const line = text.slice(0, hit.index).split("\n").length;
    console.error(`${file}:${line}: ${hit.term} in ...${hit.context.replace(/\s+/g, " ")}... (tests and fixtures)`);
  }
}
// Third pass: every tracked text file. The hashed table always runs.
// FORBIDDEN_TERMS from the environment is added when it is set.
const envTerms = (process.env.FORBIDDEN_TERMS ?? "")
  .split(/\r?\n/)
  .map((term) => term.trim())
  .filter(Boolean);
const escapeRegExp = (term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let everywhere = 0;
const envWord = envTerms.length
  ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${envTerms.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}])`, "giu")
  : null;
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
  .split("\0")
  .filter((file) => environmentTermScanned(file));
let hashedFiles = 0;
for (const file of tracked) {
  let text;
  try {
    text = readFileSync(join(root, file), "utf8");
  } catch {
    continue;
  }
  if (text.includes("\0")) continue;
  // Legal files stay in the environment scan below. The hashed name check skips them.
  if (everywhereTermScanned(file)) {
    hashedFiles++;
    for (const hit of scanEverywhere(text, allowlist, file)) {
      if (hit.allowedBy) continue;
      everywhere++;
      const line = text.slice(0, hit.index).split("\n").length;
      console.error(`${file}:${line}: ${hit.term} in ...${hit.context.replace(/\s+/g, " ")}...`);
    }
  }
  if (!envWord) continue;
  for (const match of text.matchAll(new RegExp(envWord.source, envWord.flags))) {
    everywhere++;
    const line = text.slice(0, match.index).split("\n").length;
    // Only the place is printed, never the term.
    console.error(`${file}:${line}: forbidden term (FORBIDDEN_TERMS), also in tests and fixtures`);
  }
}
if (!envTerms.length) {
  console.log("FORBIDDEN_TERMS not set: environment terms scan skipped (everywhere terms, tests and fixtures were scanned with the hashed tables)");
}
blocked += everywhere;
if (blocked) {
  console.error(`source term scan: ${blocked} forbidden term(s); neutralize the source or justify them in scripts/npm-package-allowlist.json`);
  process.exit(1);
}
console.log(`source term scan clean (${files.length} shipped files, ${testFiles.length} test and fixture files, ${hashedFiles} files for the everywhere terms${envTerms.length ? `, ${tracked.length} files for the environment terms` : ""})`);
