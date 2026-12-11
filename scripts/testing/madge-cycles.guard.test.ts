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

// On Windows, pnpm is a .cmd shim. Spawn without a shell cannot run it:
// libuv searches only .com and .exe and ignores PATHEXT, so the launch dies
// in milliseconds with status null and no output (#7227). Windows hands the
// same argv to the shell, which does find pnpm.cmd. cmd.exe treats ^ as an
// escape, so the exclude regex doubles that caret there and nowhere else.
// The child still keeps the plumbing cmd.exe needs (SystemRoot, COMSPEC,
// PATHEXT, WINDIR, plus the temp and profile keys) and still drops node and
// pnpm settings, which change what the madge CLI prints.
const PLATFORM_KEYS = new Set(["SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "USERPROFILE"]);

/** Exclude regex madge must see. One caret. cmd.exe consumes a caret, so the Windows shell form has two. */
const EXCLUDE_PATTERN = "^\\.\\./";

/** Spawn plan for one root. `platform` is injectable so the Windows shell form is asserted without a Windows runner. */
export function madgeLaunch(root: string, platform: NodeJS.Platform = process.platform): { command: string; args: string[]; shell: boolean } {
  const shell = platform === "win32";
  return {
    command: "pnpm",
    args: ["dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", shell ? `^${EXCLUDE_PATTERN}` : EXCLUDE_PATTERN, root],
    shell,
  };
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

function circularCount(root: keyof typeof MAX): number {
  const launch = madgeLaunch(root);
  const result = spawnSync(launch.command, launch.args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    env: madgeProcessEnv(),
    // macOS and Linux stay a direct spawn. Windows needs the shell so cmd.exe
    // can start the pnpm.cmd shim.
    ...(launch.shell ? { shell: true } : {}),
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
  // cmd.exe needs SystemRoot, COMSPEC and the temp and profile keys once the
  // Windows launch goes through the shell. Node and pnpm settings stay
  // dropped because they change what the madge CLI prints.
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

  // The Windows runner's pnpm is pnpm.CMD. A shell-less spawn cannot run a
  // .cmd, so every root failed in milliseconds with status null (#7227).
  // The shell is Windows-only. It doubles the exclude caret because cmd.exe
  // would otherwise eat it. macOS and Linux keep the direct spawn.
  it("launches pnpm directly on macOS and Linux, and through a shell on Windows", () => {
    const direct = ["dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", "^\\.\\./", "src"];
    expect(madgeLaunch("src", "darwin")).toEqual({ command: "pnpm", args: direct, shell: false });
    expect(madgeLaunch("src", "linux")).toEqual({ command: "pnpm", args: direct, shell: false });
    expect(madgeLaunch("server", "win32")).toEqual({
      command: "pnpm",
      args: ["dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", "^^\\.\\./", "server"],
      shell: true,
    });
  });

  it("shared stays at its ceiling", { timeout: hostTimeout(120_000) }, () => {
    expect(circularCount("shared")).toBe(MAX.shared);
  });

  it("src stays at its ceiling", { timeout: hostTimeout(180_000) }, () => {
    expect(circularCount("src")).toBe(MAX.src);
  });

  it("server stays at its ceiling", { timeout: hostTimeout(180_000) }, () => {
    expect(circularCount("server")).toBe(MAX.server);
  });
});
