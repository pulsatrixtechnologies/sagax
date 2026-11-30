// The versions this release was tested with, read from the lock the app ships.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  enginesLockPath,
  readTestedEngines,
  resetTestedEngineLockCache,
  testedEngineForDriver,
  testedEngines,
  testedVersionOfPackage,
} from "./engine-lock.ts";
import { compareVersions } from "../capabilities/capability-updates.ts";
import { removeTempDir } from "../testing/cleanup.ts";

describe("the lock this repository carries", () => {
  it("names a tested version for the engines the app installs with npm", () => {
    const claude = testedEngineForDriver("claudeAgent");
    expect(claude).not.toBeNull();
    expect(claude!.package).toBe("@anthropic-ai/claude-code");
    expect(claude!.bin).toBe("claude");
    expect(testedVersionOfPackage("@anthropic-ai/claude-code")).toBe(claude!.version);
    // A licence that keeps an engine out of the public image does not keep the
    // app from installing that tested version for the person itself.
    expect(claude!.redistributable).toBe(false);
    for (const driver of ["codex", "piAgent", "geminiAgent", "kimiAgent", "qwenAgent", "opencodeGo"]) {
      expect(testedEngineForDriver(driver)?.package, driver).toBeTruthy();
    }
  });

  it("leaves an engine with its own installer, and an unknown driver, alone", () => {
    // grok and cursor are downloaded by their driver; hermes is a Python env.
    expect(testedEngineForDriver("grokAgent")).toBeNull();
    expect(testedEngineForDriver("cursorAgent")).toBeNull();
    expect(testedEngineForDriver("hermesAgent")).toBeNull();
    expect(testedEngineForDriver("customAcp")).toBeNull();
    expect(testedEngineForDriver("")).toBeNull();
  });

  it("gives every npm engine a version this app can compare", () => {
    const npm = testedEngines().filter((engine) => engine.kind === "npm");
    expect(npm.length).toBeGreaterThan(0);
    for (const engine of npm) {
      expect(engine.version, engine.id).toBeTruthy();
      expect(compareVersions(engine.version, engine.version), engine.id).toBe(0);
    }
  });

  it("is the file beside the app, not beside whatever folder the process started in", () => {
    // a source checkout: two folders up from server/engines/ is the repository root
    const path = enginesLockPath({});
    expect(path.endsWith("engines.lock.json")).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8")).engines.length).toBeGreaterThan(0);
    expect(enginesLockPath({ SAGAX_ENGINES_LOCK: " /elsewhere/engines.lock.json " })).toBe("/elsewhere/engines.lock.json");
  });

  it("is the copy among the desktop app's resources in the packaged app", async () => {
    // The packaged server is one bundle, Resources/server/index.js: two folders
    // up from it is Contents/, where no lock ships. The app hands its server
    // the Resources folder, and the lock is there (electron-builder.yml).
    const resources = mkdtempSync(join(tmpdir(), "omb-engine-resources-"));
    try {
      const shipped = join(resources, "engines.lock.json");
      writeFileSync(shipped, JSON.stringify({
        lockVersion: 1,
        engines: [{ id: "claude", name: "Claude Code", drivers: ["claudeAgent"], kind: "npm", package: "@anthropic-ai/claude-code", version: "7.7.7", bin: "claude" }],
      }));
      expect(enginesLockPath({ SAGAX_RESOURCES_PATH: resources })).toBe(shipped);
      expect(testedEngineForDriver("claudeAgent", readTestedEngines(enginesLockPath({ SAGAX_RESOURCES_PATH: resources })))?.version).toBe("7.7.7");
      // the override still wins, and Resources without a lock is the checkout's
      expect(enginesLockPath({ SAGAX_RESOURCES_PATH: resources, SAGAX_ENGINES_LOCK: "/elsewhere/engines.lock.json" })).toBe("/elsewhere/engines.lock.json");
      expect(enginesLockPath({ SAGAX_RESOURCES_PATH: join(resources, "empty") })).toBe(enginesLockPath({}));
    } finally {
      await removeTempDir(resources);
    }
  });
});

describe("a lock the app was handed", () => {
  let scratch = "";
  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), "omb-engine-lock-"));
    resetTestedEngineLockCache();
  });
  afterEach(async () => {
    resetTestedEngineLockCache();
    await removeTempDir(scratch);
  });

  function lock(engines: unknown): string {
    const path = join(scratch, "engines.lock.json");
    writeFileSync(path, JSON.stringify({ lockVersion: 1, engines }));
    return path;
  }

  it("keeps the entries an update needs and drops the rest", () => {
    const path = lock([
      { id: "good", name: "Good", drivers: ["goodAgent"], kind: "npm", package: "good", version: "1.2.3", bin: "good", redistributable: true },
      { id: "named-later", drivers: ["lateAgent"], kind: "npm", package: "late", version: "2.0.0", bin: "late" },
      { id: "no-version", kind: "npm", package: "x", bin: "x" },
      { id: "no-bin", kind: "npm", package: "y", version: "1.0.0" },
      { id: "no-driver-list", kind: "npm", package: "z", version: "1.0.0", bin: "z", drivers: [3, "zAgent"] },
      "not an object",
    ]);
    const engines = readTestedEngines(path);
    expect(engines.map((engine) => engine.id)).toEqual(["good", "named-later", "no-driver-list"]);
    expect(engines[1]!.name).toBe("named-later");
    // a missing redistributable flag is the permissive reading: it is a licence
    // statement about the image, not about an install the app makes itself
    expect(engines[1]!.redistributable).toBe(true);
    expect(engines[2]!.drivers).toEqual(["zAgent"]);
    expect(testedEngineForDriver("goodAgent", engines)?.version).toBe("1.2.3");
  });

  it("knows nothing when there is no lock, and never fails", () => {
    expect(readTestedEngines(join(scratch, "missing.json"))).toEqual([]);
    const broken = join(scratch, "broken.json");
    writeFileSync(broken, "{ not json");
    expect(readTestedEngines(broken)).toEqual([]);
    const shapeless = join(scratch, "shape.json");
    writeFileSync(shapeless, "[1,2]");
    expect(readTestedEngines(shapeless)).toEqual([]);
    expect(testedVersionOfPackage("good", readTestedEngines(broken))).toBeNull();
  });

  it("reads the lock once per process, and again when the cache is reset", () => {
    const path = lock([{ id: "one", name: "One", drivers: ["oneAgent"], kind: "npm", package: "one", version: "1.0.0", bin: "one" }]);
    expect(testedEngines(path).map((engine) => engine.version)).toEqual(["1.0.0"]);
    writeFileSync(path, JSON.stringify({ engines: [{ id: "one", name: "One", drivers: ["oneAgent"], kind: "npm", package: "one", version: "9.9.9", bin: "one" }] }));
    expect(testedEngines(path).map((engine) => engine.version)).toEqual(["1.0.0"]);
    resetTestedEngineLockCache();
    expect(testedEngines(path).map((engine) => engine.version)).toEqual(["9.9.9"]);
    // another path is read on its own, cache and all
    expect(testedEngines(join(scratch, "missing.json"))).toEqual([]);
    expect(testedEngines(path).map((engine) => engine.version)).toEqual(["9.9.9"]);
  });
});
