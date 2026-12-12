import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { MODULE_URL, exitedPid, killHard, liveSleeper, runNode, spawnHolder } from "../scripts/testing/data-dir-lease-processes.mjs";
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
    // Without a local machine ID, a matching boot would prove this is local.
    const boot = base.mid === null ? randomUUID() : base.boot;
    const record = { ...base, boot, mid: OTHER_MACHINE, pid: sleeper.pid, token: randomUUID(), lock };
    writeFileSync(leasePath, JSON.stringify(record));
    assert.equal(record.host, hostname(), "the two computers carry one host name");
    assert.equal(JSON.parse(kept(leasePath)).mid, OTHER_MACHINE);
    rmSync(leasePath);
  }
  // Legacy records use the old host/boot rule. Keep the live PID check,
  // without attributing this test process's start time to the sleeper.
  const { mid: _mid, start: _start, ...legacy } = base;
  writeFileSync(leasePath, `${JSON.stringify({ ...legacy, pid: sleeper.pid, token: randomUUID(), lock: 1 })}\n`, { mode: 0o600 });
  const planted = readFileSync(leasePath, "utf8");
  assert.equal(dataDirLeaseIsActive(dataDir), true);
  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  assert.equal(readFileSync(leasePath, "utf8"), planted);
});

test("a crashed legacy owner with only a matching host name can be recovered", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  const lease = acquireDataDirLease(dataDir);
  const file = path.join(dataDir, readdirSync(dataDir).find((name) => name.endsWith(".lease")));
  const { mid: _mid, ...legacy } = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(lease.release(), true);
  writeFileSync(file, JSON.stringify({ ...legacy, boot: null, pid: await exitedPid() }));
  assert.equal(dataDirLeaseIsActive(dataDir), false);
  assert.equal(acquireDataDirLease(dataDir).release(), true);
});

// Isolate cached probes in children. Keep the boot probe independent so a
// missing machine ID can be tested both with and without a matching boot.
function unavailableMachine(boot) {
  return `
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import cp from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import { join } from "node:path";
    const read = fs.readFileSync;
    const boot = ${JSON.stringify(boot)};
    const unavailable = () => { throw new Error("probe unavailable"); };
    fs.readFileSync = (file, ...args) => {
      if (file === "/etc/machine-id") return unavailable();
      if (file === "/proc/sys/kernel/random/boot_id") return boot ?? unavailable();
      return read(file, ...args);
    };
    cp.execFileSync = (command) => command === "/usr/sbin/sysctl" && boot ? boot : unavailable();
    syncBuiltinESMExports();
    const { acquireDataDirLease, acquireDataDirLeaseForProcess, dataDirLeaseIsActive } =
      await import(${JSON.stringify(MODULE_URL)});
  `;
}

test("two unavailable machine IDs never authorize retirement of a live lease", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  const sleeper = liveSleeper(t);
  const result = await runNode(`${unavailableMachine(null)}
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

test("a killed owner without a machine ID is recoverable on the same boot", async (t) => {
  if (process.platform === "win32") return t.skip("Windows has no boot ID probe");
  const { dataDir } = temporaryDirectory(t);
  const start = `${unavailableMachine(randomUUID())}
    const dir = ${JSON.stringify(dataDir)};
  `;
  const writer = await runNode(`${start}
    acquireDataDirLease(dir);
    process.kill(process.pid, "SIGKILL");
  `);
  assert.equal(writer.signal, "SIGKILL", writer.stderr);
  const reader = await runNode(`${start}
    const file = join(dir, fs.readdirSync(dir).find(name => name.endsWith(".lease")));
    const record = JSON.parse(read(file, "utf8"));
    assert.equal(record.mid, null);
    assert.equal(record.boot, boot);
    assert.equal(dataDirLeaseIsActive(dir), false);
    assert.equal(acquireDataDirLease(dir).release(), true);
  `);
  assert.equal(reader.code, 0, reader.stderr);
});

test("a different boot cannot authorize recovery when the machine ID is unavailable", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  const result = await runNode(`${unavailableMachine(randomUUID())}
    const dir = ${JSON.stringify(dataDir)};
    const lease = acquireDataDirLease(dir);
    const file = join(dir, fs.readdirSync(dir).find(name => name.endsWith(".lease")));
    const record = JSON.parse(read(file, "utf8"));
    assert.equal(lease.release(), true);
    for (const mid of [null, "ab".repeat(32)]) {
      const planted = JSON.stringify({ ...record, mid, boot: "${randomUUID()}", pid: ${await exitedPid()} });
      fs.writeFileSync(file, planted);
      assert.equal(dataDirLeaseIsActive(dir), true);
      assert.throws(() => acquireDataDirLease(dir), /another machine/i);
      assert.ok(read(file, "utf8") === planted);
    }
  `);
  assert.equal(result.code, 0, result.stderr);
});

test("a live parent can delegate to a child with neither identity probe", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  const parent = await spawnHolder(dataDir, { printDelegation: true });
  t.after(() => killHard(parent.child));
  const result = await runNode(`${unavailableMachine(null)}
    const child = acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
    assert.equal(child.delegated, true);
    assert.equal(child.release(), true);
  `, parent.delegation);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(dataDirLeaseIsActive(dataDir), true);
});
