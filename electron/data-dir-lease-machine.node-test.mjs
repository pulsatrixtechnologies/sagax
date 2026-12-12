import assert from "node:assert/strict";
import test from "node:test";
import { readMachineId } from "./data-dir-lease-machine.mjs";

test("system probes normalize and hash a machine ID without exposing the raw value", () => {
  const guid = "aabbccdd-1234-4567-89ab-0123456789ab";
  const linux = readMachineId(null, "linux", () => guid.replaceAll("-", "") + "\n");
  assert.match(linux, /^[a-f0-9]{64}$/);
  assert.equal(readMachineId(() => `  "IOPlatformUUID" = "${guid.toUpperCase()}"`, "darwin"), linux);
  assert.equal(readMachineId(() => `\r\n    MachineGuid    REG_SZ    ${guid}\r\n`, "win32"), linux);
  assert.notEqual(readMachineId(null, "linux", () => "ab".repeat(16)), linux);
});

test("unreadable, malformed or placeholder IDs give no evidence of ownership", () => {
  for (const platform of ["darwin", "win32", "linux"]) {
    const denied = () => { throw new Error("unavailable"); };
    assert.equal(readMachineId(denied, platform, denied), null);
    for (const value of ["", "abc", "0".repeat(32), "f".repeat(32)]) {
      assert.equal(readMachineId(() => `MachineGuid REG_SZ ${value}`, platform, () => value), null);
    }
  }
});
