// Install an engine's command-line app from Settings, on the machine that
// runs this server, as this process's own user, into a directory the app
// owns. No sudo, no shell, no terminal: the package name comes from the
// driver's own install descriptor and never from a request, npm runs with
// a fixed argument list, and the binary is found on the engines' PATH
// afterwards because that directory is registered ahead of everything else.
import { OMP_COMMAND, OMP_PACKAGE } from "./omp.ts";
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { EngineInstall } from "../contracts.ts";
import { DATA_DIR, stripWorkspaceCredentialEnv } from "../config.ts";
import { writeFileAtomic } from "../atomic.ts";
import { augmentedPath, findCliCandidates, registerPathDir, resetPathCache } from "../env-path.ts";
import { execCli, killCliTree, spawnCli } from "../procs.ts";
import { reportBackgroundError } from "../background-error.ts";
import { testedVersionOfPackage, versionFromLine } from "./engine-lock.ts";

const MAX_OUTPUT = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;
const PROBE_TIMEOUT_MS = 30_000;

/** npm's global prefix for engines the app installs itself. */
export function enginesPrefix(baseDir = DATA_DIR): string {
  return join(baseDir, "tools", "npm");
}

/** Where that prefix puts executables: `bin/` on POSIX, the prefix itself on Windows. */
export function enginesBinDir(baseDir = DATA_DIR, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? enginesPrefix(baseDir) : join(enginesPrefix(baseDir), "bin");
}

/** Called once at boot: engines installed here win over any other copy on PATH. */
export function registerEnginesBinDir(baseDir = DATA_DIR): void {
  registerPathDir(enginesBinDir(baseDir));
}

/** True when `cli` resolves to the copy the app installed into its own prefix.
 * That copy shadows every other one on PATH, so it is the copy the app owns:
 * the one it may update on its own (server/engines/engine-tested-update.ts) and
 * the one an engine's own updater cannot update. A configured path, a wrapper
 * or the copy the server image carries is never the app's copy. */
export function isAppInstalledCli(cli: string, binDir: string = enginesBinDir()): boolean {
  const resolved = findCliCandidates(cli)[0];
  return resolved !== undefined && realpathOrSelf(dirname(resolved)) === realpathOrSelf(binDir);
}

/** Symbolic links are how npm's global `bin` directory is often reached: the
 * same directory can be spelled two ways, so both sides are compared real. */
function realpathOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** A pasted command can start in cmd.exe or PowerShell. Keep the call
 * operator inside an explicit PowerShell invocation. Build characters
 * expanded by either outer shell only inside the child process. */
export function windowsUpdateCommand(tokens: string[], suffix = ""): string {
  const args = tokens.map(token => {
    const literal = token.replaceAll("'", "''").replace(/["$%`!\r\n]/g, char => `' + [char]${char.charCodeAt(0)} + '`);
    return literal === token.replaceAll("'", "''") ? `'${literal}'` : `('${literal}')`;
  });
  return `powershell.exe -NoProfile -Command "& ${args.join(" ")}${suffix}"`;
}

/** npm's fixed argument list for installing `spec` (a `pkg@version`) into the
 * app's own engines prefix. One list for the install from Settings and for the
 * terminal line an engine card offers, so the two cannot drift. npm 11 skips a
 * dependency's install script unless the package is named here, and engines
 * like Codex ship their native binary as a platform optional dependency, so a
 * user-level `omit=optional` must not leave it out. */
export function npmInstallArgs(prefix: string, pkg: string, spec: string): string[] {
  return ["install", "-g", "--prefix", prefix, "--loglevel=error", "--include=optional", `--allow-scripts=${pkg}`, spec];
}

/** The line an engine card offers to update a copy the app installed itself: an
 * engine's own updater (`codex update`) moves npm's global copy, not the one
 * this app runs and finds first on PATH. Tokens that need no quoting stay
 * bare, so the line reads like the install it is. */
export function npmEngineUpdateCommand(
  pkg: string,
  version: string,
  prefix = enginesPrefix(),
  platform: NodeJS.Platform = process.platform,
): string {
  const tokens = npmInstallArgs(prefix, pkg, `${pkg}@${version}`);
  if (platform === "win32") {
    if (tokens.some(token => /["$%`!\r\n]/.test(token))) return windowsUpdateCommand(["npm.cmd", ...tokens]);
    return ["npm.cmd", ...tokens.map(token => /^[\w./=-][\w./@=-]*$/u.test(token) ? token : `"${token}"`)].join(" ");
  }
  const args = tokens.map(token => /^[\w./@=-]+$/u.test(token) ? token : `'${token.replaceAll("'", "'\\''")}'`);
  return ["npm", ...args].join(" ");
}

/** The npm package a driver's own install one-liner names, when it is one. */
export function npmPackageOf(install: EngineInstall | undefined): string | null {
  const line = install?.command?.linux ?? install?.command?.darwin ?? install?.command?.win32;
  if (line === OMP_COMMAND) return OMP_PACKAGE;
  const match = line ? /^npm install -g ((?:@[\w.-]+\/)?[\w.-]+)$/.exec(line.trim()) : null;
  return match ? match[1]! : null;
}

export function npmAvailable(): boolean {
  return findCliCandidates("npm").length > 0;
}

/** What Settings may install for this engine on this machine, or null. A
 * managed engine keeps its own verified download; anything else needs a
 * plain npm package and npm on PATH. */
export function serverInstallFor(install: EngineInstall | undefined, npmPresent: boolean = npmAvailable()): { package: string } | null {
  if (!install || install.managed) return null;
  const pkg = npmPackageOf(install);
  return pkg && npmPresent ? { package: pkg } : null;
}

interface InstallOptions {
  baseDir?: string;
  /** The executable the package must provide; checked after installing. */
  cli?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** PATH for finding npm; the engines' augmented PATH by default. */
  path?: string;
  /** Which version of the package npm is asked for: an exact version, a range
   * (`>=2.1.325`) or a tag. By default the version this release of the app
   * was tested with (`engines.lock.json`, #5699), the version that ran
   * before it when that tested version did not take on this machine
   * (`versionBackHere`), and npm's `latest` for a package the lock does not
   * name. */
  version?: string;
}

/** What npm is asked for: `pkg@<version>`, the tested version by default. */
export function npmInstallSpec(pkg: string, version?: string): string {
  return `${pkg}@${version ?? testedVersionOfPackage(pkg) ?? "latest"}`;
}

/** The version a person's own Update asks npm for: the newest release
 * (npm's `latest`), never one below the copy installed now. npm resolves the
 * range to `latest` whenever `latest` is in it, and otherwise to the newest
 * release at or above what is installed (#5699 review). */
export function personalUpdateVersion(installed: string | null | undefined): string {
  const version = installed ? versionFromLine(installed) : null;
  return version ? `>=${version}` : "latest";
}

const running = new Map<string, { spec: string; run: Promise<void> }>();

/** Install or update one npm engine. Concurrent clicks for the same version
 * share one npm run; an install of another version of the same package waits
 * for the one running, then runs its own, so a rollback never merges into the
 * install it undoes. */
export function installNpmEngine(pkg: string, options: InstallOptions = {}): Promise<void> {
  const key = `${options.baseDir ?? DATA_DIR} ${pkg}`;
  // Settings' Install names no version: the tested one, unless it did not
  // take on this machine, then the version that ran before it (#5699 review
  // 2, point 9: "Install it again here" must not ask for what just failed).
  const spec = npmInstallSpec(pkg, options.version ?? versionBackHere(pkg, options.baseDir));
  const existing = running.get(key);
  if (existing?.spec === spec) return existing.run;
  const before = existing ? existing.run.catch(() => undefined) : Promise.resolve();
  const run: Promise<void> = before.then(() => installOnce(pkg, spec, options)).finally(() => {
    if (running.get(key)?.run === run) running.delete(key);
  });
  running.set(key, { spec, run });
  return run;
}

/** A person's own Update of an npm engine the app installed (Settings'
 * Update, the chat's "Claude Code is too old"): npm's newest release, never a
 * version below the one installed, whatever the tested version is. The
 * automatic pass is what follows the tested version. */
export function updateNpmEngine(pkg: string, options: Omit<InstallOptions, "version"> = {}): Promise<void> {
  return installNpmEngine(pkg, { ...options, version: personalUpdateVersion(installedNpmVersion(pkg, options.baseDir)) });
}

/** Where npm keeps a package installed into the app's prefix. */
export function npmPackageDir(pkg: string, baseDir = DATA_DIR, platform: NodeJS.Platform = process.platform): string {
  const prefix = enginesPrefix(baseDir);
  return join(...(platform === "win32" ? [prefix, "node_modules"] : [prefix, "lib", "node_modules"]), ...pkg.split("/"));
}

function packageJsonOf(packageDir: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** The version of `pkg` in the app's prefix, from its package.json; null when
 * it is not installed there or cannot be read. */
export function installedNpmVersion(pkg: string, baseDir = DATA_DIR, platform: NodeJS.Platform = process.platform): string | null {
  const version = packageJsonOf(npmPackageDir(pkg, baseDir, platform))?.version;
  return typeof version === "string" ? versionFromLine(version) : null;
}

/** The commands a package puts in the prefix's executables folder, as npm
 * names them: its `bin` map, or the package's own name for a single bin. */
function binNamesOf(pkg: string, packageJson: Record<string, unknown> | null): string[] {
  const bin = packageJson?.bin;
  if (typeof bin === "string") return [pkg.split("/").pop()!];
  if (bin && typeof bin === "object") return Object.keys(bin).filter((name) => /^[\w.-]+$/.test(name));
  return [];
}

/** The files npm writes for one command: a link on POSIX, the shims on Windows. */
function binFilesOf(names: readonly string[], binDir: string, platform: NodeJS.Platform): string[] {
  return names.flatMap((name) => (platform === "win32" ? [name, `${name}.cmd`, `${name}.ps1`] : [name]).map((file) => join(binDir, file)));
}

function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** The copy that ran before an update, kept on disk until the new one is
 * proved (D-20261115-054: back to the old copy, not a second download). */
export interface PreviousCopy {
  /** The version that copy's package.json names. */
  version: string | null;
  /** Put the kept copy back in place of whatever the update left. */
  restore(): void;
  /** The update is proved: let the kept copy go. */
  discard(): void;
}

interface PrefixOptions {
  baseDir?: string;
  platform?: NodeJS.Platform;
}

/** Where an update keeps the copy it moved aside: inside the prefix, one
 * folder per package (`package/` and the commands, under `bin/`). */
function keptFolderOf(pkg: string, baseDir: string): string {
  return join(enginesPrefix(baseDir), ".previous", pkg.replace(/[^\w.-]/g, "_"));
}

/** Moves the installed copy of `pkg` (its package folder and the commands
 * npm wrote for it) aside, inside the prefix, so the next install starts
 * clean and the copy can be put back as it was. Null when there is no copy to
 * keep, or it cannot be moved (Windows holds a running program's files): the
 * update then runs over it, and a way back is a reinstall of its version. */
export function setAsideNpmEngine(pkg: string, options: PrefixOptions = {}): PreviousCopy | null {
  const baseDir = options.baseDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
  const packageDir = npmPackageDir(pkg, baseDir, platform);
  const packageJson = packageJsonOf(packageDir);
  if (!packageJson) return null;
  const binDir = enginesBinDir(baseDir, platform);
  const kept = keptFolderOf(pkg, baseDir);
  const keptPackage = join(kept, "package");
  const keptBin = join(kept, "bin");
  const moved: Array<[from: string, to: string]> = [];
  try {
    // A copy kept by an update that never finished: the package is in place
    // now, so that copy is stale.
    rmSync(kept, { recursive: true, force: true });
    mkdirSync(keptBin, { recursive: true });
    renameSync(packageDir, keptPackage);
    moved.push([packageDir, keptPackage]);
    for (const file of binFilesOf(binNamesOf(pkg, packageJson), binDir, platform)) {
      if (!present(file)) continue;
      const to = join(keptBin, basename(file));
      renameSync(file, to);
      moved.push([file, to]);
    }
  } catch {
    for (const [from, to] of moved.reverse()) {
      try { renameSync(to, from); } catch { /* left where it is: a reinstall puts it back */ }
    }
    rmSync(kept, { recursive: true, force: true });
    resetPathCache();
    return null;
  }
  resetPathCache();
  return keptNpmEngine(pkg, { baseDir, platform });
}

/** The copy an update of `pkg` kept aside and has not settled: the one
 * `setAsideNpmEngine` just moved, or one left on disk by an update the app was
 * stopped in the middle of (#5699 review 2, point 1). Null when there is none.
 * Everything it needs is read back from the disk, so the way back is the same
 * whether the process that kept it is still running or not. */
export function keptNpmEngine(pkg: string, options: PrefixOptions = {}): PreviousCopy | null {
  const baseDir = options.baseDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
  const kept = keptFolderOf(pkg, baseDir);
  const keptPackage = join(kept, "package");
  const keptBin = join(kept, "bin");
  const keptJson = packageJsonOf(keptPackage);
  if (!keptJson) {
    // Nothing that can be put back: an empty or damaged leftover.
    if (present(kept)) rmSync(kept, { recursive: true, force: true });
    return null;
  }
  const packageDir = npmPackageDir(pkg, baseDir, platform);
  const binDir = enginesBinDir(baseDir, platform);
  const version = typeof keptJson.version === "string" ? versionFromLine(keptJson.version) : null;
  return {
    version,
    restore: () => {
      let files: string[] = [];
      try {
        files = readdirSync(keptBin);
      } catch {
        files = [];
      }
      // What the update left: its package, the commands it wrote under new
      // names, and, under the old names, what the kept commands replace. A
      // command the move never reached (the app stopped halfway through it)
      // is still the old copy's own, and stays.
      const keptNames = new Set(binNamesOf(pkg, keptJson));
      const added = binNamesOf(pkg, packageJsonOf(packageDir)).filter((name) => !keptNames.has(name));
      rmSync(packageDir, { recursive: true, force: true });
      for (const file of binFilesOf(added, binDir, platform)) rmSync(file, { force: true });
      mkdirSync(dirname(packageDir), { recursive: true });
      renameSync(keptPackage, packageDir);
      if (files.length) mkdirSync(binDir, { recursive: true });
      for (const file of files) {
        rmSync(join(binDir, file), { force: true });
        renameSync(join(keptBin, file), join(binDir, file));
      }
      rmSync(kept, { recursive: true, force: true });
      resetPathCache();
    },
    discard: () => {
      rmSync(kept, { recursive: true, force: true });
    },
  };
}

/** The command `bin` of `pkg` in the app's own prefix, when the package is in
 * place there; null when the copy in place is missing (an update stopped
 * before npm wrote it back). */
export function npmEngineCommand(pkg: string, bin: string, options: PrefixOptions = {}): string | null {
  const baseDir = options.baseDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
  if (!packageJsonOf(npmPackageDir(pkg, baseDir, platform))) return null;
  const binDir = enginesBinDir(baseDir, platform);
  const file = platform === "win32" ? join(binDir, `${bin}.cmd`) : join(binDir, bin);
  return present(file) ? file : null;
}

/** What the tested-version pass last tried for one npm engine on this
 * machine (#5699 review 2, point 6): kept in the data folder, so a tested
 * version that did not take here is not downloaded, installed and taken back
 * at every start, and Settings' Install knows not to ask npm for it again. */
export interface TestedUpdateAttempt {
  /** The tested version the pass installed. */
  version: string;
  /** The version that ran before it. */
  from: string;
  /** How it ended: updated, install-failed, restored or restore-failed. */
  status: string;
  at: number;
}

/** The file those attempts live in, beside the app's npm prefix. */
export function testedUpdateAttemptsFile(baseDir = DATA_DIR): string {
  return join(baseDir, "tools", "engine-updates.json");
}

function readAttempts(baseDir: string): Record<string, TestedUpdateAttempt> {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(testedUpdateAttemptsFile(baseDir), "utf8"));
  } catch {
    return {};
  }
  const packages = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { packages?: unknown }).packages : null;
  if (!packages || typeof packages !== "object" || Array.isArray(packages)) return {};
  const out: Record<string, TestedUpdateAttempt> = {};
  for (const [pkg, value] of Object.entries(packages as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const entry = value as Record<string, unknown>;
    const version = typeof entry.version === "string" ? versionFromLine(entry.version) : null;
    const from = typeof entry.from === "string" ? versionFromLine(entry.from) : null;
    // only what a version line can say ever reaches npm from here
    if (!version || version !== entry.version || !from || from !== entry.from || typeof entry.status !== "string") continue;
    out[pkg] = { version, from, status: entry.status, at: typeof entry.at === "number" ? entry.at : 0 };
  }
  return out;
}

/** The pass's last attempt for `pkg` on this machine, null when none. */
export function testedUpdateAttempt(pkg: string, baseDir = DATA_DIR): TestedUpdateAttempt | null {
  return readAttempts(baseDir)[pkg] ?? null;
}

/** Remember the pass's attempt for `pkg`; it replaces the one before. */
export function recordTestedUpdateAttempt(pkg: string, attempt: TestedUpdateAttempt, baseDir = DATA_DIR): void {
  const packages = { ...readAttempts(baseDir), [pkg]: attempt };
  mkdirSync(dirname(testedUpdateAttemptsFile(baseDir)), { recursive: true });
  writeFileAtomic(testedUpdateAttemptsFile(baseDir), `${JSON.stringify({ packages }, null, 2)}\n`);
}

/** The tested version did not take on this machine: the version that ran
 * before it, which is what Settings' Install asks npm for until the lock
 * moves (#5699 review 2, point 9). Undefined otherwise. */
export function versionBackHere(pkg: string, baseDir = DATA_DIR): string | undefined {
  const tested = testedVersionOfPackage(pkg);
  const attempt = tested ? testedUpdateAttempt(pkg, baseDir) : null;
  return attempt && attempt.version === tested && attempt.status !== "updated" ? attempt.from : undefined;
}

async function installOnce(pkg: string, wanted: string, options: InstallOptions): Promise<void> {
  const prefix = enginesPrefix(options.baseDir);
  mkdirSync(prefix, { recursive: true });
  const env: NodeJS.ProcessEnv = {
    ...(options.env ?? process.env),
    PATH: options.path ?? augmentedPath(),
    NO_COLOR: "1",
    npm_config_update_notifier: "false",
    npm_config_fund: "false",
    npm_config_audit: "false",
  };
  // Workspace credentials (xai/box/voice keys) are not npm's to see.
  stripWorkspaceCredentialEnv(env as Record<string, string | undefined>);
  // The flags themselves live in npmInstallArgs, shared with the line an
  // engine card offers.
  // `wanted` is npmInstallSpec: the version this release was tested with by
  // default, so an engine the app installs runs what this build of the app
  // was tested against (#5699, D-20261115-054); a package the lock does not
  // name follows its source, as before.
  const args = npmInstallArgs(prefix, pkg, wanted);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  await runInstall(pkg, args, env, prefix, timeoutMs);
  // Whatever the boot registration did, the directory we just filled must
  // be on the engines' PATH from here on.
  const binDir = enginesBinDir(options.baseDir);
  registerPathDir(binDir);
  resetPathCache();
  if (!options.cli) return;
  const installed = findCliCandidates(options.cli).find((path) => path.startsWith(binDir));
  if (!installed) {
    throw new Error(`${pkg} installed, but it did not provide a \`${options.cli}\` command. Check the package name in this engine's install descriptor.`);
  }
  // npm exits 0 even when it drops an optional dependency it failed to
  // download, which leaves a launcher without its platform binary (#2064).
  // A copy here shadows every other one on PATH, so prove it starts; a
  // second run fetches what the first one dropped.
  let failure = await probeCli(installed, env);
  if (failure === null) return;
  await runInstall(pkg, args, env, prefix, timeoutMs);
  failure = await probeCli(installed, env);
  if (failure === null) return;
  throw new Error(`npm installed ${pkg}, but \`${options.cli}\` does not start: ${failure}\nnpm can leave out a platform package when its download fails, even after a retry. Check this server's network connection, then install again from Settings.`);
}

/** npm ran and did not finish: its own failure (its last lines are in the
 * message) or the time cap. Never a copy that installed and does not start,
 * nor npm missing (#5699 review 3, point 2: only this one can be the
 * network's or the registry's, networkOrRegistryFailure in
 * server/engines/engine-tested-update-host.ts). */
export class NpmRunError extends Error {}

async function runInstall(pkg: string, args: string[], env: NodeJS.ProcessEnv, prefix: string, timeoutMs: number): Promise<void> {
  const result = await runNpm(args, env, prefix, timeoutMs);
  if (result.code !== 0) {
    throw new NpmRunError(`npm could not install ${pkg} on this server.${tail(result.output)}`);
  }
}

/** Null when `<cli> --version` succeeds, else why it did not. A Node
 * launcher that throws prints its source line first, so its `Error:` line
 * is the one worth showing. */
function probeCli(cli: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolveProbe) => {
    execCli(cli, ["--version"], { env: { ...env, PATH: augmentedPath() }, timeout: PROBE_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: MAX_OUTPUT }, (error, stdout, stderr) => {
      if (!error) return resolveProbe(null);
      const lines = stripVTControlCharacters(`${stderr ?? ""}\n${stdout}`).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const said = lines.find((line) => /^\w*Error: /.test(line)) ?? lines[0] ?? error.message;
      resolveProbe(said.slice(0, 400));
    });
  });
}

function tail(output: string): string {
  const clean = stripVTControlCharacters(output).trim();
  if (!clean) return "";
  const lines = clean.split(/\r?\n/).filter((line) => line.trim()).slice(-6);
  return `\n${lines.join("\n").slice(-600)}`;
}

function runNpm(args: string[], env: NodeJS.ProcessEnv, cwd: string, timeoutMs: number): Promise<{ code: number | null; output: string }> {
  return new Promise((resolveRun, rejectRun) => {
    let child: ReturnType<typeof spawnCli>;
    try {
      child = spawnCli("npm", args, { env, cwd, stdio: ["pipe", "pipe", "pipe"] });
    } catch {
      rejectRun(new Error("npm could not start on this server. Install Node.js with npm for the user running Sagax, then try again."));
      return;
    }
    child.stdin.end();
    let output = "";
    const receive = (chunk: Buffer) => {
      if (output.length < MAX_OUTPUT) output += chunk.toString("utf8").slice(0, MAX_OUTPUT - output.length);
    };
    child.stdout.on("data", receive);
    child.stderr.on("data", receive);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void killCliTree(child).then((stopped) => {
        rejectRun(new NpmRunError(stopped
          ? "The install took too long and was stopped. Check the server's network connection and try again."
          : "The install took too long, but npm could not be confirmed stopped. Ask the server administrator to stop the install process before trying again."));
      }).catch(reportBackgroundError);
    }, timeoutMs);
    timer.unref();
    child.once("error", (error: NodeJS.ErrnoException) => {
      if (timedOut) return; // A failed kill is not a failed npm launch.
      clearTimeout(timer);
      rejectRun(new Error(error.code === "ENOENT"
        ? "npm is not installed on this server. Install Node.js with npm for the user running Sagax, then try again."
        : "npm could not start on this server. Check that Node.js is installed for the user running Sagax."));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return; // The whole group must stop, not just npm's root.
      resolveRun({ code, output });
    });
  });
}
