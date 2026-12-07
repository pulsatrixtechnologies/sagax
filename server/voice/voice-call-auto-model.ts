// A bot on Auto during a live call (docs/voice-mode-xai.md, "Latency").
//
// In the chat, Auto reads every message and takes the model that fits it:
// a short line on the fast model, a request on the strongest one, which may
// be another engine. On a call that costs a start of that engine while the
// person waits in silence. So a call keeps ONE model: the one Auto took for
// its first spoken line, until the hang-up (VoiceCallSessions.holdAuto).
// A line Auto would have moved to a stronger model does not move the call:
// it starts beside it as a parallel task (server/index-leaves/startParallelTask.ts,
// the path a request said while the bot works already takes), where Auto
// gives it that stronger model, and its result is said when it lands.
import type { AutoModelRecord } from "../../shared/auto-model.ts";

/** What Auto took for one line: the model, its tier, and whether it called for Heavy. */
export interface CallAutoPick {
  selection: { instanceId: string; model: string };
  tier: AutoModelRecord["tier"];
  autoHeavy?: unknown;
}

/** Whether a spoken line is work for a stronger model than the call's:
 * Auto took Heavy for it, or left the call's fast model for a stronger
 * tier. A call already on a strong model keeps every line. */
export function callLineIsHeavy(held: Pick<AutoModelRecord, "instanceId" | "model" | "tier">, pick: CallAutoPick): boolean {
  if (pick.selection.instanceId === held.instanceId && pick.selection.model === held.model) return false;
  if (pick.autoHeavy) return true;
  return held.tier === "fast" && pick.tier !== "fast";
}
