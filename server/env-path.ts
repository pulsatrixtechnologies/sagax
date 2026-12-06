// PATH augmentation for GUI launches — the fix for "CLI not found" when
// the app is opened from Finder (issues #8, #12).
//
// A macOS app launched from Finder inherits a bare PATH
// (/usr/bin:/bin:...): no ~/.local/bin (the claude installer default),
// no /opt/homebrew/bin, and no nvm/volta/asdf shims — those only exist
// in interactive shells. The terminal sees the CLIs; the packaged app
// doesn't. So every spawn of an agent CLI goes through augmentedPath():
// the inherited PATH, plus the well-known install locations that exist
// on this machine, plus (async, best-effort) whatever PATH the user's
// real login shell reports.
import type { ChildProcess } from "node:child_process";
import { spawnChild, whenStarted } from "./process/spawn-helper.ts";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, extname, join } from "node:path";

/** nvm keeps every node version's bin dir separately; newest first so a
 * CLI installed under the latest node wins. */
function nvmBinDirs(): string[] {
  try {
    const base = join(homedir(), ".nvm", "versions", "node");
    return readdirSync(base)
      .filter((v) => v.startsWith("v"))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((v) => join(base, v, "bin"));
  } catch {
    return [];
  }
}

/** A sealed test fixture finds CLIs only where it was granted them: its own
 * PATH, SAGAX_EXTRA_PATH, app-managed dirs, and install dirs under its own
 * temporary home. The machine-wide install dirs and the login shell's PATH
 * would hand it this computer's real CLIs — a Homebrew `codex` made the
 * fixture's ChatGPT plan engine "available" on a developer Mac (#2035).
 * Only the verification launcher (scripts/control-omb.ts) sets it. */
function sealedFixture(): boolean {
  return process.env.SAGAX_TEST_SEALED_PATH === "1";
}

function knownDirs(): string[] {
  const home = homedir();
  return [
    join(home, ".local", "bin"), // claude installer default
    join(home, ".npm-global", "bin"), // npm prefix ~/.npm-global (claude, opencode)
    join(home, ".kimi-code", "bin"), // kimi-code installer
    join(home, ".grok", "bin"), // x.ai installer
    join(home, ".opencode", "bin"), // opencode installer
    join(home, ".claude", "local"), // claude "local install"
    // Machine-wide rather than under the (possibly temporary) home.
    ...(sealedFixture() ? [] : [
      "/opt/homebrew/bin", // brew, Apple silicon
      "/usr/local/bin", // brew Intel / classic installs
    ]),
    join(home, ".volta", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".asdf", "shims"),
    join(home, ".local", "share", "mise", "shims"), // mise installer
    join(home, ".deno", "bin"),
    join(home, "bin"),
    ...nvmBinDirs(),
  ];
}

/** Windows equivalents of knownDirs. A GUI app inherits the user PATH at
 * launch, but only at launch: a CLI installed while the app is running is
 * invisible until it restarts, because Windows never pushes PATH changes
 * into a live process. Scanning the standard install locations recovers
 * those without a restart — `~/.grok/bin` (the x.ai installer) and
 * `%APPDATA%\npm` (global npm shims), plus `%LOCALAPPDATA%\agy\bin` and
 * `%LOCALAPPDATA%\cursor-agent`, cover every engine we ship an install
 * command for. */
function windowsKnownDirs(): string[] {
  const home = homedir();
  const appData = process.env.APPDATA ?? join(home, "AppData", "Roaming");
  const localAppData = process.env.LOCALAPPDATA ?? join(home, "AppData", "Local");
  return [
    join(appData, "npm"), // npm -g shims: claude, codex
    join(home, ".kimi-code", "bin"), // recover Kimi installs after a GUI launch too
    join(home, ".grok", "bin"), // x.ai installer
    join(localAppData, "agy", "bin"), // Antigravity installer
    // Cursor installer: cursor-agent.* and its `agent` copies
    join(localAppData, "cursor-agent"),
    join(home, ".local", "bin"), // claude native installer
    join(home, ".claude", "local"),
    join(home, "bin"), // Factory droid installer (%USERPROFILE%\bin)
    join(home, ".bun", "bin"),
    join(home, ".deno", "bin"),
    join(home, "go", "bin"),
    join(process.env.ProgramFiles ?? "C:\\Program Files", "Docker", "Docker", "resources", "bin"), // Docker Desktop installer
  ];
}

let cached: string | null = null;
let probed = false;
let loginShellPath: string | null = null;

/** Drop the memoized PATH so the next augmentedPath() rescans. Called when
 * the app re-probes engines, so "check again" can find something installed
 * since launch instead of answering from the PATH we booted with. `probed`
 * must reset too: the login-shell probe merges rc-file PATH entries (e.g.
 * ~/.kimi-code/bin exported from .zshrc) into the cache asynchronously,
 * and without resetting it a rescan would rebuild the cache without those
 * entries and never re-probe — "check again" would permanently lose
 * anything only the login shell's rc file knows about. */
// Directories the app manages itself (its own npm prefix for engines it
// installs from Settings). They go ahead of everything else so an engine
// installed there wins over an older copy elsewhere on PATH.
const registeredDirs: string[] = [];

export function registerPathDir(dir: string): void {
  if (registeredDirs.includes(dir)) return;
  registeredDirs.unshift(dir);
  resetPathCache();
}

export function resetPathCache(): void {
  cached = null;
  probed = false;
}

/** Current best PATH, synchronously. Cheap after the first call. */
export function augmentedPath(): string {
  if (cached === null) cached = buildPath();
  // belt-and-braces: fold in the login shell's PATH once, in the
  // background — catches anything the known-dirs list doesn't (custom
  // rc exports). Never blocks a spawn; the next one benefits.
  if (!probed && !process.env.VITEST && !sealedFixture() && process.platform !== "win32") {
    probed = true;
    probeLoginShellPath();
  }
  return cached;
}

/** One PATH build for first probe and rescan so login-shell folders keep their order. */
function buildPath(): string {
  return mergePaths([
    ...registeredDirs.filter((d) => existsSync(d)),
    ...(process.env.SAGAX_EXTRA_PATH ? process.env.SAGAX_EXTRA_PATH.split(delimiter) : []),
    ...(process.env.PATH ? process.env.PATH.split(delimiter) : []),
    // Keep the last successful login-shell result while a rescan starts a
    // fresh asynchronous probe. Otherwise resetPathCache() would make
    // rc-only CLIs disappear again for the response that triggered it.
    ...(loginShellPath ? loginShellPath.split(delimiter) : []),
    // Both platforms scan their standard install locations; only the
    // login-shell probe below stays unix-only, since Windows has no
    // equivalent rc file to source.
    ...(process.platform === "win32" ? windowsKnownDirs() : knownDirs()).filter((d) => existsSync(d)),
  ]);
}

function mergePaths(parts: string[]): string {
  return [...new Set(parts.filter(Boolean))].join(delimiter);
}

/** How long the login shell may take to print its PATH. */
const LOGIN_SHELL_PROBE_MS = 5_000;

function probeLoginShellPath(): void {
  runLoginShellProbe(process.env.SHELL || "/bin/zsh", LOGIN_SHELL_PROBE_MS, (path) => {
    loginShellPath = path;
    cached = buildPath();
  });
}

/** Run the login shell once for its PATH. -l -i: nvm and friends live in
 * .zshrc/.bashrc, which only interactive shells read. A marker isolates
 * $PATH from any rc-file noise. An interactive shell ignores SIGTERM, so a
 * plain timeout left a shell stuck in an rc file running for good, with
 * whatever that file had started: the shell runs in a group of its own,
 * with no terminal input, and the whole group is killed at the deadline. */
export function runLoginShellProbe(shell: string, timeoutMs: number, found: (path: string) => void, args: readonly string[] = ["-l", "-i", "-c", 'printf "__OMB_PATH__%s" "$PATH"']): ChildProcess | null {
  let child: ChildProcess;
  try {
    child = spawnChild(shell, [...args], { stdio: ["ignore", "pipe", "ignore"], detached: true });
  } catch {
    return null;
  }
  let stdout = "";
  // A child the spawn helper is still starting has no pid yet: its group
  // is killed once the pid is there (#3709).
  const killGroup = () => {
    whenStarted(child, (pid) => { try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ } });
    try { child.kill("SIGKILL"); } catch { /* already gone */ }
  };
  const timer = setTimeout(killGroup, timeoutMs);
  timer.unref?.();
  // The deadline lives in this process. A server that stops before it fires
  // (a quick restart, a test that boots and stops it) would leave the group
  // running for good, detached, in that server's home folder: the group goes
  // when this process does.
  process.once("exit", killGroup);
  const settle = () => {
    clearTimeout(timer);
    process.removeListener("exit", killGroup);
  };
  child.on("error", settle);
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => { if (stdout.length < 1_000_000) stdout += chunk; });
  child.on("close", (code) => {
    settle();
    // what the rc files started in the shell's group goes with it
    try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { /* group gone */ }
    if (code !== 0 || !stdout) return;
    const m = /__OMB_PATH__([^\n]*)/.exec(stdout);
    if (m?.[1]) found(m[1]);
  });
  return child;
}

/** Test hook — the cache is process-wide otherwise. */
export function resetPathCacheForTests(): void {
  cached = null;
  probed = false;
  loginShellPath = null;
  registeredDirs.length = 0;
}

/** The user's home directory as this platform defines it. Windows keeps the
 * real profile in USERPROFILE; a HOME that leaks in from a POSIX-flavored
 * shell is not where Windows CLIs keep their state, so USERPROFILE wins there
 * and HOME wins everywhere else. */
export function userHome(env: Record<string, string | undefined> = process.env): string {
  return process.platform === "win32"
    ? env.USERPROFILE || env.HOME || homedir()
    : env.HOME || env.USERPROFILE || homedir();
}

/** `<user home>/.<name>` — the per-harness state directory every CLI keeps
 * (`.qwen`, `.grok`, `.codex`…), Windows-correct everywhere. */
export function harnessHome(name: string, env: Record<string, string | undefined> = process.env): string {
  return join(userHome(env), `.${name}`);
}

/** Every `name` binary on the given PATH (or the augmented PATH) as absolute
 * paths, in PATH order (first = what a bare name would run). Used by the
 * Engines panel's "detected" dropdown, the /api/cli-candidates endpoint, and
 * Claude's version re-check when PATH resolves another copy.
 * A path-ish name is echoed back as-is — it already IS a location. */
export function findCliCandidates(name: string, pathDirs?: string): string[] {
  if (!name || /[\n\r]/.test(name)) return [];
  if (/[/\\]/.test(name) || /^[a-zA-Z]:/.test(name)) return [name];
  const exts = process.platform === "win32" ? (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  const out: string[] = [];
  for (const dir of (pathDirs ?? augmentedPath()).split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, name + ext);
      if (existsSync(p)) {
        out.push(p);
        break;
      }
    }
  }
  return out;
}

// Windows CLI resolution ───────────────────────────────────────────────
// PATH alone is not enough on Windows. libuv ignores PATHEXT, so
// spawn("claude") never finds claude.cmd. Spawning a .cmd without
// shell:true throws synchronously. shell:true is not an option here: the drivers
// pass raw JSON in argv (claude's --mcp-config), which cmd would mangle.
// Windows also has no #! support, so a node-shebang script (every fake
// CLI in server/testing) is unspawnable as itself.
//
// So resolve the real file ourselves, PATHEXT-aware, and turn what we
// find into a spawn that needs no shell: npm's .cmd shims are parsed
// down to the .exe or node script they wrap, and shebang scripts become
// `node <script>`. An unknown shim is deliberately left unspawnable instead
// of crossing the repository's no-shell security boundary.

export interface ResolvedSpawn {
  command: string;
  args: string[];
  /** Environment a launcher needs that argv cannot carry: the DeepSeek desktop
   * `.cmd` runs its own `.exe` as Node through `ELECTRON_RUN_AS_NODE=1`
   * (upstream #5697). Merged into the child's env by spawnCli and execCli. */
  env?: NodeJS.ProcessEnv;
}

/** Split a `cli` string into [command, ...fixedArgs] on unquoted whitespace —
 * a mini tokenizer, never a shell. Quotes group segments (paths with spaces,
 * fixed args with spaces); no escapes, no substitution, nothing evaluated. */
export function splitCliString(cli: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (const ch of cli.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function isFile(p: string): boolean {
  try {
    return statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}

/** PATHEXT-aware `which`. A path-ish cli is probed where it points. */
function whichWin(cli: string, env?: NodeJS.ProcessEnv): string | null {
  const exts = ((env ?? process.env).PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  // an extensionless name is not runnable on Windows, so PATHEXT wins over
  // the bare file — npm installs both `claude` (a sh script) and `claude.cmd`
  const probe = (base: string) => {
    const order = extname(base) ? [base, ...exts.map((e) => base + e)] : [...exts.map((e) => base + e), base];
    return order.find(isFile) ?? null;
  };
  if (/[\\/]/.test(cli) || /^[a-zA-Z]:/.test(cli)) return probe(cli);
  const path = env ? (env.PATH ?? env.Path ?? "") : augmentedPath();
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    const hit = probe(join(dir, cli));
    if (hit) return hit;
  }
  return null;
}

/** node.exe to run a script with: the one npm's shim would pick, else PATH,
 * else this executable only when it really is Node. In a packaged app,
 * process.execPath is Electron and must never be mistaken for node.exe. */
function nodeExe(near: string, env?: NodeJS.ProcessEnv): string | null {
  const local = join(near, "node.exe");
  if (isFile(local)) return local;
  // Ask for the executable explicitly so a custom PATHEXT ordering cannot
  // make a stray node.cmd hide the real node.exe beside it.
  const onPath = whichWin("node.exe", env);
  if (onPath && extname(onPath).toLowerCase() === ".exe") return onPath;
  return (process.versions as Record<string, string | undefined>).electron ? null : process.execPath;
}

/** npm/pnpm .cmd shims all spell their target as "%dp0%\..." (or
 * "%~dp0\..."). Whatever of those exists on disk is what the shim runs. */
function parseCmdShim(shim: string, env?: NodeJS.ProcessEnv): ResolvedSpawn | null {
  let text: string;
  try {
    text = readFileSync(shim, "utf8");
  } catch {
    return null;
  }
  const dir = dirname(shim);
  // upstream #5697: the DeepSeek Harness desktop install ships a `dsh.cmd` that runs the app's own Electron binary as
  // Node, on the CLI inside its app.asar. That only works with ELECTRON_RUN_AS_NODE set, and a `.cmd`'s `set` never
  // reaches a spawn we make ourselves, so the shim's need travels with the resolved command.
  if (basename(shim).toLowerCase() === "dsh.cmd" && /^set "ELECTRON_RUN_AS_NODE=1"\r?$/im.test(text)) {
    const desktop = /^"%~dp0([^"\r\n]+\.exe)" --expose-internals "%~dp0((?:[^"\r\n]+\\)?app\.asar)\\([^"\r\n]+\.js)" %\*\r?$/im.exec(text);
    if (desktop) {
      // The shim writes its paths with backslashes; they are path segments, so they join for the platform we run on.
      const command = join(dir, ...desktop[1].split("\\"));
      const archive = join(dir, ...desktop[2].split("\\"));
      const script = join(archive, ...desktop[3].split("\\"));
      if (isFile(command) && isFile(archive)) {
        return { command, args: ["--expose-internals", script], env: { ELECTRON_RUN_AS_NODE: "1" } };
      }
    }
    // A dsh.cmd this does not recognize stays unspawnable rather than running cmd.exe with a shell.
    return null;
  }
  // npm's own npm.cmd / npx.cmd, installed beside node.exe, name their entry
  // in a variable next to a helper script that is not the CLI:
  // SET "NPX_CLI_JS=%~dp0\node_modules\npm\bin\npx-cli.js". The launcher's
  // switch to a globally upgraded npm is not followed; this node's npm runs.
  const npmEntry = /^SET "NP[MX]_CLI_JS=%~dp0\\([^"]+)"/im.exec(text);
  const targets = [...(npmEntry ? [npmEntry] : []), ...text.matchAll(/"%~?dp0%?\\?([^"]+)"/g)]
    .map((m) => join(dir, m[1]))
    .filter((p) => isFile(p) && basename(p).toLowerCase() !== "node.exe");
  const script = targets.find((p) => /\.[cm]?js$/i.test(p));
  if (script) {
    const node = nodeExe(dir, env);
    if (node) return { command: node, args: [script] };
  }
  const exe = targets.find((p) => extname(p).toLowerCase() === ".exe");
  return exe ? { command: exe, args: [] } : null;
}

/** `#!/usr/bin/env node` → `node <script>`. Only node: nothing else has a
 * meaningful Windows equivalent worth guessing at. */
function parseNodeShebang(file: string, env?: NodeJS.ProcessEnv): ResolvedSpawn | null {
  let head = "";
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(128);
    const n = readSync(fd, buf, 0, buf.length, 0);
    head = buf.subarray(0, n).toString("utf8").split("\n", 1)[0];
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* best-effort descriptor cleanup */
      }
    }
  }
  if (!/^#!.*\bnode(\.exe)?\b/.test(head)) return null;
  const node = nodeExe(dirname(file), env);
  return node ? { command: node, args: [file] } : null;
}

/**
 * How to actually spawn `cli` with `args` on this platform. Identity
 * everywhere but win32 — POSIX already resolves PATH and #! itself.
 */
/** Resolve a single command word (no tokenizer) — the platform spawn rules. */
function resolveWord(cli: string, args: string[], env?: NodeJS.ProcessEnv): ResolvedSpawn {
  if (process.platform !== "win32") return { command: cli, args };
  const file = whichWin(cli, env);
  // not found: hand back the name so spawn reports its own ENOENT
  if (!file) return { command: cli, args };
  const ext = extname(file).toLowerCase();
  if (ext === ".cmd" || ext === ".bat") {
    const direct = parseCmdShim(file, env);
    return direct ? { ...direct, args: [...direct.args, ...args] } : { command: file, args };
  }
  if (ext === ".exe" || ext === ".com") return { command: file, args };
  const viaNode = parseNodeShebang(file, env);
  return viaNode ? { command: viaNode.command, args: [...viaNode.args, ...args] } : { command: file, args };
}

export function resolveCliSpawn(cli: string, args: string[], env?: NodeJS.ProcessEnv): ResolvedSpawn {
  // An EXISTING FILE wins over the tokenizer: paths with spaces come from
  // our own candidate list unquoted ("/Applications/My Tools/claude"), and
  // splitting those would shred them. Only a bare word (no spaces) or an
  // explicitly-quoted/wrapper string reaches the split below.
  const trimmed = cli.trim();
  if (trimmed.includes(" ") && existsSync(trimmed)) return resolveWord(trimmed, args, env);
  // A `cli` value may carry fixed leading arguments — wrapper scripts like
  // `/usr/local/bin/ag claude agp` are one string in the Engines panel. ONE
  // tokenizer pass, then resolve the head directly (never re-tokenized: a
  // quoted token may itself contain spaces, so feeding it back through the
  // splitter would shred it). Fixed args go BEFORE invocation args — a
  // wrapper's subcommand must lead (`ag claude agp --help`), or the wrapper
  // swallows the flag itself.
  const split = splitCliString(cli);
  if (split.length > 1 || split[0] !== trimmed) {
    const [head, ...fixed] = split;
    // empty input → hand the raw string to spawn so IT reports the ENOENT
    if (!head) return { command: cli, args };
    return resolveWord(head, [...fixed, ...args], env);
  }
  return resolveWord(cli, args, env);
}
