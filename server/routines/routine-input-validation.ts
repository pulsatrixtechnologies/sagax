import { type RoutineSchedule, RoutineScheduleError, cleanSchedule } from "./routine-scheduling.ts";
import { cleanAttachments, cleanTimeoutMinutes } from "./routine-stored-data.ts";
import { type RoutineRequirements } from "../../shared/routine-readiness.ts";
import { z } from "zod";
import { parseRoutinePrecheck } from "./routine-precheck.ts";
import { parseMailAlias } from "../../shared/routine-mail-alias.ts";
import { parseRoutineEffort } from "../../shared/routine-effort.ts";
import { loadRoutineGoal, parseRoutineGoal, routineGoalOfLines, writeRoutineGoalLines, type RoutineGoal } from "../../shared/routine-goal.ts";
import { parseRoutineModel } from "../../shared/routine-model.ts";
import { parseRoutineActAs } from "../../shared/routine-act-as.ts";
import { isTriggerSchedule, scheduleHasKnownEnd } from "../../shared/routines.ts";
import { cleanRoutineAutoPauseAfter } from "../../shared/routine-auto-pause.ts";
import { cleanRoutineFolder } from "../../shared/routine-folders.ts";
import { cleanOutcomeId } from "../../shared/outcome-records.ts";
import type { Routine, RoutineInput } from "./routine-definition-types.ts";

/** An update's goal: the same words and deadline keep the stored progress. */
export function goalPatch(value: RoutineInput["goal"], previous: RoutineGoal | undefined): RoutineGoal | null {
  if (value && typeof value === "object" && "status" in value) return loadRoutineGoal(value) ?? null;
  const parsed = parseRoutineGoal(value, previous);
  if (!parsed.ok) throw new RoutineInputError(parsed.error);
  return parsed.goal ?? null;
}

/** New instructions' goal: the same line keeps the stored progress, wherever
 * the line sits (#4098). */
export function goalOfLines(prompt: string, previous: RoutineGoal | undefined): RoutineGoal | null {
  const parsed = routineGoalOfLines(prompt, previous);
  if (!parsed.ok) throw new RoutineInputError(parsed.error);
  return parsed.goal ?? null;
}

/** A routine the caller described wrongly (no room for a room goal, no
 * name, a target that no longer exists): a 400, not a server fault. */
export class RoutineInputError extends Error {
  readonly status = 400;
}

export function validInput(input: RoutineInput, after: number): ReturnType<typeof sanitizeInput> {
  try {
    return sanitizeInput(input, after);
  } catch (error) {
    if (error instanceof RoutineScheduleError || error instanceof RoutineInputError || !(error instanceof Error)) throw error;
    throw new RoutineInputError(error.message);
  }
}

export function parseRoutineRequirements(value: unknown): RoutineRequirements | undefined {
  if (value == null) return undefined;
  const schema = z.object({
    skills: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    mcpServers: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    computer: z.boolean().optional(),
  }).strict();
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RoutineInputError("Requirements accept at most 20 skill or MCP names, each at most 100 characters, and a computer switch");
  return parsed.data;
}

function sanitizeInput(input: RoutineInput, after: number): Omit<Routine, "id" | "createdAt" | "updatedAt" | "nextRunAt"> {
  const name = String(input.name ?? "").trim().slice(0, 80);
  const prompt = String(input.prompt ?? "").trim().slice(0, 20_000);
  const botId = String(input.botId ?? "").trim();
  if (!name) throw new Error("Give the routine a name");
  if (!prompt) throw new Error("Tell the bot what to do");
  if (!botId) throw new Error("Choose a bot");
  const target = input.target ?? "bot";
  if (target !== "bot" && target !== "room-goal") throw new Error("Choose a valid routine target");
  const groupId = typeof input.groupId === "string" ? input.groupId.trim() : "";
  if (target === "room-goal" && !groupId) throw new Error("Choose a room for this goal");
  if (target === "room-goal" && (input.schedule?.type === "webhook" || input.schedule?.type === "event")) {
    throw new Error("A trigger routine runs on a bot, not a room goal");
  }
  const runOn = input.runOn ?? "maus";
  if (runOn !== "maus" && runOn !== "cloud") throw new Error("Choose where this routine runs");
  const attachments = cleanAttachments(input.attachments);
  const timeoutMinutes = cleanTimeoutMinutes(input.timeoutMinutes);
  if (target === "room-goal" && runOn === "cloud") {
    throw new Error("Room goals can only run on this computer");
  }
  if (target === "room-goal" && attachments.length > 0) {
    throw new Error("Room goals do not support attachments yet");
  }
  if (runOn === "cloud" && attachments.length > 0) {
    throw new Error("Attachments can only run on this computer until cloud file staging is available");
  }
  const phoneLine = typeof input.phoneLine === "string" ? input.phoneLine.replace(/\s+/g, " ").trim() : "";
  const continuity = input.continuity === true;
  const sameConversation = input.sameConversation === true;
  if (input.overlap !== undefined && input.overlap !== "skip" && input.overlap !== "queue") {
    throw new Error("Choose skip or queue for overlapping runs");
  }
  if (continuity && target === "room-goal") {
    throw new Error("Room goals do not carry continuity yet");
  }
  if (sameConversation && target === "room-goal") {
    throw new Error("Room goals do not keep one conversation");
  }
  if (sameConversation && (input.schedule as { type?: unknown } | undefined)?.type === "limit_reset") {
    throw new Error("A limit-reset routine already continues its conversation");
  }
  let payloadFilter: Record<string, string> | undefined;
  if (input.payloadFilter !== undefined && input.payloadFilter !== null) {
    if ((input.schedule as { type?: unknown } | undefined)?.type !== "webhook") {
      throw new Error("A payload filter applies only to a webhook trigger");
    }
    const entries = Object.entries(input.payloadFilter)
      .map(([field, value]) => [String(field).trim().slice(0, 200), String(value).trim().slice(0, 200)] as const)
      .filter(([field, value]) => field && value);
    if (entries.length > 10) throw new Error("A payload filter takes at most 10 fields");
    if (entries.length) payloadFilter = Object.fromEntries(entries);
  }
  const precheckKind = (input.precheck as { kind?: unknown } | null | undefined)?.kind;
  if (precheckKind === "watch" || precheckKind === "code") {
    const kind = (input.schedule as { type?: unknown } | undefined)?.type;
    if (kind === "once" || kind === "webhook" || kind === "event" || isTriggerSchedule(input.schedule as RoutineSchedule)) {
      throw new RoutineInputError("A watch checks on a repeating schedule: choose every N minutes, daily or a custom schedule");
    }
    if (target === "room-goal") throw new RoutineInputError("Room goals do not watch for changes yet");
  }
  const requires = parseRoutineRequirements(input.requires);
  const schedule = cleanSchedule(input.schedule, after);
  const precheck = input.precheck == null ? undefined : parseRoutinePrecheck(input.precheck);
  const autoPauseAfter = cleanRoutineAutoPauseAfter(input.autoPauseAfter);
  const mailAlias = parseMailAlias(input.mailAlias);
  if (!mailAlias.ok) throw new RoutineInputError(mailAlias.error);
  const folder = cleanRoutineFolder(input.folder);
  const outcome = cleanOutcomeId(input.outcome);
  const effort = parseRoutineEffort(input.effort);
  if (!effort.ok) throw new RoutineInputError(effort.error);
  if (effort.effort && target === "room-goal") throw new RoutineInputError("Choose the effort on a bot routine; room goals follow each bot.");
  const model = parseRoutineModel(input.model);
  if (!model.ok) throw new RoutineInputError(model.error);
  if (model.model && target === "room-goal") throw new RoutineInputError("A room goal runs on each bot's own model: choose the model on a bot routine");
  const subagentModel = parseRoutineModel(input.subagentModel);
  if (!subagentModel.ok) throw new RoutineInputError(subagentModel.error);
  if (subagentModel.model && target === "room-goal") throw new RoutineInputError("A room goal's bots pick their own sub-agent model: choose it on a bot routine");
  const actAs = parseRoutineActAs(input.actAs);
  if (!actAs.ok) throw new RoutineInputError(actAs.error);
  if (actAs.actAs !== undefined && target === "room-goal") throw new RoutineInputError("A room goal's bots act with their own roles: choose \"Au nom de\" on a bot routine");
  if (input.access != null && input.access !== "read-and-draft") throw new Error("Choose read-and-draft access or none");
  const goal = goalOfInput(input.goal, prompt, target);
  return {
    name,
    prompt: goal.prompt,
    target,
    botId,
    groupId: target === "room-goal" ? groupId : undefined,
    runOn,
    enabled: input.enabled !== false,
    schedule,
    durationMinutes: Math.min(240, Math.max(5, Math.round(Number(input.durationMinutes) || 30))),
    ...(timeoutMinutes === undefined ? {} : { timeoutMinutes }),
    attachments,
    ...(phoneLine ? { phoneLine } : {}),
    ...(continuity ? { continuity: true } : {}),
    ...(sameConversation ? { sameConversation: true } : {}),
    ...(payloadFilter ? { payloadFilter } : {}),
    ...(input.overlap === "queue" ? { overlap: "queue" as const } : {}),
    ...(input.onlyWhenPresent === true ? { onlyWhenPresent: true } : {}),
    // A one-time routine has no schedule to keep running beside it.
    ...(input.runOnStartup === true && schedule.type !== "once" ? { runOnStartup: true } : {}),
    ...(typeof input.postResults === "boolean" ? { postResults: input.postResults } : {}),
    ...(mailAlias.alias ? { mailAlias: mailAlias.alias } : {}),
    ...(precheck ? { precheck } : {}),
    ...(requires ? { requires } : {}),
    ...(autoPauseAfter === undefined ? {} : { autoPauseAfter }),
    ...(folder ? { folder } : {}),
    ...(outcome ? { outcome } : {}),
    // Only meaningful on a schedule with a known end; ignore otherwise.
    ...(input.deleteWhenFinished === true && scheduleHasKnownEnd(input.schedule) ? { deleteWhenFinished: true } : {}),
    ...(input.access === "read-and-draft" ? { access: "read-and-draft" as const } : {}),
    ...(model.model ? { model: model.model } : {}),
    ...(subagentModel.model ? { subagentModel: subagentModel.model } : {}),
    ...(actAs.actAs !== undefined ? { actAs: actAs.actAs } : {}),
    ...(effort.effort ? { effort: effort.effort } : {}),
    ...(goal.goal ? { goal: goal.goal } : {}),
  };
}

/**
 * #4098: a bot routine's goal is its `/goal` line (with its `/deadline` line)
 * in the instructions. A `goal` input (released apps, the phone, the bots'
 * tools, an update that kept its stored goal) lands as that line; without
 * one, the line is read. A stored goal (it has a status) keeps its progress.
 */
function goalOfInput(value: RoutineInput["goal"], prompt: string, target: Routine["target"]): { prompt: string; goal?: RoutineGoal } {
  if (value === undefined && target === "bot") {
    const read = routineGoalOfLines(prompt);
    if (!read.ok) throw new RoutineInputError(read.error);
    return { prompt, ...(read.goal ? { goal: read.goal } : {}) };
  }
  const goal = value && typeof value === "object" && "status" in value
    ? { ok: true as const, goal: loadRoutineGoal(value) }
    : parseRoutineGoal(value);
  if (!goal.ok) throw new RoutineInputError(goal.error);
  if (goal.goal && target === "room-goal") throw new RoutineInputError("A room goal already has its goal: set a goal on a bot routine");
  if (target !== "bot") return { prompt };
  return { prompt: writeRoutineGoalLines(prompt, goal.goal), ...(goal.goal ? { goal: goal.goal } : {}) };
}
