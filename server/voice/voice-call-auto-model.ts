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
// The call's brain (server/voice/call-brain.ts) answers on any server and on
// a bot of a chosen model too (#6841): with the person's local model, or,
// when none is reachable, with the fast model of the conversation (its last
// turn's pick, else the model the person chose for the bot;
// docs/voice-mode-xai.md, "The call's brain"). Such a bot's lines leave the
// call the same way: `callLineReading` below reads them with Auto's own
// reading over that model, and `callLineIsHeavy` weighs it as it weighs
// Auto's.
import type { AutoModelRecord, AutoTier } from "../../shared/auto-model.ts";
import { classifyTask } from "../models/model-auto.ts";
import { heavyWorthy } from "../models/model-mode.ts";

/** What Auto read in one line (server/models/model-auto.ts classifyTask,
 * server/models/model-mode.ts heavyWorthy) and the model it took for it. */
export interface CallAutoPick {
  selection: { instanceId: string; model: string };
  taskClass?: AutoModelRecord["taskClass"];
  autoHeavy?: unknown;
}

/** The model a bot of a chosen model runs its turns on: the last turn's pick
 * (`task.autoModel`, the store's own record), else the model the person chose
 * for the bot. What a call turn of such a bot runs on too
 * (server/turns/start-turn-prepare-validate.ts). Its tier is the record's own;
 * before any turn, a bot with no chosen model has none. */
export function chosenBotModel(bot: { modelSelection?: { instanceId?: string; model?: string } } | undefined, task: { autoModel?: AutoModelRecord } | undefined): { instanceId: string; model: string; tier: AutoTier } | undefined {
  const last = task?.autoModel;
  if (last && last.instanceId) return { instanceId: last.instanceId, model: last.model, tier: last.tier };
  const model = bot?.modelSelection;
  return model?.instanceId && model.model ? { instanceId: model.instanceId, model: model.model, tier: "top" } : undefined;
}

/** What a line said on a call reads as, to weigh against the model the call
 * answers with. A bot on Auto: Auto's own reading of the line and its pick
 * (`autoPickForTurn`), as the call's own turn takes it. A bot of a chosen
 * model: the same keyword reading (classifyTask, heavyWorthy; Auto's reading,
 * never a second one) over the model of the conversation, the model the last
 * turn ran on or the one the person chose (`chosenBotModel`). Null for a bot
 * of a chosen model with nothing of the bot's to read: the line stays with
 * the call's model, as a line a strong model keeps its code does. */
export function callLineReading(input: {
  bot: { modelSelection?: { auto?: true; instanceId?: string; model?: string } } | undefined;
  task: { autoModel?: AutoModelRecord } | undefined;
  text: string;
  auto?: (input: { text: string }) => { pick: CallAutoPick } | null | undefined;
}): CallAutoPick | null {
  const { bot, task, text, auto } = input;
  if (bot?.modelSelection?.auto === true) return auto?.({ text })?.pick ?? null;
  const model = chosenBotModel(bot, task);
  if (!model) return null;
  const why = heavyWorthy(text);
  return { selection: { instanceId: model.instanceId, model: model.model }, taskClass: classifyTask({ text }).taskClass, ...(why ? { autoHeavy: why } : {}) };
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
