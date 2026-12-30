import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { MODULE_URL, exitedPid } from "../scripts/testing/data-dir-lease-processes.mjs";
import {
  LEASE_NAME, OTHER_CONTAINER, recordWrittenByThisProcess, removeTemporaryDirectories, temporaryDirectory,
} from "../scripts/testing/data-dir-lease-records.mjs";

test.after(removeTemporaryDirectories);

/**
 * The lease module in a fresh instance on a filesystem without working locks
 * (some network shares): SQLite answers every lock there with its I/O error
 * for a lock, SQLITE_IOERR_LOCK. The module reaches SQLite through
 * process.getBuiltinModule once per instance, so the stand-in is in place
 * before that instance first asks.
 */
async function leaseModuleWithoutWorkingLocks(t) {
  const sqlite = process.getBuiltinModule("node:sqlite");
  class DatabaseWithoutLocks extends sqlite.DatabaseSync {
    exec(sql) {
      if (/^BEGIN\b/i.test(sql)) {
        throw Object.assign(new Error("disk I/O error"), { code: "ERR_SQLITE_ERROR", errcode: 3850, errstr: "disk I/O error" });
      }
      return super.exec(sql);
    }
  }
  const getBuiltinModule = process.getBuiltinModule;
  process.getBuiltinModule = (id) => (id === "node:sqlite" ? { ...sqlite, DatabaseSync: DatabaseWithoutLocks } : getBuiltinModule.call(process, id));
  t.after(() => {
    process.getBuiltinModule = getBuiltinModule;
  });
  t.mock.method(console, "warn", () => {});
  return import(`${MODULE_URL}?without-working-locks-${randomUUID()}`);
}

test("a dead lease on a filesystem without working locks names its files, the reason and what to do", async (t) => {
  // #5961 point 5. The lock cannot be taken there, so only the record speaks;
  // a server stopped hard in another container leaves a record no pid can
  // settle, and the start is refused until someone acts.
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  if (base.boot === null) return t.skip("no boot identity on this platform");
  const lease = await leaseModuleWithoutWorkingLocks(t);
  const leasePath = path.join(dataDir, LEASE_NAME);
  const lockFile = `${leasePath}.lock`;
  // #11349. Keep the legacy instructions below for an unidentified container,
  // and check the same refusal without manual deletion for a known local ID.
  const record = { ...base, ...OTHER_CONTAINER, pid: await exitedPid(), token: randomUUID(), lock: 1 };
  if (base.mid) {
    writeFileSync(leasePath, JSON.stringify(record), { mode: 0o600 });
    assert.throws(() => lease.acquireDataDirLease(dataDir), (error) => {
      assert.match(error.message, /this computer/);
      assert.doesNotMatch(error.message, /delete/i);
      return true;
    });
    assert.equal(readFileSync(leasePath, "utf8"), JSON.stringify(record));
  }
  writeFileSync(leasePath, `${JSON.stringify({ ...record, mid: null })}\n`, { mode: 0o600 });
  const planted = readFileSync(leasePath, "utf8");

  assert.throws(() => lease.acquireDataDirLease(dataDir), (error) => {
    assert.ok(error.message.includes(JSON.stringify(leasePath)), error.message);
    assert.ok(error.message.includes(JSON.stringify(lockFile)), error.message);
    assert.match(error.message, /file locks do not work on the filesystem holding this folder/i, error.message);
    assert.match(error.message, /if no Sagax is running on this folder on any computer or in any container, delete this lease record and start again/i, error.message);
    assert.match(error.message, /move the data folder to a local disk/i, error.message);
    return true;
  });
  assert.equal(readFileSync(leasePath, "utf8"), planted, "the record is refused, not retired");
  const warnings = console.warn.mock.calls.map((call) => call.arguments.join(" "));
  assert.deepEqual(warnings, [
    "[data-dir-lease] Sagax runs without its directory lock (file locks do not work on the filesystem holding this folder); the data-directory lease record alone decides who holds the directory.",
  ]);

  // What the message says to do is enough: with the record deleted, the start goes through.
  rmSync(leasePath);
  assert.equal(lease.acquireDataDirLease(dataDir).release(), true);
});
