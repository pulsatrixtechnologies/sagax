// Readers and cleaners of stored routines data: fields the routines file
// holds are read back one by one, and inputs are cleaned before they are
// written or handed to the scheduler. Moved verbatim out of routines.ts.
import { z } from "zod";
import type { RoutineContextAttachment, RoutineGoalStatus, RoutineRun, RoutineTarget } from "./routine-run-types.ts";
import type { RoutineSchedule } from "./routine-scheduling.ts";
import { loadRoutineReadiness } from "./routine-readiness.ts";
import type { RoutineRequestOperation } from "../../shared/routine-request.ts";
import { cleanGithubEventSchedule } from "../../shared/routine-github.ts";
import { cleanProductEventSchedule } from "../../shared/routine-product-event.ts";
import { storedTiming } from "../../shared/routine-timing.ts";

const persistedSourceThreadId = z.string().trim().min(1).optional().catch(undefined);

function loadRunAs(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= 64 ? value : undefined;
}

const MAX_ATTACHMENTS = 50;
const attachmentSchema = z.object({
  id: z.string().trim().min(1).max(200),
  kind: z.enum(["file", "image"]),
  name: z.string().trim().min(1).max(255),
  path: z.string().trim().min(1).max(4_096),
  size: z.number().finite().nonnegative(),
});
const ROUTINE_REQUEST_ACTIONS = new Set<RoutineRequestOperation["action"]>([
  "create",
  "update",
  "pause",
  "resume",
  "run_now",
  "delete",
  "rotate_webhook_key",
]);

function isRoutineRequestAction(value: unknown): value is RoutineRequestOperation["action"] {
  return typeof value === "string" && ROUTINE_REQUEST_ACTIONS.has(value as RoutineRequestOperation["action"]);
}

function cleanAttachments(value: unknown): RoutineContextAttachment[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > MAX_ATTACHMENTS) {
    throw new Error(`Add no more than ${MAX_ATTACHMENTS} attachments`);
  }
  const ids = new Set<string>();
  return value.map((candidate) => {
    const parsed = attachmentSchema.safeParse(candidate);
    if (!parsed.success || parsed.data.name.includes("\0") || parsed.data.path.includes("\0")) {
      throw new Error("Choose a valid attachment");
    }
    if (ids.has(parsed.data.id)) throw new Error("Each attachment must be unique");
    ids.add(parsed.data.id);
    return { ...parsed.data };
  });
}

function cleanTimeoutMinutes(value: unknown): number | undefined {
  if (value == null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 5 || value > 240) {
    throw new Error("Run limit must be a whole number from 5 to 240 minutes");
  }
  return value;
}

function loadTimeoutMinutes(value: unknown): number | undefined {
  try {
    return cleanTimeoutMinutes(value);
  } catch {
    return undefined;
  }
}

/** A malformed legacy metadata field must not make the scheduler forget the
 * otherwise valid routine or run that owns it. New writes still fail closed. */
function loadAttachments(value: unknown): RoutineContextAttachment[] {
  try {
    return cleanAttachments(value);
  } catch {
    return [];
  }
}

/** How many stored settled runs one slice after a start loads (#3563). */
const STORED_RUNS_PER_SLICE = 200;

/** One run as the routines file stored it, cleaned for the scheduler. */
function loadStoredRun(run: RoutineRun): RoutineRun {
  const target = loadTarget(run.target);
  const loaded: RoutineRun = {
    ...run,
    readiness: loadRoutineReadiness(run.readiness),
    target,
    goalStatus: loadGoalStatus(run.goalStatus, target),
    groupId: loadGroupId(run.groupId, target),
    runOn: run.runOn ?? "maus",
    timeoutMinutes: loadTimeoutMinutes(run.timeoutMinutes),
    attachments: loadAttachments(run.attachments),
    sourceThreadId: persistedSourceThreadId.parse(run.sourceThreadId),
    resultsThreadId: persistedSourceThreadId.parse(run.resultsThreadId),
    runAs: loadRunAs(run.runAs),
    access: run.access === "read-and-draft" ? "read-and-draft" as const : undefined,
    eventSource: run.eventSource === "app" || run.eventSource === "wait" ? run.eventSource : undefined,
    sameConversation: run.sameConversation === true ? true : undefined,
    checkKey: typeof run.checkKey === "string" && run.checkKey ? run.checkKey.slice(0, 200) : undefined,
    claimCardAt: typeof run.claimCardAt === "number" && Number.isFinite(run.claimCardAt) ? run.claimCardAt : undefined,
  };
  if (loaded.timeoutMinutes === undefined) delete loaded.timeoutMinutes;
  if (loaded.runAs === undefined) delete loaded.runAs;
  if (loaded.access === undefined) delete loaded.access;
  if (loaded.eventSource === undefined) delete loaded.eventSource;
  if (loaded.sameConversation === undefined) delete loaded.sameConversation;
  if (loaded.checkKey === undefined) delete loaded.checkKey;
  if (loaded.claimCardAt === undefined) delete loaded.claimCardAt;
  return loaded;
}

function cloneSchedule(schedule: RoutineSchedule): RoutineSchedule {
  if (schedule.type === "webhook") return { type: "webhook" };
  if (schedule.type === "event") {
    if (schedule.source === "perspicax") return cleanProductEventSchedule(schedule);
    return schedule.source === "github" ? cleanGithubEventSchedule(schedule) : { type: "event", source: "email" };
  }
  if (schedule.type === "once") return { type: "once", at: schedule.at };
  if (schedule.type === "limit_reset") return { type: "limit_reset", engine: schedule.engine, repeat: schedule.repeat, at: schedule.at };
  if (schedule.type === "cron") return { ...schedule };
  if (schedule.type === "interval") {
    return {
      type: "interval",
      everyMinutes: schedule.everyMinutes,
      anchorAt: schedule.anchorAt,
      ...(schedule.weekdays ? { weekdays: [...schedule.weekdays] } : {}),
      ...(schedule.window ? { window: { ...schedule.window } } : {}),
      ...(schedule.endsAt === undefined ? {} : { endsAt: schedule.endsAt }),
      ...storedTiming(schedule),
    };
  }
  return { type: "daily", time: schedule.time, weekdays: [...schedule.weekdays], ...storedTiming(schedule) };
}

function loadTarget(value: unknown): RoutineTarget {
  return value === "room-goal" ? "room-goal" : "bot";
}

const ROUTINE_GOAL_STATUSES = new Set<RoutineGoalStatus>([
  "completed",
  "needs-input",
  "blocked",
  "limit-reached",
  "paused",
  "stopped",
  "failed",
]);

function loadGoalStatus(value: unknown, target: RoutineTarget): RoutineGoalStatus | undefined {
  return target === "room-goal" && typeof value === "string" && ROUTINE_GOAL_STATUSES.has(value as RoutineGoalStatus)
    ? value as RoutineGoalStatus
    : undefined;
}

function loadGroupId(value: unknown, target: RoutineTarget): string | undefined {
  if (target !== "room-goal" || typeof value !== "string") return undefined;
  return value.trim() || undefined;
}

function finishedOrder(run: RoutineRun): number {
  return run.finishedAt ?? run.createdAt;
}

export { STORED_RUNS_PER_SLICE, cleanAttachments, cleanTimeoutMinutes, cloneSchedule, finishedOrder, isRoutineRequestAction, loadAttachments, loadGroupId, loadRunAs, loadStoredRun, loadTarget, loadTimeoutMinutes, persistedSourceThreadId };
