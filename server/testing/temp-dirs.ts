// Directories a test wants removed once its open databases are closed.
//
// A file's own afterEach runs before the setup file closes the store. Removing
// the directory there fails on Windows while bot-registry.db is still open.
// The test records the directory. The setup file closes the stores it
// imported, then removes each recorded directory once. One attempt: a handle
// that is still open makes the removal fail, and nothing retries it. A test
// that reset its modules holds other store instances than the setup file's:
// it calls closeImportedStores before it records its directory.
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";

const RECORDED = Symbol.for("sagax.recordedTempDirs");

function recorded(): Set<string> {
  const bag = globalThis as unknown as Record<symbol, Set<string> | undefined>;
  let dirs = bag[RECORDED];
  if (!dirs) {
    dirs = new Set();
    bag[RECORDED] = dirs;
  }
  return dirs;
}

/** Remember a directory the shared setup removes after the test's handles are closed. */
export function recordTempDir(dir: string | undefined): void {
  if (dir) recorded().add(dir);
}

/** Remove one directory now, once. A handle that is still open makes this throw. */
export function discardTempDir(dir: string | undefined): void {
  if (!dir) return;
  recorded().delete(dir);
  rmSync(dir, { recursive: true, force: true });
}

/** Remove every recorded directory once. A handle that is still open makes this throw. */
export function releaseRecordedTempDirs(): void {
  const dirs = recorded();
  for (const dir of dirs) {
    dirs.delete(dir);
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Close the message database and the registry of whichever module instance is
 * in the cache now. A test that called `vi.resetModules()` holds a different
 * instance from the one the setup file imported, so it calls this itself, in
 * its own afterEach, before it records its directory. The shared setup never
 * calls it: importing from a hook would load the server under that test's
 * mocks. A DOM test never opens them.
 */
export async function closeImportedStores(): Promise<void> {
  if ("window" in globalThis) return;
  const messageDb = await import("../messages/message-db.ts");
  messageDb.closeMessageDb();
  const atomic = await import("../atomic.ts");
  atomic.flushOwnedFilesSync();
  // Last: a flush can hand a deferred write to the registry, which reopens
  // its connection; nothing writes after this point.
  const registry = await import("../bots/bot-registry.ts");
  registry.closeBotRegistry();
}

/** Git for Windows mounts native directories under POSIX names. Ask the
 * shell that runs the fixture for the spelling it uses for this directory. */
export function shellDirectory(dir: string): string {
  return process.platform === "win32"
    ? execFileSync("sh", ["-c", "pwd"], { cwd: dir, encoding: "utf8" }).trimEnd()
    : dir;
}
