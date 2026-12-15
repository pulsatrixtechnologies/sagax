import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, readlinkSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname, uptime } from "node:os";
import { dirname, join } from "node:path";
import { readMachineId } from "./data-dir-lease-machine.mjs";
import { dataFormatRefusal } from "./data-format.mjs";
import { windowsLeaseReadMessage, withWindowsLeaseAclRepair } from "./windows-lease-permissions.mjs";

const LEASE_NAME = "openmausbot-server.lease";
const DELEGATED_CHILD_DIR = ".openmausbot-server-child";
// This is an internal, parent-to-utility-process capability. Callers must get
// it from utilityServerLeaseEnvironment(); neither its name nor its token is part
// of the public configuration surface.
const CHILD_LEASE_ENV = "OPENMAUSBOT_INTERNAL_DATA_DIR_LEASE";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_PID = 0x7fffffff;
const MAX_BOOT_ID = 128;
const MACHINE_ID = /^[0-9a-f]{1,64}$/;
const MAX_REAPER_GENERATIONS = 128;

export class DataDirLeaseError extends Error {
  name = "DataDirLeaseError";
}

function leaseError(message, cause) {
  return Object.assign(new DataDirLeaseError(message), { cause });
}

function busyLease(message) {
  return Object.assign(leaseError(message), { code: "SAGAX_LEASE_BUSY" });
}

/**
 * A refusal a person can act on: the files it is about, the reason, and what
 * to do (#5961 point 5). `code` separates it from a plain busy: a live owner
 * is refused by the holder's own lock and recovers with it, while this
 * filesystem can never release a lock, so the record decides.
 */
function filesystemLease(message) {
  return Object.assign(leaseError(message), { code: "SAGAX_LEASE_FILESYSTEM" });
}

function isPid(value) {
  return Number.isInteger(value) && value > 0 && value <= MAX_PID;
}

/**
 * A pid does not identify a process across a reboot. The kernel restarts pid
 * allocation, so the low pid a login-item launch recorded is typically reused
 * by a root-owned daemon on the next boot; process.kill(pid, 0) then answers
 * EPERM, which reads as alive, and the desktop refuses to start forever with
 * no instance for anyone to close. Recording which boot wrote the lease turns
 * that guess into proof.
 *
 * Both signals below may only ever prove a lease DEAD, never alive, and both
 * are exact rather than heuristic: a wrong "stale" verdict would let two
 * instances share one data directory, which is the harm this module exists to
 * prevent. Nothing here is derived from the wall clock, which NTP can move.
 */
let cachedBootSession;

function runIdentityProbe(command, args) {
  return execFileSync(command, args, {
    encoding: "utf8", timeout: 5_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
  });
}

function readBootSession() {
  try {
    if (process.platform === "linux") {
      return normalizeBootId(readFileSync("/proc/sys/kernel/random/boot_id", "utf8"));
    }
    if (process.platform === "darwin") {
      return normalizeBootId(runIdentityProbe("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"]));
    }
  } catch {
    // A missing boot ID cannot establish local ownership or prove a reboot.
  }
  return null;
}

function normalizeBootId(value) {
  const id = String(value).trim();
  return id.length > 0 && id.length <= MAX_BOOT_ID && !/[^0-9A-Za-z:_.-]/.test(id) ? id : null;
}

/** Stable for one boot; Windows has no equivalent, so it reports null there. */
function bootSession() {
  if (cachedBootSession === undefined) cachedBootSession = readBootSession();
  return cachedBootSession;
}

let cachedMachineId;

function machineId() {
  if (cachedMachineId === undefined) cachedMachineId = readMachineId(runIdentityProbe);
  return cachedMachineId;
}

function isMachineIdentity(value) {
  return value === null || (typeof value === "string" && MACHINE_ID.test(value));
}

function uptimeMs() {
  const seconds = uptime();
  return Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds * 1000) : 0;
}

function isBootIdentity(value) {
  return value === null || (typeof value === "string" && normalizeBootId(value) === value);
}

function ownerPredatesThisBoot(owner) {
  const current = bootSession();
  if (current !== null && typeof owner.boot === "string") return owner.boot !== current;
  // Without a boot id, a since-boot clock is still one-directional: it cannot
  // run backwards within a single boot, so a larger recorded value can only
  // have been written before a reboot.
  if (Number.isInteger(owner.uptime)) return uptimeMs() < owner.uptime;
  // A record written by an older build carries neither signal. Treating it as
  // current preserves the previous behaviour exactly.
  return false;
}

/**
 * Linux process identity beyond the pid (2026-10-13, production: a container killed
 * mid-run left a lease naming pid 7; the restarted container's own pid 7 was
 * alive again, so every start failed with DataDirLeaseError and the container
 * restart-looped). The boot id cannot tell those apart: every container on a
 * host shares the host kernel's boot id. Two exact facts can:
 *
 * - `pidns`: the pid namespace the owner ran in (/proc/self/ns/pid). A pid is
 *   only meaningful inside its namespace, and each container start gets a new
 *   one. Containers can share a host name and a volume while both are
 *   running. Only a marked record and a working directory lock can settle
 *   ownership across namespaces within a boot.
 * - `start`: the owner's start time in clock ticks since boot
 *   (/proc/<pid>/stat field 22). Within one namespace and one boot, a live pid
 *   whose start differs is a different process that reused the pid.
 *
 * Like the boot checks, these only ever prove an owner DEAD, never alive, and
 * Linux records without a verifiable namespace cannot rely on a local pid.
 */
const PID_NAMESPACE = /^pid:\[\d{1,20}\]$/;

function readPidNamespace() {
  if (process.platform !== "linux") return null;
  try {
    const value = readlinkSync("/proc/self/ns/pid");
    return PID_NAMESPACE.test(value) ? value : null;
  } catch {
    return null;
  }
}

function readProcessStart(pid) {
  if (process.platform !== "linux") return null;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // The command name (field 2) may hold spaces and parentheses: fields are
    // counted from the last ")". Field 3 is rest[0], so field 22 is rest[19].
    const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const start = Number(rest[19]);
    return Number.isSafeInteger(start) && start >= 0 ? start : null;
  } catch {
    return null;
  }
}

let identityProbes = { pidNamespace: readPidNamespace, processStart: readProcessStart };
let cachedPidNamespace;

/** Tests only: stand in for /proc on platforms that have none. */
export function setProcessIdentityProbesForTesting(probes) {
  identityProbes = probes ? { pidNamespace: probes.pidNamespace ?? readPidNamespace, processStart: probes.processStart ?? readProcessStart } : { pidNamespace: readPidNamespace, processStart: readProcessStart };
  cachedPidNamespace = undefined;
}

function pidNamespace() {
  if (cachedPidNamespace === undefined) {
    const value = identityProbes.pidNamespace();
    cachedPidNamespace = typeof value === "string" && PID_NAMESPACE.test(value) ? value : null;
  }
  return cachedPidNamespace;
}

/** This process's identity fields, present only where they can be read. */
function processIdentity() {
  const ns = pidNamespace();
  if (ns === null) return {};
  const start = identityProbes.processStart(process.pid);
  return { pidns: ns, ...(Number.isSafeInteger(start) && start >= 0 ? { start } : {}) };
}

/**
 * The directory lock (2026-11-30, production: a container stopped hard left a
 * lease naming pid 7; its replacement, in a new container under another host
 * name and pid namespace, was pid 7 itself, so kill(7, 0) answered for the
 * reader and every start failed until the record was moved aside by hand).
 *
 * No pid answers across pid namespaces, in either direction. A lock the kernel
 * ends with its process does. The owner keeps an exclusive SQLite transaction
 * open on `<lease>.lock` for as long as it holds the lease: a POSIX record lock
 * (fcntl) on Linux and macOS, LockFileEx on Windows. That lock
 * - ends when the process ends, however it ends (a hard kill included), and is
 *   never inherited by a child process (Windows may let it go a moment late:
 *   the claimant's short wait covers that, or the next start does);
 * - stays held while its process lives but does nothing: an event loop frozen
 *   for minutes, a paused container, a stopped process. Nothing is refreshed,
 *   so nothing can go stale while the owner lives;
 * - is seen by every process on the same kernel through the same file, so two
 *   containers sharing a volume on one machine see each other's lock.
 * A claimant takes the lock before anything else: a live owner is refused at
 * once, whatever its pid, host name or namespace. A record marked `lock` was
 * written while its owner held the lock, and is unlinked before the owner lets
 * it go; so while this process holds the lock, or a probe finds it free, that
 * owner is gone. Inside one pid namespace that verdict is not enough on its
 * own: the pid and its start time still have to agree the owner is gone, so a
 * lock dropped by a plain open and close of the lock file cannot pass a live
 * owner for a dead one. After sameMachine excludes conflicting IDs,
 * lockSeenHere still checks whether this kernel can see the lock.
 *
 * The lock file is never unlinked (a new file would be another lock) and never
 * opened outside SQLite: closing any other descriptor on it would drop this
 * process's POSIX lock. Backups skip it like every `openmausbot-server.lease.*`.
 * The transaction never writes, so the file stays empty and has no journal.
 */
const LOCK_SUFFIX = ".lock";
/** The record field value saying its owner held the directory lock. */
const DIRECTORY_LOCK = 1;
/** Rides out a concurrent read-only probe; a live owner holds the lock for good. */
const LOCK_WAIT_MS = 500;
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
/** Open lock connections, kept reachable so a collected handle never lets a lock go. */
const heldLocks = new Set();
/** Tokens of the leases this process holds now. */
const liveTokens = new Set();
let sqliteModule;
/** What this process learned of the directory lock: a reason once, and one log line each. */
const lockFailures = new Map();
const lockFailureLines = new Set();

function databaseSync() {
  if (sqliteModule === undefined) {
    try {
      sqliteModule = process.getBuiltinModule?.("node:sqlite") ?? null;
    } catch {
      sqliteModule = null;
    }
  }
  return typeof sqliteModule?.DatabaseSync === "function" ? sqliteModule.DatabaseSync : null;
}

function lockPathFor(leasePath) {
  return `${leasePath}${LOCK_SUFFIX}`;
}

/** Why a lock cannot be taken, in the module's own words, or null when it is busy. */
function lockFailureReason(error) {
  if (lockIsBusy(error)) return null;
  switch (error?.code) {
    case "EPERM":
    case "EACCES":
      return "another account owns the lock file";
    case "EMFILE":
    case "ENFILE":
      return "this process has no free file descriptor for it";
    case "ENOTDIR":
    case "EISDIR":
    case "ENAMETOOLONG":
    case "ENOMEM":
      return "the path cannot hold it";
    case "ERR_SQLITE_ERROR": {
      // SQLite errors carry their own code (26: not a database) and message.
      const message = String(error?.message ?? error);
      if (Number(error?.errcode) === 26 || /is not a database/i.test(message)) return "the lock file is not a database";
      return `SQLite cannot open it (${message.slice(0, 200)})`;
    }
    default:
      return String(error?.message ?? error).slice(0, 200) || "unknown reason";
  }
}

function lockIsBusy(error) {
  const code = Number(error?.errcode) & 0xff;
  return code === SQLITE_BUSY || code === SQLITE_LOCKED;
}

/**
 * The filesystem lock probe (2026-12-14, #5961 point 5). On some network
 * shares no lock works: a live owner's lock cannot be seen and a dead one
 * never lifts, so the record alone decides and a dead lease blocks every
 * start with a message that names no file. The probe answers for the
 * filesystem under a lock file: `false` when its locks do not work, `true`
 * when they do, and `undefined` while the filesystem cannot be told (no
 * answer, or an answer that names nothing). Tests stand in for a share whose
 * lock answers ENOTSUP.
 */
let filesystemLockProbe = () => undefined;

/** Tests only: stand in for the filesystem's lock answer. Pass null to restore. */
export function setFilesystemLockProbesForTesting(probes) {
  filesystemLockProbe = probes?.canLock ?? (() => undefined);
  filesystemAnswers.clear();
}

function closeQuietly(db) {
  try {
    db?.close();
  } catch {
    // Already closed.
  }
}

function releaseDirectoryLock(db) {
  heldLocks.delete(db);
  closeQuietly(db);
}

/**
 * A lock that cannot be taken for any reason other than "busy" leaves the
 * server running on the record protocol alone, as before the lock (#5961).
 * That is now said once per run: the same reason for the same lease makes one
 * line, another reason its own line. No line names the data directory or the
 * account, so it is safe for the server's log.
 */
function noteDirectoryLockFailure(path, reason) {
  const seen = lockFailures.get(path);
  if (seen === reason) return;
  lockFailures.set(path, reason);
  const line = `[data-dir-lease] Sagax runs without its directory lock (${reason}); the data-directory lease record alone decides who holds the directory.`;
  if (lockFailureLines.has(line)) return;
  lockFailureLines.add(line);
  console.warn(line);
}

/** What this process learned of whether locks work, per lock file: true or false. */
const filesystemAnswers = new Map();

/**
 * The open lock connection, "busy" when a live process holds the lock, or
 * null when no lock can be taken here (no SQLite, a file that cannot be
 * locked): the record protocol alone then applies, as before the lock. Every
 * such case is reported once through noteDirectoryLockFailure().
 */
function takeDirectoryLock(leasePath) {
  const DatabaseSync = databaseSync();
  if (!DatabaseSync) {
    noteDirectoryLockFailure(leasePath, "this build has no SQLite module");
    return null;
  }
  let db;
  try {
    db = new DatabaseSync(lockPathFor(leasePath));
    db.exec(`PRAGMA busy_timeout = ${LOCK_WAIT_MS}`);
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    closeQuietly(db);
    if (lockIsBusy(error)) return "busy";
    const reason = lockFailureReason(error);
    noteDirectoryLockFailure(leasePath, reason);
    return null;
  }
  // A lock taken without a complaint is the filesystem's answer: locks work
  // on it, and it is then never asked again. When they do not (a share that
  // drops every lock, or one the probe says so about) the holder is not
  // protected and the record alone decides, said once. A filesystem that
  // cannot be told keeps the lock as it is.
  const lockPath = lockPathFor(leasePath);
  if (filesystemCanLock(lockPath) === false) {
    releaseDirectoryLock(db);
    noteDirectoryLockFailure(leasePath, "the filesystem does not hold locks");
    return null;
  }
  filesystemAnswers.set(lockPath, true);
  heldLocks.add(db);
  return db;
}

/**
 * "held", "free", or null when it cannot be told (no SQLite, no lock file, a
 * file that is not a lock). Read-only: it never creates the file, and its
 * shared read lasts a moment, which a claimant's busy wait rides out.
 */
function probeDirectoryLock(leasePath) {
  const DatabaseSync = databaseSync();
  const path = lockPathFor(leasePath);
  if (!DatabaseSync || !existsSync(path)) return null;
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    return "free";
  } catch (error) {
    return lockIsBusy(error) ? "held" : null;
  } finally {
    closeQuietly(db);
  }
}

/** Whether this kernel sees the owner's lock: the same boot id, or without one (Windows) the same host name. */
function lockSeenHere(owner) {
  const boot = bootSession();
  return boot !== null ? owner.boot === boot : owner.host === hostname();
}

/** This process and the record share one pid namespace, so the pid can be checked. */
function samePidNamespace(owner) {
  const ns = pidNamespace();
  return ns !== null && owner.pidns === ns;
}

/**
 * true: alive, false: gone, undefined: the lock cannot tell.
 * A free lock removes a marked record only when the pid cannot be checked
 * from here. Inside one pid namespace the pid and its start time decide,
 * because a free lock can also mean some code opened and closed the lock file.
 */
function lockVerdict(owner, lock) {
  if (lock === "held") return true;
  if ((lock === "ours" || lock === "free") && owner.lock === DIRECTORY_LOCK && lockSeenHere(owner)) {
    if (samePidNamespace(owner)) return undefined;
    return false;
  }
  return undefined;
}

/**
 * Whether locks work on the filesystem under this lock file (#5961 point 5).
 * The claimant's own attempt to take the lock answers it first: the error a
 * filesystem without working locks answers with (ENOTSUP on some network
 * shares) says locks do not work there, and an answer that names nothing is
 * not one. A lock taken and kept answers the same way from the side that
 * took it: locks work, and it is then never asked again. The filesystem is
 * asked once per lock file, then remembered: true, false, or undefined while
 * it cannot be told.
 */
function filesystemCanLock(lockPath) {
  const seen = filesystemAnswers.get(lockPath);
  if (seen !== undefined) return seen;
  let answer;
  try {
    const value = filesystemLockProbe(lockPath);
    answer = value === true || value === false ? value : undefined;
  } catch (error) {
    // An error naming its kind (a code) is the filesystem's answer: locks do
    // not work on it. An error that says nothing (an absent probe) is not.
    answer = error instanceof Error && typeof error.code === "string" && error.code.length > 0 ? false : undefined;
  }
  if (answer !== undefined) filesystemAnswers.set(lockPath, answer);
  return answer;
}

/** A local pid cannot settle ownership if either Linux namespace is unknown. */
function ownerPidIsUnverifiable(owner) {
  const ns = pidNamespace();
  if (ns === null && owner.pidns === undefined && process.platform !== "linux") return false;
  return ns === null || ns !== owner.pidns;
}

/** Same namespace, and the live pid started at another time: another process reused it. */
function ownerStartDiffers(owner) {
  if (typeof owner.pidns !== "string" || owner.pidns !== pidNamespace() || !Number.isSafeInteger(owner.start)) return false;
  const start = identityProbes.processStart(owner.pid);
  return Number.isSafeInteger(start) && start !== owner.start;
}

/**
 * A record naming this very process's pid, in this pid space, under a token
 * this process does not hold: one pid names one live process, and that
 * process is this one, so whoever wrote the record is gone. kill(pid, 0)
 * would answer for the reader itself (2026-11-30, production: a recreated
 * container's server was pid 7, like the one killed before it). Windows is
 * left to its creation-time check; a Linux record without a namespace may come
 * from another container, so it proves nothing.
 */
function ownerPidIsThisProcess(owner) {
  if (owner.pid !== process.pid || liveTokens.has(owner.token)) return false;
  if (process.platform === "linux") {
    const ns = pidNamespace();
    return ns !== null && owner.pidns === ns;
  }
  if (process.platform === "win32") return false;
  const boot = bootSession();
  return boot !== null && owner.boot === boot;
}

/**
 * The lease precedes opening runtime.db. Even an exclusive database lock
 * cannot distinguish a paused legacy server from a dead one. Without a
 * directory lock verdict, require proof covering the entire lease lifetime.
 */
function ownerProvablyDeadWithoutLock(owner) {
  if (ownerPredatesThisBoot(owner)) return true;
  if (ownerPidIsUnverifiable(owner)) return false;
  if (ownerPidIsThisProcess(owner)) return true;
  return !processIsAlive(owner.pid) || ownerStartDiffers(owner) || !ownerIdentityMatches(owner);
}

/**
 * The only liveness question this module should ever ask about a record.
 * `lock` is what is known of the record's directory lock: "ours" (this
 * process holds it now), "held" (a live process holds it), "free", or null
 * (it cannot be told). The lock settles first; a record it cannot settle
 * (written before the lock existed, from another kernel, or with no lock
 * here) falls back to the record-only checks, which still fail closed.
 *
 * A record whose owner held a directory lock on a filesystem that does not
 * work its locks (#5961 point 5) counts as alive: a free lock there is no
 * proof the owner is gone, so it is refused under the owner's name and left.
 */
function ownerIsAlive(owner, lock, lockPath) {
  const settled = lockVerdict(owner, lock);
  if (settled !== undefined) return settled;
  if (owner.lock === DIRECTORY_LOCK && filesystemCanLock(lockPath) === false) return true;
  return !ownerProvablyDeadWithoutLock(owner);
}

/**
 * Refuse a start on a filesystem whose locks do not work (#5961 point 5):
 * the record alone decides, and a record from another container or a
 * rebooted computer can never be retired there. Names both files, says why,
 * and says what to do.
 */
function filesystemRefusal(leasePath, owner) {
  return filesystemLease(
    `Sagax cannot confirm who holds this data directory because the filesystem does not work its locks (${ownerLabel(owner)}), and refuses to start to protect its state. ` +
    `Lease record: ${JSON.stringify(leasePath)}. Directory lock file: ${JSON.stringify(lockPathFor(leasePath))}. ` +
    "If another computer or container is using it, close that instance. If no Sagax is running anywhere on this folder, delete this lease record and start again.",
  );
}

// Different known IDs veto a shared host name or boot ID (#7390).
// Otherwise keep the original rules, including recovery after a reboot
// by host name and after a host rename by matching boot session.
function sameMachine(record) {
  if (typeof record.mid === "string") {
    const local = machineId();
    if (local !== null && local !== record.mid) return false;
  }
  if (record.host === hostname()) return true;
  const boot = bootSession();
  return boot !== null && record.boot === boot;
}

/** What to do when a record really does look like another computer's. */
function otherMachineAdvice(path) {
  return ` If Sagax is not running on another computer that shares this folder, quit Sagax, delete ${JSON.stringify(path)} and start again.`;
}

function isLeaseOwner(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return value.version === 1
    && isPid(value.pid)
    && typeof value.host === "string"
    && value.host.length > 0
    && value.host.length <= 255
    && !/[\r\n\0]/.test(value.host)
    && typeof value.token === "string"
    && UUID.test(value.token)
    && typeof value.createdAt === "number"
    && Number.isFinite(value.createdAt)
    && value.createdAt > 0
    // Optional so a lease written by an older build stays readable rather
    // than bricking startup on an "invalid lease" during the upgrade.
    && (value.mid === undefined || isMachineIdentity(value.mid))
    && (value.boot === undefined || isBootIdentity(value.boot))
    && (value.uptime === undefined || (Number.isInteger(value.uptime) && value.uptime >= 0))
    && (value.pidns === undefined || (typeof value.pidns === "string" && PID_NAMESPACE.test(value.pidns)))
    && (value.start === undefined || (Number.isSafeInteger(value.start) && value.start >= 0))
    // Any version is readable, so a later lock kind cannot brick a rollback;
    // only DIRECTORY_LOCK is trusted, any other falls back to the record checks.
    && (value.lock === undefined || (Number.isSafeInteger(value.lock) && value.lock > 0));
}

function isReaperOwner(value, targetToken) {
  return isLeaseOwner(value)
    && value.targetToken === targetToken;
}

function parseRecord(path, invalidMessage, validate) {
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    if (process.platform === "win32" && (error?.code === "EACCES" || error?.code === "EPERM")) {
      throw Object.assign(leaseError(windowsLeaseReadMessage(path, dirname(path)), error), { code: "SAGAX_LEASE_READ_DENIED" });
    }
    throw leaseError("Sagax cannot read the data-directory lease; refusing to start to protect its state.", error);
  }
  let record;
  try {
    record = JSON.parse(raw);
  } catch (error) {
    throw leaseError(invalidMessage, error);
  }
  if (!validate(record)) throw leaseError(invalidMessage);
  return record;
}

function readOwner(path) {
  return parseRecord(
    path,
    "The Sagax data-directory lease is invalid; refusing to start to protect its state.",
    isLeaseOwner,
  );
}

function readReaper(path, targetToken) {
  return parseRecord(
    path,
    "The Sagax stale-lease recovery record is invalid; refusing to start to protect its state.",
    (value) => isReaperOwner(value, targetToken),
  );
}

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    // EPERM means the pid exists but this account cannot signal it.
    if (error?.code === "EPERM") return true;
    throw leaseError("Sagax could not verify the data-directory lease owner; refusing to start.", error);
  }
}

function parseWmiDateTime(value) {
  const raw = String(value).trim();
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\.(\d{6})([+-]\d{3})$/.exec(raw);
  if (!match) return null;
  const [_, year, month, day, hour, minute, second, micro, offset] = match;
  const ms = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    Math.floor(Number(micro) / 1000),
  );
  const offsetMinutes = Number(offset);
  return ms - offsetMinutes * 60 * 1000;
}

function processCreationTimeMs(pid) {
  if (process.platform !== "win32") return null;
  try {
    const output = runIdentityProbe(
      "wmic",
      ["process", "where", `ProcessId=${pid}`, "get", "CreationDate", "/format:csv"],
    );
    for (const line of output.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (lower === "node,creationdate" || lower.startsWith("node,")) continue;
      const parts = trimmed.split(",");
      const raw = parts[parts.length - 1].trim();
      const parsed = parseWmiDateTime(raw);
      if (parsed !== null) return parsed;
    }
  } catch {
    // An unreadable creation time is not a startup failure. The lease falls
    // back to the pid-only protocol this module has always used.
  }
  return null;
}

/**
 * A Windows pid can be reused within the same boot by a totally different
 * process. process.kill(pid, 0) only asks whether *a* process holds the pid.
 * Compare the process creation time to the lease's createdAt: the original
 * process was created before it wrote the lease, so a process created after
 * the lease cannot be the original owner.
 */
function ownerIdentityMatches(owner) {
  if (process.platform !== "win32") return true;
  const created = processCreationTimeMs(owner.pid);
  if (created === null) return true;
  return created < owner.createdAt;
}

function unlinkExact(path, message) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (error?.code !== "ENOENT") throw leaseError(message, error);
  }
}

/** A record for this process; marked `lock` only while it holds the directory lock. */
function newRecord(lock) {
  return {
    version: 1,
    pid: process.pid,
    host: hostname(),
    token: randomUUID(),
    createdAt: Date.now(),
    mid: machineId(),
    boot: bootSession(),
    uptime: uptimeMs(),
    ...processIdentity(),
    ...(lock === "ours" ? { lock: DIRECTORY_LOCK } : {}),
  };
}

/** Publish an already complete record with one hard-link operation. */
function publishRecord(path, record, prepareMessage, acquireMessage) {
  const candidatePath = `${path}.candidate-${record.pid}-${record.token}`;
  try {
    writeFileSync(candidatePath, `${JSON.stringify(record)}\n`, { flag: "wx", mode: 0o600, flush: true });
  } catch (error) {
    throw leaseError(prepareMessage, error);
  }
  try {
    try {
      linkSync(candidatePath, path);
      return true;
    } catch (error) {
      if (error?.code === "EEXIST") return false;
      throw leaseError(acquireMessage, error);
    }
  } finally {
    unlinkExact(candidatePath, "Sagax could not remove its lease candidate.");
  }
}

function successorReaperPath(leasePath, targetToken, reaperToken) {
  const digest = createHash("sha256").update(reaperToken).digest("hex").slice(0, 32);
  return `${leasePath}.reap-${targetToken}-${digest}`;
}

/**
 * Elect exactly one live process to retire a particular dead lease owner.
 *
 * A reaper can itself crash. Its successor is elected at a deterministic new
 * path derived from the dead reaper's random token. We never unlink election
 * records, so no contender can delete a newer replacement between a liveness
 * check and publication. A chain of real crashes remains recoverable instead
 * of bricking this data directory forever.
 */
function claimReaperAuthority(leasePath, expected, lock) {
  let reaperPath = `${leasePath}.reap-${expected.token}`;
  for (let generation = 0; generation < MAX_REAPER_GENERATIONS; generation += 1) {
    const candidate = { ...newRecord(lock), targetToken: expected.token };
    if (publishRecord(
      reaperPath,
      candidate,
      "Sagax could not prepare stale-lease recovery.",
      "Sagax could not safely recover the stale data-directory lease.",
    )) return true;

    const current = readReaper(reaperPath, expected.token);
    if (!current) continue;
    if (!sameMachine(current)) {
      throw leaseError(
        `A stale Sagax data-directory lease is being recovered on another machine. Recovery record: ${JSON.stringify(reaperPath)}.`,
      );
    }
    if (ownerIsAlive(current, lock, lockPathFor(leasePath))) return false;
    reaperPath = successorReaperPath(leasePath, expected.token, current.token);
  }
  throw leaseError("Sagax could not recover the stale data-directory lease after repeated interrupted attempts.");
}

function retireDeadOwner(leasePath, expected, lock) {
  if (!claimReaperAuthority(leasePath, expected, lock)) return false;
  const current = readOwner(leasePath);
  if (!current || current.token !== expected.token) return true;
  if (!sameMachine(current)) {
    throw leaseError(
      `The stale Sagax data-directory lease changed ownership to another machine. Lease record: ${JSON.stringify(leasePath)}.`,
    );
  }
  if (ownerIsAlive(current, lock, lockPathFor(leasePath))) return false;
  unlinkExact(leasePath, "Sagax could not retire the stale data-directory lease.");
  return true;
}

function validateDataDir(dataDir) {
  if (typeof dataDir !== "string" || dataDir.trim().length === 0 || /[\r\n\0]/.test(dataDir)) {
    throw leaseError("Sagax cannot lease an invalid data directory.");
  }
  return dataDir;
}

function prepareDataDir(dataDir, legacyDataDir) {
  validateDataDir(dataDir);
  if (legacyDataDir !== undefined) {
    validateDataDir(legacyDataDir);
    // Preserve the server's pre-rename migration order. Acquiring the new
    // directory first would create it and make the later one-time rename a
    // no-op, presenting an existing user with an empty workspace.
    if (!existsSync(dataDir) && existsSync(legacyDataDir)) {
      try {
        renameSync(legacyDataDir, dataDir);
      } catch {
        // Match the established migration: cross-device/busy falls through
        // to a fresh directory, while the untouched legacy data remains.
      }
    }
  }
  try {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw leaseError("Sagax cannot create its data directory.", error);
  }
  return join(dataDir, LEASE_NAME);
}

function assertNoLiveDelegatedChild(dataDir) {
  const childLeasePath = join(dataDir, DELEGATED_CHILD_DIR, LEASE_NAME);
  const child = readOwner(childLeasePath);
  if (!child) return;
  if (!sameMachine(child)) {
    throw leaseError(
      `This Sagax data directory still has a delegated server on another machine. Delegated server lease: ${JSON.stringify(childLeasePath)}.${otherMachineAdvice(childLeasePath)}`,
    );
  }
  const childLockPath = lockPathFor(childLeasePath);
  if (child.lock === DIRECTORY_LOCK && filesystemCanLock(childLockPath) === false) {
    // No lock works here: a live child cannot be told from a dead one, so
    // the start fails closed on the record's name (#5961 point 5).
    throw filesystemRefusal(childLeasePath, child);
  }
  if (ownerIsAlive(child, probeDirectoryLock(childLeasePath), childLockPath)) {
    throw busyLease(
      `Sagax's previous server process ${child.pid} is still shutting down. Try again shortly.`,
    );
  }
}

function capabilityFor(owner) {
  return `v1:${owner.pid}:${owner.token}`;
}

function parseCapability(value) {
  if (typeof value !== "string") return null;
  const match = /^v1:([1-9][0-9]{0,9}):([0-9a-f-]{36})$/.exec(value);
  if (!match || !UUID.test(match[2])) return null;
  const pid = Number(match[1]);
  return isPid(pid) ? { pid, token: match[2] } : null;
}

function consumeChildCapability(environment) {
  const value = environment[CHILD_LEASE_ENV];
  if (value === undefined) return null;
  try {
    delete environment[CHILD_LEASE_ENV];
  } catch (error) {
    throw leaseError("Sagax could not consume its private desktop lease delegation.", error);
  }
  if (environment[CHILD_LEASE_ENV] !== undefined) {
    throw leaseError("Sagax could not consume its private desktop lease delegation.");
  }
  return value;
}

function validateChildDelegation(dataDir, encoded) {
  validateDataDir(dataDir);
  const capability = parseCapability(encoded);
  const invalid = () => leaseError("The Sagax desktop lease delegation is invalid; refusing to start to protect its state.");
  if (!capability) throw invalid();
  const parentLeasePath = join(dataDir, LEASE_NAME);
  const parentLockPath = lockPathFor(parentLeasePath);
  const parent = readOwner(parentLeasePath);
  if (parent?.lock === DIRECTORY_LOCK && filesystemCanLock(parentLockPath) === false) {
    throw filesystemRefusal(parentLeasePath, parent);
  }
  const matchesLiveParent = (owner) => Boolean(owner
    && owner.pid === capability.pid
    && owner.token === capability.token
    && sameMachine(owner)
    && ownerIsAlive(owner, probeDirectoryLock(parentLeasePath), parentLockPath));
  if (!matchesLiveParent(parent)) {
    throw invalid();
  }

  // Parent authorization and child exclusivity are separate. The parent
  // capability may be reused for a fallback port, but only one live utility
  // server can hold this subordinate lease at a time. A crashed child is
  // recovered by the same conservative protocol as a standalone owner.
  const childLease = acquireDataDirLeaseInternal(
    join(dataDir, DELEGATED_CHILD_DIR),
    { guardDelegatedChild: false },
  );
  if (!matchesLiveParent(readOwner(parentLeasePath))) {
    childLease.release();
    throw invalid();
  }
  return Object.freeze({
    ownerPid: childLease.ownerPid,
    delegated: true,
    // Release only this process's subordinate claim. The Electron parent's
    // durable lease remains untouched until the desktop finally exits.
    release: () => childLease.release(),
  });
}

/** "process 7", or "process 7 on <host>" when the record names another host. */
function ownerLabel(owner) {
  return owner.host === hostname() ? `process ${owner.pid}` : `process ${owner.pid} on ${owner.host}`;
}

/** A contender can hold the lock before publishing its own record. */
function busyDirectoryLockError(leasePath) {
  let owner = null;
  try {
    owner = readOwner(leasePath);
  } catch {
    // An unreadable record cannot identify the lock holder.
  }
  if (owner?.lock === DIRECTORY_LOCK && !(sameMachine(owner) && ownerProvablyDeadWithoutLock(owner))) {
    return busyLease(`Sagax is already using this data directory (${ownerLabel(owner)}). Close the other instance first.`);
  }
  return busyLease(
    `The data folder is locked (${JSON.stringify(lockPathFor(leasePath))}). Another Sagax server may be starting or already using this data directory. Try again shortly. ` +
    "If the folder stays locked, stop every Sagax server using this folder on any computer or in any container. " +
    "If the lock remains after all servers have stopped, restart the computer or file server hosting the folder, or move the folder to a local disk.",
  );
}

/** A record the lock cannot settle, and its pid could not prove gone. */
function unsettledLeaseError(leasePath, owner) {
  if (ownerPidIsUnverifiable(owner)) {
    return busyLease(
      `Sagax may already be using this data directory from another container (${ownerLabel(owner)}), which cannot be checked from here. If no Sagax runs in another container on this volume, delete this lease record and start again: ${JSON.stringify(leasePath)}.`,
    );
  }
  return busyLease(
    `Sagax is already using this data directory (${ownerLabel(owner)}). Close the other instance first. If no Sagax is running, delete this lease record and start again: ${JSON.stringify(leasePath)}.`,
  );
}

function acquireDataDirLeaseInternal(dataDir, options = {}) {
  const leasePath = prepareDataDir(dataDir, options.legacyDataDir);
  // The lock first: a live owner is refused at once, before any record is read.
  const lockHandle = takeDirectoryLock(leasePath);
  if (lockHandle === "busy") throw busyDirectoryLockError(leasePath);
  const lock = lockHandle ? "ours" : null;
  let owner;
  let acquired = false;
  try {
    // The folder's mark (data-format.mjs, #5898), after the directory lock and
    // before any lease record is written: a folder a newer release marked is
    // refused, left as it is, and the lock is let go. Only the server writes
    // the mark (ensureDirs, server/config.ts).
    const refusal = dataFormatRefusal(dataDir);
    if (refusal) throw leaseError(refusal);
    if (options.guardDelegatedChild !== false) assertNoLiveDelegatedChild(dataDir);
    owner = newRecord(lock);
    const candidatePath = `${leasePath}.candidate-${owner.pid}-${owner.token}`;
    try {
      writeFileSync(candidatePath, `${JSON.stringify(owner)}\n`, { flag: "wx", mode: 0o600, flush: true });
    } catch (error) {
      throw leaseError("Sagax cannot prepare its data-directory lease.", error);
    }

    try {
      for (;;) {
        try {
          linkSync(candidatePath, leasePath);
          acquired = true;
          break;
        } catch (error) {
          if (error?.code !== "EEXIST") {
            throw leaseError("Sagax cannot acquire its data-directory lease.", error);
          }
        }

        const current = readOwner(leasePath);
        if (!current) continue;
        if (!sameMachine(current)) {
          throw leaseError(
            `This Sagax data directory is already owned by a process on another machine. Lease record: ${JSON.stringify(leasePath)}.${otherMachineAdvice(leasePath)}`,
          );
        }
        // No lock works on this filesystem and the record names a holder
        // that held a lock: the record alone decides, and a record whose
        // owner may still be alive can never be retired here (#5961 point 5).
        if (current.lock === DIRECTORY_LOCK && filesystemCanLock(lockPathFor(leasePath)) === false) {
          throw filesystemRefusal(leasePath, current);
        }
        if (ownerIsAlive(current, lock, lockPathFor(leasePath))) throw unsettledLeaseError(leasePath, current);
        if (!retireDeadOwner(leasePath, current, lock)) {
          throw leaseError("A stale Sagax data-directory lease is already being recovered; try again shortly.");
        }
      }
    } finally {
      unlinkExact(candidatePath, "Sagax could not remove its lease candidate.");
    }
  } finally {
    if (!acquired && lockHandle) releaseDirectoryLock(lockHandle);
  }

  liveTokens.add(owner.token);
  let released = false;
  return Object.freeze({
    ownerPid: owner.pid,
    delegated: false,
    release() {
      if (released) return false;
      if (options.guardDelegatedChild !== false) assertNoLiveDelegatedChild(dataDir);
      const current = readOwner(leasePath);
      if (!current || current.pid !== owner.pid || current.host !== owner.host || current.token !== owner.token) {
        throw leaseError("Sagax will not release a data-directory lease owned by another process.");
      }
      try {
        unlinkSync(leasePath);
      } catch (error) {
        throw leaseError("Sagax could not release its data-directory lease.", error);
      }
      released = true;
      liveTokens.delete(owner.token);
      // Only after the record is gone: a claimant that then takes the lock
      // must never find this live owner's record.
      if (lockHandle) releaseDirectoryLock(lockHandle);
      return true;
    },
    utilityServerLeaseEnvironment() {
      if (released) throw leaseError("Sagax cannot delegate a released data-directory lease.");
      return Object.freeze({ [CHILD_LEASE_ENV]: capabilityFor(owner) });
    },
  });
}

/** Claim exclusive ownership of one persistent Sagax data directory. */
export function acquireDataDirLease(dataDir, options = {}) {
  if (process.platform !== "win32") return acquireDataDirLeaseInternal(dataDir, options);
  return withWindowsLeaseAclRepair(dataDir, () => acquireDataDirLeaseInternal(dataDir, options));
}

/**
 * Server entry-point API. A standalone server claims the lease; an Electron
 * utility child consumes and validates its parent's private capability.
 */
export function acquireDataDirLeaseForProcess(dataDir, environment = process.env) {
  const encoded = consumeChildCapability(environment);
  return encoded === null
    ? acquireDataDirLease(dataDir)
    : validateChildDelegation(dataDir, encoded);
}

/**
 * Whether a live server, or a desktop that owns one, may be using `dataDir`
 * right now. Read-only: nothing is created or retired. Fails closed: a
 * lease that cannot be read, or that another computer may hold, counts as
 * active, and so does a held directory lock, record or not. The folder
 * migration (legacy-names.mjs) asks this before it moves a data folder that a
 * running older copy of the app could still be writing.
 */
export function dataDirLeaseIsActive(dataDir) {
  for (const leasePath of [join(dataDir, LEASE_NAME), join(dataDir, DELEGATED_CHILD_DIR, LEASE_NAME)]) {
    const lock = probeDirectoryLock(leasePath);
    if (lock === "held") return true;
    let owner;
    try {
      owner = readOwner(leasePath);
    } catch {
      return true;
    }
    if (!owner) continue;
    try {
      if (!sameMachine(owner)) return true;
      // A record on a filesystem where no lock works counts as active here
      // too (#5961 point 5), so the folder migration never moves a directory
      // a server that may still be writing. The start's own refusal, which
      // names the files and the reason, is the one that reaches the person.
      if (ownerIsAlive(owner, lock, lockPathFor(leasePath))) return true;
    } catch {
      return true;
    }
  }
  return false;
}
