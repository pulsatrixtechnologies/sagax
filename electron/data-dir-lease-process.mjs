import { readFileSync, readlinkSync } from "node:fs";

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
export const PID_NAMESPACE = /^pid:\[\d{1,20}\]$/;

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

export function pidNamespace() {
  if (cachedPidNamespace === undefined) {
    const value = identityProbes.pidNamespace();
    cachedPidNamespace = typeof value === "string" && PID_NAMESPACE.test(value) ? value : null;
  }
  return cachedPidNamespace;
}

/** This process's identity fields, present only where they can be read. */
export function processIdentity() {
  const ns = pidNamespace();
  if (ns === null) return {};
  const start = identityProbes.processStart(process.pid);
  return { pidns: ns, ...(Number.isSafeInteger(start) && start >= 0 ? { start } : {}) };
}

/** This process and the record share one pid namespace, so the pid can be checked. */
export function samePidNamespace(owner) {
  const ns = pidNamespace();
  return ns !== null && owner.pidns === ns;
}

/** A local pid cannot settle ownership if either Linux namespace is unknown. */
export function ownerPidIsUnverifiable(owner) {
  const ns = pidNamespace();
  if (ns === null && owner.pidns === undefined && process.platform !== "linux") return false;
  return ns === null || ns !== owner.pidns;
}

/** Same namespace, and the live pid started at another time: another process reused it. */
export function ownerStartDiffers(owner) {
  if (typeof owner.pidns !== "string" || owner.pidns !== pidNamespace() || !Number.isSafeInteger(owner.start)) return false;
  const start = identityProbes.processStart(owner.pid);
  return Number.isSafeInteger(start) && start !== owner.start;
}
