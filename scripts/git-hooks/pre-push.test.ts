// scripts/git-hooks/pre-push on a throwaway repository: which stamp lets a
// push through without a test, and what runs otherwise (#4316).
// A working push, including the merge queue's push, runs the light gate and
// writes no stamp (#6438). Nothing sets SAGAX_GATE=merge. The variable still
// selects the whole gate, and so does a push to main or release/*.
//
// A landing step that ran typecheck, lint and terms alone left an empty
// ok-<sha> stamp, and the hook took it for a verify:merge pass: no test ran
// before a merge, so lots whose own tests were red (#4354, #4356) landed.
//
// The queue (#4377): waiters are served first come, first served through
// tickets beside the lock; a dead waiter's ticket and a dead holder's lock
// are dropped.
//
// The lanes (#5908): two gates at once by default, the second only while
// memory allows, the memory read again once a lane is held, and the commit
// gated is the one the push started on. The queue tests run with one lane
// (SAGAX_GATE_LANES=1), and every test answers memory questions from a
// stand-in sysctl, never the host's own.
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const HOOK = resolve(__dirname, "pre-push");

let repo: string;
let fakeBin: string;

function write(path: string, text: string, mode?: number) {
  const full = join(repo, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
  if (mode) chmodSync(full, mode);
}

const gitEnv = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
function git(...args: string[]) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe", env: { ...process.env, ...gitEnv } }).trim();
}

function stamp(text: string, sha = git("rev-parse", "HEAD")) {
  write(`.git/sagax-verify-merge/ok-${sha}`, text);
}
const ZERO = "0".repeat(40);

function hookEnv(gateExit: number, extra: Record<string, string> = {}) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_") && !k.startsWith("SAGAX_") && !k.startsWith("OMB_")) env[k] = v;
  env.PATH = `${fakeBin}:${env.PATH}`;
  env.FAKE_DIR = fakeBin;
  env.SAGAX_VERIFY_BASE = "main";
  env.GATE_EXIT = String(gateExit);
  // the queue as it was, one lane; the lanes tests ask for more
  env.SAGAX_GATE_LANES = "1";
  return { ...env, ...extra };
}

function readCalls() {
  try { return readFileSync(join(fakeBin, "calls"), "utf8"); } catch { return ""; }
}

// stdin: the lines git feeds a pre-push hook ("<local ref> <local sha> <remote ref> <remote sha>").
function push(gateExit = 0, stdin = "", extra: Record<string, string> = {}) {
  const r = spawnSync("sh", [HOOK], { cwd: repo, encoding: "utf8", env: hookEnv(gateExit, extra), input: stdin, timeout: 20000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, calls: readCalls() };
}

const queueDir = () => join(repo, ".git/sagax-verify-merge");
const lockDir = () => join(queueDir(), "queue.lock");
const ticketDir = () => join(queueDir(), "queue.tickets");

// Processes a test starts: stopped by exact pid after each test.
let started: ChildProcess[] = [];
// A live holder's reported pid (`$$`, the one a shell can `kill -0`) back to
// the process Node spawned: on Windows the MSYS `$$` is not signalable from
// Node, so the ChildProcess is the fallback when the shell kill misses.
const liveHolders = new Map<number, ChildProcess>();
function live(): number {
  // The hook decides a holder is alive with `kill -0` inside the shell. A
  // Win32 `sleep` pid is not a shell pid, so that check says the holder is
  // already dead and the hook removes the lock. The pid written here is the
  // shell's own `$$`, the same pid a hook writes for itself.
  const name = `.live-pid-${process.pid}-${Math.random().toString(16).slice(2)}`;
  const child = spawn("sh", ["-c", 'echo $$ > "$1"; exec sleep 120', "live", name], { cwd: repo, stdio: "ignore" });
  started.push(child);
  const file = join(repo, name);
  const end = Date.now() + 5_000;
  while (Date.now() < end) {
    try {
      const pid = Number(readFileSync(file, "utf8").trim());
      if (Number.isInteger(pid) && pid > 0) {
        liveHolders.set(pid, child);
        return pid;
      }
    } catch { /* the shell has not written it yet */ }
  }
  throw new Error("live holder did not report its pid");
}
async function stopLive(pid: number) {
  const child = liveHolders.get(pid);
  liveHolders.delete(pid);
  if (!child) throw new Error("unknown live holder");
  // Let MSYS finish handling TERM. Node cannot report the exit until we
  // yield, so checking exitCode immediately would always race it with KILL.
  if (stopHook(pid) !== 0 && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
  }
  await until(() => child.exitCode !== null || child.signalCode !== null);
}
// Node's kill on Windows is TerminateProcess: the hook's trap never runs and
// its ticket stays. `kill` from another git shell delivers the real signal
// on every platform. A hook's own pid is the last field of its ticket name.
function stopHook(pid: number) {
  return spawnSync("sh", ["-c", 'kill -TERM "$1"', "kill", String(pid)], { encoding: "utf8" }).status;
}
function deadPid(): number {
  const r = spawnSync("sh", ["-c", "echo $$"], { encoding: "utf8" });
  return Number(r.stdout.trim());
}
function holdLock(pid: number) {
  mkdirSync(lockDir(), { recursive: true });
  writeFileSync(join(lockDir(), "pid"), `${pid}\n`);
}
// Same name the hook gives its own ticket: arrival second, then pid.
function ticket(second: number, pid: number) {
  mkdirSync(ticketDir(), { recursive: true });
  const name = `${String(second).padStart(10, "0")}-${pid}`;
  writeFileSync(join(ticketDir(), name), "");
  return name;
}

function pushAsync(stdin = "", extra: Record<string, string> = {}) {
  const child = spawn("sh", [HOOK], { cwd: repo, env: hookEnv(0, extra) });
  started.push(child);
  child.stdin?.end(stdin);
  let out = "";
  child.stdout?.on("data", (d) => { out += d; });
  child.stderr?.on("data", (d) => { out += d; });
  const done = new Promise<number | null>((ok) => child.on("exit", (code) => ok(code)));
  return { child, done, out: () => out };
}

async function until(cond: () => boolean, ms = 15000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 100));
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "pre-push-"));
  fakeBin = join(repo, ".fake-bin");
  git("init", "-q", "-b", "main");
  write(".gitignore", ".fake-bin/\n");
  write("src/a.ts", "export const a = 1;\n");
  // stand-ins that record their arguments and exit with $GATE_EXIT; the gate
  // also notes the sha it was handed and, with $GATE_SLEEP, the second it
  // started and the second it ended (the lanes tests read them)
  const recorder = (name: string) => `#!/bin/sh\necho "${name} $*" >> "$FAKE_DIR/calls"\necho "$SAGAX_VERIFY_SHA" >> "$FAKE_DIR/verify-sha"\nif [ -n "$GATE_SLEEP" ]; then echo "start $(date +%s)" >> "$FAKE_DIR/windows"; sleep "$GATE_SLEEP"; echo "end $(date +%s)" >> "$FAKE_DIR/windows"; fi\nexit "$GATE_EXIT"\n`;
  write("scripts/fast-gate.sh", recorder("fast-gate"), 0o755);
  write(
    ".fake-bin/pnpm",
    '#!/bin/sh\necho "pnpm $*" >> "$FAKE_DIR/calls"\necho "$SAGAX_VERIFY_SHA" >> "$FAKE_DIR/verify-sha"\necho "$SAGAX_VERIFY_QUEUED_SECS" >> "$FAKE_DIR/queued-secs"\n'
      + 'if [ -n "$GATE_SLEEP" ]; then echo "start $(date +%s)" >> "$FAKE_DIR/windows"; sleep "$GATE_SLEEP"; echo "end $(date +%s)" >> "$FAKE_DIR/windows"; fi\n'
      + 'exit "$GATE_EXIT"\n',
    0o755,
  );
  // memory as the lanes see it: $FAKE_MEM_PCT of $FAKE_MEMSIZE available, pressure $FAKE_PRESSURE.
  // Every read after the first answers $FAKE_MEM_PCT_LATE: a machine that filled up in between.
  write(
    ".fake-bin/sysctl",
    '#!/bin/sh\n[ -n "$FAKE_NO_MEMORY" ] && exit 1\ncase "$2" in\n  kern.memorystatus_level)\n'
      + '    n=0; [ -f "$FAKE_DIR/mem-reads" ] && n="$(cat "$FAKE_DIR/mem-reads")"; n=$((n + 1)); echo "$n" > "$FAKE_DIR/mem-reads"\n'
      + '    if [ "$n" -gt 1 ]; then echo "${FAKE_MEM_PCT_LATE:-${FAKE_MEM_PCT:-50}}"; else echo "${FAKE_MEM_PCT:-50}"; fi\n'
      + '    ;;\n  hw.memsize) echo "$FAKE_MEMSIZE" ;;\n'
      + '  kern.memorystatus_vm_pressure_level) echo "${FAKE_PRESSURE:-1}" ;;\n  *) exit 1 ;;\nesac\n',
    0o755,
  );
  git("add", "-A");
  git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-qb", "work");
  write("src/a.ts", "export const a = 2;\n");
  git("commit", "-qam", "change");
});

afterEach(() => {
  for (const p of started) if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
  started = [];
  liveHolders.clear();
  rmSync(repo, { recursive: true, force: true });
});

// #6438: one light selection. #6407: a content-free rebase is lighter still.
// Since 2026-12-19 the selection carries extra-push-guards: the owner rules
// scan and the file size ratchet (.fast-gate's push-guards line), the two
// guards that broke main from lots running neither, on every push whatever
// the lot touches.
const LIGHT = "fast-gate --base main --only typecheck,lint,catalogs,terms,beside,extra-push-guards\n";
const WHOLE = "pnpm verify:merge --base main\n";

describe("pre-push", () => {
  it("trusts only a stamp verify-merge.mjs wrote", () => {
    stamp(`ok ${new Date().toISOString()}\n`);
    const { code, out, calls } = push(1);
    expect(code, out).toBe(0);
    expect(out).toContain("verify:merge already OK");
    expect(calls).toBe("");
  });

  it("runs the test side of the fast gate on a stamp written by a lint-only landing step", () => {
    stamp("");
    const red = push(1, "", { SAGAX_GATE: "merge" });
    expect(red.code, red.out).not.toBe(0);
    expect(red.out).toContain("is not verify:merge's");
    expect(red.calls).toBe("pnpm exec vitest run scripts/testing/file-size-ratchet.test.ts\n");
    rmSync(join(fakeBin, "calls"));
    const green = push(0, "", { SAGAX_GATE: "merge" });
    expect(green.code, green.out).toBe(0);
    expect(green.calls).toBe(
      "pnpm exec vitest run scripts/testing/file-size-ratchet.test.ts\n"
      + "fast-gate --base main --only tests,related,extra-source-text,extra-parity-pairs\n",
    );
  });

  it("runs the light gate when no stamp exists", () => {
    const { code, out, calls } = push(1);
    expect(code, out).not.toBe(0);
    expect(calls).toBe(LIGHT);
  });

  it("fetches origin/main when the local tracking ref is missing", () => {
    git("remote", "add", "origin", ".");
    git("update-ref", "-d", "refs/remotes/origin/main");
    const { code, out } = push();
    expect(code, out).toBe(0);
    expect(git("rev-parse", "origin/main")).toBe(git("rev-parse", "main"));
  });
});

describe("content-free rebase (#6407)", () => {
  function rebaseOntoNewMain() {
    const prev = git("rev-parse", "HEAD");
    git("checkout", "-q", "main");
    write("src/c.ts", "export const c = 1;\n");
    git("add", "-A");
    git("commit", "-qm", "move main");
    git("checkout", "-q", "work");
    git("rebase", "--quiet", "main");
    return prev;
  }
  function pushLine(prev: string) {
    const head = git("rev-parse", "HEAD");
    return { head, line: `refs/heads/work ${head} refs/heads/work ${prev}\n` };
  }

  it("runs light checks only and writes no OK stamp when the rebase changes no patch", () => {
    const prev = rebaseOntoNewMain();
    const { head, line } = pushLine(prev);
    const { code, out, calls } = push(0, line);
    expect(code, out).toBe(0);
    expect(out).toContain("light checks only");
    expect(calls).toBe("pnpm lint\npnpm typecheck\npnpm i18n:check\npnpm check:terms\n");
    expect(existsSync(join(repo, `.git/sagax-verify-merge/ok-${head}`))).toBe(false);
  });

  it("runs the light gate when the rebase changes a patch", () => {
    const prev = rebaseOntoNewMain();
    write("src/a.ts", "export const a = 3;\n");
    git("commit", "-qam", "real change");
    const { line } = pushLine(prev);
    const { code, out, calls } = push(1, line);
    expect(code, out).not.toBe(0);
    expect(out).not.toContain("light checks only");
    expect(calls).toBe(LIGHT);
  });

  it("keeps the whole gate when that rebase is pushed to main or SAGAX_GATE=merge is set", () => {
    const prev = rebaseOntoNewMain();
    const { head, line } = pushLine(prev);
    const toMain = push(1, `refs/heads/main ${head} refs/heads/main ${prev}\n`);
    expect(toMain.code, toMain.out).not.toBe(0);
    expect(toMain.out).not.toContain("light checks only");
    expect(toMain.calls).toBe(WHOLE);
    rmSync(join(fakeBin, "calls"));
    const forced = push(1, line, { SAGAX_GATE: "merge" });
    expect(forced.code, forced.out).not.toBe(0);
    expect(forced.calls).toBe(WHOLE);
  });
});

describe("light push and the one whole gate (#6438)", () => {
  // The light selection names extra-push-guards (the owner rules scan and
  // the file size ratchet, .fast-gate's push-guards line): both broke main
  // from lots running neither (2026-12-19), so they run on every working
  // push. No other guard list (guard-tests, source-text) joins it.
  it("runs the light gate with the two main-breaking guard tests on a working push", () => {
    const head = git("rev-parse", "HEAD");
    const { code, out, calls } = push(1, `refs/heads/work ${head} refs/heads/work ${ZERO}\n`);
    expect(code, out).not.toBe(0);
    expect(calls).toBe(LIGHT);
    expect(calls).toContain("extra-push-guards");
    expect(calls).not.toContain("verify:merge");
    expect(calls).not.toContain("guard-tests");
    expect(calls).not.toContain("related");
    expect(out).not.toContain("guard tests");
  });

  it("runs the whole gate when SAGAX_GATE=merge is set", () => {
    const head = git("rev-parse", "HEAD");
    const { code, out, calls } = push(1, `refs/heads/work ${head} refs/heads/work ${ZERO}\n`, { SAGAX_GATE: "merge" });
    expect(code, out).not.toBe(0);
    expect(calls).toBe(WHOLE);
    expect(out).toContain("pnpm verify:merge");
  });

  // #9622: the reports could not say whether a long run waited for a lane or
  // ran slow. The hook now hands the gate the seconds it waited, and the
  // report on the pull request names them.
  it("hands the whole gate the seconds this push waited for a lane", () => {
    const head = git("rev-parse", "HEAD");
    const main = push(1, `refs/heads/main ${head} refs/heads/main ${ZERO}\n`);
    expect(main.calls).toBe(WHOLE);
    const waited = readFileSync(join(fakeBin, "queued-secs"), "utf8").trim();
    expect(waited).toMatch(/^\d+$/);
  });

  it("gives the light gate no wait to name", () => {
    const head = git("rev-parse", "HEAD");
    const { code, out } = push(0, `refs/heads/work ${head} refs/heads/work ${ZERO}\n`);
    expect(code, out).toBe(0);
    let waited = "";
    try { waited = readFileSync(join(fakeBin, "queued-secs"), "utf8").trim(); } catch { /* never written */ }
    expect(waited).toBe("");
  });

  it("runs the whole gate on a push to main or to a release branch", () => {
    const head = git("rev-parse", "HEAD");
    const main = push(1, `refs/heads/main ${head} refs/heads/main ${ZERO}\n`);
    expect(main.code, main.out).not.toBe(0);
    expect(main.calls).toBe(WHOLE);
    rmSync(join(fakeBin, "calls"));
    const release = push(1, `refs/heads/release/1.2.3 ${head} refs/heads/release/1.2.3 ${ZERO}\n`);
    expect(release.code, release.out).not.toBe(0);
    expect(release.calls).toBe(WHOLE);
  });

  it("leaves no merge stamp after the light gate", () => {
    const head = git("rev-parse", "HEAD");
    const line = `refs/heads/work ${head} refs/heads/work ${ZERO}\n`;
    const { code, out, calls } = push(0, line);
    expect(code, out).toBe(0);
    expect(calls).toBe(LIGHT);
    expect(existsSync(join(repo, `.git/sagax-verify-merge/ok-${head}`))).toBe(false);
    // an empty stamp is not a verify:merge pass, and a working push does not
    // turn it into one or run the test side of the whole gate
    stamp("");
    rmSync(join(fakeBin, "calls"));
    const again = push(0, line);
    expect(again.code, again.out).toBe(0);
    expect(again.calls).toBe(LIGHT);
    expect(again.out).not.toContain("is not verify:merge's");
    expect(readFileSync(join(repo, `.git/sagax-verify-merge/ok-${head}`), "utf8")).toBe("");
  });
});

describe("pre-push stamp before the queue (#4392)", () => {
  it("lets a commit verify:merge stamped through at once while the lock is held", () => {
    holdLock(live());
    stamp(`ok ${new Date().toISOString()}\n`);
    const { code, out, calls } = push(1);
    expect(code, out).toBe(0);
    expect(out).toContain("verify:merge already OK");
    expect(out).not.toContain("waiting");
    expect(calls).toBe("");
    expect(existsSync(ticketDir())).toBe(false);
  });

  it("checks the pushed commit, not HEAD: a verified release tag skips the queue", () => {
    // the tagged commit was verified; HEAD has moved on and is not
    const tagged = git("rev-parse", "HEAD");
    stamp(`ok ${new Date().toISOString()}\n`, tagged);
    git("tag", "-a", "v1", "-m", "v1");
    const tagObject = git("rev-parse", "v1");
    write("src/a.ts", "export const a = 3;\n");
    git("commit", "-qam", "after the tag");
    holdLock(live());
    const { code, out, calls } = push(1, `refs/tags/v1 ${tagObject} refs/tags/v1 ${ZERO}\n`);
    expect(code, out).toBe(0);
    expect(out).toContain("verify:merge already OK");
    expect(out).not.toContain("waiting");
    expect(calls).toBe("");
  });

  it("still runs the tests of a pushed commit the quick gate alone stamped", () => {
    stamp("");
    const head = git("rev-parse", "HEAD");
    const { code, out, calls } = push(1, `refs/heads/work ${head} refs/heads/work ${ZERO}\n`, { SAGAX_GATE: "merge" });
    expect(code, out).not.toBe(0);
    expect(out).toContain("is not verify:merge's");
    expect(calls).toBe("pnpm exec vitest run scripts/testing/file-size-ratchet.test.ts\n");
  });

  it("does not skip when only one of the pushed commits is stamped", () => {
    const first = git("rev-parse", "HEAD");
    stamp(`ok ${new Date().toISOString()}\n`, first);
    write("src/a.ts", "export const a = 4;\n");
    git("commit", "-qam", "unverified");
    const second = git("rev-parse", "HEAD");
    const r = push(1, `refs/tags/v1 ${first} refs/tags/v1 ${ZERO}\nrefs/heads/work ${second} refs/heads/work ${ZERO}\n`);
    expect(r.code, r.out).not.toBe(0);
    expect(r.calls).toBe(LIGHT);
  });
});

describe("pre-push queue (#4377)", () => {
  it("stops a holder in the same shell PID space the queue checks", async () => {
    const pid = live();
    const alive = () => spawnSync("sh", ["-c", 'kill -0 "$1"', "kill", String(pid)]).status;
    expect(alive()).toBe(0);
    await stopLive(pid);
    expect(alive()).toBe(1);
  });

  it("serves the oldest live waiter first, even once the lock is free", async () => {
    const holder = live();
    holdLock(holder);
    const older = live();
    ticket(1, older);
    const hook = pushAsync();
    await until(() => hook.out().includes("queue position 2"));
    // the holder is done: the older waiter's turn, not ours
    rmSync(lockDir(), { recursive: true, force: true });
    await pause(2500);
    expect(hook.child.exitCode, hook.out()).toBeNull();
    expect(readCalls()).toBe("");
    expect(existsSync(lockDir())).toBe(false);
    // the older waiter leaves: we are first and take the lock
    await stopLive(older);
    expect(await hook.done, hook.out()).toBe(0);
    expect(readCalls()).toBe(LIGHT);
    expect(readdirSync(ticketDir()).filter((t) => t.endsWith(`-${hook.child.pid}`))).toEqual([]);
    expect(existsSync(lockDir())).toBe(false);
  }, 30000);

  it("drops the ticket of a dead waiter", async () => {
    const dead = deadPid();
    const name = ticket(1, dead);
    const hook = pushAsync();
    expect(await hook.done, hook.out()).toBe(0);
    expect(readCalls()).toBe(LIGHT);
    expect(readdirSync(ticketDir())).not.toContain(name);
  }, 30000);

  it("removes a lock whose holder is dead, as before", async () => {
    holdLock(deadPid());
    const hook = pushAsync();
    expect(await hook.done, hook.out()).toBe(0);
    expect(hook.out()).toContain("removing stale verify:merge lock");
    expect(readCalls()).toBe(LIGHT);
    expect(existsSync(lockDir())).toBe(false);
  }, 30000);

  it("removes its ticket when stopped while waiting", async () => {
    holdLock(live());
    const hook = pushAsync();
    await until(() => hook.out().includes("queue position 1"));
    expect(readdirSync(ticketDir())).toHaveLength(1);
    // Stop it with a real signal: Node's kill is TerminateProcess on Windows,
    // where the trap that removes the ticket would never run. The hook's pid
    // is the last field of its own ticket name.
    const name = readdirSync(ticketDir())[0];
    stopHook(Number(name.slice(name.lastIndexOf("-") + 1)));
    expect(await hook.done).not.toBe(0);
    expect(readdirSync(ticketDir())).toEqual([]);
    expect(existsSync(join(lockDir(), "pid"))).toBe(true);
  }, 30000);

  it("waits up to two hours", () => {
    expect(readFileSync(HOOK, "utf8")).toMatch(/-gt 7200\b/);
  });
});

describe("pre-push: what already passed, and a release (#4480)", () => {
  it("lets through a tag whose commit is already on the remote main branch, with no stamp and no wait", () => {
    const merged = git("rev-parse", "HEAD");
    git("update-ref", "refs/remotes/origin/main", merged);
    git("tag", "-a", "v2", "-m", "v2");
    const tagObject = git("rev-parse", "v2");
    holdLock(live());
    const { code, out, calls } = push(1, `refs/tags/v2 ${tagObject} refs/tags/v2 ${ZERO}\n`);
    expect(code, out).toBe(0);
    expect(out).toContain("already on origin/main");
    expect(out).not.toContain("waiting");
    expect(calls).toBe("");
    expect(existsSync(ticketDir())).toBe(false);
  });

  it("still verifies a commit that is not on the remote main branch", () => {
    git("update-ref", "refs/remotes/origin/main", git("rev-parse", "main"));
    const head = git("rev-parse", "HEAD");
    const { code, out, calls } = push(0, `refs/heads/work ${head} refs/heads/work ${ZERO}\n`);
    expect(code, out).toBe(0);
    expect(out).not.toContain("already on origin/main");
    expect(calls).toBe(LIGHT);
  });

  it("puts a release branch ahead of the pushes that arrived before it", async () => {
    const holder = live();
    holdLock(holder);
    const earlier = live();
    ticket(1700000000, earlier);
    const head = git("rev-parse", "HEAD");
    const hook = pushAsync(`refs/heads/release/9.9.9 ${head} refs/heads/release/9.9.9 ${ZERO}\n`);
    await until(() => hook.out().includes("queue position 1"));
    // the holder is done: the release goes next although the other push came first
    rmSync(lockDir(), { recursive: true, force: true });
    expect(await hook.done, hook.out()).toBe(0);
    expect(readCalls()).toContain("pnpm verify:merge");
    await stopLive(earlier);
  }, 30000);
});

// A lane beyond the first is queue.lock.<k>, beside queue.lock (lane 1).
function holdLane(k: number, pid: number) {
  const dir = k === 1 ? lockDir() : `${lockDir()}.${k}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pid"), `${pid}\n`);
  return dir;
}
// The order the gate stand-ins started and ended in: two gates side by side
// read start, start, end, end; one after the other start, end, start, end.
function windows() {
  try {
    return readFileSync(join(fakeBin, "windows"), "utf8").trim().split("\n").map((line) => line.split(" ")[0]);
  } catch {
    return [];
  }
}
// 64 GiB of memory, of which pct is available (the default lane wants 8192 MB).
const memory = (pct: number, pressure = 1) => ({ FAKE_MEMSIZE: String(64 * 1024 ** 3), FAKE_MEM_PCT: String(pct), FAKE_PRESSURE: String(pressure) });
const LANES2 = { SAGAX_GATE_LANES: "2" };

describe("pre-push lanes on the machine that pushes (#5908, D-20261130-004)", () => {
  it("gates two pushes side by side in two lanes when memory allows", async () => {
    const a = pushAsync("", { ...LANES2, ...memory(50), GATE_SLEEP: "3" });
    const b = pushAsync("", { ...LANES2, ...memory(50), GATE_SLEEP: "3" });
    expect(await a.done, a.out()).toBe(0);
    expect(await b.done, b.out()).toBe(0);
    expect(windows()).toEqual(["start", "start", "end", "end"]);
    expect(`${a.out()}${b.out()}`).toContain("in lane 2 of 2");
    expect(readCalls()).toBe(LIGHT + LIGHT);
    // both lanes and both tickets are gone
    expect(existsSync(lockDir())).toBe(false);
    expect(existsSync(`${lockDir()}.2`)).toBe(false);
    expect(readdirSync(ticketDir())).toEqual([]);
  }, 30000);

  // a host with a /proc/meminfo of its own would answer for itself
  it.skipIf(existsSync("/proc/meminfo"))("keeps one gate at a time on a host that reports nothing about its memory", async () => {
    const a = pushAsync("", { ...LANES2, FAKE_NO_MEMORY: "1", GATE_SLEEP: "3" });
    const b = pushAsync("", { ...LANES2, FAKE_NO_MEMORY: "1", GATE_SLEEP: "3" });
    expect(await a.done, a.out()).toBe(0);
    expect(await b.done, b.out()).toBe(0);
    expect(windows()).toEqual(["start", "end", "start", "end"]);
    expect(`${a.out()}${b.out()}`).toContain("does not say how much memory is free");
    expect(`${a.out()}${b.out()}`).not.toContain("in lane 2");
  }, 30000);

  it("takes two lanes by default", () => {
    holdLock(live()); // another gate runs in lane 1
    const r = push(0, "", { ...memory(50), SAGAX_GATE_LANES: "" });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("in lane 2 of 2 (1 other gate(s) running)");
    expect(r.calls).toBe(LIGHT);
  });

  it("keeps one gate at a time while less than SAGAX_GATE_LANE_MB is available", async () => {
    // 10 % of 64 GiB is 6553 MB, under the 8192 MB a second lane wants
    const a = pushAsync("", { ...LANES2, ...memory(10), GATE_SLEEP: "3" });
    const b = pushAsync("", { ...LANES2, ...memory(10), GATE_SLEEP: "3" });
    expect(await a.done, a.out()).toBe(0);
    expect(await b.done, b.out()).toBe(0);
    expect(windows()).toEqual(["start", "end", "start", "end"]);
    expect(`${a.out()}${b.out()}`).toContain("6553 MB of memory available, 8192 MB wanted");
  }, 30000);

  it("reads the memory again once the lane is held, and gives the lane back", async () => {
    holdLock(live()); // another gate runs in lane 1
    // the reading taken before the lane says there is room; the one taken with
    // the lane in hand says the machine filled up: the lane goes back
    const hook = pushAsync("", { ...LANES2, ...memory(50), FAKE_MEM_PCT_LATE: "10" });
    await until(() => hook.out().includes("no lane beside them: 6553 MB of memory available, 8192 MB wanted"));
    await pause(1500);
    expect(hook.child.exitCode, hook.out()).toBeNull();
    expect(readCalls()).toBe("");
    expect(existsSync(`${lockDir()}.2`)).toBe(false); // only lane 1 is held, ours is back
    // the running gate ends: the one gate of an idle machine needs no room
    rmSync(lockDir(), { recursive: true, force: true });
    expect(await hook.done, hook.out()).toBe(0);
    expect(readCalls()).toBe(LIGHT);
  }, 30000);

  it("reads SAGAX_GATE_LANE_MB for the room a second gate wants", () => {
    holdLock(live()); // another gate runs in lane 1
    const r = push(0, "", { ...LANES2, ...memory(10), SAGAX_GATE_LANE_MB: "4096" });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("in lane 2 of 2 (1 other gate(s) running)");
    expect(r.calls).toBe(LIGHT);
    expect(existsSync(`${lockDir()}.2`)).toBe(false);
    expect(existsSync(join(lockDir(), "pid"))).toBe(true); // the other gate's lane is left alone
  });

  it("keeps one gate at a time when the kernel says memory is under pressure", async () => {
    holdLock(live());
    const hook = pushAsync("", { ...LANES2, ...memory(50, 4) });
    await until(() => hook.out().includes("no lane beside them: memory pressure 4"));
    await pause(1500);
    expect(hook.child.exitCode, hook.out()).toBeNull();
    expect(readCalls()).toBe("");
    // the running gate ends: the lane is ours, and the only gate needs no room
    rmSync(lockDir(), { recursive: true, force: true });
    expect(await hook.done, hook.out()).toBe(0);
    expect(readCalls()).toBe(LIGHT);
  }, 30000);

  it("takes a second lane beside a hook of an older checkout holding queue.lock, and frees only its own", () => {
    const other = live();
    holdLock(other);
    const r = push(0, "", { ...LANES2, ...memory(50) });
    expect(r.code, r.out).toBe(0);
    expect(r.calls).toBe(LIGHT);
    expect(readFileSync(join(lockDir(), "pid"), "utf8").trim()).toBe(String(other));
    expect(existsSync(`${lockDir()}.2`)).toBe(false);
  });

  it("clears a second lane whose holder is dead", () => {
    holdLock(live());
    holdLane(2, deadPid());
    const r = push(0, "", { ...LANES2, ...memory(50) });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("removing stale verify:merge lock");
    expect(r.calls).toBe(LIGHT);
  });

  it("serves the oldest waiter first: one open lane goes to the older ticket", async () => {
    holdLock(live());
    const older = live();
    ticket(1, older);
    const hook = pushAsync("", { ...LANES2, ...memory(50) });
    await until(() => hook.out().includes("queue position 2"));
    await pause(2000);
    expect(hook.child.exitCode, hook.out()).toBeNull();
    expect(readCalls()).toBe("");
    expect(existsSync(`${lockDir()}.2`)).toBe(false);
    // the running gate ends: two lanes open, the two oldest waiters may go
    rmSync(lockDir(), { recursive: true, force: true });
    expect(await hook.done, hook.out()).toBe(0);
    expect(readCalls()).toBe(LIGHT);
    await stopLive(older);
  }, 30000);

  it("never opens more than four lanes, and reads a value that is not a count as two", async () => {
    for (let k = 1; k <= 4; k++) holdLane(k, live());
    const hook = pushAsync("", { SAGAX_GATE_LANES: "9", ...memory(90) });
    await until(() => hook.out().includes("queue position 1"));
    await pause(1500);
    expect(hook.child.exitCode, hook.out()).toBeNull();
    expect(existsSync(`${lockDir()}.5`)).toBe(false);
    hook.child.kill("SIGTERM");
    await hook.done;
    for (let k = 2; k <= 4; k++) rmSync(`${lockDir()}.${k}`, { recursive: true, force: true });
    // lane 1 held: "many" is read as 2, so lane 2 is taken
    const r = push(0, "", { SAGAX_GATE_LANES: "many", ...memory(90) });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("in lane 2 of 2");
  }, 30000);
});

// A lock folder with no pid file (#10083): a hook stopped between creating the
// folder and writing its pid, or an older hook. Nothing names a holder to
// check, so its age decides: past SAGAX_GATE_LOCK_GRACE seconds (120 by
// default) it is stale and cleared; younger, it is a lane being taken.
describe("pre-push: a lane lock left without its pid file (#10083)", () => {
  function emptyLock(ageSeconds: number, dir = lockDir()) {
    mkdirSync(dir, { recursive: true });
    const at = Date.now() / 1000 - ageSeconds;
    utimesSync(dir, at, at);
  }

  it("clears an empty lock older than the grace delay, says so, and takes the lane", () => {
    emptyLock(3600);
    const r = push();
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("removing stale verify:merge lock (no pid file, older than 120 s)");
    expect(r.calls).toBe(LIGHT);
    expect(existsSync(lockDir())).toBe(false);
  });

  it("clears an empty second lane the same way, and reads SAGAX_GATE_LOCK_GRACE for the delay", () => {
    holdLock(live());
    emptyLock(30, `${lockDir()}.2`);
    const r = push(0, "", { ...LANES2, ...memory(50), SAGAX_GATE_LOCK_GRACE: "10" });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("removing stale verify:merge lock (no pid file, older than 10 s)");
    expect(r.calls).toBe(LIGHT);
    expect(existsSync(lockDir())).toBe(true);
  });

  it("does not steal a lock just created, its pid about to be written", async () => {
    emptyLock(0);
    const hook = pushAsync();
    await until(() => hook.out().includes("queue position 1"));
    await pause(1500);
    expect(hook.out()).not.toContain("removing stale");
    expect(readCalls()).toBe("");
    expect(existsSync(lockDir())).toBe(true);
    // the holder finishes and gives the lane back: the push goes on
    rmSync(lockDir(), { recursive: true, force: true });
    expect(await hook.done, hook.out()).toBe(0);
    expect(readCalls()).toBe(LIGHT);
  }, 30000);

  it("leaves a lock with a live pid alone, however old", async () => {
    const holder = live();
    holdLock(holder);
    const old = Date.now() / 1000 - 3600;
    utimesSync(lockDir(), old, old);
    const hook = pushAsync();
    await until(() => hook.out().includes("queue position 1"));
    await pause(1500);
    expect(hook.out()).not.toContain("removing stale");
    expect(readCalls()).toBe("");
    expect(readFileSync(join(lockDir(), "pid"), "utf8").trim()).toBe(String(holder));
    hook.child.kill("SIGTERM");
    await hook.done;
  }, 30000);

  // An `rm` for one push only: its first removal of the lane folder waits until
  // the file `go` appears, so another push can act between that push judging
  // the lock stale and removing it.
  function slowRm() {
    const bin = join(fakeBin, "slow");
    write(
      ".fake-bin/slow/rm",
      '#!/bin/sh\ncase "$2" in\n  */queue.lock)\n    if [ ! -e "$FAKE_DIR/slow-rm" ]; then\n      : > "$FAKE_DIR/slow-rm"\n'
        + '      while [ ! -e "$FAKE_DIR/go" ]; do sleep 0.1; done\n    fi ;;\nesac\nexec /bin/rm "$@"\n',
      0o755,
    );
    return { PATH: `${bin}:${fakeBin}:${process.env.PATH}` };
  }

  it.each([
    ["without a pid file", () => emptyLock(3600)],
    ["with a dead pid", () => holdLock(deadPid())],
  ])("never removes a lane another waiter has just taken (stale lock %s)", async (_name, stale) => {
    stale();
    const slow = pushAsync("", { ...slowRm(), GATE_SLEEP: "3" });
    await until(() => existsSync(join(fakeBin, "slow-rm")));
    // a release push is head of the line: it sees the same stale lock
    const head = git("rev-parse", "HEAD");
    const release = pushAsync(`refs/heads/release/9.9.9 ${head} refs/heads/release/9.9.9 ${ZERO}\n`, { GATE_SLEEP: "3" });
    await until(() => windows().length > 0 || release.out().includes("waiting for another"));
    await pause(500);
    writeFileSync(join(fakeBin, "go"), "");
    expect(await slow.done, slow.out()).toBe(0);
    expect(await release.done, release.out()).toBe(0);
    expect(windows()).toEqual(["start", "end", "start", "end"]);
  }, 30000);

  // The hook's perl, which takes the clearing lock, waits here between judging
  // the folder stale and removing it: the window in which a hook of an older
  // checkout (it removes a lock with no clearing lock) can remove the folder
  // and take the lane. The re-read under the clearing lock must see the taken
  // lane and keep it.
  it("keeps a lane an older hook took while the hook judged the lock stale", async () => {
    emptyLock(3600);
    write(".fake-bin/perl", '#!/bin/sh\nif [ ! -e "$FAKE_DIR/perl-go" ]; then : > "$FAKE_DIR/perl-wait"; while [ ! -e "$FAKE_DIR/perl-go" ]; do sleep 0.1; done; fi\nexit 0\n', 0o755);
    const hook = pushAsync();
    await until(() => existsSync(join(fakeBin, "perl-wait")));
    // an older hook: removes the folder, takes the lane, writes its pid
    rmSync(lockDir(), { recursive: true, force: true });
    const holder = live();
    holdLock(holder);
    writeFileSync(join(fakeBin, "perl-go"), "");
    await until(() => hook.out().includes("queue position"));
    expect(existsSync(lockDir()), hook.out()).toBe(true);
    expect(readFileSync(join(lockDir(), "pid"), "utf8").trim()).toBe(String(holder));
    hook.child.kill("SIGTERM");
    await hook.done;
  }, 30000);

  // Kills the hook and the rm it started as one process group. Windows has no
  // process groups, so that kill does not exist there (ESRCH).
  it.skipIf(process.platform === "win32")("clears the lock although the push that was clearing it was killed", async () => {
    emptyLock(3600);
    const first = spawn("sh", [HOOK], { cwd: repo, env: hookEnv(0, slowRm()), detached: true, stdio: "ignore" });
    started.push(first);
    await until(() => existsSync(join(fakeBin, "slow-rm")));
    const gone = new Promise((ok) => first.on("exit", ok));
    process.kill(-(first.pid as number), "SIGKILL"); // the hook and its rm
    await gone;
    const r = push();
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("removing stale verify:merge lock (no pid file");
    expect(r.calls).toBe(LIGHT);
  }, 30000);

  it("waits, and does not end the push, when the stale lock cannot be removed", async () => {
    write(".fake-bin/rm", '#!/bin/sh\ncase "$2" in */queue.lock) if [ ! -e "$FAKE_DIR/mine" ]; then echo "rm: Permission denied" >&2; exit 1; fi ;; esac\nexec /bin/rm "$@"\n', 0o755);
    emptyLock(3600);
    const hook = pushAsync();
    await until(() => hook.out().includes("queue position 1") || hook.child.exitCode !== null);
    await pause(1500);
    expect(hook.child.exitCode, hook.out()).toBeNull();
    expect(hook.out()).not.toContain("removing stale");
    expect(readCalls()).toBe("");
    // its owner removes it; the lane taken next is ours to give back
    writeFileSync(join(fakeBin, "mine"), "");
    rmSync(lockDir(), { recursive: true, force: true });
    expect(await hook.done, hook.out()).toBe(0);
  }, 30000);

  it("takes a delay too large for the shell as a very long one", async () => {
    emptyLock(3600);
    const hook = pushAsync("", { SAGAX_GATE_LOCK_GRACE: "99999999999999999999" });
    await until(() => hook.out().includes("queue position 1"));
    await pause(1500);
    expect(hook.out()).not.toContain("Illegal number");
    expect(hook.out()).not.toContain("integer expression");
    expect(hook.out()).not.toContain("removing stale");
    hook.child.kill("SIGTERM");
    await hook.done;
  }, 30000);

  it("still clears a lock whose pid is dead, as before", () => {
    holdLock(deadPid());
    const r = push();
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/removing stale verify:merge lock \(pid \d+\)/);
    expect(r.calls).toBe(LIGHT);
    expect(existsSync(lockDir())).toBe(false);
  });
});

describe("pre-push: the commit gated is the one pushed (#5908)", () => {
  it("hands verify:merge the sha the push started on", () => {
    const head = git("rev-parse", "HEAD");
    const r = push(0);
    expect(r.code, r.out).toBe(0);
    expect(readFileSync(join(fakeBin, "verify-sha"), "utf8").trim()).toBe(head);
  });

  it("refuses, with no gate, when HEAD moves while the push waits", async () => {
    const before = git("rev-parse", "--short", "HEAD");
    holdLock(live());
    const hook = pushAsync();
    await until(() => hook.out().includes("queue position 1"));
    write("src/a.ts", "export const a = 5;\n");
    git("commit", "-qam", "landed while the push waited");
    rmSync(lockDir(), { recursive: true, force: true });
    expect(await hook.done, hook.out()).not.toBe(0);
    expect(hook.out()).toContain(`HEAD moved from ${before}`);
    expect(readCalls()).toBe("");
    expect(existsSync(lockDir())).toBe(false); // the lane is given back
  }, 30000);
});

// #10606: a check that hung stopped making progress and held a push lane
// for 97 minutes; the hook's child steps ignore the terminate signal. Every
// step of the gate has a time limit (FAST_GATE_CHECK_TIMEOUT, twice that
// for the fast-gate and verify:merge calls): past it the step's whole
// process group is stopped for good, the hook names the step, says to push
// again, and gives the lane back.
describe("pre-push: a hung step is stopped for good (#10606)", () => {
  it("stops the light gate past its time limit, names it, says to push again, and frees the lane", () => {
    write("scripts/fast-gate.sh", "#!/bin/sh\ntrap '' TERM\nsleep 30\ntouch \"$FAKE_DIR/survived\"\n", 0o755);
    const r = push(0, "", { FAST_GATE_CHECK_TIMEOUT: "1" });
    expect(r.code, r.out).not.toBe(0);
    expect(r.out).toContain("light-gate exceeded its 2 s time limit");
    expect(r.out).toContain("push again");
    expect(existsSync(join(fakeBin, "survived"))).toBe(false);
    expect(existsSync(lockDir())).toBe(false);
  }, 30000);

  it("keeps a normal push green with a time limit set", () => {
    const r = push(0, "", { FAST_GATE_CHECK_TIMEOUT: "120" });
    expect(r.code, r.out).toBe(0);
    expect(r.calls).toBe(LIGHT);
  });
});
