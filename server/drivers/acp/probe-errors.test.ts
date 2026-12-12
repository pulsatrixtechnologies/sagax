import { afterEach, expect, it, vi } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA_DIR } from "../../config.ts";
import { enginesBinDir } from "../../engines/engine-install.ts";
import { ProviderRegistry } from "../../harness/registry.ts";
import * as procs from "../../procs.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { KimiAgentDriver } from "./kimi.ts";

afterEach(() => vi.restoreAllMocks());

it.each([
  [{ code: "ENOENT" }, "isn't installed, or isn't on this app's PATH"],
  [{ code: "EACCES" }, "isn't executable"],
  [{ killed: true, signal: "SIGTERM" }, "timed out"],
  [{ code: 1 }, "version check failed"],
  [{ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed: true }, "version check failed"],
  [null, "returned no version"],
])("does not call every failed version probe a missing CLI: %j", async (failure, reason) => {
  vi.spyOn(procs, "execCli").mockImplementation((_cli, _args, _opts, callback) => {
    callback(failure ? Object.assign(new Error("private stderr must not be displayed"), failure) : null, "", "");
  });
  const instance = await KimiAgentDriver.create({ instanceId: "fixture", displayName: undefined, environment: {}, enabled: true, config: { cli: "kimi", fullAuto: false } });
  try {
    const snapshot = await instance.snapshot();
    expect(snapshot.state).toBe("unavailable");
    expect(snapshot.reason).toContain(reason);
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
// elsewhere.
it("runs an installed CLI of the data folder outside the engine install folders (#7546)", async () => {
  const data = mkdtempSync(join(tmpdir(), "sagax-probe-data-"));
  // The configured data root is the one server/config.ts reads at load time
  // (server/testing/setup.ts gives every run a throwaway home first); the
  // instance's folder is a fresh directory under it, outside the engines bin
  // dir under it.
  const own = join(DATA_DIR, `own-bin-${process.pid.toString(36)}-${Date.now().toString(36)}`);
  mkdirSync(own, { recursive: true });
  expect(join(own, "custom-engine.cjs")).not.toBe(join(enginesBinDir(DATA_DIR), "custom-engine.cjs"));
  const cli = join(own, "custom-engine.cjs");
  writeFileSync(cli, "console.log('custom-engine 1.0.0');\n");
  chmodSync(cli, 0o755);
  const configuredCli = { cli: `${JSON.stringify(process.execPath)} ${JSON.stringify(cli)}`, fullAuto: false };
  const registry = new ProviderRegistry([KimiAgentDriver]);
  const readOwn = async () => {
    await registry.load({ own: { driver: "kimiAgent", config: configuredCli } });
    return (await registry.describe()).find((entry) => entry.instanceId === "own")?.snapshot;
  };
  try {
    expect(await readOwn()).toMatchObject({ state: "available", version: "custom-engine 1.0.0" });

    // Negative control: the same file moved out of the data folder reads
    // missing, and moving it back reads available again. Discovery under the
    // configured data root is what found the CLI; nothing outside it did.
    registry.forgetSnapshots();
    renameSync(cli, join(data, "custom-engine.cjs"));
    expect(await readOwn()).toMatchObject({ state: "unavailable" });
    renameSync(join(data, "custom-engine.cjs"), cli);
    registry.forgetSnapshots();
    expect(await readOwn()).toMatchObject({ state: "available", version: "custom-engine 1.0.0" });
  } finally {
    await registry.disposeAll();
    await removeTempDir(own);
    await removeTempDir(data);
  }
});