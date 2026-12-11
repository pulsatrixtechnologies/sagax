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
import { existsSync, readFileSync } from "node:fs";
import { win32 } from "node:path";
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

// On Windows, pnpm is a .cmd shim. Spawn without a shell cannot run it
// (#7227), and handing that shim to cmd.exe parses `%*` a second time, which
// drops a caret escaped for only the outer parse. Node runs the shim's
// JavaScript entry instead, with the argv madge must see. The child still
// keeps the plumbing a Windows process needs (SystemRoot, COMSPEC, PATHEXT,
// WINDIR, plus the temp and profile keys) and still drops node and pnpm
// settings, which change what the madge CLI prints.
const PLATFORM_KEYS = new Set(["SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "USERPROFILE"]);

/** Exclude regex madge must see. One leading caret, on every platform. */
const EXCLUDE_PATTERN = "^\\.\\./";

/** The script path inside a pnpm.cmd. `%~dp0` is the shim's own directory. */
export function pnpmJsFromShim(shimText: string, shimDir: string): string | null {
  const match = shimText.match(/%~dp0[^"'\r\n]*\.(?:cjs|mjs|js)/i);
  if (!match) return null;
  const relative = match[0].replace(/^%~dp0\\?/i, "");
  return win32.normalize(win32.join(shimDir, relative));
}

function readWindowsPnpmShim(): { shimText: string; shimDir: string } {
  for (const dir of (process.env.PATH ?? "").split(";")) {
    if (!dir) continue;
    const file = win32.join(dir, "pnpm.cmd");
    if (!existsSync(file)) continue;
    return { shimText: readFileSync(file, "utf8"), shimDir: dir };
  }
  throw new Error("pnpm.cmd is not on PATH, so the cycle guard cannot launch its JavaScript entry");
}

/** Spawn plan for one root. Windows takes a shim fixture so the received argv is asserted without a Windows runner. */
export function madgeLaunch(
  root: string,
  platform: NodeJS.Platform = process.platform,
  windows?: { shimText: string; shimDir: string; nodePath?: string },
): { command: string; args: string[]; shell: false } {
  const args = ["dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", EXCLUDE_PATTERN, root];
  if (platform !== "win32") return { command: "pnpm", args, shell: false };
  const shim = windows ?? readWindowsPnpmShim();
  const js = pnpmJsFromShim(shim.shimText, shim.shimDir);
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

function circularCount(root: keyof typeof MAX): number {
  const launch = madgeLaunch(root);
  const result = spawnSync(launch.command, launch.args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    env: madgeProcessEnv(),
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
