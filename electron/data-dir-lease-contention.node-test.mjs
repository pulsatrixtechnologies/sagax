import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { MODULE_URL, exitedPid, killHard, liveSleeper, runNode, spawnHolder } from "../scripts/testing/data-dir-lease-processes.mjs";
import { acquireDataDirLease, closeHeldDirectoryLocks, dataDirLeaseIsActive } from "./data-dir-lease.mjs";

// #11353. Per-test after hooks run in registration order. Remove folders
// only after every holder and sleeper has stopped, even if removal fails.
const directories = [];
test.after(() => {
  for (const dir of directories) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function temporaryDirectory(t) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "lease-contention-"));
  directories.push(dataDir);
  t.after(() => closeHeldDirectoryLocks());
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
test("different known IDs protect the same host name even with a matching boot and a free lock", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  const sleeper = liveSleeper(t);
  // Supply both IDs so this exercises #7390 even on hosts without an ID file.
  const result = await runNode(`${identityProbes(randomUUID(), randomUUID())}
    const dir = ${JSON.stringify(dataDir)};
    const lease = acquireDataDirLease(dir);
    const file = join(dir, fs.readdirSync(dir).find(name => name.endsWith(".lease")));
    const base = JSON.parse(read(file, "utf8"));
    assert.ok(base.mid);
    assert.equal(lease.release(), true);
    for (const lock of [1, undefined]) {
      for (const pid of [${sleeper.pid}, ${await exitedPid()}]) {
        const planted = JSON.stringify({ ...base, mid: "ab".repeat(32), pid, lock });
        fs.writeFileSync(file, planted);
        assert.throws(() => acquireDataDirLease(dir), (error) => {
          assert.match(error.message, /already owned by a process on another machine/i);
          assert.ok(error.message.includes("delete " + JSON.stringify(file) + " and start again"));
          return true;
        });
        assert.equal(dataDirLeaseIsActive(dir), true);
        assert.ok(read(file, "utf8") === planted);
      }
    }
  `);
  assert.equal(result.code, 0, result.stderr);
});

test("a free macOS lock recovers a crashed owner's PID reused by another program", async (t) => {
  if (process.platform !== "darwin") return t.skip("macOS lock verdict");
  const { dataDir } = temporaryDirectory(t);
  const holder = await spawnHolder(dataDir);
  t.after(() => killHard(holder.child));
  await killHard(holder.child);
  const file = path.join(dataDir, readdirSync(dataDir).find(name => name.endsWith(".lease")));
  const base = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(base.lock, 1);
  // An unrelated live PID holds no lock. Both legacy and current records
  // must retain the pre-upgrade recovery rule on macOS.
  const sleeper = liveSleeper(t);
  for (const mid of [undefined, base.mid]) {
    writeFileSync(file, JSON.stringify({ ...base, pid: sleeper.pid, mid }));
    assert.equal(dataDirLeaseIsActive(dataDir), false);
    assert.equal(acquireDataDirLease(dataDir).release(), true);
  }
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
function identityProbes(boot, machine = null) {
  return `
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import cp from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import { join } from "node:path";
    const read = fs.readFileSync;
    const boot = ${JSON.stringify(boot)};
    const id = ${JSON.stringify(machine)};
    const unavailable = () => { throw new Error("probe unavailable"); };
    fs.readFileSync = (file, ...args) => {
      if (file === "/etc/machine-id") return id?.replaceAll("-", "") ?? unavailable();
      if (file === "/proc/sys/kernel/random/boot_id") return boot ?? unavailable();
      return read(file, ...args);
    };
    cp.execFileSync = (command) => {
      if (command === "/usr/sbin/sysctl") return boot ?? unavailable();
      if (id && command === "/usr/sbin/ioreg") return '"IOPlatformUUID" = "' + id + '"';
      if (id && command.endsWith("reg.exe")) return "MachineGuid REG_SZ " + id;
      return unavailable();
    };
    syncBuiltinESMExports();
    const { acquireDataDirLease, acquireDataDirLeaseForProcess, dataDirLeaseIsActive, setProcessIdentityProbesForTesting } =
      await import(${JSON.stringify(MODULE_URL)});
  `;
}

test("two unavailable machine IDs never authorize retirement of a live lease", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  // A real live owner holds the lock. A planted PID with a free lock
  // represents PID reuse on macOS, not contention.
  const result = await runNode(`${identityProbes(null)}
    const dir = ${JSON.stringify(dataDir)};
    const lease = acquireDataDirLease(dir);
    const file = join(dir, fs.readdirSync(dir).find(name => name.endsWith(".lease")));
    const planted = read(file, "utf8");
    assert.equal(JSON.parse(planted).mid, null);
    assert.equal(dataDirLeaseIsActive(dir), true);
    assert.throws(() => acquireDataDirLease(dir), /already using this data directory/i);
    assert.ok(read(file, "utf8") === planted);
    assert.equal(lease.release(), true);
  `);
  assert.equal(result.code, 0, result.stderr);
});

// A missing ID on either side must preserve host-name recovery. Otherwise
// a reboot strands servers without an ID file and any crash can strand Windows.
const boot = randomUUID();
for (const [scenario, oldBoot, newBoot, oldId, newId] of [
  ["same boot", boot, boot, null, null],
  ["different boot", boot, randomUUID(), null, null],
  ["reader lost its ID after reboot", boot, randomUUID(), randomUUID(), null],
  ["no boot or machine ID", null, null, null, null],
  ["reader regained its ID without a boot ID", null, null, null, randomUUID()],
]) {
  test("a killed owner is recoverable with a missing machine ID: " + scenario, async (t) => {
    const { dataDir } = temporaryDirectory(t);
    const writer = await runNode(`${identityProbes(oldBoot, oldId)}
      acquireDataDirLease(${JSON.stringify(dataDir)});
      // Windows cannot reliably report a self-SIGKILL to the parent.
      // Exit without releasing the lease and check the exact exit code.
      if (process.platform === "win32") process.exit(17);
      process.kill(process.pid, "SIGKILL");
    `);
    if (process.platform === "win32") assert.equal(writer.code, 17, writer.stderr);
    else assert.equal(writer.signal, "SIGKILL", writer.stderr);
    const file = path.join(dataDir, readdirSync(dataDir).find(name => name.endsWith(".lease")));
    const record = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(record.mid === null, oldId === null);
    assert.equal(record.boot, process.platform === "win32" ? null : oldBoot);
    const reader = await runNode(`${identityProbes(newBoot, newId)}
      const dir = ${JSON.stringify(dataDir)};
      assert.equal(dataDirLeaseIsActive(dir), false);
      assert.equal(acquireDataDirLease(dir).release(), true);
    `);
    assert.equal(reader.code, 0, reader.stderr);
  });
}

test("a live parent can delegate to a child with neither identity probe", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  const parent = await spawnHolder(dataDir, { printDelegation: true });
  t.after(() => killHard(parent.child));
  const result = await runNode(`${identityProbes(null)}
    const child = acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
    assert.equal(child.delegated, true);
    assert.equal(child.release(), true);
  `, parent.delegation);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(dataDirLeaseIsActive(dataDir), true);
});

// #7390. A shared image can give two live containers the same machine ID.
const initial = "pid:[4026531836]";
const container = "pid:[4026532202]";
for (const [writer, reader] of [[container, container], [initial, container], [container, initial], [null, initial], [initial, null]]) {
  test(`Linux image ID cannot retire a live remote owner (writer ${writer}, reader ${reader})`, async (t) => {
    const { dataDir } = temporaryDirectory(t);
    const sleeper = liveSleeper(t);
    const result = await runNode(`${identityProbes(randomUUID(), randomUUID())}
      Object.defineProperty(process, "platform", { value: "linux" });
      setProcessIdentityProbesForTesting({ pidNamespace: () => ${JSON.stringify(reader)} });
      const dir = ${JSON.stringify(dataDir)};
      const lease = acquireDataDirLease(dir);
      const file = join(dir, fs.readdirSync(dir).find(name => name.endsWith(".lease")));
      const record = JSON.parse(read(file, "utf8"));
      assert.ok(record.mid && record.boot);
      assert.equal(lease.release(), true);
      // A free local lock stands in for a volume that does not forward locks.
      const planted = JSON.stringify({ ...record, host: "remote.example", boot: "remote-boot",
        pid: ${sleeper.pid}, pidns: ${JSON.stringify(writer)} ?? undefined, start: undefined });
      fs.writeFileSync(file, planted);
      process.kill(${sleeper.pid}, 0);
      assert.throws(() => acquireDataDirLease(dir), (error) => {
        assert.match(error.message, /another machine.*remote[.]example/);
        assert.doesNotMatch(error.message, /this computer/);
        assert.match(error.message, /If Sagax is not running on another computer/);
        return true;
      });
      assert.equal(read(file, "utf8"), planted);
      assert.equal(dataDirLeaseIsActive(dir), true);
    `);
    assert.equal(result.code, 0, result.stderr);
  });
}

// #11349. A matching boot used to mask the host rename until the next restart.
for (const platform of new Set([process.platform, "linux", "darwin"])) {
  for (const child of [false, true]) {
    for (const reboot of [false, true]) {
      test(`${platform} renamed computer recovers its dead ${child ? "child" : "parent"} lease ${reboot ? "after reboot" : "without boot ID"}`, async (t) => {
        const { dataDir } = temporaryDirectory(t);
        const result = await runNode(`${identityProbes(reboot ? randomUUID() : null, randomUUID())}
          const dir = ${JSON.stringify(dataDir)};
          // Model a workstation even when CI itself runs in a container.
          Object.defineProperty(process, "platform", { value: "${platform}" });
          setProcessIdentityProbesForTesting({ pidNamespace: () => process.platform === "linux" ? "${initial}" : null });
          const first = acquireDataDirLease(dir);
          const name = fs.readdirSync(dir).find(name => name.endsWith(".lease"));
          const delegated = acquireDataDirLeaseForProcess(dir, { ...first.utilityServerLeaseEnvironment() });
          const subdir = fs.readdirSync(dir, { withFileTypes: true }).find(entry => entry.isDirectory()).name;
          const file = join(dir, ${child} ? subdir : "", name);
          const record = JSON.parse(read(file, "utf8"));
          assert.ok(record.mid);
          assert.equal(record.lock, 1);
          assert.equal(delegated.release(), true);
          assert.equal(first.release(), true);
          fs.writeFileSync(file, JSON.stringify({ ...record, host: "former.example",
            boot: ${reboot} ? "previous-boot" : null, pid: ${await exitedPid()} }));
          assert.equal(dataDirLeaseIsActive(dir), false);
          const parent = acquireDataDirLease(dir);
          const next = acquireDataDirLeaseForProcess(dir, { ...parent.utilityServerLeaseEnvironment() });
          assert.equal(JSON.parse(read(file, "utf8")).pid, process.pid);
          assert.equal(next.release(), true);
          assert.equal(parent.release(), true);
        `);
        assert.equal(result.code, 0, result.stderr);
      });
    }
  }
}

test("a held lock names the recorded host and distinguishes this computer", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  const result = await runNode(`${identityProbes(randomUUID(), randomUUID())}
    const dir = ${JSON.stringify(dataDir)};
    const lease = acquireDataDirLease(dir);
    const file = join(dir, fs.readdirSync(dir).find(name => name.endsWith(".lease")));
    const base = JSON.parse(read(file, "utf8"));
    assert.ok(base.mid);
    // Exercise the desktop dialog with the real refusal, without opening a window.
    const { showLeaseStartupError } = await import(new URL("./data-dir-lease-dialog.mjs", ${JSON.stringify(MODULE_URL)}));
    for (const mid of ["ab".repeat(32), base.mid]) {
      const planted = JSON.stringify({ ...base, host: "studio.example", mid });
      fs.writeFileSync(file, planted);
      assert.throws(() => acquireDataDirLease(dir), (error) => {
        const boxes = [];
        showLeaseStartupError({ showErrorBox: (...args) => boxes.push(args) }, error);
        assert.deepEqual(boxes, [["Sagax could not start safely", error.message]]);
        assert.match(error.message, /studio[.]example/);
        assert.equal(error.message.includes("this computer"), mid === base.mid);
        assert.doesNotMatch(error.message, /delete/i);
        return true;
      });
      assert.equal(read(file, "utf8"), planted);
    }
    fs.writeFileSync(file, JSON.stringify(base));
    assert.equal(lease.release(), true);
  `);
  assert.equal(result.code, 0, result.stderr);
});

test("acquisition clears earlier recovery records only for this lease", (t) => {
  const { dataDir } = temporaryDirectory(t);
  const first = acquireDataDirLease(dataDir);
  const name = readdirSync(dataDir).find(name => name.endsWith(".lease"));
  assert.equal(first.release(), true);
  const old = name + ".reap-" + randomUUID();
  const unrelated = "other.lease.reap-" + randomUUID();
  writeFileSync(path.join(dataDir, old), "");
  writeFileSync(path.join(dataDir, unrelated), "");
  // A failed contender must leave both generations for the active owner.
  const successor = old + "-" + "a".repeat(32);
  writeFileSync(path.join(dataDir, successor), "");
  const next = acquireDataDirLease(dataDir);
  assert.equal(readdirSync(dataDir).includes(successor), false);
  assert.equal(readdirSync(dataDir).includes(old), false);
  assert.equal(readdirSync(dataDir).includes(unrelated), true);
  writeFileSync(path.join(dataDir, old), "");
  writeFileSync(path.join(dataDir, successor), "");
  assert.throws(() => acquireDataDirLease(dataDir), { code: "SAGAX_LEASE_BUSY" });
  assert.equal(readdirSync(dataDir).includes(old), true);
  assert.equal(readdirSync(dataDir).includes(successor), true);
  assert.equal(next.release(), true);
});

test("startup names a live local recovery process after a host rename", async (t) => {
  const { dataDir } = temporaryDirectory(t);
  const sleeper = liveSleeper(t);
  const result = await runNode(`${identityProbes(randomUUID(), randomUUID())}
    const dir = ${JSON.stringify(dataDir)};
    const lease = acquireDataDirLease(dir);
    const file = join(dir, fs.readdirSync(dir).find(name => name.endsWith(".lease")));
    const base = JSON.parse(read(file, "utf8"));
    assert.equal(lease.release(), true);
    fs.writeFileSync(file, JSON.stringify({ ...base, pid: ${await exitedPid()} }));
    const recovery = { ...base, host: "former.example", pid: ${sleeper.pid},
      token: "${randomUUID()}", targetToken: base.token, lock: undefined, start: undefined };
    fs.writeFileSync(file + ".reap-" + base.token, JSON.stringify(recovery));
    assert.throws(() => acquireDataDirLease(dir), (error) => {
      assert.ok(error.message.includes("process " + recovery.pid + " on former.example (this computer)"));
      assert.doesNotMatch(error.message, /delete/i);
      return true;
    });
  `);
  assert.equal(result.code, 0, result.stderr);
});
