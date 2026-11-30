// A stand-in npm for the engines the app installs into its own prefix
// (server/engines/engine-install.ts, #5699): it installs what it is asked
// for, the package folder with its package.json and the command npm links
// into the prefix's bin folder, which prints the version it was installed at.
// Nothing reaches a registry.
//
//   FAKE_NPM_LOG           every call's arguments, one JSON line each
//   FAKE_NPM_BIN           the command the package provides (fakebin)
//   FAKE_NPM_LATEST        what `latest` and a `>=` range resolve to (9.9.20)
//   FAKE_NPM_BROKEN        versions whose command does not start
//   FAKE_NPM_NO_PACKAGE_JSON  install without a package.json (no copy to keep)
//   FAKE_NPM_OFFLINE       fail as npm does when the registry cannot be reached,
//                          writing nothing
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach } from "vitest";

import { resetPathCacheForTests } from "../env-path.ts";
import { enginesBinDir } from "../engines/engine-install.ts";
import { resetTestedEngineLockCache } from "../engines/engine-lock.ts";
import { removeTempDir } from "./cleanup.ts";

export const FAKE_NPM = `#!/usr/bin/env node
const { appendFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify({ args }) + '\\n');
if (process.env.FAKE_NPM_OFFLINE) {
  process.stderr.write('npm error code ENOTFOUND\\nnpm error syscall getaddrinfo\\nnpm error network request to https://registry.example.test/fake-engine failed, reason: getaddrinfo ENOTFOUND registry.example.test\\nnpm error network This is a problem related to network connectivity.\\n');
  process.exit(1);
}
const prefix = args[args.indexOf('--prefix') + 1];
const wanted = args[args.length - 1];
const at = wanted.lastIndexOf('@');
const pkg = wanted.slice(0, at);
const spec = wanted.slice(at + 1);
const bin = process.env.FAKE_NPM_BIN || 'fakebin';
const latest = process.env.FAKE_NPM_LATEST || '9.9.20';
const version = spec === 'latest' || spec.startsWith('>=') ? latest : spec;
const broken = (process.env.FAKE_NPM_BROKEN || '').split(',').includes(version);
const dir = join(prefix, 'lib', 'node_modules', ...pkg.split('/'));
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
if (!process.env.FAKE_NPM_NO_PACKAGE_JSON) writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: pkg, version, bin: { [bin]: 'cli.sh' } }));
writeFileSync(join(dir, 'cli.sh'), broken
  ? '#!/bin/sh\\necho "Error: Missing optional dependency fake-engine-platform." >&2\\nexit 1\\n'
  : '#!/bin/sh\\necho "' + version + ' (Fake)"\\n', { mode: 0o755 });
mkdirSync(join(prefix, 'bin'), { recursive: true });
rmSync(join(prefix, 'bin', bin), { force: true });
symlinkSync(join('..', 'lib', 'node_modules', ...pkg.split('/'), 'cli.sh'), join(prefix, 'bin', bin));
process.exit(0);
`;

const ENV_NAMES = ["FAKE_NPM_LOG", "FAKE_NPM_BIN", "FAKE_NPM_LATEST", "FAKE_NPM_BROKEN", "FAKE_NPM_NO_PACKAGE_JSON", "FAKE_NPM_OFFLINE", "SAGAX_ENGINES_LOCK"];

export interface FakeNpmEngine {
  /** Filled before each test: the scratch folder, the data folder the app's
   * prefix lives in, npm's call log and the lock file. */
  ctx: { scratch: string; data: string; npmLog: string; lock: string };
  /** What npm was asked to install, in order: `pkg@<spec>`. */
  asked(): string[];
  /** Write the lock the app reads its tested versions from. */
  writeLock(engines: readonly object[]): void;
}

/** Registers the stand-in npm around each test of the enclosing describe:
 * PATH starts with the app's engines folder, then the stand-in, then node. */
export function useFakeNpmEngine(engines: readonly object[]): FakeNpmEngine {
  const ctx = { scratch: "", data: "", npmLog: "", lock: "" };
  let originalPath: string | undefined;
  const writeLock = (next: readonly object[]) => {
    writeFileSync(ctx.lock, JSON.stringify({ lockVersion: 1, engines: next }));
    resetTestedEngineLockCache();
  };
  beforeEach(() => {
    ctx.scratch = mkdtempSync(join(tmpdir(), "omb-fake-npm-"));
    ctx.data = join(ctx.scratch, "data");
    ctx.npmLog = join(ctx.scratch, "npm.jsonl");
    ctx.lock = join(ctx.scratch, "engines.lock.json");
    const fakePath = join(ctx.scratch, "fake-path");
    mkdirSync(fakePath, { recursive: true });
    writeFileSync(join(fakePath, "npm"), FAKE_NPM, { mode: 0o755 });
    chmodSync(join(fakePath, "npm"), 0o755);
    mkdirSync(enginesBinDir(ctx.data), { recursive: true });
    originalPath = process.env.PATH;
    process.env.PATH = [enginesBinDir(ctx.data), fakePath, dirname(process.execPath)].join(delimiter);
    process.env.FAKE_NPM_LOG = ctx.npmLog;
    process.env.SAGAX_ENGINES_LOCK = ctx.lock;
    writeLock(engines);
    resetPathCacheForTests();
  });
  afterEach(async () => {
    process.env.PATH = originalPath;
    for (const name of ENV_NAMES) delete process.env[name];
    resetTestedEngineLockCache();
    resetPathCacheForTests();
    await removeTempDir(ctx.scratch);
  });
  const asked = (): string[] => existsSync(ctx.npmLog)
    ? readFileSync(ctx.npmLog, "utf8").trim().split("\n").map((line) => (JSON.parse(line) as { args: string[] }).args.at(-1)!)
    : [];
  return { ctx, asked, writeLock };
}
