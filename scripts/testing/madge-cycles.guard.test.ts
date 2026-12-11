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

// Same process plumbing the other spawned children keep (SystemRoot, PATHEXT,
// COMSPEC, WINDIR). PATH alone does not start a process on Windows: without
// SystemRoot winsock never comes up, and without PATHEXT libuv does not find
// pnpm.cmd. Node and pnpm settings stay out; they break the madge CLI.
const PLATFORM_KEYS = new Set(["SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "USERPROFILE"]);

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
  const result = spawnSync(
    "pnpm",
    ["dlx", "madge", "--circular", "--extensions", "ts,tsx", "--exclude", "^\\.\\./", root],
    // A minimal environment: the runner's pnpm/node settings break the madge CLI.
    { cwd: ROOT, encoding: "utf8", maxBuffer: 8 * 1024 * 1024, env: madgeProcessEnv() },
  );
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
  // Windows CI failed this file with status null and an empty madge report
  // (#7227): the child environment had PATH, HOME and TMPDIR only. pnpm never
  // started, so the guard could not count src. Node and pnpm settings stay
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
