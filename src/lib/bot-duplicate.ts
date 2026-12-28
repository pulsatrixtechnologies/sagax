import type { Bot, ConfigStatus } from "@/state/store";
import { canEditBotField } from "./bot-capabilities";

type CopiedAccess = Pick<Bot, "approvalMode" | "autoApprove" | "computer">;

/** A copy keeps its source's access level from its first moment: it rides the
 * request that creates the copy, never a later one. Custom is set only
 * through the desktop's private channel, so its copy starts on Ask. A person
 * who may not set the level gets the server's level for their new bots. */
export function duplicateAccess(source: CopiedAccess, config: ConfigStatus | null | undefined): {
  create: { settings?: Record<string, unknown>; acknowledgeLocalAuto?: true };
  patch: { acknowledgeLocalAuto?: true };
} {
  const level = source.approvalMode ?? (source.autoApprove === undefined ? undefined : source.autoApprove ? "auto" : "ask");
  if (level === undefined || !canEditBotField(config, {}, "approvalMode", { draft: true })) return { create: {}, patch: {} };
  // The copy names its computer at every level, so a saved New bot default
  // never puts it on this computer when its source is elsewhere.
  const computer = canEditBotField(config, {}, "computer", { draft: true }) ? { computer: source.computer ?? null } : {};
  if (level !== "auto") return { create: { settings: { approvalMode: level === "custom" ? "ask" : level, ...computer } }, patch: {} };
  // Approve for me on this computer was confirmed for the source, and the copy
  // is the same pair.
  const confirmed = source.computer === "local" ? { acknowledgeLocalAuto: true as const } : {};
  return { create: { settings: { approvalMode: level, ...computer }, ...confirmed }, patch: confirmed };
}
