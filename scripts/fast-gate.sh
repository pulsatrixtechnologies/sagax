#!/usr/bin/env bash
# fast-gate.sh: the common fast merge gate of every coding role (Sagax,
# Perspicax, Pulsatrix Flow, the web site; on the Mac and in a cloud run
# Pod, where the run image installs it as /usr/local/bin/fast-gate).
#
# typecheck + lint + terms + the tests of the touched files, in parallel,
# 4 checks at a time at most. Never the full suite: that runs once, at the
# version cut. It only reads the repository and writes its logs.
#
#   scripts/fast-gate.sh [--base <ref>] [--jobs <n>] [--only <a,b>] [--list] [--dry-run]
#
#   --base     what "touched" is measured against (default: $FAST_GATE_BASE,
#              else the branch's upstream, else origin/HEAD); the touched
#              files are the commits since the merge base plus the working
#              tree (staged, unstaged, untracked)
#   --jobs     checks at once (default $FAST_GATE_JOBS, else 4; capped at 4)
#   --only     a comma list of check names (typecheck, lint, terms, catalogs,
#              tests, beside, related, rust-fmt, rust, py, extra-<name>)
#   --list     print the touched files and the checks, run nothing
#   --dry-run  print each check's command, run nothing
#
# What it detects (from the repository root):
#   package.json   typecheck (script "typecheck", else tsc --noEmit when a
#                  tsconfig.json exists), lint (oxlint, else eslint, on the
#                  touched files), terms (script "check:terms"), catalogs
#                  (script "i18n:check", only when --only names it), tests
#                  (vitest on the touched tests and, for a touched source,
#                  the tests of its stem, plus the tests that import it
#                  under the same 150s ceiling as the related tests),
#                  beside (the same touched tests and stem tests, with no
#                  import graph: a working push asks for this and not tests),
#                  related (vitest on the tests that import a touched source
#                  through other files, nearest first, bounded)
#   Cargo.toml     rust-fmt (cargo fmt --check on the touched crates), rust
#                  (cargo clippy -D warnings then cargo test, on the touched
#                  crates, one job so they do not wait on the build lock)
#   *.py touched   py (py_compile, ruff when installed, unittest on the
#                  touched test_*.py and the test_<stem>.py beside a source)
#   Makefile       terms also runs `make dash-check` when the target exists
#   .fast-gate     extra checks of the repository, one per line,
#                  "<name>: <command>" ("#" starts a comment); each runs as
#                  extra-<name> with FAST_GATE_FILES (newline list) set;
#                  a check that does not apply to the lot prints a line
#                  "fast-gate: skip: <why>" and exits 0, and the summary
#                  shows it as skipped
#
# Exit 0 when every check passed or was skipped, 1 when one failed, 2 on a
# usage error. The logs stay in $FAST_GATE_LOG_DIR (default a temporary
# directory, printed at the end).
#
# FAST_GATE_CHECK_TIMEOUT (#10606): seconds past which a check is stopped for
# good (its whole process group: SIGTERM, then SIGKILL 5 s later, the child
# steps ignore the terminate signal), default 3600, well above a normal
# check. The summary names the check and how long it ran, and the gate is
# red, which releases the push lane.
set -u

BASE="${FAST_GATE_BASE:-}"
JOBS="${FAST_GATE_JOBS:-4}"
ONLY=""
LIST=0
DRY=0

usage() { sed -n '2,40p' "$0" | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="${2:-}"; shift 2 ;;
    --base=*) BASE="${1#--base=}"; shift ;;
    --jobs) JOBS="${2:-}"; shift 2 ;;
    --jobs=*) JOBS="${1#--jobs=}"; shift ;;
    --only) ONLY="${2:-}"; shift 2 ;;
    --only=*) ONLY="${1#--only=}"; shift ;;
    --list) LIST=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "fast-gate: unknown argument $1" >&2; exit 2 ;;
  esac
done

case "$JOBS" in ''|*[!0-9]*) echo "fast-gate: --jobs takes a number" >&2; exit 2 ;; esac
[ "$JOBS" -lt 1 ] && JOBS=1
[ "$JOBS" -gt 4 ] && JOBS=4

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "fast-gate: not inside a git repository" >&2; exit 2; }
cd "$ROOT" || exit 2

LOG_DIR="${FAST_GATE_LOG_DIR:-}"
if [ -z "$LOG_DIR" ]; then
  LOG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/fast-gate.XXXXXX")" || exit 2
else
  mkdir -p "$LOG_DIR" || exit 2
fi

# --- touched files -----------------------------------------------------------

if [ -z "$BASE" ]; then
  BASE="$(git rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' 2>/dev/null || true)"
  # The branch's own remote copy is no base: what it adds is already pushed.
  case "$BASE" in */"$(git rev-parse --abbrev-ref HEAD 2>/dev/null)") BASE="" ;; esac
fi
if [ -z "$BASE" ]; then
  BASE="$(git symbolic-ref -q --short refs/remotes/origin/HEAD 2>/dev/null || true)"
fi
SINCE=""
if [ -n "$BASE" ]; then
  SINCE="$(git merge-base HEAD "$BASE" 2>/dev/null || true)"
  [ -z "$SINCE" ] && echo "fast-gate: no merge base with $BASE, the working tree alone"
fi

TOUCHED="$LOG_DIR/touched.txt"
# (a reused log folder keeps no cut list of an earlier run)
rm -f "$LOG_DIR/related-cut.txt" "$LOG_DIR/related-skip.txt" "$LOG_DIR/direct-cut.txt" "$LOG_DIR"/*.timeout "$LOG_DIR"/*.kill
{
  [ -n "$SINCE" ] && git diff --name-only --diff-filter=ACMR "$SINCE" HEAD
  git diff --name-only --diff-filter=ACMR HEAD 2>/dev/null
  git diff --name-only --diff-filter=ACMR --cached 2>/dev/null
  git ls-files --others --exclude-standard
} | sort -u | while IFS= read -r f; do [ -f "$f" ] && printf '%s\n' "$f"; done > "$TOUCHED"

touched_match() { grep -E "$1" "$TOUCHED" || true; }

# --- check registry ----------------------------------------------------------

NAMES=""
# Whether --only keeps a check (every check without --only).
wanted() { [ -z "$ONLY" ] && return 0; case ",$ONLY," in *",$1,"*) return 0 ;; esac; return 1; }
# Named in --only. Unlike wanted, an empty --only does not select it, so
# catalogs and beside stay out of the default run. The tests check already
# includes the beside files, and the whole merge gate runs the catalogs.
named() { case ",$ONLY," in *",$1,"*) return 0 ;; esac; return 1; }
add_check() { # name command
  local name="$1" cmd="$2"
  wanted "$name" || return 0
  NAMES="$NAMES $name"
  printf '%s\n' "$cmd" > "$LOG_DIR/$name.cmd"
}

q() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
qlist() { local out="" f; while IFS= read -r f; do [ -n "$f" ] && out="$out $(q "$f")"; done; printf '%s' "$out"; }

# Node / TypeScript
if [ -f package.json ]; then
  if [ -f pnpm-lock.yaml ]; then PM=pnpm; elif [ -f yarn.lock ]; then PM=yarn; else PM="npm"; fi
  has_script() { node -e 'const s=require("./package.json").scripts||{};process.exit(s[process.argv[1]]?0:1)' "$1" 2>/dev/null; }
  BIN="$ROOT/node_modules/.bin"
  JS="$(touched_match '\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte)$')"
  if [ -n "$JS" ]; then
    if has_script typecheck; then add_check typecheck "$PM run -s typecheck"
    elif [ -f tsconfig.json ] && [ -x "$BIN/tsc" ]; then add_check typecheck "$(q "$BIN/tsc") --noEmit"
    fi
    # The generated resources oxlint ignores (.oxlintrc.json ignorePatterns) are
    # dropped too: a bundle-only change (for example a regenerated
    # ios/.../Resources/*.js) has nothing for oxlint to lint, and an oxlint run
    # on an all-ignored path exits non-zero ("No files found to lint"), which
    # would mark the gate red on a change oxlint never meant to check.
    LINTABLE="$(printf '%s\n' "$JS" | grep -vE '(^|/)(dist|build|node_modules|third_party|release|electron/vendor|electron/resources|ios/Sources/CompanionCore/Resources)/' || true)"
    if [ -n "$LINTABLE" ]; then
      if [ -x "$BIN/oxlint" ]; then add_check lint "$(q "$BIN/oxlint") --deny-warnings$(printf '%s\n' "$LINTABLE" | qlist)"
      elif [ -x "$BIN/eslint" ]; then add_check lint "$(q "$BIN/eslint") --max-warnings 0$(printf '%s\n' "$LINTABLE" | qlist)"
      fi
    fi
    # The touched tests, and for a touched source the tests of its stem and
    # every test that imports it (a relative import, a dynamic import or a
    # mock of it). Never the whole folder: src/lib and src/components hold
    # over 400 and 500 test files, so one touched file there ran nearly the
    # whole suite on the author's machine, which the rule of this gate
    # forbids (the tests of the touched files only; every test runs by
    # itself after the merge, names the pull request and opens an issue).
    # For the same reason a source imported by more than 25 test files
    # brings only the tests of its own name, and the gate prints its count.
    # The importers that bound keeps still have the same time ceiling as
    # the related tests (#6407): 150 s estimated (FAST_GATE_RELATED_SECONDS),
    # their own pool, not shared with the related list. What does not fit
    # is listed in direct-cut.txt and runs after the merge. The gate says
    # how many it cut. The tests of the touched file's own stem stay outside
    # that pool: they are the tests beside the touched file.
    # An import through a path alias of tsconfig.json or of a folder's index
    # counts like a relative one.
    #
    # related (#4138): the tests that reach a touched source through other
    # files of the import graph (a test of the chat that renders a row that
    # renders the touched pill), as vitest's related mode finds them, run as
    # their own check. Lots that ran only the tests beside their files left
    # four of these red on main. The whole graph of a UI file is about 500
    # test files (ten minutes), so the gate walks it breadth first, at most
    # $FAST_GATE_RELATED_DEPTH files away (default 3), the nearest first and,
    # at one distance, those in the touched files' folders first.
    #
    # The ceiling is time, not a count (#4316): 120 light files of the
    # interface take two minutes, 120 files of the server (a driver's test
    # alone takes a minute and a half) took over ten. The gate keeps the
    # files whose estimated seconds fit in $FAST_GATE_RELATED_SECONDS
    # (default 150): a file weighs its recorded seconds in
    # $FAST_GATE_TEST_WEIGHTS (default scripts/testing/vitest-shard-weights.json
    # when the repository has it), else 1 s, an e2e file the median e2e file.
    # Measured on recent lots (#4316), replayed on their merge base on a busy
    # machine: #4356 ran 144 of 488 related files in 145 s, #4354 67 of 934
    # (server files) in 170 s; the estimates of #4348 (67 files, 86 s, no cut),
    # #4226 (53 of 576) and #4260 (87 of 1086) fill the ceiling.
    # $FAST_GATE_RELATED_MAX, when set, also bounds the count. When the
    # ceiling cuts the list the gate says how many files it ran, how many it
    # cut, and writes the cut ones to related-cut.txt in its log folder: they
    # run after the merge. A type-only import is no dependency. A test in the
    # repository's known failures list (scripts/testing/known-failures.json)
    # is not related work: it is skipped (-t), the rest of its file runs.
    # A test that starts a source by its path (the server's index.ts) counts
    # as importing it, and one that calls a route a touched source serves
    # comes first at its distance (#4391).
    TESTS="$LOG_DIR/tests.txt"
    RELATED="$LOG_DIR/related.txt"
    BESIDE="$LOG_DIR/beside.txt"
    : > "$TESTS"
    : > "$RELATED"
    : > "$BESIDE"
    # beside is the narrow list: changed tests and stem tests, no import
    # graph. tests and related still read the graph. Direct importers share
    # the related tests' time ceiling (#6407). One selection per run.
    SELECT_OUT="$TESTS"
    BESIDE_ONLY=""
    if named beside && ! wanted tests && ! wanted related; then
      SELECT_OUT="$BESIDE"
      BESIDE_ONLY=1
    fi
    # The import graph is read only when tests or related runs.
    if [ -n "$BESIDE_ONLY" ] || wanted tests || wanted related; then FAST_GATE_BESIDE_ONLY="$BESIDE_ONLY" FAST_GATE_TOUCHED_JS="$JS" FAST_GATE_RELATED_OUT="$RELATED" FAST_GATE_RELATED_CUT="$LOG_DIR/related-cut.txt" FAST_GATE_RELATED_SKIP="$LOG_DIR/related-skip.txt" FAST_GATE_DIRECT_CUT="$LOG_DIR/direct-cut.txt" node -e '
      const fs = require("fs"), path = require("path").posix;
      const { execFileSync } = require("child_process");
      const isTest = (f) => /\.(test|spec)\.[^/]+$/.test(f);
      const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte)$/;
      const noExt = (f) => f.replace(CODE, "");
      const touched = process.env.FAST_GATE_TOUCHED_JS.split("\n").filter(Boolean);
      const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8", maxBuffer: 1 << 28 })
        .split("\n").filter((f) => CODE.test(f) && !/\.d\.[mc]?ts$/.test(f) && !/(^|\/)node_modules\//.test(f) && fs.existsSync(f));
      const all = files.filter(isTest);
      const out = new Set();
      const sources = [];
      for (const f of touched) {
        if (isTest(f)) { out.add(f); continue; }
        const stem = noExt(f) + ".";
        for (const t of all) if (t.startsWith(stem)) out.add(t);
        sources.push(f);
      }
      // beside (#6438): changed tests and stem tests only. The import graph
      // stays out, so a working push does not pull in tests reached by imports.
      if (process.env.FAST_GATE_BESIDE_ONLY === "1") {
        process.stdout.write([...out].sort().map((f) => f + "\n").join(""));
        process.exit(0);
      }
      if (sources.length) {
        // The import graph of the repository, read once: who imports each file.
        const byStem = new Map(files.map((f) => [noExt(f), f]));
        // The path aliases of tsconfig.json ("@/*" to "./src/*"): a file that
        // imports a touched source through one imports it all the same.
        const aliases = [];
        try {
          const paths = JSON.parse(fs.readFileSync("tsconfig.json", "utf8")).compilerOptions.paths;
          for (const [from, to] of Object.entries(paths)) {
            if (from.endsWith("/*") && Array.isArray(to) && typeof to[0] === "string" && to[0].endsWith("/*")) aliases.push([from.slice(0, -1), path.normalize(to[0].slice(0, -1))]);
          }
        } catch { /* no tsconfig, or no aliases in it */ }
        const resolve = (from, to) => {
          let target = null;
          if (to.startsWith("./") || to.startsWith("../")) target = path.normalize(path.join(path.dirname(from), to));
          else for (const [prefix, base] of aliases) if (to.startsWith(prefix)) { target = path.normalize(path.join(base, to.slice(prefix.length))); break; }
          // an index file is imported by its folder name
          return target === null ? null : byStem.get(noExt(target)) ?? byStem.get(path.join(target, "index")) ?? null;
        };
        const typeOnly = /\b(?:import|export)\s+type\s+[^;]*?\bfrom\s*["\x27][^"\x27]+["\x27]/g;
        const spec = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bvi\.(?:mock|doMock|importActual)\s*(?:<[^>]*>)?\s*\(\s*)["\x27]([^"\x27]+)["\x27]/g;
        const importers = new Map();
        const link = (target, f) => {
          if (!importers.has(target)) importers.set(target, new Set());
          importers.get(target).add(f);
        };
        // #4391: a test that starts a source by its path, join(<its own
        // folder>, "..", "index.ts"), runs it as much as one importing it
        // does (the tests that start the server and call its routes).
        const ownDir = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(?:dirname\(\s*fileURLToPath\(\s*import\.meta\.url\s*\)\s*\)|import\.meta\.dirname)\s*;/g;
        const quoted = /["\x27]([^"\x27]+)["\x27]/g;
        const testText = new Map();
        for (const f of files) {
          let text;
          try { text = fs.readFileSync(f, "utf8"); } catch { continue; }
          for (const m of text.replace(typeOnly, "").matchAll(spec)) {
            const target = resolve(f, m[1]);
            if (!target || target === f) continue;
            link(target, f);
          }
          if (!isTest(f)) continue;
          testText.set(f, text);
          const own = ["import\\.meta\\.dirname", ...[...text.matchAll(ownDir)].map((m) => m[1].replace(/\$/g, "\\$"))];
          const joins = new RegExp(`\\bjoin\\(\\s*(?:${own.join("|")})\\s*((?:,\\s*["\x27][^"\x27]+["\x27]\\s*)+)\\)`, "g");
          for (const m of text.matchAll(joins)) {
            const target = path.normalize(path.join(path.dirname(f), ...[...m[1].matchAll(quoted)].map((s) => s[1])));
            if (target !== f && CODE.test(target) && byStem.get(noExt(target)) === target) link(target, f);
          }
        }
        // The routes a touched source serves (/api/instances): a test that
        // calls them is the nearest of its distance, the most calls first.
        const roots = new Set();
        for (const s of sources) {
          let text = "";
          try { text = fs.readFileSync(s, "utf8"); } catch { /* deleted */ }
          for (const m of text.matchAll(/\\?\/api\\?\/([A-Za-z][\w-]*)/g)) roots.add(`/api/${m[1]}`);
        }
        const calls = (t) => {
          const text = testText.get(t) ?? "";
          let n = 0;
          for (const r of roots) n += text.split(r).length - 1;
          return n;
        };
        // A source that a large part of the suite imports (a store, a test
        // helper) would bring hundreds of files: past the bound its importers
        // wait for the run after the merge, and the gate says so.
        // #4407: two exceptions, because that wait is the version cut and the
        // tests went red on main in between.
        // A shared module: the stem tests of every file that imports it
        // directly (place-view.ts is imported by surface.ts, so
        // surface.test.ts runs). The time ceiling used to fill with earlier
        // files and cut that test.
        // The verification fixture (scripts/control-omb.ts): every test that
        // imports it runs. The 25 bound used to keep only the test of its
        // own name, then the ceiling cut the server suites that launch it.
        const most = 25;
        const sharedModule = (f) => f.startsWith("shared/") && !isTest(f);
        const verificationFixture = (f) => f === "scripts/control-omb.ts";
        const stemTests = (file) => {
          const stem = noExt(file) + ".";
          return all.filter((t) => t.startsWith(stem));
        };
        // Direct importers wait for the ceiling below. Stem tests of the
        // non-test files that import a shared module stay in `out` (#4407).
        const direct = [];
        for (const source of sources) {
          const tests = [...(importers.get(source) ?? [])].filter(isTest);
          if (verificationFixture(source) || tests.length <= most) {
            for (const t of tests) direct.push(t);
          } else {
            console.error(`fast-gate: ${source} is imported by ${tests.length} test files: only the tests of its own name run here, the others run after the merge`);
          }
          if (!sharedModule(source)) continue;
          for (const importer of importers.get(source) ?? []) {
            if (isTest(importer)) continue;
            for (const t of stemTests(importer)) out.add(t);
          }
        }
        // related: breadth first through the files that import a touched
        // source, nearest first.
        const depthMax = Math.max(1, Number(process.env.FAST_GATE_RELATED_DEPTH) || 3);
        const maxSet = (process.env.FAST_GATE_RELATED_MAX ?? "") !== "";
        const cap = maxSet ? Math.max(0, Number(process.env.FAST_GATE_RELATED_MAX) || 0) : Infinity;
        const ceilingSet = (process.env.FAST_GATE_RELATED_SECONDS ?? "") !== "";
        const ceiling = ceilingSet ? Math.max(0, Number(process.env.FAST_GATE_RELATED_SECONDS) || 0) : 150;
        // Recorded seconds per test file, as the CI shards weigh them: an
        // unlisted file is light (1 s), an unlisted e2e file the median e2e.
        const E2E = /\.e2e\.test\.[^/]+$/;
        let weights = {};
        const weightsFile = process.env.FAST_GATE_TEST_WEIGHTS || "scripts/testing/vitest-shard-weights.json";
        try { weights = JSON.parse(fs.readFileSync(weightsFile, "utf8")); } catch { /* no recorded seconds */ }
        const e2eSeconds = Object.entries(weights).filter(([f]) => E2E.test(f)).map(([, s]) => Number(s) || 1).sort((a, b) => a - b);
        const unlistedE2e = e2eSeconds.length ? e2eSeconds[Math.floor(e2eSeconds.length / 2)] : 1;
        const estimate = (f) => Number(weights[f]) || (E2E.test(f) ? unlistedE2e : 1);
        // A known failure (scripts/testing/known-failures.json) does not
        // belong to the lot: its test is skipped, the other tests of its file still run
        // (#4391: the whole file was left out for two listed tests, and a
        // third one turned red unseen). A file listed as a whole stays out.
        const known = new Map();
        try {
          for (const t of JSON.parse(fs.readFileSync("scripts/testing/known-failures.json", "utf8")).tests) {
            if (!known.has(t.file)) known.set(t.file, []);
            known.get(t.file).push(t.test);
          }
        } catch { /* no list */ }
        const wholeFileKnown = (f) => (known.get(f) ?? []).includes("(whole file)");
        // #6407: tests that import a touched source directly. Same 150s
        // estimate as the related tests, counted on its own. A file that
        // does not fit is cut; a lighter one after it may still fit.
        const directSeen = new Set();
        const directList = [];
        for (const t of direct) {
          if (directSeen.has(t) || out.has(t) || wholeFileKnown(t)) continue;
          directSeen.add(t);
          directList.push(t);
        }
        directList.sort((a, b) => (a < b ? -1 : 1));
        const directCut = [];
        let directSpent = 0;
        for (const t of directList) {
          const s = estimate(t);
          if (directSpent + s <= ceiling) { out.add(t); directSpent += s; }
          else directCut.push(t);
        }
        if (directList.length) {
          const ran = directList.length - directCut.length;
          console.error(directCut.length
            ? `fast-gate: direct imports: ${ran} of ${directList.length} test file(s) that import a touched source run here (about ${directSpent}s of the ${ceiling}s ceiling); the ceiling cut ${directCut.length}, listed in direct-cut.txt of the logs: they run after the merge`
            : `fast-gate: direct imports: ${directList.length} test file(s) import a touched source (about ${directSpent}s, under the ${ceiling}s ceiling)`);
        }
        fs.writeFileSync(process.env.FAST_GATE_DIRECT_CUT, directCut.sort().map((f) => f + "\n").join(""));
        const dirs = [...new Set(sources.map((s) => path.dirname(s)))];
        const nearness = (t) => Math.max(...dirs.map((d) => (t.startsWith(d + "/") ? d.split("/").length : 0)));
        const seen = new Set(sources);
        for (const t of directCut) seen.add(t);
        const related = [], cut = [];
        let spent = 0, frontier = sources;
        for (let depth = 1; depth <= depthMax && frontier.length; depth++) {
          const next = [], level = [];
          for (const f of frontier) for (const importer of importers.get(f) ?? []) {
            if (seen.has(importer)) continue;
            seen.add(importer);
            if (!isTest(importer)) next.push(importer);
            else if (!out.has(importer) && !wholeFileKnown(importer)) level.push(importer);
          }
          level.sort((a, b) => calls(b) - calls(a) || nearness(b) - nearness(a) || (a < b ? -1 : 1));
          // nearest first; a file that does not fit is cut, a lighter one
          // after it may still fit
          for (const t of level) {
            const s = estimate(t);
            if (related.length < cap && spent + s <= ceiling) { related.push(t); spent += s; } else cut.push(t);
          }
          frontier = next;
        }
        if (related.length || cut.length) {
          const total = related.length + cut.length;
          console.error(cut.length
            ? `fast-gate: related: ${related.length} of ${total} test file(s) that reach the touched sources through imports run here (about ${spent}s of the ${ceiling}s ceiling${maxSet ? ` and the ${cap} file bound` : ""}); the ceiling cut ${cut.length}, listed in related-cut.txt of the logs: they run after the merge`
            : `fast-gate: related: ${related.length} test file(s) reach the touched sources through imports (about ${spent}s, under the ${ceiling}s ceiling)`);
        }
        fs.writeFileSync(process.env.FAST_GATE_RELATED_CUT, cut.sort().map((f) => f + "\n").join(""));
        fs.writeFileSync(process.env.FAST_GATE_RELATED_OUT, related.sort().map((f) => f + "\n").join(""));
        // vitest names a test "<describe> > <test>", as the list does
        const skip = related.flatMap((f) => known.get(f) ?? []).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        fs.writeFileSync(process.env.FAST_GATE_RELATED_SKIP, skip.length ? `^(?!(?:.* )?(?:${skip.join("|")})$)` : "");
      }
      process.stdout.write([...out].sort().map((f) => f + "\n").join(""));
    ' > "$SELECT_OUT"; fi
    # A known failure (scripts/testing/known-failures.json) is red on main
    # already: a lot that did not make it red does not stop on it. The rule
    # the related check and verify-merge's tests of the diff apply, here for
    # the changed files themselves, or one listed test blocks every push that
    # touches its file.
    known_skip() { # $1: newline list of test files; prints a -t regex, or nothing
      [ -f scripts/testing/known-failures.json ] || return 0
      node -e '
        const fs = require("node:fs");
        const files = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean);
        let listed = [];
        try { listed = JSON.parse(fs.readFileSync("scripts/testing/known-failures.json", "utf8")).tests ?? []; } catch { /* no list */ }
        const names = listed
          .filter((t) => files.includes(t.file) && t.test !== "(whole file)" && t.test !== "exited non-zero with no failing test")
          .map((t) => t.test.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        if (names.length) process.stdout.write(`^(?!(?:.* )?(?:${names.join("|")})$)`);
      ' "$1"
    }
    if [ -n "$BESIDE_ONLY" ] && [ -s "$BESIDE" ] && [ -x "$BIN/vitest" ]; then
      BESIDE_KNOWN="$(known_skip "$BESIDE")"
      [ -n "$BESIDE_KNOWN" ] && BESIDE_KNOWN=" -t $(q "$BESIDE_KNOWN")"
      # SAGAX_GATE_RUNNER: the same files, run through a runner on another
      # machine, here when it cannot (scripts/gate-runner.mjs has the contract).
      if [ -n "${SAGAX_GATE_RUNNER:-}" ] && [ -f scripts/gate-runner.mjs ]; then
        add_check beside "node scripts/gate-runner.mjs $(q "$BESIDE")$BESIDE_KNOWN"
      else
        add_check beside "$(q "$BIN/vitest") run --reporter=dot$BESIDE_KNOWN$(qlist < "$BESIDE")"
      fi
    fi
    if [ -s "$TESTS" ] && [ -x "$BIN/vitest" ]; then
      TESTS_KNOWN="$(known_skip "$TESTS")"
      [ -n "$TESTS_KNOWN" ] && TESTS_KNOWN=" -t $(q "$TESTS_KNOWN")"
      add_check tests "$(q "$BIN/vitest") run --reporter=dot$TESTS_KNOWN$(qlist < "$TESTS")"
    fi
    if [ -s "$RELATED" ] && [ -x "$BIN/vitest" ]; then
      SKIP_KNOWN=""
      [ -s "$LOG_DIR/related-skip.txt" ] && SKIP_KNOWN=" -t $(q "$(cat "$LOG_DIR/related-skip.txt")")"
      add_check related "$(q "$BIN/vitest") run --reporter=dot --passWithNoTests$SKIP_KNOWN$(qlist < "$RELATED")"
    fi
  fi
  # Locale catalogs. Only a caller that names them (the light push) runs this.
  # The default fast gate leaves it out: the whole merge gate runs it itself.
  if named catalogs && has_script i18n:check; then
    add_check catalogs "$PM run -s i18n:check"
  fi
fi

# Terms: the repository's own term scan (any touched file counts).
if [ -s "$TOUCHED" ]; then
  TERMS=""
  if [ -f package.json ] && has_script check:terms; then TERMS="$PM run -s check:terms"; fi
  if [ -f Makefile ] && grep -qE '^dash-check:' Makefile; then
    TERMS="${TERMS:+$TERMS && }make -s dash-check"
  fi
  [ -n "$TERMS" ] && add_check terms "$TERMS"
fi

# Rust
if [ -f Cargo.toml ] && command -v cargo >/dev/null 2>&1; then
  RS="$(touched_match '(\.rs|(^|/)Cargo\.toml|(^|/)build\.rs)$')"
  if [ -n "$RS" ]; then
    CRATES="$(printf '%s\n' "$RS" | while IFS= read -r f; do
      d="$(dirname "$f")"
      while :; do
        if [ -f "$d/Cargo.toml" ] && grep -q '^\[package\]' "$d/Cargo.toml"; then
          sed -n '/^\[package\]/,/^\[/{s/^name[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p;}' "$d/Cargo.toml" | head -1
          break
        fi
        [ "$d" = "." ] && break
        d="$(dirname "$d")"
      done
    done | sort -u)"
    if [ -n "$CRATES" ]; then
      PKGS="$(printf '%s\n' "$CRATES" | while IFS= read -r c; do printf ' -p %s' "$(q "$c")"; done)"
      add_check rust-fmt "cargo fmt --check$PKGS"
      add_check rust "cargo clippy --all-targets$PKGS -- -D warnings && cargo test$PKGS"
    fi
  fi
fi

# Python
# The unittest files of the touched Python: a touched test, or test_<stem>.py
# beside a touched module. (A function: bash 3.2 cannot parse case inside $().)
py_tests() {
  while IFS= read -r f; do
    case "$(basename "$f")" in
      test_*.py|*_test.py) printf '%s\n' "$f" ;;
      *) t="$(dirname "$f")/test_$(basename "$f")"; [ -f "$t" ] && printf '%s\n' "$t" ;;
    esac
  done
  return 0
}
PY="$(touched_match '\.py$')"
if [ -n "$PY" ]; then
  PYT="$(printf '%s\n' "$PY" | py_tests | sort -u)"
  PYCMD="python3 -m py_compile$(printf '%s\n' "$PY" | qlist)"
  command -v ruff >/dev/null 2>&1 && PYCMD="$PYCMD && ruff check$(printf '%s\n' "$PY" | qlist)"
  if [ -n "$PYT" ]; then
    # unittest runs each test file from its own folder, as the repositories
    # import their modules beside the test.
    PYCMD="$PYCMD$(printf '%s\n' "$PYT" | while IFS= read -r t; do
      printf " && (cd %s && python3 -m unittest -q %s)" "$(q "$(dirname "$t")")" "$(q "$(basename "$t" .py)")"
    done)"
  fi
  add_check py "$PYCMD"
fi

# The repository's extra checks.
if [ -f .fast-gate ] && [ -s "$TOUCHED" ]; then
  while IFS= read -r line; do
    case "$line" in ''|'#'*) continue ;; esac
    name="$(printf '%s' "${line%%:*}" | tr -cd 'A-Za-z0-9_-')"
    cmd="${line#*:}"
    [ -n "$name" ] && [ "$cmd" != "$line" ] && add_check "extra-$name" "$cmd"
  done < .fast-gate
fi

# --- run ---------------------------------------------------------------------

COUNT="$(wc -l < "$TOUCHED" | tr -d ' ')"
echo "fast-gate: $COUNT touched file(s) since ${BASE:-the working tree}${SINCE:+ ($(git rev-parse --short "$SINCE"))}, checks:${NAMES:- none}, $JOBS at a time"

if [ "$LIST" = 1 ]; then
  sed 's/^/  /' "$TOUCHED"
  exit 0
fi
if [ "$DRY" = 1 ]; then
  for n in $NAMES; do echo "[$n] $(cat "$LOG_DIR/$n.cmd")"; done
  exit 0
fi
if [ -z "$NAMES" ]; then
  echo "fast-gate: nothing to check"
  exit 0
fi

export FAST_GATE_FILES
FAST_GATE_FILES="$(cat "$TOUCHED")"

# Each check has a time limit (#10606): a type check that stopped making
# progress held a push lane for 97 minutes with no bound. Checks run in
# their own process group (set -m while they start); past
# FAST_GATE_CHECK_TIMEOUT seconds the group is stopped for good (SIGTERM,
# then SIGKILL 5 s later: the child steps ignore the terminate signal), the
# summary names the check and how long it ran, and the gate is red, which
# releases the push lane. A gate that itself is stopped leaves no check
# running behind it (EXIT trap).
CHECK_TIMEOUT="${FAST_GATE_CHECK_TIMEOUT:-3600}"
case "$CHECK_TIMEOUT" in ''|*[!0-9]*) echo "fast-gate: FAST_GATE_CHECK_TIMEOUT takes a number of seconds" >&2; exit 2 ;; esac
set -m
PIDS=""
RUNNING=""
kill_groups() { local pair; for pair in $RUNNING; do kill -KILL "-${pair%%:*}" 2>/dev/null; done; }
trap kill_groups EXIT
# A terminate on the gate itself runs the EXIT trap, so the checks (which
# may ignore the terminate signal) are stopped with it.
trap 'exit 1' INT TERM HUP
running() { local n=0 p; for p in $PIDS; do kill -0 "$p" 2>/dev/null && n=$((n + 1)); done; echo "$n"; }
for n in $NAMES; do
  # A reused log folder keeps no status of an earlier run: the clock below
  # waits for these files, and an old one would end the wait at once.
  rm -f "$LOG_DIR/$n.status" "$LOG_DIR/$n.timeout" "$LOG_DIR/$n.kill"
  while [ "$(running)" -ge "$JOBS" ]; do sleep 0.2; done
  (
    start=$(date +%s)
    bash -c "$(cat "$LOG_DIR/$n.cmd")" > "$LOG_DIR/$n.log" 2>&1
    code=$?
    echo "$code $(( $(date +%s) - start ))" > "$LOG_DIR/$n.status"
  ) &
  PIDS="$PIDS $!"
  RUNNING="$RUNNING $!:$n:$(date +%s)"
done
set +m
# The clock: past the limit, stop the check for good and record when. A job
# is done when its status file is there; one stopped by KILL may leave it
# missing (its shell died first), so the stop is recorded then.
while :; do
  pending=""
  for pair in $RUNNING; do
    rest="${pair#*:}"; n="${rest%%:*}"
    [ -s "$LOG_DIR/$n.status" ] || pending="$pending $pair"
  done
  [ -z "$pending" ] && break
  now=$(date +%s)
  for pair in $pending; do
    pid="${pair%%:*}"; rest="${pair#*:}"; n="${rest%%:*}"; s="${rest#*:}"
    if [ ! -f "$LOG_DIR/$n.timeout" ]; then
      if [ $((now - s)) -ge "$CHECK_TIMEOUT" ]; then
        echo "$now" > "$LOG_DIR/$n.timeout"
        echo "fast-gate: $n exceeded its $CHECK_TIMEOUT s time limit: stopping it for good"
        kill -TERM "-$pid" 2>/dev/null
      fi
    elif [ ! -f "$LOG_DIR/$n.kill" ]; then
      if [ $((now - $(cat "$LOG_DIR/$n.timeout"))) -ge 5 ]; then
        echo "$now" > "$LOG_DIR/$n.kill"
        kill -KILL "-$pid" 2>/dev/null
      fi
    elif [ ! -s "$LOG_DIR/$n.status" ] && [ $((now - $(cat "$LOG_DIR/$n.kill"))) -ge 1 ]; then
      echo "124 $(( $(cat "$LOG_DIR/$n.timeout") - s ))" > "$LOG_DIR/$n.status"
    fi
  done
  sleep 0.3
done

# The summary names what ran and what did not (#4316): the test files each
# test check ran, an extra check whose files the lot does not touch as
# skipped (it exits 0 after printing a line that starts with
# "fast-gate: skip"), and the related tests the time ceiling cut.
FAILED=""
RAN=""
SKIPPED=""
for n in $NAMES; do
  read -r code secs < "$LOG_DIR/$n.status"
  what=""
  if [ "$n" = tests ] || [ "$n" = related ]; then
    what="  ($(wc -l < "$LOG_DIR/$n.txt" | tr -d ' ') test files)"
  fi
  if [ -e "$LOG_DIR/$n.timeout" ]; then
    printf '  TIME  %-14s %4ss  (exceeded its %ss limit and was stopped, %s)%s\n' "$n" "$secs" "$CHECK_TIMEOUT" "$LOG_DIR/$n.log" "$what"
    FAILED="$FAILED $n"
    RAN="$RAN $n"
  elif [ "$code" = 0 ] && grep -q '^fast-gate: skip' "$LOG_DIR/$n.log" 2>/dev/null; then
    printf '  skip  %-14s %4ss  (%s)\n' "$n" "$secs" "$(grep -m1 '^fast-gate: skip' "$LOG_DIR/$n.log" | sed 's/^fast-gate: skip[: ]*//')"
    SKIPPED="$SKIPPED $n"
  elif [ "$code" = 0 ]; then
    printf '  ok    %-14s %4ss%s\n' "$n" "$secs" "$what"
    RAN="$RAN $n"
  else
    printf '  FAIL  %-14s %4ss  (exit %s, %s)%s\n' "$n" "$secs" "$code" "$LOG_DIR/$n.log" "$what"
    FAILED="$FAILED $n"
    RAN="$RAN $n"
  fi
done
echo "fast-gate: ran:${RAN:- nothing}; skipped:${SKIPPED:- nothing}"
CUT="$LOG_DIR/related-cut.txt"
if [ -s "$CUT" ]; then
  echo "fast-gate: not run here: $(wc -l < "$CUT" | tr -d ' ') related test file(s) past the time ceiling (listed in $CUT), they run after the merge"
fi
DIRECT_CUT="$LOG_DIR/direct-cut.txt"
if [ -s "$DIRECT_CUT" ]; then
  echo "fast-gate: not run here: $(wc -l < "$DIRECT_CUT" | tr -d ' ') test file(s) that import a touched source past the time ceiling (listed in $DIRECT_CUT), they run after the merge"
fi
[ -n "${SAGAX_GATE_RUNNER:-}" ] && [ -f "$LOG_DIR/beside.log" ] && grep '^gate-runner: ' "$LOG_DIR/beside.log" | sed 's/^/  /'
for n in $FAILED; do
  echo "--- $n (last 40 lines) ---"
  tail -n 40 "$LOG_DIR/$n.log"
done
echo "fast-gate: logs in $LOG_DIR"
[ -z "$FAILED" ] && { echo "fast-gate: green"; exit 0; }
echo "fast-gate: red:$FAILED"
exit 1
