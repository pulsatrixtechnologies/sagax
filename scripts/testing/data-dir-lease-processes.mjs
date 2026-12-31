import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";

export const MODULE_URL = new URL("../../electron/data-dir-lease.mjs", import.meta.url).href;

export function runNode(source, environment = {}, t) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "--eval", source], {
      env: { ...process.env, ...environment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    t?.after(() => killHard(child));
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

export async function exitedPid() {
  const child = spawn(process.execPath, ["--eval", "process.exit(0)"], { stdio: "ignore" });
  const pid = child.pid;
  assert.ok(pid);
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return pid;
}

export async function killHard(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.kill("SIGKILL");
  await closed;
}

/** A live process that holds no lease: its pid answers kill(pid, 0). */
export function liveSleeper(t) {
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
export async function spawnHolder(dataDir, { env = {}, freeze = false, printDelegation = false, t } = {}) {
  const child = spawn(process.execPath, ["--input-type=module", "--eval", `
    const { writeSync } = await import("node:fs");
    const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
    const lease = acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
    const delegation = ${printDelegation} ? lease.utilityServerLeaseEnvironment() : {};
    writeSync(1, JSON.stringify({ ready: true, delegation }) + "\\n");
    if (${freeze}) for (;;) {}
    setInterval(() => {}, 1_000);
  `], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  // Register before waiting for readiness, which may itself time out.
  t?.after(() => killHard(child));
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
export function olderThanThisProcess() {
  return Date.now() - Math.floor(process.uptime() * 1000) - 60_000;
}

/** The server's runtime database, created and closed: nobody holds it. */
export function closedRuntimeDatabase(dataDir) {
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
export async function holdRuntimeDatabase(dataDir) {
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
export async function holdExclusive(dbPath) {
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

export function wmicAvailable() {
  if (process.platform !== "win32") return false;
  try {
    execFileSync("wmic", ["/?"], { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] });
    return true;
  } catch {
    return false;
  }
}
