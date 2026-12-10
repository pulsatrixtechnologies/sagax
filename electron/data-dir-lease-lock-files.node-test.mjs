import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname, tmpdir, uptime as osUptime } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  acquireDataDirLease,
  acquireDataDirLeaseForProcess,
  dataDirLeaseIsActive,
  setProcessIdentityProbesForTesting,
} from "./data-dir-lease.mjs";

const MODULE_URL = new URL("./data-dir-lease.mjs", import.meta.url).href;
const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const LEASE_NAME = "openmausbot-server.lease";
const roots = [];

function temporaryDirectory(name = "data") {
  const root = mkdtempSync(path.join(tmpdir(), "omb-electron-lease-"));
  roots.push(root);
  const dataDir = path.join(root, name);
  mkdirSync(dataDir, { recursive: true });
  return { root, dataDir };
}

function delegationEntry(lease) {
  const entries = Object.entries(lease.utilityServerLeaseEnvironment());
  assert.equal(entries.length, 1);
  assert.match(entries[0][0], /INTERNAL.*LEASE/);
  assert.match(entries[0][1], /^v1:[1-9][0-9]*:[0-9a-f-]{36}$/);
  return entries[0];
}

function runNode(source, environment = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "--eval", source], {
      env: { ...process.env, ...environment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

async function exitedPid() {
  const child = spawn(process.execPath, ["--eval", "process.exit(0)"], { stdio: "ignore" });
  const pid = child.pid;
  assert.ok(pid);
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return pid;
}

async function killHard(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.kill("SIGKILL");
  await closed;
}

/** A live process that holds no lease: its pid answers kill(pid, 0). */
function liveSleeper(t) {
  const sleeper = spawn(process.execPath, ["--eval", "setInterval(() => {}, 1_000);"], { stdio: "ignore" });
  assert.ok(sleeper.pid);
  t.after(() => killHard(sleeper));
  return sleeper;
}

/**
 * A real lease holder in its own process. `freeze` blocks its event loop
 * once it holds the lease, like a server stuck in synchronous work; the
 * delegation environment is printed for a desktop parent's utility child.
 */
async function spawnHolder(dataDir, { env = {}, freeze = false, printDelegation = false } = {}) {
  const child = spawn(process.execPath, ["--input-type=module", "--eval", `
    const { writeSync } = await import("node:fs");
    const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
    const lease = acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
    const delegation = ${printDelegation} ? lease.utilityServerLeaseEnvironment() : {};
    writeSync(1, JSON.stringify({ ready: true, delegation }) + "\\n");
    if (${freeze}) for (;;) {}
    setInterval(() => {}, 1_000);
  `], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const line = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`lease holder exited (${code}): ${stderr}`)));
    child.stdout.once("data", resolve);
  });
  child.removeAllListeners("exit");
  return { child, delegation: JSON.parse(line).delegation };
}

/** A millisecond timestamp strictly before this process started. */
function olderThanThisProcess() {
  return Date.now() - Math.floor(process.uptime() * 1000) - 60_000;
}

/** The server's runtime database, created and closed: nobody holds it. */
function closedRuntimeDatabase(dataDir) {
  const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync;
  assert.equal(typeof DatabaseSync, "function");
  const db = new DatabaseSync(path.join(dataDir, "runtime.db"));
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("CREATE TABLE IF NOT EXISTS kept (id INTEGER)");
  db.close();
}

/** Wait until a child prints `ready`. */
function readyChild(child) {
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`holder exited (${code}): ${stderr}`)));
    child.stdout.once("data", (chunk) => {
      child.removeAllListeners("exit");
      resolve(String(chunk));
    });
  });
}

/** A live process that keeps the runtime database open in WAL mode and idle. */
async function holdRuntimeDatabase(dataDir) {
  const dbPath = path.join(dataDir, "runtime.db");
  const child = spawn(process.execPath, ["--input-type=module", "--eval", `
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(${JSON.stringify(dbPath)});
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("CREATE TABLE IF NOT EXISTS kept (id INTEGER)");
    process.stdout.write("ready\\n");
    setInterval(() => {}, 1_000);
  `], { stdio: ["ignore", "pipe", "pipe"] });
  await readyChild(child);
  return child;
}

/** A live process that keeps an exclusive transaction open on one SQLite file. */
async function holdExclusive(dbPath) {
  const child = spawn(process.execPath, ["--input-type=module", "--eval", `
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(${JSON.stringify(dbPath)});
    db.exec("BEGIN EXCLUSIVE");
    process.stdout.write("ready\\n");
    setInterval(() => {}, 1_000);
  `], { stdio: ["ignore", "pipe", "pipe"] });
  await readyChild(child);
  return child;
}

/** Rewrite the lease record in place of its owner, the way another container would have written it. */
function reshapeRecord(dataDir, overrides) {
  const leasePath = path.join(dataDir, LEASE_NAME);
  const record = { ...JSON.parse(readFileSync(leasePath, "utf8")), ...overrides };
  rmSync(leasePath);
  writeFileSync(leasePath, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  return record;
}

function wmicAvailable() {
  if (process.platform !== "win32") return false;
  try {
    execFileSync("wmic", ["/?"], { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] });
    return true;
  } catch {
    return false;
  }
}

test.afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("an Electron parent delegates one child claim without releasing its own lease", async () => {
  const { dataDir } = temporaryDirectory();
  const parent = acquireDataDirLease(dataDir);
  const [environmentName, capability] = delegationEntry(parent);
  try {
    const result = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      const privateValue = process.env[${JSON.stringify(environmentName)}];
      const lease = acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
      process.stdout.write(JSON.stringify({
        delegated: lease.delegated,
        ownerPid: lease.ownerPid,
        consumed: process.env[${JSON.stringify(environmentName)}] === undefined,
        retainedByValue: Object.values(process.env).includes(privateValue),
        released: lease.release(),
      }));
    `, parent.utilityServerLeaseEnvironment());
    assert.deepEqual(
      { code: result.code, signal: result.signal, stderr: result.stderr },
      { code: 0, signal: null, stderr: "" },
    );
    const output = JSON.parse(result.stdout);
    assert.equal(output.delegated, true);
    assert.notEqual(output.ownerPid, parent.ownerPid);
    assert.equal(output.consumed, true);
    assert.equal(output.retainedByValue, false);
    assert.equal(output.released, true);
    assert.equal(result.stdout.includes(capability), false);
    assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  } finally {
    parent.release();
  }
});

test("an invalid child capability fails closed without acquisition or secret logging", async () => {
  const parentDirectory = temporaryDirectory("parent");
  const otherDirectory = temporaryDirectory("other");
  const parent = acquireDataDirLease(parentDirectory.dataDir);
  const [environmentName, capability] = delegationEntry(parent);
  const replacement = capability.endsWith("0") ? "1" : "0";
  const invalidCapability = `${capability.slice(0, -1)}${replacement}`;
  try {
    const result = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      try {
        acquireDataDirLeaseForProcess(${JSON.stringify(otherDirectory.dataDir)});
        process.stdout.write(JSON.stringify({ acquired: true }));
      } catch (error) {
        process.stdout.write(JSON.stringify({
          error: String(error?.message ?? error),
          consumed: process.env[${JSON.stringify(environmentName)}] === undefined,
        }));
      }
    `, { [environmentName]: invalidCapability });
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), {
      error: "The Sagax desktop lease delegation is invalid; refusing to start to protect its state.",
      consumed: true,
    });
    assert.equal(result.stdout.includes(invalidCapability), false);
    assert.equal(result.stderr.includes(invalidCapability), false);
    assert.equal(readFileSync(path.join(parentDirectory.dataDir, LEASE_NAME), "utf8").includes(capability), false);
    const standalone = acquireDataDirLease(otherDirectory.dataDir);
    assert.equal(standalone.release(), true);
  } finally {
    parent.release();
  }
});

test("a standalone contender cannot enter the same directory as the Electron parent", async () => {
  const { dataDir } = temporaryDirectory();
  const parent = acquireDataDirLease(dataDir);
  try {
    const result = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      try {
        acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)}, {});
        process.stdout.write(JSON.stringify({ acquired: true }));
      } catch (error) {
        process.stdout.write(JSON.stringify({ error: String(error?.message ?? error) }));
      }
    `);
    assert.equal(result.stderr, "");
    assert.match(JSON.parse(result.stdout).error, /already using this data directory/i);
  } finally {
    parent.release();
  }
});

test("fallback children serialize and recover a predecessor that exited without release", async () => {
  const { dataDir } = temporaryDirectory();
  const parent = acquireDataDirLease(dataDir);
  const childEnvironment = parent.utilityServerLeaseEnvironment();
  const [environmentName] = delegationEntry(parent);
  const holder = spawn(process.execPath, ["--input-type=module", "--eval", `
    const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
    acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
    process.stdout.write("ready\\n");
    setInterval(() => {}, 1_000);
  `], { env: { ...process.env, ...childEnvironment }, stdio: ["ignore", "pipe", "pipe"] });
  holder.stdout.setEncoding("utf8");
  try {
    await new Promise((resolve, reject) => {
      holder.once("error", reject);
      holder.stdout.once("data", (chunk) => chunk.includes("ready") ? resolve() : reject(new Error(String(chunk))));
    });
    assert.throws(
      () => parent.release(),
      /previous server process .* still shutting down/i,
    );

    const blocked = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      try {
        acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
        process.stdout.write(JSON.stringify({ acquired: true }));
      } catch (error) {
        process.stdout.write(JSON.stringify({ error: String(error?.message ?? error) }));
      }
    `, childEnvironment);
    assert.match(JSON.parse(blocked.stdout).error, /already using this data directory/i);

    holder.kill("SIGKILL");
    await new Promise((resolve) => holder.once("close", resolve));

    const replacement = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      const lease = acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
      process.stdout.write(JSON.stringify({
        delegated: lease.delegated,
        consumed: process.env[${JSON.stringify(environmentName)}] === undefined,
        released: lease.release(),
      }));
    `, childEnvironment);
    assert.deepEqual(JSON.parse(replacement.stdout), { delegated: true, consumed: true, released: true });
    assert.equal(replacement.stderr, "");
  } finally {
    if (holder.exitCode === null && holder.signalCode === null) holder.kill("SIGKILL");
    parent.release();
  }
});

test("a new parent refuses to pass an orphaned live delegated child", async () => {
  const { dataDir } = temporaryDirectory();
  // The desktop parent in a process of its own, so its hard death ends its
  // directory lock as well: the primary record stays, its owner is gone.
  const parent = await spawnHolder(dataDir, { printDelegation: true });
  const child = await spawnHolder(dataDir, { env: parent.delegation });
  try {
    await killHard(parent.child);
    assert.throws(
      () => acquireDataDirLease(dataDir),
      /previous server process .* still shutting down/i,
    );
  } finally {
    await killHard(child.child);
    // A fresh claimant safely retires both stale records and performs final cleanup.
    const recovered = acquireDataDirLease(dataDir);
    recovered.release();
  }
});

test("a crashed stale-lease reaper can be succeeded without concurrent ownership", async () => {
  const { dataDir } = temporaryDirectory();
  const deadOwnerPid = await exitedPid();
  const deadReaperPid = await exitedPid();
  const ownerToken = randomUUID();
  const reaperToken = randomUUID();
  const leasePath = path.join(dataDir, LEASE_NAME);
  const owner = {
    version: 1,
    pid: deadOwnerPid,
    host: hostname(),
    token: ownerToken,
    createdAt: Date.now() - 2_000,
  };
  const reaper = {
    version: 1,
    pid: deadReaperPid,
    host: hostname(),
    token: reaperToken,
    createdAt: Date.now() - 1_000,
    targetToken: ownerToken,
  };
  writeFileSync(leasePath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });
  writeFileSync(`${leasePath}.reap-${ownerToken}`, `${JSON.stringify(reaper)}\n`, { mode: 0o600 });

  const lease = acquireDataDirLease(dataDir);
  try {
    assert.equal(lease.ownerPid, process.pid);
    const successor = createHash("sha256").update(reaperToken).digest("hex").slice(0, 32);
    const record = JSON.parse(readFileSync(`${leasePath}.reap-${ownerToken}-${successor}`, "utf8"));
    assert.equal(record.targetToken, ownerToken);
    assert.equal(record.pid, process.pid);
  } finally {
    lease.release();
  }
});

test("a foreign-host owner fails closed and identifies the preserved lease record", async () => {
  const { dataDir } = temporaryDirectory();
  const leasePath = path.join(dataDir, LEASE_NAME);
  const owner = {
    version: 1,
    pid: await exitedPid(),
    host: hostname() === "other-host.example" ? "another-host.example" : "other-host.example",
    token: randomUUID(),
    createdAt: Date.now(),
  };
  writeFileSync(leasePath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });

  assert.throws(
    () => acquireDataDirLease(dataDir),
    (error) => {
      assert.match(error.message, /owned by a process on another machine/i);
      assert.ok(error.message.includes(JSON.stringify(leasePath)));
      return true;
    },
  );
  assert.deepEqual(JSON.parse(readFileSync(leasePath, "utf8")), owner);
});

test("a foreign-host delegated child fails closed and identifies its preserved lease record", () => {
  const { dataDir } = temporaryDirectory();
  const childLeasePath = path.join(dataDir, ".openmausbot-server-child", LEASE_NAME);
  const child = {
    version: 1,
    pid: process.pid,
    host: hostname() === "other-host.example" ? "another-host.example" : "other-host.example",
    token: randomUUID(),
    createdAt: Date.now(),
  };
  mkdirSync(path.dirname(childLeasePath), { recursive: true });
  writeFileSync(childLeasePath, `${JSON.stringify(child)}\n`, { mode: 0o600 });

  assert.throws(
    () => acquireDataDirLease(dataDir),
    (error) => {
      assert.match(error.message, /delegated server on another machine/i);
      assert.ok(error.message.includes(JSON.stringify(childLeasePath)));
      return true;
    },
  );
  assert.deepEqual(JSON.parse(readFileSync(childLeasePath, "utf8")), child);
  assert.throws(() => readFileSync(path.join(dataDir, LEASE_NAME), "utf8"), /ENOENT/);
});

test("a foreign-host reaper fails closed and identifies its preserved recovery record", async () => {
  const { dataDir } = temporaryDirectory();
  const leasePath = path.join(dataDir, LEASE_NAME);
  const ownerToken = randomUUID();
  const owner = {
    version: 1,
    pid: await exitedPid(),
    host: hostname(),
    token: ownerToken,
    createdAt: Date.now() - 2_000,
  };
  const reaperPath = `${leasePath}.reap-${ownerToken}`;
  const reaper = {
    version: 1,
    pid: process.pid,
    host: hostname() === "other-host.example" ? "another-host.example" : "other-host.example",
    token: randomUUID(),
    createdAt: Date.now() - 1_000,
    targetToken: ownerToken,
  };
  writeFileSync(leasePath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });
  writeFileSync(reaperPath, `${JSON.stringify(reaper)}\n`, { mode: 0o600 });

  assert.throws(
    () => acquireDataDirLease(dataDir),
    (error) => {
      assert.match(error.message, /recovered on another machine/i);
      assert.ok(error.message.includes(JSON.stringify(reaperPath)));
      return true;
    },
  );
  assert.deepEqual(JSON.parse(readFileSync(leasePath, "utf8")), owner);
  assert.deepEqual(JSON.parse(readFileSync(reaperPath, "utf8")), reaper);
});

test("legacy data is moved before lease creation", () => {
  const root = mkdtempSync(path.join(tmpdir(), "omb-electron-legacy-"));
  roots.push(root);
  const legacyDataDir = path.join(root, ".opengrokbot");
  const dataDir = path.join(root, ".openmausbot");
  mkdirSync(legacyDataDir);
  writeFileSync(path.join(legacyDataDir, "keep-me.txt"), "kept");

  const lease = acquireDataDirLease(dataDir, { legacyDataDir });
  try {
    assert.equal(readFileSync(path.join(dataDir, "keep-me.txt"), "utf8"), "kept");
    assert.throws(() => readFileSync(path.join(legacyDataDir, "keep-me.txt")), /ENOENT/);
  } finally {
    lease.release();
  }
});

test("process entry API remains compatible with a standalone server", () => {
  const { dataDir } = temporaryDirectory();
  const environment = {};
  const lease = acquireDataDirLeaseForProcess(dataDir, environment);
  assert.equal(lease.delegated, false);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

/**
 * Read the lease record this build actually writes, so the boot-identity tests
 * assert against the real on-disk shape instead of a hand-copied duplicate.
 */
function recordWrittenByThisProcess(dataDir) {
  const lease = acquireDataDirLease(dataDir);
  const record = JSON.parse(readFileSync(path.join(dataDir, LEASE_NAME), "utf8"));
  lease.release();
  return record;
}

/**
 * A record as a build before the directory lock wrote it: no `lock` mark, so
 * only the record checks (boot, uptime, host name, pid identity) can settle
 * it. A planted record never stands for a live owner by itself: a live owner
 * holds the lock, which these tests take from a real process when they need one.
 */
function beforeTheLock(record) {
  const { lock: _lock, ...rest } = record;
  return rest;
}

function plantOwner(dataDir, overrides) {
  const leasePath = path.join(dataDir, LEASE_NAME);
  const owner = { ...beforeTheLock(recordWrittenByThisProcess(dataDir)), ...overrides };
  writeFileSync(leasePath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });
  return leasePath;
}

/** A record from before the lock naming another live process; no start time (this process's) to contradict it. */
function plantLiveOwnerBeforeTheLock(dataDir, pid, overrides = {}) {
  const { start: _start, ...record } = beforeTheLock(recordWrittenByThisProcess(dataDir));
  const leasePath = path.join(dataDir, LEASE_NAME);
  writeFileSync(leasePath, `${JSON.stringify({ ...record, pid, token: randomUUID(), ...overrides })}\n`, { mode: 0o600 });
  return leasePath;
}

test("a lease left behind by an earlier boot is retired even though its pid is live", (t) => {
  const { dataDir } = temporaryDirectory();
  if (recordWrittenByThisProcess(dataDir).boot === null) return t.skip("no boot identity on this platform");
  // The reported failure: a restart force-kills the desktop, the pid it
  // recorded is reused by a root-owned daemon on the next boot, and kill(0)
  // answers EPERM. Our own live pid reproduces that "owner looks alive" state
  // exactly, without depending on which daemon holds a recycled pid.
  plantOwner(dataDir, { boot: randomUUID(), pid: process.pid, token: randomUUID() });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

test("a live owner from the current boot still blocks a second instance", async (t) => {
  const { dataDir } = temporaryDirectory();
  const holder = await spawnHolder(dataDir);
  t.after(() => killHard(holder.child));
  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);

  // A record from before the lock whose pid is live (and not this process's) still blocks.
  const other = temporaryDirectory("other").dataDir;
  plantLiveOwnerBeforeTheLock(other, liveSleeper(t).pid);
  assert.throws(() => acquireDataDirLease(other), /already using this data directory/i);
});

test("a reaper from an earlier boot is succeeded even when its pid is live", (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.boot === null) return t.skip("no boot identity on this platform");
  const stale = { ...current, boot: randomUUID() };
  const leasePath = path.join(dataDir, LEASE_NAME);
  const reaper = { ...stale, token: randomUUID(), targetToken: stale.token };
  writeFileSync(leasePath, JSON.stringify(stale));
  writeFileSync(`${leasePath}.reap-${stale.token}`, JSON.stringify(reaper));

  const lease = acquireDataDirLease(dataDir);
  const successor = createHash("sha256").update(reaper.token).digest("hex").slice(0, 32);
  const record = JSON.parse(readFileSync(`${leasePath}.reap-${stale.token}-${successor}`, "utf8"));
  assert.equal(record.boot, current.boot);
  assert.equal(record.pid, process.pid);
  assert.equal(lease.release(), true);
});

test("a delegated child from an earlier boot cannot block a new parent", (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.boot === null) return t.skip("no boot identity on this platform");
  const childPath = path.join(dataDir, ".openmausbot-server-child", LEASE_NAME);
  mkdirSync(path.dirname(childPath));
  writeFileSync(childPath, JSON.stringify({ ...current, boot: randomUUID() }));

  const parent = acquireDataDirLease(dataDir);
  const child = acquireDataDirLeaseForProcess(dataDir, { ...parent.utilityServerLeaseEnvironment() });
  assert.equal(child.delegated, true);
  assert.equal(child.release(), true);
  assert.equal(parent.release(), true);
});

// ticket 270: macOS renames the host when it joins another network. A lease a
// crash left on one network looked like another machine's on the next, and the
// desktop refused to start until the person deleted the file by hand.
const renamedHost = (current) => (current.host === "Ryans-MacBook-Pro.local" ? "Ryans-MBP.lan" : "Ryans-MacBook-Pro.local");

test("a lease this computer left under its old hostname is recovered", async (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.boot === null) return t.skip("no boot identity on this platform");
  plantOwner(dataDir, { host: renamedHost(current), pid: await exitedPid(), token: randomUUID() });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(JSON.parse(readFileSync(path.join(dataDir, LEASE_NAME), "utf8")).host, hostname());
  assert.equal(lease.release(), true);
});

test("a delegated child this computer left under its old hostname cannot block a new parent", async (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.boot === null) return t.skip("no boot identity on this platform");
  const childPath = path.join(dataDir, ".openmausbot-server-child", LEASE_NAME);
  mkdirSync(path.dirname(childPath));
  writeFileSync(childPath, JSON.stringify({ ...current, host: renamedHost(current), pid: await exitedPid(), token: randomUUID() }));

  const parent = acquireDataDirLease(dataDir);
  const child = acquireDataDirLeaseForProcess(dataDir, { ...parent.utilityServerLeaseEnvironment() });
  assert.equal(child.delegated, true);
  assert.equal(child.release(), true);
  assert.equal(parent.release(), true);
});

// Another computer's boot, or this computer's earlier boot under another name:
// the two cannot be told apart, so both still fail closed. The message now says
// how to recover when no other computer shares the folder.
test("a lease under another name from another boot still fails closed, and says how to recover", async () => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  const foreign = { host: renamedHost(current), boot: randomUUID(), pid: await exitedPid(), token: randomUUID() };
  const leasePath = plantOwner(dataDir, foreign);
  const planted = JSON.parse(readFileSync(leasePath, "utf8"));
  assert.throws(() => acquireDataDirLease(dataDir), (error) => {
    assert.match(error.message, /already owned by a process on another machine/i);
    assert.ok(error.message.includes(`delete ${JSON.stringify(leasePath)} and start again`));
    return true;
  });
  assert.deepEqual(JSON.parse(readFileSync(leasePath, "utf8")), planted);
  rmSync(leasePath);

  const childPath = path.join(dataDir, ".openmausbot-server-child", LEASE_NAME);
  mkdirSync(path.dirname(childPath));
  writeFileSync(childPath, JSON.stringify({ ...current, ...foreign }));
  assert.throws(() => acquireDataDirLease(dataDir), (error) => {
    assert.match(error.message, /delegated server on another machine/i);
    assert.ok(error.message.includes(`delete ${JSON.stringify(childPath)} and start again`));
    return true;
  });
});

test("a lease recorded above the machine's current uptime is retired", () => {
  const { dataDir } = temporaryDirectory();
  // Windows has no boot session id, so a reboot is proven by the only
  // one-directional signal available: a since-boot clock cannot run backwards
  // within a single boot.
  plantOwner(dataDir, {
    boot: null,
    uptime: Math.floor(osUptime() * 1000) + 3_600_000,
    pid: process.pid,
    token: randomUUID(),
  });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

test("the contention error names the lease record so a stuck owner is recoverable", (t) => {
  const { dataDir } = temporaryDirectory();
  // Only a record the lock cannot settle may be a leftover: it names the file.
  const leasePath = plantLiveOwnerBeforeTheLock(dataDir, liveSleeper(t).pid);

  assert.throws(
    () => acquireDataDirLease(dataDir),
    (error) => {
      assert.ok(error.message.includes(JSON.stringify(leasePath)), error.message);
      return true;
    },
  );
});

test("a stale lease whose pid was recycled by a root-owned daemon no longer blocks startup", (t) => {
  const { dataDir } = temporaryDirectory();
  if (recordWrittenByThisProcess(dataDir).boot === null) return t.skip("no boot identity on this platform");
  // Root/container runners may be allowed to signal PID 1. Only run this
  // fixture when it reproduces the reported EPERM failure.
  try {
    process.kill(1, 0);
    return t.skip("this runner can signal PID 1");
  } catch (error) {
    assert.equal(error.code, "EPERM");
  }
  plantOwner(dataDir, { boot: randomUUID(), pid: 1, token: randomUUID() });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

test("boot identity does not weaken exclusion: only one of many live racers wins", async () => {
  const { dataDir } = temporaryDirectory();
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

test("a live but unrelated Windows pid reused within the same boot is treated as stale", async (t) => {
  if (process.platform !== "win32") return t.skip("Windows-only: wmic process-identity check");
  if (!wmicAvailable()) return t.skip("wmic is not available; the Windows process-identity check cannot be exercised");
  const { dataDir } = temporaryDirectory();
  const sibling = spawn(process.execPath, ["--eval", "setInterval(()=>{}, 1_000);"], { stdio: "ignore" });
  const siblingPid = sibling.pid;
  assert.ok(siblingPid);
  t.after(() => sibling.kill());
  // Give the sibling enough time to start so its CreationDate is unambiguously
  // later than the synthetic lease's createdAt, reproducing the same-boot
  // PID-reuse case from the issue.
  await new Promise((resolve) => setTimeout(resolve, 200));

  const leasePath = path.join(dataDir, LEASE_NAME);
  const stale = {
    version: 1,
    pid: siblingPid,
    host: hostname(),
    token: randomUUID(),
    createdAt: Date.now() - 60_000,
    boot: null,
    uptime: 0,
  };
  writeFileSync(leasePath, `${JSON.stringify(stale)}\n`, { mode: 0o600 });

  const lease = acquireDataDirLease(dataDir);
  try {
    assert.equal(lease.ownerPid, process.pid);
  } finally {
    lease.release();
  }
});

// 2026-10-13, production: a killed container left a lease naming pid 7; after the
// restart the container's own pid 7 was alive again and every start failed.
// The probes stand in for /proc on macOS and Windows; the real reads are
// exercised by the Linux test at the end. These records come from before the
// directory lock, so only the record checks can settle them.
function plantOver(dataDir, base, overrides) {
  writeFileSync(path.join(dataDir, LEASE_NAME), `${JSON.stringify({ ...beforeTheLock(base), ...overrides })}\n`, { mode: 0o600 });
}

function withIdentity(t, { ns, starts = {} }) {
  setProcessIdentityProbesForTesting({ pidNamespace: () => ns, processStart: (pid) => starts[pid] ?? null });
  t.after(() => setProcessIdentityProbesForTesting(null));
}

test("a lease from an earlier run of this container is retired even though its pid is live again", (t) => {
  withIdentity(t, { ns: "pid:[4026532002]", starts: { [process.pid]: 900 } });
  const { dataDir } = temporaryDirectory();
  assert.equal(recordWrittenByThisProcess(dataDir).pidns, "pid:[4026532002]");
  // #5961: the host name alone no longer retires an unmarked record from
  // another pid namespace. A fixed host name can run the old container and
  // the new one together. What retires the earlier run is the proof a dead
  // container leaves: the runtime database lock can be taken, and the record
  // is older than this process.
  closedRuntimeDatabase(dataDir);
  plantOwner(dataDir, {
    pid: process.pid,
    token: randomUUID(),
    pidns: "pid:[4026532001]",
    start: 12,
    createdAt: olderThanThisProcess(),
  });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  const written = JSON.parse(readFileSync(path.join(dataDir, LEASE_NAME), "utf8"));
  assert.equal(written.pidns, "pid:[4026532002]");
  assert.equal(written.start, 900);
  assert.equal(lease.release(), true);
});

test("a pid reused by another process in the same namespace no longer blocks startup", (t) => {
  const sleeper = liveSleeper(t);
  withIdentity(t, { ns: "pid:[4026532002]", starts: { [process.pid]: 900, [sleeper.pid]: 950 } });
  const { dataDir } = temporaryDirectory();
  plantOwner(dataDir, { pid: sleeper.pid, token: randomUUID(), pidns: "pid:[4026532002]", start: 12 });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.release(), true);
});

test("a record naming this very process's pid, in this pid space, is never read as alive", (t) => {
  if (process.platform === "win32") return t.skip("Windows answers pid reuse with the process creation time");
  // kill(pid, 0) on one's own pid always succeeds: the reported container's
  // replacement was pid 7, like the server killed before it.
  withIdentity(t, { ns: "pid:[4026532002]", starts: { [process.pid]: 900 } });
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  if (process.platform !== "linux" && base.boot === null) return t.skip("no boot identity on this platform");
  // even with a start time equal to this process's own
  plantOver(dataDir, base, { pid: process.pid, token: randomUUID(), pidns: "pid:[4026532002]", start: 900 });
  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.release(), true);
});

test("process identity does not weaken exclusion: a live owner still blocks", (t) => {
  const sleeper = liveSleeper(t);
  withIdentity(t, { ns: "pid:[4026532002]", starts: { [process.pid]: 900, [sleeper.pid]: 950 } });
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  // a live pid, same namespace, same start: alive
  plantOver(dataDir, base, { pid: sleeper.pid, token: randomUUID(), pidns: "pid:[4026532002]", start: 950 });
  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  // another container (another hostname) sharing the volume: no pid of it can
  // be checked from here, in either direction, so the verdict never depends on
  // which pid this namespace happens to hold: this process's own (the reported
  // case), another live one, or none. The same boot id still proves this
  // computer. Without a boot id (Windows), another hostname cannot be told
  // apart from another computer and still fails closed.
  for (const pid of [process.pid, sleeper.pid, 999_999]) {
    plantOver(dataDir, base, { pid, token: randomUUID(), pidns: "pid:[4026532001]", start: 12, host: `${hostname()}-sibling` });
    assert.throws(
      () => acquireDataDirLease(dataDir),
      base.boot === null ? /already owned by a process on another machine/i : /may already be using this data directory from another container \(process \d+ on .+-sibling\), which cannot be checked from here/i,
    );
  }
  // a record from an older build carries no identity: unchanged behaviour
  const { pidns: _ns, start: _start, ...legacy } = base;
  plantOver(dataDir, legacy, { pid: sleeper.pid, token: randomUUID() });
  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
});

test("a malformed pid namespace or start time fails closed", (t) => {
  withIdentity(t, { ns: "pid:[4026532002]" });
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  plantOver(dataDir, base, { pid: process.pid, token: randomUUID(), pidns: "../../etc" });
  assert.throws(() => acquireDataDirLease(dataDir), /lease is invalid/i);
  plantOver(dataDir, base, { pid: process.pid, token: randomUUID(), pidns: "pid:[1]", start: -1 });
  assert.throws(() => acquireDataDirLease(dataDir), /lease is invalid/i);
  plantOver(dataDir, base, { pid: process.pid, token: randomUUID(), lock: "yes" });
  assert.throws(() => acquireDataDirLease(dataDir), /lease is invalid/i);
});

test("Linux records the real pid namespace and start time, and a live sibling with another start is stale", async (t) => {
  if (process.platform !== "linux") return t.skip("Linux-only: /proc identity");
  const { dataDir } = temporaryDirectory();
  const record = recordWrittenByThisProcess(dataDir);
  assert.match(record.pidns, /^pid:\[\d+\]$/);
  assert.ok(Number.isSafeInteger(record.start));
  const sleeper = liveSleeper(t);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const stat = readFileSync(`/proc/${sleeper.pid}/stat`, "utf8");
  const start = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
  plantOver(dataDir, record, { pid: sleeper.pid, token: randomUUID(), start });
  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  plantOver(dataDir, record, { pid: sleeper.pid, token: randomUUID(), start: start + 1 });
  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.release(), true);
});

// 2026-11-30, production (#5950): a container stopped hard left a record naming
// pid 7 under its own host name; its replacement, a new container on the same
// volume under another host name and in another pid namespace, was pid 7 too,
// so kill(7, 0) answered for the reader and every start failed. Here the
// reader's own pid plays the reused pid 7, and the probes play the namespaces.
const DEAD_CONTAINER = "c0ffee5e1f01";
const OTHER_CONTAINER = { host: DEAD_CONTAINER, pidns: "pid:[4026532101]", start: 1234 };

function asReplacementContainer(t) {
  withIdentity(t, { ns: "pid:[4026532202]", starts: { [process.pid]: 98_765 } });
}

test("a hard-stopped container's lease never blocks its replacement, whatever its host name or pid", async (t) => {
  const { dataDir } = temporaryDirectory();
  if (recordWrittenByThisProcess(dataDir).boot === null) return t.skip("no boot identity on this platform");
  for (const shape of [
    { ...OTHER_CONTAINER, pid: process.pid }, // the reported record: another host name, this reader's own pid
    { ...OTHER_CONTAINER, pid: 999_999 }, // a pid nobody holds here
    { ...OTHER_CONTAINER, host: hostname(), pid: process.pid }, // the same container recreated
  ]) {
    const holder = await spawnHolder(dataDir);
    await killHard(holder.child);
    const left = reshapeRecord(dataDir, shape);
    asReplacementContainer(t);

    const lease = acquireDataDirLease(dataDir);
    assert.equal(lease.ownerPid, process.pid);
    assert.equal(left.lock, 1, "the record said its owner held the directory lock");
    const written = JSON.parse(readFileSync(path.join(dataDir, LEASE_NAME), "utf8"));
    assert.equal(written.lock, 1);
    assert.equal(written.pidns, "pid:[4026532202]");
    assert.equal(lease.release(), true);
    setProcessIdentityProbesForTesting(null);
  }
  // the lock file stays, empty and without a journal, for the next owner
  assert.equal(statSync(path.join(dataDir, `${LEASE_NAME}.lock`)).size, 0);
  assert.deepEqual(readdirSync(dataDir).filter((name) => name.includes("journal") || name.endsWith("-wal")), []);
});

test("a record shaped like the reported one, from before the lock, is refused as unknown rather than read through its pid", (t) => {
  // The build that wrote it held no lock, and no pid answers across
  // namespaces: a live sibling container would look exactly the same.
  asReplacementContainer(t);
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  if (base.boot === null) return t.skip("no boot identity on this platform");
  const leasePath = path.join(dataDir, LEASE_NAME);
  plantOver(dataDir, base, { ...OTHER_CONTAINER, pid: process.pid, token: randomUUID() });
  const planted = readFileSync(leasePath, "utf8");
  assert.throws(() => acquireDataDirLease(dataDir), (error) => {
    assert.match(error.message, new RegExp(`from another container \\(process ${process.pid} on ${DEAD_CONTAINER}\\)`));
    assert.ok(error.message.includes(`If no Sagax runs in another container on this volume, delete this lease record and start again: ${JSON.stringify(leasePath)}`));
    return true;
  });
  assert.equal(readFileSync(leasePath, "utf8"), planted);
});

test("a live server in a sibling container sharing the volume is refused at once", async (t) => {
  const { dataDir } = temporaryDirectory();
  const holder = await spawnHolder(dataDir);
  t.after(() => killHard(holder.child));
  // Its record as the sibling wrote it: another host name, another pid
  // namespace, and this reader's own pid. Only its lock can answer.
  const record = reshapeRecord(dataDir, { ...OTHER_CONTAINER, pid: process.pid });
  asReplacementContainer(t);

  const started = Date.now();
  assert.throws(() => acquireDataDirLease(dataDir), (error) => {
    assert.equal(error.message, `Sagax is already using this data directory (process ${process.pid} on ${DEAD_CONTAINER}). Close the other instance first.`);
    return true;
  });
  assert.ok(Date.now() - started < 5_000, "refused without waiting for anything to go stale");
  assert.deepEqual(JSON.parse(readFileSync(path.join(dataDir, LEASE_NAME), "utf8")), record);
  assert.equal(dataDirLeaseIsActive(dataDir), true);

  await killHard(holder.child);
  assert.equal(dataDirLeaseIsActive(dataDir), false);
  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.release(), true);
});

test("a holder that is frozen or stopped keeps the directory: nothing has to be refreshed", async (t) => {
  const { dataDir } = temporaryDirectory();
  // An event loop blocked for good, as by long synchronous work.
  const frozen = await spawnHolder(dataDir, { freeze: true });
  t.after(() => killHard(frozen.child));
  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  assert.equal(dataDirLeaseIsActive(dataDir), true);
  await killHard(frozen.child);

  if (process.platform === "win32") return;
  // A stopped process (a paused container freezes it the same way).
  const stopped = await spawnHolder(dataDir);
  t.after(() => killHard(stopped.child));
  stopped.child.kill("SIGSTOP");
  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  await killHard(stopped.child);
  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.release(), true);
});

test("a read-only check never creates the lock file", () => {
  const { dataDir } = temporaryDirectory();
  assert.equal(dataDirLeaseIsActive(dataDir), false);
  assert.equal(existsSync(path.join(dataDir, `${LEASE_NAME}.lock`)), false);
});

test("no other code names the lock file: only this module opens it, and backups skip it", () => {
  // #5961. The lock works only while one kind of code touches the file: this
  // module opens it, always through SQLite, and never unlinks it. Any other
  // shipped code that spells the lock file's name could open it with plain
  // file calls and drop this process's POSIX lock, or delete it, and a second
  // server could start. This guard fails the moment such a name appears in
  // shipped code. Test files may name it (they build the broken states);
  // documentation may name it (it tells operators which file to delete).
  // Both spellings the module's own comment carries: the file name, and the
  // lease name plus the suffix.
  const lockName = /openmausbot-server\.lease\.lock/;
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "build" || entry.name === "dist") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile()) continue;
      if (!/\.(?:mjs|cjs|js|ts|mts|cts)$/.test(entry.name)) continue;
      if (/\.(?:test|node-test)\.[cm]?[jt]s$/.test(entry.name)) continue;
      const relative = path.relative(ROOT, full).split(path.sep).join("/");
      if (relative === "electron/data-dir-lease.mjs") continue;
      const source = readFileSync(full, "utf8");
      for (const [index, line] of source.split("\n").entries()) {
        if (lockName.test(line)) offenders.push(`${relative}:${index + 1}`);
      }
    }
  };
  walk(ROOT);
  assert.deepEqual(offenders, [], "shipped code names the lock file; only data-dir-lease.mjs may open it (#5961)");
});

test("a marked record in this pid namespace is not removed while its pid and start time still match", (t) => {
  // #5961. The directory lock is free, so this process can take it. The record
  // is marked and names a live pid in this same namespace at that pid's start
  // time. A free lock used to count as "owner gone"; opening and closing the
  // lock file would then let a second server start. The pid and the start time
  // have to agree before the record is removed.
  const sleeper = liveSleeper(t);
  const ns = "pid:[4026532002]";
  withIdentity(t, { ns, starts: { [process.pid]: 900, [sleeper.pid]: 950 } });
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  if (base.boot === null) return t.skip("no boot identity on this platform");
  plantOver(dataDir, base, { pid: sleeper.pid, token: randomUUID(), pidns: ns, start: 950, lock: 1 });
  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
});

test("a marked record in this pid namespace is removed when that pid was reused", (t) => {
  const sleeper = liveSleeper(t);
  const ns = "pid:[4026532002]";
  withIdentity(t, { ns, starts: { [process.pid]: 900, [sleeper.pid]: 950 } });
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  if (base.boot === null) return t.skip("no boot identity on this platform");
  plantOver(dataDir, base, { pid: sleeper.pid, token: randomUUID(), pidns: ns, start: 12, lock: 1 });
  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.release(), true);
});

test("an unmarked record from another pid namespace under this host name is kept while the runtime database is open", async (t) => {
  // #5961. Same host name, other pid namespace, no lock mark: the host name
  // used to retire the record with no other check, so an old container and a
  // new one on a fixed host name could both run. A live server still has the
  // runtime database open, so the record stays.
  withIdentity(t, { ns: "pid:[4026532202]", starts: { [process.pid]: 98_765 } });
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  if (base.boot === null) return t.skip("no boot identity on this platform");
  const holder = await holdRuntimeDatabase(dataDir);
  t.after(() => killHard(holder));
  const leasePath = path.join(dataDir, LEASE_NAME);
  plantOver(dataDir, base, {
    pid: process.pid,
    token: randomUUID(),
    pidns: "pid:[4026532101]",
    start: 12,
    createdAt: olderThanThisProcess(),
  });
  const planted = readFileSync(leasePath, "utf8");
  assert.throws(() => acquireDataDirLease(dataDir), /another container|already using this data directory/i);
  assert.equal(readFileSync(leasePath, "utf8"), planted);
});

test("an unmarked record from another container is retired when the runtime database lock is free and the record predates this process", (t) => {
  // #5961. First start after a build that held no directory lock. The record
  // names another container on this same boot. Nothing has the runtime
  // database open, and the record is older than this process, so the old
  // server is gone and the record is retired instead of asking for a hand delete.
  withIdentity(t, { ns: "pid:[4026532202]", starts: { [process.pid]: 98_765 } });
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  if (base.boot === null) return t.skip("no boot identity on this platform");
  closedRuntimeDatabase(dataDir);
  plantOver(dataDir, base, {
    ...OTHER_CONTAINER,
    pid: process.pid,
    token: randomUUID(),
    createdAt: olderThanThisProcess(),
  });
  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  const mode = process.getBuiltinModule("node:sqlite").DatabaseSync;
  const db = new mode(path.join(dataDir, "runtime.db"), { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
  } finally {
    db.close();
  }
  assert.equal(lease.release(), true);
});

test("an unmarked record written after this process started is not retired on a free runtime database", (t) => {
  withIdentity(t, { ns: "pid:[4026532202]", starts: { [process.pid]: 98_765 } });
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  if (base.boot === null) return t.skip("no boot identity on this platform");
  closedRuntimeDatabase(dataDir);
  const leasePath = path.join(dataDir, LEASE_NAME);
  plantOver(dataDir, base, { ...OTHER_CONTAINER, pid: process.pid, token: randomUUID() });
  const planted = readFileSync(leasePath, "utf8");
  assert.throws(() => acquireDataDirLease(dataDir), /another container/i);
  assert.equal(readFileSync(leasePath, "utf8"), planted);
});

test("a dead lease whose directory lock stays busy names the lock file and why", async (t) => {
  // #5961. A filesystem that does not drop locks when a process ends leaves
  // the directory lock busy after the owner is gone. The refusal used to name
  // no file. It names the lock file and the record to delete.
  const { dataDir } = temporaryDirectory();
  const base = recordWrittenByThisProcess(dataDir);
  if (base.boot === null) return t.skip("no boot identity on this platform");
  const leasePath = path.join(dataDir, LEASE_NAME);
  const lockFile = path.join(dataDir, `${LEASE_NAME}.lock`);
  const holder = await holdExclusive(lockFile);
  t.after(() => killHard(holder));
  plantOver(dataDir, base, { pid: await exitedPid(), token: randomUUID(), boot: randomUUID(), lock: 1 });
  assert.throws(() => acquireDataDirLease(dataDir), (error) => {
    assert.match(error.message, /cannot trust directory locks on this filesystem/i);
    assert.match(error.message, /lock did not end with the process/i);
    assert.ok(error.message.includes(JSON.stringify(lockFile)));
    assert.ok(error.message.includes(JSON.stringify(leasePath)));
    return true;
  });
});
