// The native-tool inventory is the record of a proof that passed. A failed
// check, or a proof process that did not exit cleanly, must not replace it.
import { writeFileSync } from "node:fs";

export function inventoryWriteAllowed(failedChecks: number, exitCode = 0): boolean {
  return exitCode === 0 && failedChecks === 0;
}

// Writes `contents` only when the proof passed. Otherwise the path is left
// as it was, including when it does not exist yet.
export function writeInventoryFile(path: string, contents: string, failedChecks: number, exitCode = 0): boolean {
  if (!inventoryWriteAllowed(failedChecks, exitCode)) return false;
  writeFileSync(path, contents);
  return true;
}
