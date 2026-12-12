import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { MODULE_URL, liveSleeper, runNode } from "../scripts/testing/data-dir-lease-processes.mjs";
import { acquireDataDirLease, dataDirLeaseIsActive } from "./data-dir-lease.mjs";

function temporaryDirectory(t) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "lease-contention-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  return { dataDir };
}

// Keep the race and same-name regressions together as cross-process contention tests.
test("boot identity does not weaken exclusion: only one of many live racers wins", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  // The guarantee this module exists to provide. Boot identity may only ever
  // prove a record dead, so concurrent live claimants must still serialize to
  // exactly one owner -- a stale-detection bug that let two in would corrupt
  // the very state the lease protects.
  const racers = await Promise.all(Array.from({ length: 8 }, (_, index) => runNode(`
    const { existsSync, writeFileSync } = await import("node:fs");
    const { acquireDataDirLease } = await import(${JSON.stringify(MODULE_URL)});
    const prefix = ${JSON.stringify(path.join(dataDir, "racer-"))};
    const deadline = Date.now() + 10_000;
    async function waitForAll(stage) {
      while (!Array.from({ length: 8 }, (_, i) => existsSync(prefix + i + stage)).every(Boolean)) {
        if (Date.now() > deadline) throw new Error("racer barrier timed out: " + stage);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    writeFileSync(prefix + ${index} + ".ready", "");
    await waitForAll(".ready");
    let lease;
    try {
      lease = acquireDataDirLease(${JSON.stringify(dataDir)});
      writeFileSync(prefix + ${index} + ".attempted", "");
      // Keep the winner live until every sibling has attempted acquisition,
      // even when a runner is paused or much slower than its siblings.
      await waitForAll(".attempted");
      process.stdout.write(JSON.stringify({ acquired: true, released: lease.release() }));
    } catch (error) {
      writeFileSync(prefix + ${index} + ".attempted", "");
      process.stdout.write(JSON.stringify({ acquired: false, error: String(error?.message ?? error) }));
    } finally {
      lease?.release();
    }
  `)));

  const results = racers.map((racer) => {
    assert.equal(racer.code, 0, racer.stderr);
    assert.equal(racer.stderr, "");
    return JSON.parse(racer.stdout);
  });
  const winners = results.filter((result) => result.acquired);
  assert.equal(winners.length, 1, JSON.stringify(results, null, 2));
  assert.equal(winners[0].released, true);
  for (const loser of results.filter((result) => !result.acquired)) {
    assert.match(loser.error, /already using this data directory|being recovered/i);
  }

  // And the directory is left usable rather than wedged by the contention.
  const after = acquireDataDirLease(dataDir);
  assert.equal(after.release(), true);
});

// #7390. A shared folder can carry a lease without sharing its kernel lock.
test("a computer carrying the same host name keeps the other's lease, in every record shape", (t) => {
  const { dataDir } = temporaryDirectory(t);
  const lease = acquireDataDirLease(dataDir);
  const leasePath = path.join(dataDir, readdirSync(dataDir).find((name) => name.endsWith(".lease")));
  const base = JSON.parse(readFileSync(leasePath, "utf8"));
  lease.release();
  const OTHER_MACHINE = "a1b2c3d4e5f60718";
  // The other machine's own pid, alive in this pid space too, so no pid check
  // can say whose record this is; its lock does not cross to this machine.
  const sleeper = liveSleeper(t);
  const kept = (leasePath) => {
    assert.throws(() => acquireDataDirLease(dataDir), (error) => {
      assert.match(error.message, /already owned by a process on another machine/i);
      assert.ok(error.message.includes(`delete ${JSON.stringify(leasePath)} and start again`));
      return true;
    });
    assert.equal(dataDirLeaseIsActive(dataDir), true);
    return readFileSync(leasePath, "utf8");
  };
  for (const lock of [1, undefined]) {
    const record = { ...base, mid: OTHER_MACHINE, pid: sleeper.pid, token: randomUUID(), lock };
    writeFileSync(leasePath, JSON.stringify(record));
    assert.equal(record.host, hostname(), "the two computers carry one host name");
    assert.equal(JSON.parse(kept(leasePath)).mid, OTHER_MACHINE);
    rmSync(leasePath);
  }
  // A record from before the identifier was written names no machine at all.
  const { mid: _mid, ...legacy } = base;
  writeFileSync(leasePath, `${JSON.stringify({ ...legacy, pid: sleeper.pid, token: randomUUID(), lock: 1 })}\n`, { mode: 0o600 });
  const planted = readFileSync(leasePath, "utf8");
  assert.throws(() => acquireDataDirLease(dataDir), /already owned by a process on another machine/i);
  assert.equal(readFileSync(leasePath, "utf8"), planted);
});

test("two unavailable machine IDs never authorize retirement of a live lease", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  const sleeper = liveSleeper(t);
  // Isolate the cached probes in a child. Simulate an unreadable local ID on
  // every platform while leaving SQLite and ordinary record reads intact.
  const result = await runNode(`
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import cp from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import { join } from "node:path";
    const read = fs.readFileSync;
    const unavailable = () => { throw new Error("probe unavailable"); };
    fs.readFileSync = (file, ...args) => file === "/etc/machine-id" ? unavailable() : read(file, ...args);
    cp.execFileSync = unavailable;
    syncBuiltinESMExports();
    const { acquireDataDirLease, dataDirLeaseIsActive } = await import(${JSON.stringify(MODULE_URL)});
    const dir = ${JSON.stringify(dataDir)};
    const lease = acquireDataDirLease(dir);
    const file = join(dir, fs.readdirSync(dir).find(name => name.endsWith(".lease")));
    const record = JSON.parse(read(file, "utf8"));
    assert.ok(record.mid === null);
    assert.equal(lease.release(), true);
    for (const lock of [1, undefined]) {
      const planted = JSON.stringify({ ...record, pid: ${sleeper.pid}, pidns: undefined, start: undefined, lock });
      fs.writeFileSync(file, planted);
      assert.equal(dataDirLeaseIsActive(dir), true);
      assert.throws(() => acquireDataDirLease(dir), /another machine/i);
      assert.ok(read(file, "utf8") === planted);
    }
  `);
  assert.equal(result.code, 0, result.stderr);
});
