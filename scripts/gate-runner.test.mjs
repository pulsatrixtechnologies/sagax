// The push gate through SAGAX_GATE_RUNNER, on a throwaway repository with a
// stand-in vitest: unset, the same command as before; set, the runner gets the
// files; no verdict from it, the same files run here; a red one is red.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readsGit, readVerdict, wholeFiles } from "./gate-runner.mjs";

let dir;
let repo;

function write(path, text, mode) {
  const full = join(repo, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
  if (mode) chmodSync(full, mode);
}
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repo, stdio: "pipe" });

// Records where it ran and what it was asked, writes the JSON report when asked
// for one, and exits with $VITEST_EXIT. A file holding "SKIPPED THERE" reports a
// skipped test, one holding "LOST THERE" is left out of the report.
const VITEST = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CALLS, JSON.stringify({ cwd: process.cwd(), args }) + "\\n");
const report = args.find((a) => a.startsWith("--outputFile.json="));
if (report) {
  const testResults = args.filter((a) => /\\.test\\.ts$/.test(a)).filter((f) => !fs.readFileSync(f, "utf8").includes("LOST THERE"))
    .map((f) => ({ name: path.resolve(f), assertionResults: [{ status: fs.readFileSync(f, "utf8").includes("SKIPPED THERE") ? "skipped" : "passed" }] }));
  fs.writeFileSync(report.slice("--outputFile.json=".length), JSON.stringify({ testResults }));
}
process.exit(Number(process.env.VITEST_EXIT || 0));
`;

// A runner that keeps the contract: copies the worktree without .git, runs there.
const RUNNER = `#!/bin/sh
wt="$1"; shift 2
rm -rf "$THERE"; mkdir -p "$THERE"
(cd "$wt" && tar --exclude .git -cf - .) | tar -xf - -C "$THERE"
cd "$THERE" && "$@"
`;

const calls = () => (existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const files = (call) => call.args.filter((a) => a.endsWith(".test.ts"));

function gate(extra = {}, ...args) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GIT_|FAST_GATE|SAGAX_GATE)/.test(k)) env[k] = v;
  Object.assign(env, { CALLS: join(dir, "calls"), THERE: join(dir, "there"), FAST_GATE_LOG_DIR: join(dir, "logs") }, extra);
  const r = spawnSync("bash", ["scripts/fast-gate.sh", "--base", "main", "--only", "beside", ...args], { cwd: repo, encoding: "utf8", env });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
function runner(text = RUNNER) {
  writeFileSync(join(dir, "runner"), text);
  return { SAGAX_GATE_RUNNER: `sh ${join(dir, "runner")}` };
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "push-gate-away-")));
  repo = join(dir, "repo");
  mkdirSync(join(repo, "scripts"), { recursive: true });
  for (const f of ["fast-gate.sh", "gate-runner.mjs"]) copyFileSync(resolve(import.meta.dirname, f), join(repo, "scripts", f));
  write("package.json", "{}\n");
  write("node_modules/.bin/vitest", VITEST, 0o755);
  write(".gitignore", "node_modules/\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "work");
  write("src/a.test.ts", "// plain\n");
  write("src/b.test.ts", "// plain\n");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// The hand-off is for the machines that push: macOS and Linux. It copies the
// worktree with a POSIX shell and tar, and the runner is a `sh` command line, so
// a Windows path (C:\\...) is no path to it. What it decides from is tested on
// every platform, in "the verdict" below.
describe.skipIf(process.platform === "win32")("the push gate through SAGAX_GATE_RUNNER", () => {
  it("runs the same command as before when the variable is unset or empty", () => {
    for (const env of [{}, { SAGAX_GATE_RUNNER: "" }]) {
      const { out } = gate(env, "--dry-run");
      expect(out).toContain(`[beside] '${repo}/node_modules/.bin/vitest' run --reporter=dot 'src/a.test.ts' 'src/b.test.ts'\n`);
      expect(out).not.toContain("gate-runner");
    }
  });

  it("runs the files through the runner, and not again here", () => {
    const { code, out } = gate(runner());
    expect(code, out).toBe(0);
    expect(calls()).toHaveLength(1);
    expect(calls()[0].cwd).toBe(join(dir, "there"));
    expect(files(calls()[0])).toEqual(["src/a.test.ts", "src/b.test.ts"]);
    expect(out).toContain("gate-runner: 2 test file(s) passed on the runner, 0 run here");
  });

  it("is red, with nothing run here, when a test is red on the runner", () => {
    const { code, out } = gate({ ...runner(), VITEST_EXIT: "1" });
    expect(code, out).toBe(1);
    expect(calls()).toHaveLength(1);
    expect(out).toContain("red on the runner");
  });

  it("takes a test run that exits 3 for a red one, not for a missing machine", () => {
    const { code, out } = gate({ ...runner(), VITEST_EXIT: "3" });
    expect(code, out).toBe(1);
    expect(calls()).toHaveLength(1);
  });

  it.each([
    ["the machine cannot be used", "exit 3\n", 3],
    ["the runner stops half way", "echo partial; exit 255\n", 255],
    ["the runner says yes and ran nothing", "exit 0\n", 0],
  ])("runs every file here and says so when %s", (_why, text, exit) => {
    const { code, out } = gate(runner(text));
    expect(code, out).toBe(0);
    expect(calls().map((c) => [c.cwd, files(c)])).toEqual([[repo, ["src/a.test.ts", "src/b.test.ts"]]]);
    expect(out).toContain(`gate-runner: no verdict from the runner (exit ${exit}): its tests run here`);
  });

  it("runs every file here when the runner does not exist, and a red one here is red", () => {
    const { code, out } = gate({ SAGAX_GATE_RUNNER: join(dir, "nowhere"), VITEST_EXIT: "1" });
    expect(code, out).toBe(1);
    expect(calls().map((c) => c.cwd)).toEqual([repo]);
    expect(out).toContain("no verdict from the runner (exit 127)");
  });

  it("runs every file here when the copy lacks one of them", () => {
    const { code, out } = gate(runner(RUNNER.replace('cd "$THERE" &&', 'rm "$THERE/src/b.test.ts"; cd "$THERE" &&')));
    expect(code, out).toBe(0);
    expect(calls().map((c) => [c.cwd, files(c)])).toEqual([[repo, ["src/a.test.ts", "src/b.test.ts"]]]);
  });

  it("keeps here a test that names git, and runs here what the runner skipped or lost", () => {
    write("src/git.test.ts", 'execFileSync("git", ["log"]);\n');
    write("src/lost.test.ts", "// LOST THERE\n");
    write("src/skip.test.ts", "// SKIPPED THERE\n");
    const { code, out } = gate(runner());
    expect(code, out).toBe(0);
    expect(calls().map((c) => [c.cwd, files(c)])).toEqual([
      [join(dir, "there"), ["src/a.test.ts", "src/b.test.ts", "src/lost.test.ts", "src/skip.test.ts"]],
      [repo, ["src/git.test.ts", "src/lost.test.ts", "src/skip.test.ts"]],
    ]);
  });

  it("hands the known failures it skips to the runner too", () => {
    write("scripts/testing/known-failures.json", JSON.stringify({ tests: [{ file: "src/a.test.ts", test: "A > it's red" }] }));
    gate(runner());
    expect(calls()[0].args).toContain("^(?!(?:.* )?(?:A > it's red)$)");
  });
});

describe("the verdict", () => {
  it("is read from the run's own last line only", () => {
    expect(readVerdict('x\ngate-runner-verdict id1 {"code":0,"whole":["a"]}\n', "id1")).toEqual({ code: 0, whole: ["a"] });
    expect(readVerdict('gate-runner-verdict id2 {"code":0,"whole":[]}\n', "id1")).toBeNull();
    expect(readVerdict('gate-runner-verdict id1 {"code":0,"wh', "id1")).toBeNull();
  });

  it("counts a file as run only when each of its tests ran", () => {
    const file = (name, ...statuses) => ({ name: `/r/${name}`, assertionResults: statuses.map((status) => ({ status })) });
    expect(wholeFiles({ testResults: [file("a", "passed", "failed"), file("b", "passed", "skipped"), file("c"), file("d", "pending")] }, "/r")).toEqual(["a"]);
  });

  it("keeps here a test that names git, and those of scripts/ but its e2e tests", () => {
    expect(readsGit("server/a.test.ts", 'spawnSync("git", ["log"])')).toBe(true);
    expect(readsGit("server/a.test.ts", "execSync(`git status`)")).toBe(true);
    expect(readsGit("server/a.test.ts", 'import x from "./digits"')).toBe(false);
    expect(readsGit("scripts/a.test.mjs", "")).toBe(true);
    expect(readsGit("scripts/testing/a-ui.e2e.test.ts", "")).toBe(false);
  });
});
