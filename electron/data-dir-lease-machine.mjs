import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { win32 } from "node:path";

// #7390. Host names can change or coincide. Read the local system identity
// independently of the shared directory, and keep raw device IDs off the share.
export function readMachineId(run, platform = process.platform, read = readFileSync) {
  try {
    let raw;
    if (platform === "linux") {
      raw = read("/etc/machine-id", "utf8");
    } else if (platform === "darwin") {
      const output = run("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"]);
      raw = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(output)?.[1];
    } else if (platform === "win32") {
      const output = run(win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe"), [
        "query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid", "/reg:64",
      ]);
      raw = /^\s*MachineGuid\s+REG_SZ\s+(\S+)\s*$/im.exec(output)?.[1];
    }
    const id = raw?.trim().toLowerCase();
    if (!id || !/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(id)) return null;
    const hex = id.replaceAll("-", "");
    if (/^(?:0+|f+)$/.test(hex)) return null;
    return createHash("sha256").update("sagax-data-dir-lease:").update(hex).digest("hex");
  } catch {
    // A missing probe cannot establish ownership, even against another null.
    return null;
  }
}
