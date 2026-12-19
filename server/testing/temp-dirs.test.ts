import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { botRegistry } from "../bots/bot-registry.ts";
import { recordTempDir, releaseRecordedTempDirs } from "./temp-dirs.ts";

const leftForSetup = mkdtempSync(join(tmpdir(), "sagax-temp-dirs-"));

describe("recorded temp directories", () => {
  it("keeps a recorded directory until release, which removes it once", () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-temp-dirs-"));
    recordTempDir(dir);
    expect(existsSync(dir)).toBe(true);
    releaseRecordedTempDirs();
    expect(existsSync(dir)).toBe(false);
    releaseRecordedTempDirs();
  });

  it("closes the registry the test opened, then the shared setup removes the directory", () => {
    const file = join(leftForSetup, "bots.json");
    writeFileSync(file, "[]");
    const registry = botRegistry(file);
    registry.read();
    recordTempDir(leftForSetup);
    expect(existsSync(join(leftForSetup, "bot-registry.db"))).toBe(true);
    // The test neither closes the registry nor removes the directory. The
    // shared setup closes the handle, then removes the directory once.
  });

  it("the shared setup closes its own stores before it removes recorded directories, and imports nothing", () => {
    const setup = readFileSync(new URL("./setup.ts", import.meta.url), "utf8");
    const start = setup.indexOf("aroundEach(");
    const body = setup.slice(start, setup.indexOf("\n});", start));
    const closeAt = body.indexOf("closeMessageDb()");
    const flushAt = body.indexOf("flushOwnedFilesSync()");
    const releaseAt = body.indexOf("releaseRecordedTempDirs()");
    expect(closeAt).toBeGreaterThanOrEqual(0);
    expect(flushAt).toBeGreaterThan(closeAt);
    expect(releaseAt).toBeGreaterThan(flushAt);
    // An import inside the hook runs after a test's vi.resetModules() and
    // loads the server under that test's mocks.
    expect(body).not.toMatch(/import\(|closeImportedStores/);
  });
});

afterAll(() => {
  expect(existsSync(leftForSetup)).toBe(false);
});
