// The coarse system facts the desktop bridge sends for the person's Computer
// tab (electron/desktop-bridge.mjs), a leaf beside it.
import fs from "node:fs/promises";
import os from "node:os";

const roundGb = (bytes, step = 0.5) => Math.round(bytes / 1024 ** 3 / step) * step;
const OS_NAMES = { darwin: "macOS", win32: "Windows", linux: "Linux" };

/** Coarse facts about this computer for the person's own Computer tab:
 * OS and version, CPU model and count, CPU use (rounded to 5 %), memory and
 * disk rounded to half a GiB. Nothing about files, apps or networks.
 * `previous` is the last CPU sample, so the use covers the interval. */
export async function systemInfo({ platform = process.platform, version = typeof process.getSystemVersion === "function" ? process.getSystemVersion() : os.release(), home = os.homedir(), previous = null, statfs = fs.statfs } = {}) {
  const cpus = os.cpus();
  const times = cpus.reduce((sum, cpu) => {
    const total = Object.values(cpu.times).reduce((a, b) => a + b, 0);
    return { idle: sum.idle + cpu.times.idle, total: sum.total + total };
  }, { idle: 0, total: 0 });
  let cpuPercent;
  if (previous && times.total > previous.total) {
    cpuPercent = Math.min(100, Math.max(0, Math.round(((1 - (times.idle - previous.idle) / (times.total - previous.total)) * 100) / 5) * 5));
  }
  const total = os.totalmem();
  const info = {
    os: `${OS_NAMES[platform] ?? "Linux"} ${String(version).split(/\s/)[0]}`.slice(0, 80),
    arch: process.arch.slice(0, 20),
    ...(cpus[0]?.model ? { cpuModel: cpus[0].model.replace(/\s+/g, " ").trim().slice(0, 80) } : {}),
    cpus: Math.max(1, cpus.length),
    ...(cpuPercent === undefined ? {} : { cpuPercent }),
    memoryGb: roundGb(total),
    memoryUsedGb: roundGb(Math.max(0, total - os.freemem())),
  };
  try {
    const disk = await statfs(home);
    info.diskGb = Math.round((disk.blocks * disk.bsize) / 1024 ** 3);
    info.diskFreeGb = Math.round((disk.bavail * disk.bsize) / 1024 ** 3);
  } catch { /* unknown */ }
  return { info, sample: times };
}
