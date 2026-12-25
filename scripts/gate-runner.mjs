#!/usr/bin/env node
// The push gate's test files, run through an optional runner on another
// machine (SAGAX_GATE_RUNNER). fast-gate.sh calls this for its `beside` check
// only when that variable is set; without it this file never runs.
//
// The runner is a command line of the person who pushes. The gate calls it as
//
//   $SAGAX_GATE_RUNNER <worktree> -- <command> [args...]
//
// and the runner
//   - copies the worktree (tracked files, and new ones git does not ignore) to
//     a place where the dependencies are installed, and runs the command from
//     the copy's root. The copy needs no .git;
//   - passes the command's output through and exits with its code;
//   - exits 3 when the other machine cannot be used (off, busy, copy failed).
//
// What the gate does with it. The same files run, whatever the runner does:
//   - a test that may read git stays here, the copy has no history: one that
//     names the git command, and the tests of scripts/ (they check this
//     repository, some through a script that runs git), its e2e tests excepted;
//   - the files that ran there and passed are done. A red one is red: the push
//     is refused and nothing runs again here;
//   - no verdict came back (the runner is missing, exits 3, or the connection
//     dropped): every file runs here, and a line says so. The verdict is one
//     line the command itself prints at its end, never the runner's exit code
//     alone, so a runner that runs nothing passes nothing;
//   - a file with a test that machine skipped (a browser it does not have), or
//     that it did not run, runs here too.
//
//   node scripts/gate-runner.mjs <list file> [vitest args...]
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

const VITEST = "./node_modules/.bin/vitest";
const MARK = "gate-runner-verdict";

/** Whether a test file may read this repository's history. */
export function readsGit(file, text) {
  return /["'`]git["'` ]/.test(text) || (file.startsWith("scripts/") && !/\.e2e\.test\./.test(file));
}

/** The verdict line of the run named `id`, or null when none came back whole. */
export function readVerdict(output, id) {
  const at = output.lastIndexOf(`${MARK} ${id} `);
  if (at < 0) return null;
  try {
    const verdict = JSON.parse(output.slice(at + MARK.length + id.length + 2).split("\n")[0]);
    return Number.isInteger(verdict.code) && Array.isArray(verdict.whole) ? verdict : null;
  } catch {
    return null;
  }
}

/** The files of a vitest JSON report in which every test ran. */
export function wholeFiles(report, root) {
  return report.testResults
    .filter((file) => file.assertionResults.length > 0 && file.assertionResults.every((t) => t.status === "passed" || t.status === "failed" || t.status === "todo"))
    .map((file) => relative(root, file.name).split(sep).join("/"));
}

// On the other machine: runs the files, then prints the verdict.
function there(id, files, args) {
  const missing = files.filter((f) => !existsSync(f));
  if (missing.length || !existsSync(VITEST)) {
    console.log(`gate-runner: the copy is not complete: ${missing.length ? missing.join(" ") : "no vitest"}`);
    return 3;
  }
  const dir = mkdtempSync(join(tmpdir(), "gate-runner-"));
  try {
    const out = join(dir, "report.json");
    const run = spawnSync(VITEST, ["run", "--reporter=dot", "--reporter=json", `--outputFile.json=${out}`, ...args, ...files], { stdio: "inherit" });
    const code = run.status ?? 1;
    let whole = [];
    try {
      whole = wholeFiles(JSON.parse(readFileSync(out, "utf8")), process.cwd());
    } catch { /* no report: no file counts as run */ }
    console.log(`\n${MARK} ${id} ${JSON.stringify({ code, whole })}`);
    return code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runHere(files, args) {
  return spawnSync(VITEST, ["run", "--reporter=dot", ...args, ...files], { stdio: "inherit" }).status ?? 1;
}

function runAway(runner, command) {
  return new Promise((done) => {
    // through sh, so that the variable may hold a command with its arguments
    const child = spawn("sh", ["-c", `${runner} "$@"`, "gate-runner", process.cwd(), "--", ...command], { stdio: ["ignore", "pipe", "inherit"] });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (text) => { output += text; process.stdout.write(text); });
    child.on("error", () => done({ code: 127, output }));
    child.on("close", (code) => done({ code: code ?? 1, output }));
  });
}

async function main(argv) {
  if (argv[0] === "--there") {
    const count = Number(argv[2]);
    return there(argv[1], argv.slice(3, 3 + count), argv.slice(3 + count));
  }
  const files = readFileSync(argv[0], "utf8").split("\n").filter(Boolean);
  const args = argv.slice(1);
  const runner = process.env.SAGAX_GATE_RUNNER ?? "";
  const away = runner.trim() ? files.filter((f) => !readsGit(f, readFileSync(f, "utf8"))) : [];
  let done = new Set();
  if (away.length) {
    const id = randomUUID();
    console.log(`gate-runner: ${away.length} of ${files.length} test file(s) go to the runner`);
    const { code, output } = await runAway(runner, ["node", "scripts/gate-runner.mjs", "--there", id, String(away.length), ...away, ...args]);
    const verdict = readVerdict(output, id);
    if (verdict && verdict.code !== 0) {
      console.log(`gate-runner: red on the runner (exit ${verdict.code}): the push is refused`);
      return verdict.code;
    }
    if (verdict && code === 0) done = new Set(verdict.whole);
    else console.log(`gate-runner: no verdict from the runner (exit ${code}): its tests run here`);
  }
  const here = files.filter((f) => !done.has(f));
  console.log(`gate-runner: ${files.length - here.length} test file(s) passed on the runner, ${here.length} run here`);
  return here.length ? runHere(here, args) : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
