import type { ProviderAdapter } from "./contracts.ts";
import { recoveryCapabilityProblem } from "../shared/recovery-compatibility.ts";

type Engine = { driverKind: string; capabilities: ProviderAdapter["capabilities"] };

/** An automatic switch must not strand the task without its tools or move
 * its filesystem to another machine. Approval and organisation policy are
 * checked by the ordinary model-switch and turn-admission gates. A USB phone
 * is not one of those tools: only Codex and Pi drive one, Claude offers it on
 * every desktop, and no Cloud has a USB port, so counting it left a limited
 * Claude bot with no backup but those two. */
export function recoveryCapabilityError(from: Engine, to: Engine): string | undefined {
  switch (recoveryCapabilityProblem(from, to)) {
    case "backupChatOnly": return "The backup is chat-only and cannot continue work in the same project folder.";
    case "primaryChatOnly": return "The primary engine is chat-only and cannot share a project folder with this backup.";
    case "missingTools": return "The backup lacks tools or attachment support required by the primary engine.";
  }
}
