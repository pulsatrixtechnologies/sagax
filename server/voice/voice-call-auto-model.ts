// A bot on Auto during a live call (docs/voice-mode-xai.md, "Latency"), and
// the line reading the call's brain makes for any bot (#6841).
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
//
// The call brain only speaks. Even when the bot uses that same model,
// work needing tools belongs in a separate task (#6841).
import type { AutoModelRecord } from "../../shared/auto-model.ts";
import { classifyTask } from "../models/model-auto.ts";
import { heavyWorthy } from "../models/model-mode.ts";

/** What Auto read in one line (server/models/model-auto.ts classifyTask,
 * server/models/model-mode.ts heavyWorthy) and the model it took for it. */
export interface CallAutoPick {
  selection: { instanceId: string; model: string };
  taskClass?: AutoModelRecord["taskClass"];
  autoHeavy?: unknown;
}

/** Use Auto's own reading or classify the words for a pinned bot. A
 * previous Auto record can outlive a change of model. */
export function callLineReading(input: {
  bot: { modelSelection: { auto?: true; instanceId: string; model: string } };
  text: string;
  auto: (input: { text: string }) => { pick: CallAutoPick } | null | undefined;
}): CallAutoPick | null {
  const { bot, text, auto } = input;
  if (bot.modelSelection.auto === true) return auto({ text })?.pick ?? null;
  const why = heavyWorthy(text);
  return { selection: bot.modelSelection, taskClass: classifyTask({ text }).taskClass, ...(why ? { autoHeavy: why } : {}) };
}

/** Whether a spoken line leaves the call for a task beside it: Auto took
 * Heavy for it (big or risky work), or read it as code while the call is on
 * its fast model. Auto's own reading, never a second one. A line Auto would
 * run on the call's model stays, and a call already on a strong model keeps
 * its code. The speech-only brain has no held Auto turn. */
export function callLineIsHeavy(held: Pick<AutoModelRecord, "instanceId" | "model" | "tier"> | undefined, pick: CallAutoPick): boolean {
  if (!held) return Boolean(pick.autoHeavy) || pick.taskClass === "coding";
  if (pick.selection.instanceId === held.instanceId && pick.selection.model === held.model) return false;
  if (pick.autoHeavy) return true;
  return held.tier === "fast" && pick.taskClass === "coding";
}
