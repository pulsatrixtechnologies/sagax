// A bot on Auto during a live call (docs/voice-mode-xai.md, "Latency").
//
// In the chat, Auto reads every message and takes the model that fits it:
// a short line on the fast model, a request on the strongest one, which may
// be another engine. On a call that costs a start of that engine while the
// person waits in silence. So a call keeps ONE model: the one Auto took for
// its first spoken line, until the hang-up (VoiceCallSessions.holdAuto).
// Code, and the big or risky work Auto gives its Heavy team, do not move the
// call: such a line starts beside it as a parallel task
// (server/index-leaves/startParallelTask.ts, the path a request said while
// the bot works already takes), where Auto gives it the strong model; the
// call says at once that it is on it, and says the result when it lands.
// Every other line (a long sentence, a request for writing, a question that
// needs thought) stays in the conversation and is answered by the call's
// model right away.
import type { AutoModelRecord } from "../../shared/auto-model.ts";

/** What Auto read in one line (server/models/model-auto.ts classifyTask,
 * server/models/model-mode.ts heavyWorthy) and the model it took for it. */
export interface CallAutoPick {
  selection: { instanceId: string; model: string };
  taskClass?: AutoModelRecord["taskClass"];
  autoHeavy?: unknown;
}

/** Whether a spoken line leaves the call for a task beside it: Auto took
 * Heavy for it (big or risky work), or read it as code while the call is on
 * its fast model. Auto's own reading, never a second one. A line Auto would
 * run on the call's model stays, and a call already on a strong model keeps
 * its code. */
export function callLineIsHeavy(held: Pick<AutoModelRecord, "instanceId" | "model" | "tier">, pick: CallAutoPick): boolean {
  if (pick.selection.instanceId === held.instanceId && pick.selection.model === held.model) return false;
  if (pick.autoHeavy) return true;
  return held.tier === "fast" && pick.taskClass === "coding";
}
