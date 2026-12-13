import { parentPort, workerData } from "node:worker_threads";
import { stageWorkspaceBackup, createWorkspaceBackupSnapshot, type CreateWorkspaceBackupOptions } from "./workspace-backup.ts";

const { dataDir, options, jobId } = workerData as { dataDir: string; options: CreateWorkspaceBackupOptions; jobId: string };
try {
  // Same snapshot and cleanup implementation; never send password/options back.
  const result = workerData.task === "stage"
    ? await stageWorkspaceBackup(dataDir, workerData.archivePath, workerData.options)
    : await createWorkspaceBackupSnapshot(dataDir, options, jobId);
  parentPort!.postMessage({ result });
} catch (error) {
  parentPort!.postMessage({ error: error instanceof Error ? error.message : "The workspace backup could not finish." });
}
