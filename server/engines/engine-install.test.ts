import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  enginesBinDir,
  enginesPrefix,
  installedNpmVersion,
  installNpmEngine,
  isAppInstalledCli,
  npmEngineUpdateCommand,
  npmInstallArgs,
  npmPackageDir,
  npmPackageOf,
  personalUpdateVersion,
  serverInstallFor,
  setAsideNpmEngine,
  updateNpmEngine,
} from "./engine-install.ts";
import { resetTestedEngineLockCache } from "./engine-lock.ts";
import { augmentedPath, findCliCandidates, registerPathDir, resetPathCacheForTests } from "../env-path.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import * as procs from "../procs.ts";

// A stand-in npm: records its arguments, honours --prefix, and behaves per
// FAKE_NPM_MODE. Nothing reaches a registry or the network.
// CommonJS on purpose: an extensionless shebang script parses as CJS, which
// skips the ESM-detection reparse and lets the stubborn-mode trap below arm
// itself before anything slower (requires, log writes) can delay boot.
const FAKE_NPM = `#!/usr/bin/env node
if (process.env.FAKE_NPM_MODE === 'stubborn') process.on('SIGTERM', () => {});
const { appendFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
const mode = process.env.FAKE_NPM_MODE || 'ok';
appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify({ args, cwd: process.cwd(), secret: process.env.XAI_API_KEY ?? null }) + '\\n');
if (mode === 'fail') { console.error('npm ERR! code E404\\nnpm ERR! 404 Not Found - registry-token-fixture'); process.exit(1); }
if (mode === 'hang' || mode === 'stubborn') { setInterval(() => {}, 1000); }
else {
  const prefix = args[args.indexOf('--prefix') + 1];
  // Like npm in #2064: exit 0 having dropped the platform package, so the
  // launcher is there but cannot start. 'broken-once' does it on run one only.
  const runs = readFileSync(process.env.FAKE_NPM_LOG, 'utf8').trim().split('\\n').length;
  const broken = mode === 'broken' || (mode === 'broken-once' && runs === 1);
  if (mode !== 'no-bin' && process.platform === 'win32') {
    writeFileSync(join(prefix, 'fakebin.js'), broken ? "throw new Error('Missing optional dependency fake-engine-platform.');\\n" : "console.log('fixture');\\n");
    writeFileSync(join(prefix, 'fakebin.cmd'), '@echo off\\r\\nnode "%~dp0\\\\fakebin.js" %*\\r\\n');
  } else if (mode !== 'no-bin') {
    mkdirSync(join(prefix, 'bin'), { recursive: true });
    writeFileSync(join(prefix, 'bin', 'fakebin'), broken
      ? '#!/bin/sh\\necho "fakebin.js:1" >&2\\necho "Error: Missing optional dependency fake-engine-platform." >&2\\nexit 1\\n'
      : '#!/bin/sh\\necho fixture\\n', { mode: 0o755 });
  }
  if (mode === 'slow') setTimeout(() => process.exit(0), 300); else process.exit(0);
}
`;

/** Put the stand-in npm in `dir`: a shebang script, or on Windows the
 * `.cmd` shim npm itself would write, which spawnCli resolves to Node. */
function writeFakeNpm(dir: string): void {
  if (process.platform === "win32") {
    writeFileSync(join(dir, "npm.js"), FAKE_NPM);
    writeFileSync(join(dir, "npm.cmd"), '@echo off\r\nnode "%~dp0\\npm.js" %*\r\n');
    return;
  }
  writeFileSync(join(dir, "npm"), FAKE_NPM, { mode: 0o755 });
  chmodSync(join(dir, "npm"), 0o755);
}

/** A scratch data dir and a PATH whose first entry is the stand-in npm.
 * Node stays on PATH: the stand-in is `#!/usr/bin/env node`, and a Windows
 * `.cmd` shim starts the same way. */
function useFakeNpm() {
  const ctx = { scratch: "", binDir: "", base: "" };
  let originalPath: string | undefined;
  beforeEach(() => {
    ctx.scratch = mkdtempSync(join(tmpdir(), "omb-engine-install-"));
    ctx.binDir = join(ctx.scratch, "fake-path");
    ctx.base = join(ctx.scratch, "data");
    mkdirSync(ctx.binDir);
    writeFakeNpm(ctx.binDir);
    originalPath = process.env.PATH;
    process.env.PATH = `${ctx.binDir}${delimiter}${dirname(process.execPath)}`;
    process.env.FAKE_NPM_LOG = join(ctx.scratch, "calls.jsonl");
    delete process.env.FAKE_NPM_MODE;
    resetPathCacheForTests();
  });
  afterEach(async () => {
    process.env.PATH = originalPath;
    delete process.env.FAKE_NPM_LOG;
    delete process.env.FAKE_NPM_MODE;
    resetPathCacheForTests();
    await removeTempDir(ctx.scratch);
  });
  const calls = () => readFileSync(join(ctx.scratch, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; cwd: string; secret: string | null });
  return { ctx, calls };
}

describe("npm package detection", () => {
  it("reads only a plain npm one-liner", () => {
    expect(npmPackageOf({ command: { linux: "npm install -g @anthropic-ai/claude-code" } })).toBe("@anthropic-ai/claude-code");
    expect(npmPackageOf({ command: { darwin: "npm install -g mmx-cli" } })).toBe("mmx-cli");
    expect(npmPackageOf({ command: { linux: "curl -fsSL https://x.ai/cli/install.sh | bash" } })).toBeNull();
    expect(npmPackageOf({ command: { linux: "npm install -g codex; rm -rf /" } })).toBeNull();
    expect(npmPackageOf({ command: { linux: "npm install -g ../evil" } })).toBeNull();
    expect(npmPackageOf(undefined)).toBeNull();
  });

  it("lays the prefix out per platform", () => {
    expect(enginesBinDir("/data", "linux")).toBe(join("/data", "tools", "npm", "bin"));
    expect(enginesBinDir("/data", "win32")).toBe(enginesPrefix("/data"));
  });
});

// An engine's own updater (`codex update`) moves npm's global copy, not the
// one this app installed and finds first on PATH, so the line the engine card
// offers is an install into the app's own prefix.
describe("the update line for a copy the app installed", () => {
  it("offers the same fixed npm list the in-app install runs", () => {
    expect(npmInstallArgs("/opt/sagax/tools/npm", "@openai/codex", "@openai/codex@0.161.0")).toEqual([
      "install", "-g", "--prefix", "/opt/sagax/tools/npm", "--loglevel=error", "--include=optional",
      "--allow-scripts=@openai/codex", "@openai/codex@0.161.0",
    ]);
    expect(npmEngineUpdateCommand("@openai/codex", "0.161.0", "/opt/sagax/tools/npm", "linux"))
      .toBe("npm install -g --prefix /opt/sagax/tools/npm --loglevel=error --include=optional --allow-scripts=@openai/codex @openai/codex@0.161.0");
  });

  it("quotes a prefix with a space, on either side of the Atlantic", () => {
    expect(npmEngineUpdateCommand("codex", "1.0.0", "/opt/sagax tools/npm", "darwin"))
      .toBe("npm install -g --prefix '/opt/sagax tools/npm' --loglevel=error --include=optional --allow-scripts=codex codex@1.0.0");
    expect(npmEngineUpdateCommand("codex", "1.0.0", "C:\\Program Files\\npm", "win32"))
      .toContain("--prefix 'C:\\Program Files\\npm' ");
  });
});

describe("checking the installed command starts", () => {
  const { ctx, calls } = useFakeNpm();

  it("installs again when npm left a command that does not start", async () => {
    process.env.FAKE_NPM_MODE = "broken-once";
    await installNpmEngine("fake-engine", { baseDir: ctx.base, cli: "fakebin" });
    expect(calls()).toHaveLength(2);
    for (const call of calls()) expect(call.args).toContain("--include=optional");
  });

  it("reports a command that still does not start, in its own words", async () => {
    process.env.FAKE_NPM_MODE = "broken";
    const failure = await installNpmEngine("fake-engine", { baseDir: ctx.base, cli: "fakebin" }).catch((error: Error) => error.message);
    expect(failure).toContain("`fakebin` does not start: Error: Missing optional dependency fake-engine-platform.");
    expect(failure).toContain("install again from Settings");
    expect(calls()).toHaveLength(2);
  });
});

describe.skipIf(process.platform === "win32")("installing with npm", () => {
  const { ctx, calls } = useFakeNpm();

  it("installs into the app's prefix with a fixed argument list and no workspace credentials", async () => {
    expect(serverInstallFor({ command: { linux: "npm install -g fake-engine" } })).toEqual({ package: "fake-engine" });
    registerPathDir(enginesBinDir(ctx.base));
    await installNpmEngine("fake-engine", { baseDir: ctx.base, cli: "fakebin", env: { ...process.env, XAI_API_KEY: "workspace-secret" } });
    expect(calls()).toHaveLength(1);
    expect(calls()[0]!.args).toEqual(["install", "-g", "--prefix", enginesPrefix(ctx.base), "--loglevel=error", "--include=optional", "--allow-scripts=fake-engine", "fake-engine@latest"]);
    // The child reports its cwd resolved; macOS puts the temp dir under /private.
    expect(realpathSync(calls()[0]!.cwd)).toBe(realpathSync(enginesPrefix(ctx.base)));
    expect(calls()[0]!.secret).toBeNull();
    // The freshly installed binary is what a bare name now resolves to.
    expect(realpathSync(findCliCandidates("fakebin")[0]!)).toBe(realpathSync(join(enginesBinDir(ctx.base), "fakebin")));
    expect(augmentedPath().split(delimiter)[0]).toBe(enginesBinDir(ctx.base));
  });

  it("coalesces concurrent clicks into one npm run", async () => {
    process.env.FAKE_NPM_MODE = "slow";
    await Promise.all([installNpmEngine("fake-engine", { baseDir: ctx.base }), installNpmEngine("fake-engine", { baseDir: ctx.base })]);
    expect(calls()).toHaveLength(1);
  });

  it("reports a failed install with npm's last lines, and a package that provides no command", async () => {
    process.env.FAKE_NPM_MODE = "fail";
    const failure = await installNpmEngine("fake-engine", { baseDir: ctx.base }).catch((error: Error) => error.message);
    expect(failure).toContain("could not install fake-engine");
    expect(failure).toContain("404 Not Found");
    process.env.FAKE_NPM_MODE = "no-bin";
    await expect(installNpmEngine("fake-engine", { baseDir: ctx.base, cli: "fakebin" })).rejects.toThrow("did not provide a `fakebin` command");
  });

  it("stops an install that hangs", async () => {
    process.env.FAKE_NPM_MODE = "hang";
    await expect(installNpmEngine("fake-engine", { baseDir: ctx.base, timeoutMs: 300 })).rejects.toThrow("took too long");
  });

  it("force-stops an install that ignores TERM", async () => {
    process.env.FAKE_NPM_MODE = "stubborn";
    const stopped = vi.spyOn(procs, "killCliTree");
    try {
      // Enough headroom for the fixture's Node boot under load, so TERM
      // arrives after the trap above is armed and only KILL can finish it.
      await expect(installNpmEngine("fake-engine", { baseDir: ctx.base, timeoutMs: 5000 })).rejects.toThrow("took too long and was stopped");
      expect(stopped.mock.calls[0]![0].signalCode).toBe("SIGKILL");
    } finally {
      stopped.mockRestore();
    }
  }, 20_000);

  it("reports an uncertain stop without waiting forever for npm close", async () => {
    process.env.FAKE_NPM_MODE = "hang";
    const kill = procs.killCliTree;
    const stopped = vi.spyOn(procs, "killCliTree").mockResolvedValue(false);
    try {
      await expect(installNpmEngine("fake-engine", { baseDir: ctx.base, timeoutMs: 300 })).rejects.toThrow("could not be confirmed stopped");
      expect(stopped.mock.calls[0]![0].exitCode).toBeNull();
      expect(stopped.mock.calls[0]![0].signalCode).toBeNull();
    } finally {
      const children = stopped.mock.calls.map(([child]) => child);
      stopped.mockRestore();
      await Promise.all(children.map((child) => kill(child, 0)));
    }
  });

  it("says plainly when npm is missing", async () => {
    // The PATH scan also looks in standard install locations, which a test
    // cannot empty, so absence is injected at both call sites.
    expect(serverInstallFor({ command: { linux: "npm install -g fake-engine" } }, false)).toBeNull();
    mkdirSync(join(ctx.scratch, "empty"));
    await expect(installNpmEngine("fake-engine", { baseDir: ctx.base, path: join(ctx.scratch, "empty") })).rejects.toThrow("npm is not installed");
  });
});

describe("which version of the package npm is asked for", () => {
  const { ctx, calls } = useFakeNpm();

  /** A lock of our own, so the version under test is not the one this release
   * happens to carry. */
  function testedAt(version: string | null): void {
    const path = join(ctx.scratch, "engines.lock.json");
    if (version === null) {
      delete process.env.SAGAX_ENGINES_LOCK;
    } else {
      writeFileSync(path, JSON.stringify({
        lockVersion: 1,
        engines: [{ id: "fake", name: "Fake", drivers: ["fakeAgent"], kind: "npm", package: "fake-engine", version, bin: "fakebin", redistributable: true }],
      }));
      process.env.SAGAX_ENGINES_LOCK = path;
    }
    resetTestedEngineLockCache();
  }

  afterEach(() => {
    delete process.env.SAGAX_ENGINES_LOCK;
    resetTestedEngineLockCache();
  });

  it("installs the version this release was tested with (#5699)", async () => {
    testedAt("9.9.9");
    await installNpmEngine("fake-engine", { baseDir: ctx.base, cli: "fakebin" });
    expect(calls()[0]!.args.at(-1)).toBe("fake-engine@9.9.9");
  });

  it("takes the version the update pass asked for over the lock", async () => {
    // the pass installs the tested version, then the version that worked back
    testedAt("9.9.9");
    await installNpmEngine("fake-engine", { baseDir: ctx.base, version: "9.9.8" });
    expect(calls()[0]!.args.at(-1)).toBe("fake-engine@9.9.8");
  });

  it("follows the source for a package the lock does not name", async () => {
    testedAt("9.9.9");
    await installNpmEngine("other-engine", { baseDir: ctx.base });
    expect(calls()[0]!.args.at(-1)).toBe("other-engine@latest");
  });

  /** The copy of fake-engine in the app's prefix says it is at `version`. */
  function installedAt(version: string): void {
    const dir = npmPackageDir("fake-engine", ctx.base);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fake-engine", version, bin: { fakebin: "cli.js" } }));
  }

  it("gives a person's own Update the newest release, never one below the copy installed (#5699 review)", async () => {
    // tested with 9.9.9, the person already on 9.9.12: Update never takes her down
    testedAt("9.9.9");
    installedAt("9.9.12");
    expect(installedNpmVersion("fake-engine", ctx.base)).toBe("9.9.12");
    await updateNpmEngine("fake-engine", { baseDir: ctx.base, cli: "fakebin" });
    expect(calls()[0]!.args.at(-1)).toBe("fake-engine@>=9.9.12");
  });

  it("gives a person's own Update npm's latest when nothing readable is installed", async () => {
    // the chat's "Claude Code is too old" on a copy the app cannot read: the
    // newest release, not the tested one, so the turn can run again
    testedAt("9.9.9");
    await updateNpmEngine("fake-engine", { baseDir: ctx.base });
    expect(calls()[0]!.args.at(-1)).toBe("fake-engine@latest");
    expect(personalUpdateVersion("2.1.325 (Claude Code)")).toBe(">=2.1.325");
    expect(personalUpdateVersion("nightly")).toBe("latest");
    expect(personalUpdateVersion(null)).toBe("latest");
  });

  it("runs an install of another version after the one running, never merged into it", async () => {
    // a rollback asked while the update runs gets its own npm run, after it
    process.env.FAKE_NPM_MODE = "slow";
    testedAt("9.9.9");
    await Promise.all([
      installNpmEngine("fake-engine", { baseDir: ctx.base }),
      installNpmEngine("fake-engine", { baseDir: ctx.base, version: "9.9.8" }),
      installNpmEngine("fake-engine", { baseDir: ctx.base, version: "9.9.8" }),
    ]);
    expect(calls().map((call) => call.args.at(-1))).toEqual(["fake-engine@9.9.9", "fake-engine@9.9.8"]);
  });
});

describe.skipIf(process.platform === "win32")("the copy kept while an engine updates", () => {
  let base = "";
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "omb-engine-keep-"));
  });
  afterEach(async () => {
    await removeTempDir(base);
  });

  /** fake-engine at `version` in the prefix, its command linked as npm links it. */
  function install(version: string): void {
    const dir = npmPackageDir("fake-engine", base);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fake-engine", version, bin: { fakebin: "cli.js" } }));
    writeFileSync(join(dir, "cli.js"), `console.log("${version}")\n`);
    mkdirSync(enginesBinDir(base), { recursive: true });
    symlinkSync(join("..", "lib", "node_modules", "fake-engine", "cli.js"), join(enginesBinDir(base), "fakebin"));
  }

  it("moves the package and its command aside, and puts them back over what the update left", () => {
    install("9.9.8");
    const kept = setAsideNpmEngine("fake-engine", { baseDir: base });
    expect(kept?.version).toBe("9.9.8");
    // out of the install's way: npm starts clean
    expect(existsSync(npmPackageDir("fake-engine", base))).toBe(false);
    expect(() => lstatSync(join(enginesBinDir(base), "fakebin"))).toThrow();
    install("9.9.9");
    kept!.restore();
    expect(installedNpmVersion("fake-engine", base)).toBe("9.9.8");
    expect(readFileSync(join(npmPackageDir("fake-engine", base), "cli.js"), "utf8")).toContain("9.9.8");
    expect(readlinkSync(join(enginesBinDir(base), "fakebin"))).toBe(join("..", "lib", "node_modules", "fake-engine", "cli.js"));
    expect(existsSync(join(enginesPrefix(base), ".previous", "fake-engine"))).toBe(false);
  });

  it("puts the copy back when the install left nothing at all", () => {
    install("9.9.8");
    const kept = setAsideNpmEngine("fake-engine", { baseDir: base });
    kept!.restore();
    expect(installedNpmVersion("fake-engine", base)).toBe("9.9.8");
    expect(readFileSync(join(enginesBinDir(base), "fakebin"), "utf8")).toContain("9.9.8");
  });

  it("lets the kept copy go once the new one is proved, and keeps nothing when nothing is installed", () => {
    install("9.9.8");
    const kept = setAsideNpmEngine("fake-engine", { baseDir: base });
    install("9.9.9");
    kept!.discard();
    expect(installedNpmVersion("fake-engine", base)).toBe("9.9.9");
    expect(existsSync(join(enginesPrefix(base), ".previous", "fake-engine"))).toBe(false);
    expect(setAsideNpmEngine("other-engine", { baseDir: base })).toBeNull();
  });
});

describe("which copy of a command the app owns", () => {
  it("is true only for the copy in the directory the app installs into", async () => {
    // The automatic tested-version update moves this copy and only this one
    // (#5699); the page's own Claude update refuses the others for the same reason.
    const scratch = mkdtempSync(join(tmpdir(), "omb-engine-copy-"));
    const originalPath = process.env.PATH;
    try {
      const engines = join(scratch, "tools", "npm", "bin");
      mkdirSync(engines, { recursive: true });
      // An extensionless file is not a command on Windows: lookup matches
      // PATHEXT only (.cmd, .exe, ...). The app's copy is pi.cmd there.
      const commandName = process.platform === "win32" ? "pi.cmd" : "pi";
      const body = process.platform === "win32" ? "@echo pi\r\n" : "#!/bin/sh\necho pi\n";
      writeFileSync(join(engines, commandName), body, { mode: 0o755 });
      process.env.PATH = `${engines}${delimiter}${dirname(process.execPath)}`;
      resetPathCacheForTests();
      expect(isAppInstalledCli("pi", engines)).toBe(true);
      // Another engines folder, a copy elsewhere or a wrapper: not the app's.
      expect(isAppInstalledCli("pi", join(scratch, "elsewhere"))).toBe(false);
      // An instance configured with the absolute path of the app's own copy
      // still runs the app's copy, so the app still keeps it current.
      expect(isAppInstalledCli(join(engines, commandName), engines)).toBe(true);
      expect(isAppInstalledCli(join(scratch, "elsewhere", commandName), engines)).toBe(false);
      // Nothing on PATH to own.
      expect(isAppInstalledCli("no-such-engine-9", engines)).toBe(false);
    } finally {
      process.env.PATH = originalPath;
      resetPathCacheForTests();
      await removeTempDir(scratch);
    }
  });
});
