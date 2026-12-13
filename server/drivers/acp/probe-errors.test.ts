import { afterEach, expect, it, vi } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA_DIR } from "../../config.ts";
import { enginesBinDir } from "../../engines/engine-install.ts";
import { splitCliString } from "../../env-path.ts";
import { ProviderRegistry } from "../../harness/registry.ts";
import * as procs from "../../procs.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { KimiAgentDriver } from "./kimi.ts";

/** The person's configured executable for one platform. A shell script on
 * POSIX; on Windows a command shim, because CreateProcess cannot run a
 * script. The configured path is this file, never the system Node with the
 * file as an argument. */
function writeOwnLauncher(dir: string): string {
  if (process.platform === "win32") {
    writeFileSync(join(dir, "custom-engine.js"), "console.log('custom-engine 1.0.0');\n");
    const launcher = join(dir, "custom-engine.cmd");
    writeFileSync(launcher, "@echo off\r\nnode \"%~dp0\\custom-engine.js\" %*\r\n");
    return launcher;
  }
  const launcher = join(dir, "custom-engine");
  writeFileSync(launcher, "#!/bin/sh\nprintf '%s\\n' 'custom-engine 1.0.0'\n", { mode: 0o755 });
  chmodSync(launcher, 0o755);
  return launcher;
}

afterEach(() => vi.restoreAllMocks());

it.each([
  [{ code: "ENOENT" }, "isn't installed, or isn't on this app's PATH", "cli-not-installed-recheck"],
  [{ code: "EACCES" }, "isn't executable", "cli-not-executable-recheck"],
  [{ killed: true, signal: "SIGTERM" }, "timed out", "cli-version-timeout"],
  [{ code: 1 }, "version check failed", "cli-version-check-failed"],
  [{ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed: true }, "version check failed", "cli-version-check-failed"],
  [null, "returned no version", "cli-version-empty-recheck"],
])("does not call every failed version probe a missing CLI: %j", async (failure, reason, code) => {
  vi.spyOn(procs, "execCli").mockImplementation((_cli, _args, _opts, callback) => {
    callback(failure ? Object.assign(new Error("private stderr must not be displayed"), failure) : null, "", "");
  });
  const instance = await KimiAgentDriver.create({ instanceId: "fixture", displayName: undefined, environment: {}, enabled: true, config: { cli: "kimi", fullAuto: false } });
  try {
    const snapshot = await instance.snapshot();
    expect(snapshot.state).toBe("unavailable");
    expect(snapshot.reason).toContain(reason);
    expect(snapshot.reasonCode?.code).toBe(code);
    expect(snapshot.reason).not.toContain("private stderr");
  } finally { await instance.dispose(); }
});

it("detects a newly installed and then signed-in fake Kimi without recreating the driver", async () => {
  const home = mkdtempSync(join(tmpdir(), "omb-kimi-detection-"));
  const cli = join(home, "fake-kimi.cjs");
  const kimiHome = join(home, ".kimi-code");
  const instance = await KimiAgentDriver.create({
    instanceId: "fixture", displayName: undefined, enabled: true,
    environment: { HOME: home, USERPROFILE: home, KIMI_CODE_HOME: kimiHome },
    config: { cli: `${JSON.stringify(process.execPath)} ${JSON.stringify(cli)}`, fullAuto: false },
  });
  try {
    expect((await instance.snapshot()).state).toBe("unavailable");
    writeFileSync(cli, "console.log('kimi-fixture 1.0.0');\n");
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: false, version: "kimi-fixture 1.0.0" });
    mkdirSync(join(kimiHome, "credentials"), { recursive: true });
    writeFileSync(join(kimiHome, "credentials", "kimi-code.json"), "{}");
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: true });
  } finally {
    await instance.dispose();
    await removeTempDir(home);
  }
});

// #7546: an engine CLI a person installed somewhere of their own inside the
// data folder the product reads (SAGAX_DATA_DIR, server/config.ts) but outside
// the folders Sagax installs engines into (DATA_DIR/tools/npm/bin, the
// engines bin dir) is found and run by the real discovery path: the registry
// loads the saved instance configs, and the version check answers with the
// CLI's version, never "isn't installed". The negative control moves the same
// file out of the data folder and into the run's temp folder: it must then
// read missing, so the pass above cannot rest on a copy the machine carries
// elsewhere. That file is the configured executable (a shell launcher, or a
// command launcher on Windows). The system Node with the file as an argument
// would stay green while a directly configured CLI in this folder was refused.
it("runs an installed CLI of the data folder outside the engine install folders (#7546)", async () => {
  const data = mkdtempSync(join(tmpdir(), "sagax-probe-data-"));
  // The configured data root is the one server/config.ts reads at load time
  // (server/testing/setup.ts gives every run a throwaway home first); the
  // instance's folder is a fresh directory under it, outside the engines bin
  // dir under it.
  const own = join(DATA_DIR, `own-bin-${process.pid.toString(36)}-${Date.now().toString(36)}`);
  mkdirSync(own, { recursive: true });
  const launcherName = process.platform === "win32" ? "custom-engine.cmd" : "custom-engine";
  expect(join(own, launcherName)).not.toBe(join(enginesBinDir(DATA_DIR), launcherName));
  const cli = writeOwnLauncher(own);
  expect(cli).toBe(join(own, launcherName));
  const configuredCli = { cli: cli.includes(" ") ? JSON.stringify(cli) : cli, fullAuto: false };
  expect(splitCliString(configuredCli.cli)[0]).toBe(cli);
  if (process.platform !== "win32") {
    const resolved = procs.resolveCli(configuredCli.cli, ["--version"]);
    expect(resolved.command).toBe(cli);
    expect(resolved.args).not.toContain(cli);
  }
  const registry = new ProviderRegistry([KimiAgentDriver]);
  const readOwn = async () => {
    await registry.load({ own: { driver: "kimiAgent", config: configuredCli } });
    return (await registry.describe()).find((entry) => entry.instanceId === "own")?.snapshot;
  };
  const parked = join(data, launcherName);
  try {
    expect(await readOwn()).toMatchObject({ state: "available", version: "custom-engine 1.0.0" });

    // Negative control: the same file moved out of the data folder reads
    // missing, and moving it back reads available again. Discovery under the
    // configured data root is what found the CLI; nothing outside it did.
    registry.forgetSnapshots();
    renameSync(cli, parked);
    const missing = await readOwn();
    expect(missing).toMatchObject({ state: "unavailable" });
    expect(missing?.reason).toContain("isn't installed");
    renameSync(parked, cli);
    registry.forgetSnapshots();
    expect(await readOwn()).toMatchObject({ state: "available", version: "custom-engine 1.0.0" });
  } finally {
    await registry.disposeAll();
    await removeTempDir(own);
    await removeTempDir(data);
  }
});