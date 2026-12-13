import { engineWorksInFiles } from "./capabilities.ts";

// USB phones are optional during recovery. Only tools needed to continue
// the task follow the primary engine to the backup.
const tools = ["agentsMcp", "computerMcp", "dataMcp", "browserMcp", "localComputerMcp", "customMcp", "images"] as const;
export type RecoveryCapabilities = Partial<Record<typeof tools[number], boolean>>;
type Engine = { driverKind: string; capabilities?: RecoveryCapabilities };

export function recoveryCapabilityProblem(primary: Engine, backup: Engine) {
  const files = engineWorksInFiles(primary.driverKind);
  if (files !== engineWorksInFiles(backup.driverKind)) return files ? "backupChatOnly" : "primaryChatOnly";
  if (tools.some(key => primary.capabilities?.[key] === true && backup.capabilities?.[key] !== true)) return "missingTools";
  return undefined;
}
