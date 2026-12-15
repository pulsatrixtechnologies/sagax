import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { acquireDataDirLease } from "../../electron/data-dir-lease.mjs";

/** The lease record's file name in a data directory; its lock file adds `.lock`. */
export const LEASE_NAME = "openmausbot-server.lease";

/**
 * Where a container stopped hard said it ran (#5950): another host name and
 * another pid namespace than this reader's, with a start time no pid here has.
 */
export const DEAD_CONTAINER = "c0ffee5e1f01";
export const OTHER_CONTAINER = { host: DEAD_CONTAINER, pidns: "pid:[4026532101]", start: 1234 };

const roots = [];

/** A fresh temporary folder, removed by removeTemporaryDirectories. */
export function temporaryRoot(prefix = "omb-electron-lease-") {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

export function temporaryDirectory(name = "data") {
  const root = temporaryRoot();
  const dataDir = path.join(root, name);
  mkdirSync(dataDir, { recursive: true });
  return { root, dataDir };
}

/**
 * Remove every folder made above. Register it with test.after: Node runs
 * afterEach before the test's own after hooks, and Windows cannot remove a
 * lock or database until those hooks have stopped its holder.
 */
export function removeTemporaryDirectories() {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

/**
 * Read the lease record this build actually writes, so the boot-identity tests
 * assert against the real on-disk shape instead of a hand-copied duplicate.
 */
export function recordWrittenByThisProcess(dataDir) {
  const lease = acquireDataDirLease(dataDir);
  const record = JSON.parse(readFileSync(path.join(dataDir, LEASE_NAME), "utf8"));
  lease.release();
  return record;
}
