// Circular import ratchet (#1381).
//
// Command per root (shared, src, server):
//   pnpm dlx madge --circular --extensions ts,tsx --exclude '^\.\./' <root>
//
// `--exclude '^\.\./'` keeps each scan inside its tree: madge otherwise
// follows relative imports into sibling packages and reports their cycles
// under the wrong root (and scripts/ when scanning server).
//
// MAX is the post-fix count. A new cycle fails. When a cycle is removed,
// lower the matching number in the same PR (strict equality).
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, posix, win32, type PlatformPath } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { hostTimeout } from "../../server/testing/host-timeout.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Cycles left inside each tree after #1381. Lower when one goes away. */
const MAX = {
  shared: 0,
  src: 0,
  server: 0,
} as const;

// On Windows, spawn without a shell cannot start pnpm.cmd (#7227). An install
// that ships pnpm.exe is spawned directly: an executable does not parse the
// caret again. A .cmd is not handed to a shell. Node runs the JavaScript
// entry named in the shim, whether that target is the literal `%~dp0` or the
// `%dp0%` variable a local shim sets from `SET dp0=%~dp0`. The argv is the
// one madge must see, with one leading caret. The child still keeps the
// plumbing a Windows process needs (SystemRoot, COMSPEC, PATHEXT, WINDIR,
// plus the temp and profile keys) and still drops node and pnpm settings,
// which change what the madge CLI prints.
const PLATFORM_KEYS = new Set(["SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "USERPROFILE"]);

/** Exclude regex madge must see. One leading caret, on every platform. */
const EXCLUDE_PATTERN = "^\\.\\./";

/** JavaScript entry named by a pnpm.cmd. Literal `%~dp0` and the `%dp0%` variable both count. */
export function pnpmJsFromShim(shimText: string, shimDir: string, paths: PlatformPath = win32): string | null {
  const match = shimText.match(/%(?:~dp0|dp0%)[^"'\r\n]*\.(?:cjs|mjs|js)/i);
  if (!match) return null;
  const relative = match[0].replace(/^%(?:~dp0|dp0%)\\?/i, "");
  return paths.normalize(paths.join(shimDir, relative));
}

type WindowsPnpm = { kind: "exe"; command: string } | { kind: "shim"; shimText: string; shimDir: string };

/** pnpm.exe wins over pnpm.cmd. A cmd-only install is read so node can run its entry. */
function findWindowsPnpm(pathEnv: string, paths: PlatformPath): WindowsPnpm {
  const dirs = pathEnv.split(";");
  for (const dir of dirs) {
    if (!dir) continue;
    const exe = paths.join(dir, "pnpm.exe");
    if (existsSync(exe)) return { kind: "exe", command: exe };
  }
  for (const dir of dirs) {
    if (!dir) continue;
    const file = paths.join(dir, "pnpm.cmd");
    if (!existsSync(file)) continue;
    return { kind: "shim", shimText: readFileSync(file, "utf8"), shimDir: dir };
  }
  throw new Error("pnpm.exe and pnpm.cmd are not on PATH, so the cycle guard cannot launch");
}

type WindowsLaunch = {
  shimText?: string;
  shimDir?: string;
  nodePath?: string;
  exePath?: string;
  pathEnv?: string;
  paths?: PlatformPath;
};

/** Spawn plan for one root. shell is always false, so the exclude regex keeps one caret. */
export function madgeLaunch(
  root: string,
  platform: NodeJS.Platform = process.platform,
  windows?: WindowsLaunch,
): { command: string; args: string[]; shell: false } {
  const args = ["dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", EXCLUDE_PATTERN, root];
  if (platform !== "win32") return { command: "pnpm", args, shell: false };
  const paths = windows?.paths ?? win32;
  const found: WindowsPnpm = windows?.exePath
    ? { kind: "exe", command: windows.exePath }
    : windows?.shimText != null
      ? { kind: "shim", shimText: windows.shimText, shimDir: windows.shimDir ?? "" }
      : findWindowsPnpm(windows?.pathEnv ?? process.env.PATH ?? "", paths);
  if (found.kind === "exe") return { command: found.command, args, shell: false };
  const js = pnpmJsFromShim(found.shimText, found.shimDir, paths);
  if (!js) throw new Error("the Windows pnpm shim has no JavaScript entry; the batch shim would parse the exclude regex again");
  return { command: windows?.nodePath ?? process.execPath, args: [js, ...args], shell: false };
}

/** Environment for the madge child. `source` is injectable so the Windows
 * keys can be asserted without a Windows runner. */
export function madgeProcessEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: "",
    HOME: source.HOME || source.USERPROFILE || "",
    TMPDIR: source.TMPDIR || source.TEMP || source.TMP || "/tmp",
  };
  for (const [key, value] of Object.entries(source)) {
    if (!value) continue;
    const name = key.toUpperCase();
    if (name === "PATH") {
      // Prefer the literal PATH key when both casings are present. Node on
      // Windows keeps only the first case-insensitive match.
      if (key === "PATH" || !env.PATH) env.PATH = value;
    } else if (PLATFORM_KEYS.has(name)) env[name] = value;
  }
  return env;
}

/** Each scan takes about 30 s; a machine busy with other work can make it wait minutes, and says nothing of the code. */
const SCAN_LIMIT_MS = 600_000;

/** The environment of a scan. pnpm keeps what it downloads under the account's home, so the tool is not fetched at
 * every run. HOME stays the throwaway one: madge and pnpm would read personal settings there, and a ~/.madgerc can
 * hide a cycle. An account without a home (a container started under any user id) keeps the throwaway one for both. */
export function scanEnv(source: NodeJS.ProcessEnv = process.env, accountHome: () => string = () => userInfo().homedir): NodeJS.ProcessEnv {
  const env = madgeProcessEnv(source);
  try {
    const kept = join(accountHome(), ".cache", "sagax-import-cycle-guard");
    return { ...env, XDG_CACHE_HOME: join(kept, "cache"), XDG_DATA_HOME: join(kept, "data") };
  } catch {
    return env;
  }
}

function circularCount(root: keyof typeof MAX): number {
  const launch = madgeLaunch(root);
  const result = spawnSync(launch.command, launch.args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    env: scanEnv(),
    // Never a shell: cmd.exe and the pnpm batch shim would each parse the caret.
    shell: false,
  });
  const out = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (out.includes("No circular dependency found")) return 0;
  const match = out.match(/Found (\d+) circular dependenc/);
  if (!match) {
    const code = (result.error as NodeJS.ErrnoException | null)?.code;
    const detail = result.error ? `${result.error.name}${code ? ` ${code}` : ""}` : "no spawn error";
    throw new Error(`madge on ${root} did not report a cycle count (status ${result.status}, signal ${result.signal ?? "none"}, ${detail}):\n${out.slice(-2000)}`);
  }
  return Number(match[1]);
}

describe("madge circular dependencies", () => {
  // The launch is never a shell. The child still keeps SystemRoot, COMSPEC
  // and the temp and profile keys a Windows process needs. Node and pnpm
  // settings stay dropped because they change what the madge CLI prints.
  it("keeps only pnpm's downloads between scans, never the account's own settings", () => {
    const env = scanEnv({ PATH: "/bin", HOME: "/throwaway" }, () => "/account");
    expect(env.HOME).toBe("/throwaway");
    expect(env.XDG_CACHE_HOME).toBe(join("/account", ".cache", "sagax-import-cycle-guard", "cache"));
    expect(env.XDG_DATA_HOME).toBe(join("/account", ".cache", "sagax-import-cycle-guard", "data"));
    const without = scanEnv({ PATH: "/bin", HOME: "/throwaway" }, () => { throw new Error("no such account"); });
    expect(without).toEqual(madgeProcessEnv({ PATH: "/bin", HOME: "/throwaway" }));
  });

  it("keeps the Windows process plumbing and drops pnpm and node settings", () => {
    const env = madgeProcessEnv({
      Path: "C:\\Tools",
      PATH: "",
      SystemRoot: "C:\\Windows",
      PATHEXT: ".COM;.EXE;.BAT;.CMD",
      COMSPEC: "C:\\Windows\\System32\\cmd.exe",
      WINDIR: "C:\\Windows",
      USERPROFILE: "C:\\Users\\runner",
      TMP: "C:\\Temp",
      NODE_OPTIONS: "--require /runner/preload.js",
      npm_config_registry: "https://registry.example.invalid",
      PNPM_HOME: "C:\\pnpm",
    });
    expect(env.PATH).toBe("C:\\Tools");
    expect(env.SYSTEMROOT).toBe("C:\\Windows");
    expect(env.PATHEXT).toBe(".COM;.EXE;.BAT;.CMD");
    expect(env.COMSPEC).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(env.WINDIR).toBe("C:\\Windows");
    expect(env.USERPROFILE).toBe("C:\\Users\\runner");
    expect(env.HOME).toBe("C:\\Users\\runner");
    expect(env.TMP).toBe("C:\\Temp");
    expect(env.TMPDIR).toBe("C:\\Temp");
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect("npm_config_registry" in env).toBe(false);
    expect(env.PNPM_HOME).toBeUndefined();
  });

  // A shell-less spawn cannot run pnpm.cmd (#7227). Escaping the caret for
  // that one cmd.exe parse is not enough: the shim's `%*` line parses again
  // and Madge can start without the leading caret. Node runs the shim's
  // JavaScript entry, so the argv below is what the process receives.
  it("launches pnpm directly on macOS and Linux, and node with the received argv on Windows", () => {
    const direct = ["dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", "^\\.\\./", "src"];
    expect(madgeLaunch("src", "darwin")).toEqual({ command: "pnpm", args: direct, shell: false });
    expect(madgeLaunch("src", "linux")).toEqual({ command: "pnpm", args: direct, shell: false });
    const shim = [
      "@SETLOCAL",
      "@IF EXIST \"%~dp0\\node.exe\" (",
      "\"%~dp0\\node.exe\" \"%~dp0\\node_modules\\pnpm\\bin\\pnpm.cjs\" %*",
      ") ELSE (",
      "node \"%~dp0\\node_modules\\pnpm\\bin\\pnpm.cjs\" %*",
      ")",
    ].join("\r\n");
    const win = madgeLaunch("server", "win32", { shimText: shim, shimDir: "C:\\Tools", nodePath: "C:\\node.exe" });
    expect(win).toEqual({
      command: "C:\\node.exe",
      args: ["C:\\Tools\\node_modules\\pnpm\\bin\\pnpm.cjs", "dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", "^\\.\\./", "server"],
      shell: false,
    });
    expect(win.args.join(" ")).not.toContain("^^");
  });

  // #7227: prefer pnpm.exe even when a shim comes first on PATH. A shell
  // script named .exe fails to start on Windows, so copy node.exe there.
  // On POSIX, link Node so it can still find libraries next to the binary.
  // The first pnpm argument, dlx, is the name of the argv probe.
  it("starts a native pnpm.exe with one caret", () => {
    const dir = mkdtempSync(join(tmpdir(), "madge-exe-"));
    try {
      const cmdDir = join(dir, "cmd");
      mkdirSync(cmdDir);
      writeFileSync(join(cmdDir, "pnpm.cmd"), "@ECHO off\r\n");
      const exe = join(dir, "pnpm.exe");
      if (process.platform === "win32") copyFileSync(process.execPath, exe);
      else symlinkSync(process.execPath, exe);
      writeFileSync(join(dir, "dlx"), 'console.log(JSON.stringify(process.argv.slice(2)))\n');

      const direct = ["dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", "^\\.\\./", "src"];
      const paths = process.platform === "win32" ? win32 : posix;
      const exePlan = madgeLaunch("src", "win32", { paths, pathEnv: `${cmdDir};${dir}` });
      expect(exePlan).toEqual({ command: exe, args: direct, shell: false });
      expect(madgeLaunch("src", "win32", { paths, pathEnv: dir })).toEqual(exePlan);
      const result = spawnSync(exePlan.command, exePlan.args, {
        cwd: dir,
        encoding: "utf8",
        env: madgeProcessEnv(),
        shell: exePlan.shell,
      });
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(direct.slice(1));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // #7227: launch the JavaScript entry from each shim shape through Node so
  // the probe checks the received caret without a batch or POSIX shell.
  it.each([
    ["literal", 'node "%~dp0\\pnpm.cjs" %*\r\n'],
    ["variable", '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%" "%dp0%\\pnpm.cjs" %*\r\n'],
  ])("starts the %s pnpm.cmd entry with one caret", (_kind, shim) => {
    const dir = mkdtempSync(join(tmpdir(), "madge-shim-"));
    try {
      const entry = join(dir, "pnpm.cjs");
      writeFileSync(entry, 'console.log(JSON.stringify(process.argv.slice(2)))\n');
      writeFileSync(join(dir, "pnpm.cmd"), shim);
      const nested = 'SET dp0=%~dp0\r\n"%dp0%\\node_modules\\pnpm\\bin\\pnpm.cjs" %*\r\n';
      expect(pnpmJsFromShim(nested, "C:\\Tools")).toBe("C:\\Tools\\node_modules\\pnpm\\bin\\pnpm.cjs");

      const direct = ["dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", "^\\.\\./", "server"];
      const paths = process.platform === "win32" ? win32 : posix;
      const launch = madgeLaunch("server", "win32", { paths, pathEnv: dir });
      expect(launch).toEqual({ command: process.execPath, args: [entry, ...direct], shell: false });
      const result = spawnSync(launch.command, launch.args, {
        encoding: "utf8",
        env: madgeProcessEnv(),
        shell: launch.shell,
      });
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(direct);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("shared stays at its ceiling", { timeout: hostTimeout(SCAN_LIMIT_MS) }, () => {
    expect(circularCount("shared")).toBe(MAX.shared);
  });

  it("src stays at its ceiling", { timeout: hostTimeout(SCAN_LIMIT_MS) }, () => {
    expect(circularCount("src")).toBe(MAX.src);
  });

  it("server stays at its ceiling", { timeout: hostTimeout(SCAN_LIMIT_MS) }, () => {
    expect(circularCount("server")).toBe(MAX.server);
  });
});
