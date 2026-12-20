import { randomUUID } from "node:crypto";
import { renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { getSystemErrorName } from "node:util";

// Parser messages can quote the manifest and filesystem messages include paths.
function cause(error: unknown) {
  if (error instanceof SyntaxError) return "invalid JSON";
  const errno = (error as NodeJS.ErrnoException | null)?.errno;
  if (errno !== undefined && Number.isSafeInteger(errno) && errno < 0) return getSystemErrorName(errno);
  return "validation or preparation error";
}

export function setAsideRestore(root: string, job: string | undefined, phase: "metadata" | "preparation", error: unknown) {
  console.warn(`Workspace restore ${phase} failed: ${cause(error)}`);
  renameSync(join(root, "pending-restore.json"), join(root, `failed-restore-${randomUUID()}.json`));
  if (job) {
    try { rmSync(join(job, "apply"), { recursive: true, force: true }); }
    catch (cleanup) { console.warn(`Workspace restore cleanup failed: ${cause(cleanup)}`); }
  }
  return { restored: false, rolledBack: true } as const;
}
