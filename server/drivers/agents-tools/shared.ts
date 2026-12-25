import { EFFORT_LEVELS } from "../../../shared/model-selection.ts";
import { parseRoutineEffort } from "../../../shared/routine-effort.ts";
import { parseRoutineGoal } from "../../../shared/routine-goal.ts";
// Shared schema fragments and call helpers for agents-tools families.
// Definitions and handlers live beside each family; this module holds what
// more than one family imports. Never import server/index.ts.
import { randomUUID } from "node:crypto";
import { normalizeCronSchedule } from "../../../shared/routine-schedule.ts";
import type { Json } from "../agents-client.ts";
import type { HarnessClient } from "../agents-client.ts";
import { boundedAgentResult } from "../agents-result.ts";
import type { ToolCallContext } from "../agents-call-types.ts";
import { renderPeerDeliveryReceipts, type PeerDeliveryOutcome, type PeerDeliveryReceipt } from "../../peers/peer-delivery.ts";
import { isOutsideLine, outsideSpeaker } from "../../../shared/outside-line.ts";

export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

// One flat object, deliberately free of oneOf/const/format: several agent
// CLIs flatten or drop JSON-Schema composition keywords when converting MCP
// tools into their provider's function-call format, and a model that never
// saw the branches guesses shapes forever (the 0.1.38 field failure). The
// per-type rules live in descriptions and are enforced with guiding errors
// in normalizeScheduleInput below.
export const ROUTINE_SCHEDULE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  description:
    'cron (expression, timeZone), once (at), weekly (time, weekdays), daily (time), interval (every_minutes), limit_reset (an AI usage limit resets).',
  properties: {
    type: {
      type: "string",
      enum: ["once", "weekly", "daily", "interval", "cron", "limit_reset"],
    },
    expression: {
      type: "string",
      maxLength: 256,
      description: "cron: 5 fields (min hour dom month dow), e.g. 0 9 L * *, 0 9 * * MON#2; no seconds, year or @macros.",
    },
    timeZone: {
      type: "string",
      maxLength: 128,
      description: "cron: IANA name, not an offset.",
    },
    at: {
      type: "string",
      description: "once: future RFC3339 with offset.",
    },
    engine: {
      type: "string",
      description: "limit_reset: engine id; omit for yours.",
    },
    repeat: {
      type: "string",
      enum: ["once", "every_reset"],
      description: "limit_reset; default once.",
    },
    time: {
      type: "string",
      description: "weekly/daily: local HH:MM.",
    },
    weekdays: {
      type: "array",
      items: { type: "string", enum: WEEKDAYS },
      description: "weekly: required. interval: optional filter.",
    },
    every_minutes: {
      type: "integer",
      minimum: 5,
      maximum: 1_440,
      description: "interval: minutes between runs.",
    },
    starts_at: {
      type: "string",
      description: "interval: RFC3339 cadence anchor.",
    },
    window_start: {
      type: "string",
      description: "interval: local HH:MM, with window_end.",
    },
    window_end: {
      type: "string",
      description: "interval: local HH:MM, same day.",
    },
    ends_at: {
      type: "string",
      description: "interval: inclusive RFC3339 cutoff.",
    },
    every_day: {
      type: "boolean",
      description: "update: true clears weekdays.",
    },
    all_day: {
      type: "boolean",
      description: "update: true clears the window.",
    },
    never_ends: {
      type: "boolean",
      description: "update: true clears ends_at.",
    },
    timing: {
      type: "string",
      enum: ["exact", "flexible"],
      description: "flexible: early/late windows; default exact.",
    },
    window_early_minutes: {
      type: "integer",
      minimum: 0,
      description: "flexible: default 15.",
    },
    window_late_minutes: {
      type: "integer",
      minimum: 0,
      description: "flexible: default 15; 0 = on time.",
    },
  },
  required: ["type"],
} as const;

// The routine fields are one constant used by both routine tools below:
// spread into propose_routine, and as the `changes` of propose_routine_action.
// On the wire each tool still carries the schema written out in full. Sharing
// it there would need $ref/$defs, which provider conversions do not survive
// (see the note on ROUTINE_SCHEDULE_SCHEMA and #544).
export const ROUTINE_FIELDS_SCHEMA = {
  name: { type: "string", minLength: 1, maxLength: 80, description: "Shown in Routines." },
  instructions: {
    type: "string",
    minLength: 1,
    maxLength: 20_000,
    description: "For each run.",
  },
  schedule: ROUTINE_SCHEDULE_SCHEMA,
  run_on: {
    type: "string",
    // "box" is Boat's historical run_on destination id (agents wire contract).
    enum: ["maus", "box"],
    description: "maus (default): bot model+computer (incl. VPS); box: bot cloud computer.",
  },
  timeout_minutes: {
    type: "integer",
    minimum: 5,
    maximum: 240,
    description: "Active-work limit; omit for none.",
  },
  clear_timeout: {
    type: "boolean",
    description: "update: true clears timeout_minutes.",
  },
  continuity: {
    type: "boolean",
    description: "true feeds the last run report into the next run.",
  },
  same_conversation: {
    type: "boolean",
    description: "true: reuse the previous run's work thread.",
  },
  webhook_payload_filter: {
    type: "object",
    description: "Webhook: {path: text} the payload must contain. {} clears it.",
  },
  run_on_startup: {
    type: "boolean",
    description: "true: also run each time Sagax starts.",
  },
  overlap: {
    type: "string",
    enum: ["skip", "queue"],
    description: "While a run works: skip (default) or queue one.",
  },
  watch: {
    type: ["object", "null"],
    description: "Wake only on change/match. {kind:\"watch\", source:{type: files|command|tool, ...}, condition? {test, op, value?}, wakeOn? change|match, track?, firstRun?, whenAsleep?}. A tool source needs {type:\"tool\", tool: string, args? object}. A files source needs {type:\"files\", path: string, recursive?, readBytes?, pattern?}. A command source needs {type:\"command\", command: string}. Repeating schedule; null clears.",
  },
  folder: {
    type: ["string", "null"],
    maxLength: 60,
    description: "Routines folder; null removes.",
  },
  model: {
    type: ["string", "null"],
    maxLength: 200,
    description: "Runs' model id on this bot's engine; null resets.",
  },
  subagent_model: {
    type: ["string", "null"],
    maxLength: 200,
    description: "Claude sub-agent model; null falls back to model, then the fast model.",
  },
  act_as: {
    type: ["string", "null"],
    maxLength: 120,
    description: "Perspicax role slug for runs; \"\" = own access; null resets.",
  },
  requires_computer: {
    type: "boolean",
    description: "true: a run waits for the bot's computer online.",
  },
  effort: {
    type: ["string", "null"],
    enum: [...EFFORT_LEVELS, null],
    description: "Runs' effort; null resets.",
  },
  goal: {
    type: ["string", "object", "null"],
    description: "Objective in words or {text, deadline (RFC 3339)}; stops once reached; null removes.",
  },
  delete_when_finished: {
    type: "boolean",
    description: "Delete when the schedule ends and the last run settles.",
  },
} as const;

// propose_profile's one sentence about for_bot_id, which a bot that is not a
// Primary Bot is not shown (catalogTools), along with the parameter itself.
export const CHIEF_PROFILE_TARGET = " A Primary Bot may pass for_bot_id (from list_bots) for a requested change to any bot of its person.";
// 2026-10-20 ("le bot principal fait tout"): the person's own words,
// for a Primary Bot the person asked now; the change then applies at once.
export const PERSON_QUOTE = {
  type: "string", maxLength: 600,
  description: "Primary Bot: the person's own words asking this now (bot named); applies at once.",
} as const;
export const PROPOSAL_OUTCOME = " Full Access may apply the change at once. If applied, carry on; only a pending result ends the turn. Never claim success from the permission mode alone.";
/** Routines, skills, profile and model: a bot's change to itself applies at
 * any level (server/direct-apply.ts). */
export const SELF_CHANGE_OUTCOME = " Your own routines, skills, profile or model change at once (the person sees an Undo); another bot's change may wait for confirmation. If applied, carry on; only a pending result ends the turn. Never claim success without an applied result.";

/** Every tool, in the order it is listed. Four peer tools are worded
 * differently for an external runtime, which may poll inside one process. */

export const EXTERNAL_STATUS_GUIDANCE = "Use check_delegation or wait_delegation with this task id to retrieve the result; polling is allowed without ending this external runtime.";
/** How many entries a memory_update reply names when its write moved some
 * to the archive; the rest are counted. */
const MOVED_ENTRIES_SHOWN = 5;

function firstFew(lines: string[]): string {
  const shown = lines.slice(0, MOVED_ENTRIES_SHOWN).map(line => line.split("\n")[0]);
  return shown.join("\n") + (lines.length > shown.length ? "\n…and " + (lines.length - shown.length) + " more" : "");
}

export function memoryMovedText(result: Json): string {
  const lines = (value: unknown) => Array.isArray(value) ? value.filter((line): line is string => typeof line === "string") : [];
  const moved = lines(result.moved);
  if (!moved.length) return "";
  const count = moved.length === 1 ? "1 older entry" : moved.length + " older entries";
  const note = "\nTo stay within what loads each session, moved " + count + " to memory/archive.md (session_search finds them):\n" + firstFew(moved);
  const undated = lines(result.undated);
  if (!undated.length) return note;
  const subject = undated.length === 1 ? "1 line has" : undated.length + " lines have";
  return note + "\n" + subject + " no date. Undated lines stay in place, so even recent dated entries can move first.\n"
    + firstFew(undated) + "\nTo date a note, remove it and append it again. Remove obsolete notes.";
}

export const SHORT_WEEKDAYS = {
  mon: "monday",
  tue: "tuesday",
  tues: "tuesday",
  wed: "wednesday",
  thu: "thursday",
  thur: "thursday",
  thurs: "thursday",
  fri: "friday",
  sat: "saturday",
  sun: "sunday",
} as const satisfies Record<string, (typeof WEEKDAYS)[number]>;

export const SUPPORTED_SCHEDULES =
  'Supported schedules: {"type":"once","at":"2026-09-01T09:00:00+05:30"} (future RFC3339 with explicit offset), ' +
  '{"type":"weekly","time":"09:00","weekdays":["monday","friday"]}, {"type":"daily","time":"09:00"}, ' +
  '{"type":"interval","every_minutes":15,"weekdays":["monday","friday"],"window_start":"09:00","window_end":"17:00"}, ' +
  '{"type":"limit_reset","engine":"claude","repeat":"once"} (run when that AI usage limit resets; omit engine for your own), ' +
  'or {"type":"cron","expression":"0 9 1 * *","timeZone":"Asia/Kolkata"} (monthly at 09:00 on day 1; five fields and an explicit IANA timezone). ' +
  'A repeating schedule may set "timing" to "flexible" with window_early_minutes and window_late_minutes (default 15; together capped at half the gap).';

/** The outcome of coercing a model-sent schedule: the harness-dialect
 * schedule, or a message telling the model exactly what to send instead. */
export interface NormalizedSchedule {
  schedule?: Json;
  error?: string;
}

/** Timing fields the model may send, copied onto the harness schedule. */
export function copiedTiming(raw: Json): Json {
  const out: Json = {};
  if (typeof raw.timing === "string") out.timing = raw.timing;
  const early = raw.window_early_minutes ?? raw.windowEarlyMinutes;
  const late = raw.window_late_minutes ?? raw.windowLateMinutes;
  if (typeof early === "number") out.windowEarlyMinutes = early;
  if (typeof late === "number") out.windowLateMinutes = late;
  return out;
}

/** A schedule as the harness accepts it, or a message telling the model
 * exactly what to send instead. Coercion first, error second: models
 * routinely stringify nested objects, say "daily", or shorten weekday
 * names, and each of those has one obvious meaning. */
export function normalizeScheduleInput(args: Json): NormalizedSchedule {
  let raw = args.schedule;
  if (typeof raw === "string") {
    // Some models deliver nested objects as JSON strings.
    try {
      raw = JSON.parse(raw);
    } catch {
      return { error: `The schedule must be a JSON object, not text. ${SUPPORTED_SCHEDULES}` };
    }
  }
  if (!jsonRecord(raw)) return { error: `The schedule must be a JSON object. ${SUPPORTED_SCHEDULES}` };
  const type = typeof raw.type === "string" ? raw.type.trim().toLowerCase() : "";
  const timingFields = ["timing", "window_early_minutes", "windowEarlyMinutes", "window_late_minutes", "windowLateMinutes"];
  const fields = type === "once"
    ? ["type", "at"]
    : type === "weekly" || type === "daily"
      ? ["type", "time", "weekdays", ...timingFields]
      : type === "interval"
        ? ["type", "every_minutes", "everyMinutes", "starts_at", "anchorAt", "weekdays", "every_day", "window_start", "window_end", "window", "all_day", "ends_at", "endsAt", "never_ends", ...timingFields]
        : type === "cron"
          ? ["type", "expression", "timeZone", ...timingFields]
          : type === "limit_reset"
            ? ["type", "engine", "repeat"]
            : null;
  // Provider conversions may send unused optional fields as null. Ignore
  // those, but never silently discard an actual scheduling constraint (for
  // example timezone or a misspelled starts_at) and approve different work.
  const unsupported = fields && Object.keys(raw).find((key) => raw[key] != null && !fields.includes(key));
  if (unsupported) {
    const hint = type === "once" && unsupported === "timeZone"
      ? 'A once schedule takes no "timeZone": its zone is the offset inside "at", for example 2026-09-01T09:00:00+05:30.'
      : "Weekly and daily times use the computer's timezone from list_routines.";
    return { error: `Unsupported ${type} schedule field "${unsupported}". ${hint} ${SUPPORTED_SCHEDULES}` };
  }
  if (type === "cron") {
    try {
      return { schedule: { ...normalizeCronSchedule({ type, expression: raw.expression, timeZone: raw.timeZone }), ...copiedTiming(raw) } };
    } catch (error) {
      return { error: `${error instanceof Error ? error.message : "Invalid cron schedule"}. ${SUPPORTED_SCHEDULES}` };
    }
  }
  if (type === "limit_reset") return limitResetSchedule(raw.engine, raw.repeat);
  if (type === "once") {
    if (typeof raw.at !== "string" || !raw.at.trim()) {
      return { error: `A once schedule needs "at": a future RFC3339 date-time with an explicit offset, for example 2026-09-01T09:00:00+05:30.` };
    }
    return { schedule: { type: "once", at: raw.at.trim() } };
  }
  if (type === "weekly" || type === "daily") {
    const time = typeof raw.time === "string" ? raw.time.trim() : "";
    if (!time) return { error: `A ${type} schedule needs "time" in 24-hour HH:MM, for example 09:00.` };
    let weekdays: string[];
    if (type === "daily") {
      // daily = weekly on all seven days; an explicit weekdays list narrows it.
      weekdays = Array.isArray(raw.weekdays) && raw.weekdays.length ? raw.weekdays : [...WEEKDAYS];
    } else {
      if (!Array.isArray(raw.weekdays) || raw.weekdays.length === 0) {
        return { error: `A weekly schedule needs "weekdays", for example ["monday","friday"], or use {"type":"daily"} to run every day.` };
      }
      weekdays = raw.weekdays;
    }
    const normalized: string[] = [];
    for (const day of weekdays) {
      const lower = String(day).trim().toLowerCase();
      const full = (WEEKDAYS as readonly string[]).includes(lower)
        ? lower
        : Object.hasOwn(SHORT_WEEKDAYS, lower)
          ? SHORT_WEEKDAYS[lower as keyof typeof SHORT_WEEKDAYS]
          : undefined;
      if (!full) return { error: `Unsupported weekday "${String(day)}". Use full names: ${WEEKDAYS.join(", ")}.` };
      if (!normalized.includes(full)) normalized.push(full);
    }
    return { schedule: { type: "weekly", time, weekdays: normalized, ...copiedTiming(raw) } };
  }
  if (type === "interval") {
    for (const flag of ["every_day", "all_day", "never_ends"]) {
      if (raw[flag] != null && typeof raw[flag] !== "boolean") {
        return { error: `"${flag}" must be true or false.` };
      }
    }
    if (raw.window != null && (!jsonRecord(raw.window)
      || Object.keys(raw.window).some((key) => key !== "start" && key !== "end")
      || typeof raw.window.start !== "string" || typeof raw.window.end !== "string")) {
      return { error: '"window" must contain "start" and "end" in HH:MM, for example {"start":"09:00","end":"17:00"}.' };
    }
    const rawMinutes = raw.every_minutes ?? raw.everyMinutes;
    const everyMinutes = Number(rawMinutes);
    if (!Number.isInteger(everyMinutes) || everyMinutes < 5 || everyMinutes > 1_440) {
      return { error: 'An interval schedule needs "every_minutes": a whole number from 5 to 1440.' };
    }
    const rawStart = raw.starts_at ?? raw.anchorAt;
    if (rawStart !== undefined && (typeof rawStart !== "string" || !rawStart.trim())) {
      return { error: '"starts_at" must be an RFC3339 date-time with an explicit timezone offset.' };
    }
    if (raw.every_day === true && Array.isArray(raw.weekdays) && raw.weekdays.length > 0) {
      return { error: 'Choose interval "weekdays" or "every_day", not both.' };
    }
    let intervalWeekdays: string[] | null | undefined;
    if (raw.every_day === true) {
      intervalWeekdays = null;
    } else if (raw.weekdays !== undefined) {
      if (!Array.isArray(raw.weekdays) || raw.weekdays.length === 0) {
        return { error: 'Interval "weekdays" must contain at least one full weekday name.' };
      }
      intervalWeekdays = [];
      for (const day of raw.weekdays) {
        const lower = String(day).trim().toLowerCase();
        const full = (WEEKDAYS as readonly string[]).includes(lower)
          ? lower
          : Object.hasOwn(SHORT_WEEKDAYS, lower)
            ? SHORT_WEEKDAYS[lower as keyof typeof SHORT_WEEKDAYS]
            : undefined;
        if (!full) return { error: `Unsupported weekday "${String(day)}". Use full names: ${WEEKDAYS.join(", ")}.` };
        if (!intervalWeekdays.includes(full)) intervalWeekdays.push(full);
      }
    }
    const rawWindow = jsonRecord(raw.window) ? raw.window : undefined;
    const windowStart = raw.window_start ?? rawWindow?.start;
    const windowEnd = raw.window_end ?? rawWindow?.end;
    if (raw.all_day === true && (windowStart !== undefined || windowEnd !== undefined)) {
      return { error: 'Choose window_start + window_end or "all_day", not both.' };
    }
    let window: Json | null | undefined;
    if (raw.all_day === true) {
      window = null;
    } else if (windowStart !== undefined || windowEnd !== undefined) {
      if (typeof windowStart !== "string" || !windowStart.trim() || typeof windowEnd !== "string" || !windowEnd.trim()) {
        return { error: 'An interval time window needs both "window_start" and "window_end" in 24-hour HH:MM.' };
      }
      window = { start: windowStart.trim(), end: windowEnd.trim() };
    }
    const rawEnd = raw.ends_at ?? raw.endsAt;
    if (raw.never_ends === true && rawEnd !== undefined) {
      return { error: 'Choose "ends_at" or "never_ends", not both.' };
    }
    let endsAt: string | null | undefined;
    if (raw.never_ends === true) endsAt = null;
    else if (rawEnd !== undefined) {
      if (typeof rawEnd !== "string" || !rawEnd.trim()) {
        return { error: '"ends_at" must be an RFC3339 date-time with an explicit timezone offset.' };
      }
      endsAt = rawEnd.trim();
    }
    return {
      schedule: {
        type: "interval",
        everyMinutes,
        ...(typeof rawStart === "string" ? { anchorAt: rawStart.trim() } : {}),
        ...(intervalWeekdays !== undefined ? { weekdays: intervalWeekdays } : {}),
        ...(window !== undefined ? { window } : {}),
        ...(endsAt !== undefined ? { endsAt } : {}),
        ...copiedTiming(raw),
      },
    };
  }
  if (type === "hourly" || type === "minutes") {
    return { error: `Use an interval schedule for every-N-minutes work. ${SUPPORTED_SCHEDULES}` };
  }
  return { error: `Unknown schedule type "${type || "(missing)"}". ${SUPPORTED_SCHEDULES}` };
}

/** No engine means the bot's own, which the harness fills when the request is saved. */
export function limitResetSchedule(engine: unknown, repeat: unknown): NormalizedSchedule {
  if (engine != null && (typeof engine !== "string" || !engine.trim())) {
    return { error: 'engine must be an engine id such as "claude" or "codex"; omit it for your own engine.' };
  }
  if (repeat != null && repeat !== "once" && repeat !== "every_reset") {
    return { error: 'repeat must be "once" or "every_reset".' };
  }
  return {
    schedule: {
      type: "limit_reset",
      ...(typeof engine === "string" ? { engine: engine.trim() } : {}),
      repeat: repeat === "every_reset" ? "every_reset" : "once",
    },
  };
}

export type RoutineAction = "update" | "pause" | "resume" | "run_now" | "delete" | "rotate_webhook_key";

/** Keeps a large result within what a model should be handed, saving the
 * rest in the harness for tool_result_read. */
export const capResult = (text: string, context: ToolCallContext) => boundedAgentResult(text, (retained, truncated) => {
  // The standing capability cannot write/read cached tool results. Keep the
  // normal bounded fallback without making a forbidden request or retrying.
  if (context.externalRuntime) throw new Error("External runtime results are not cached");
  return context.client.api("/api/internal/tool-result", { method: "POST", signal: AbortSignal.timeout(3_000),
    body: JSON.stringify({ text: retained, truncated }) });
});

/** "1st", "2nd", "3rd", "4th": the queue position as a person says it. */
export function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  const rem10 = n % 10;
  return `${n}${rem10 === 1 ? "st" : rem10 === 2 ? "nd" : rem10 === 3 ? "rd" : "th"}`;
}

export function jsonRecord(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function routineAction(value: unknown): RoutineAction | null {
  return value === "update" || value === "pause" || value === "resume" || value === "run_now" || value === "delete" || value === "rotate_webhook_key"
    ? value
    : null;
}

const TRIGGER_SHAPE = "trigger must be { type: \"webhook\" }, { type: \"email\" } or { type: \"github\", events?, filters? }.";

/** A routine's own trigger as a bot passes it. GitHub (I3) also carries the
 * event kinds and filters; the service validates them against the catalog. */
export function normalizeTrigger(raw: unknown): {
  trigger?: { type: "webhook" | "email" } | { type: "github"; events?: unknown; filters?: unknown };
  error?: string;
} {
  if (raw === undefined || raw === null) return {};
  let value: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { error: TRIGGER_SHAPE };
    try { value = JSON.parse(trimmed); }
    catch { return { error: TRIGGER_SHAPE }; }
  }
  if (!jsonRecord(value)) return { error: TRIGGER_SHAPE };
  if (value.type === "github") {
    const extra = Object.keys(value).filter((key) => key !== "type" && key !== "events" && key !== "filters");
    if (extra.length > 0) return { error: TRIGGER_SHAPE };
    return {
      trigger: {
        type: "github",
        ...(value.events !== undefined && value.events !== null ? { events: value.events } : {}),
        ...(value.filters !== undefined && value.filters !== null ? { filters: value.filters } : {}),
      },
    };
  }
  const extra = Object.keys(value).filter((key) => key !== "type");
  if (extra.length > 0 || (value.type !== "webhook" && value.type !== "email")) return { error: TRIGGER_SHAPE };
  return { trigger: { type: value.type } };
}

export function routineFields(args: Json): { fields: Json; error?: string } {
  const fields: Json = {};
  // list_routines returns the harness names. Accept those when a model
  // copies back a definition, as we already do for interval fields.
  const destination = (value: unknown) => value === "box" ? "cloud" : value;
  if (args.run_on != null && args.runOn != null && destination(args.run_on) !== destination(args.runOn)) {
    return { fields, error: "Choose one run_on destination; run_on and runOn disagree." };
  }
  if (args.timeout_minutes != null && args.timeoutMinutes != null && args.timeout_minutes !== args.timeoutMinutes) {
    return { fields, error: "Choose one timeout_minutes limit; timeout_minutes and timeoutMinutes disagree." };
  }
  const runOn = destination(args.run_on ?? args.runOn);
  const timeoutMinutes = args.timeout_minutes ?? args.timeoutMinutes;
  if (runOn != null && runOn !== "maus" && runOn !== "cloud") {
    return { fields, error: 'Use run_on="maus" for the bot’s current model and configured computer (including VPS), or run_on="box" only for the bot’s cloud computer. Legacy "cloud" also means box.' };
  }
  if (timeoutMinutes != null && (
    typeof timeoutMinutes !== "number" || !Number.isInteger(timeoutMinutes) || timeoutMinutes < 5 || timeoutMinutes > 240
  )) {
    return { fields, error: "timeout_minutes must be a whole number from 5 to 240. Use clear_timeout to remove a limit." };
  }
  if (args.continuity != null && typeof args.continuity !== "boolean") {
    return { fields, error: "continuity must be true or false." };
  }
  const sameConversation = args.same_conversation ?? args.sameConversation;
  if (args.same_conversation != null && args.sameConversation != null && args.same_conversation !== args.sameConversation) {
    return { fields, error: "Choose one same_conversation value; same_conversation and sameConversation disagree." };
  }
  if (sameConversation != null && typeof sameConversation !== "boolean") {
    return { fields, error: "same_conversation must be true or false." };
  }
  const payloadFilterRaw = args.webhook_payload_filter ?? args.webhookPayloadFilter ?? args.payloadFilter;
  if (payloadFilterRaw !== undefined && payloadFilterRaw !== null) {
    if (!jsonRecord(payloadFilterRaw)) {
      return { fields, error: 'webhook_payload_filter must be an object of field paths and the text each must have, e.g. {"action":"opened","pull_request.base.ref":"main"}.' };
    }
    const entries = Object.entries(payloadFilterRaw);
    if (entries.some(([field, value]) => !field.trim() || field.length > 200
      || !(typeof value === "string" || typeof value === "number" || typeof value === "boolean") || String(value).length > 200)) {
      return { fields, error: 'webhook_payload_filter must be an object of field paths and the text each must have, e.g. {"action":"opened","pull_request.base.ref":"main"}.' };
    }
    if (entries.length > 10) return { fields, error: "webhook_payload_filter takes at most 10 fields." };
  }
  const deleteWhenFinished = args.delete_when_finished ?? args.deleteWhenFinished;
  if (args.delete_when_finished != null && args.deleteWhenFinished != null && args.delete_when_finished !== args.deleteWhenFinished) {
    return { fields, error: "Choose one delete_when_finished value; delete_when_finished and deleteWhenFinished disagree." };
  }
  if (deleteWhenFinished != null && typeof deleteWhenFinished !== "boolean") {
    return { fields, error: "delete_when_finished must be true or false." };
  }
  const runOnStartup = args.run_on_startup ?? args.runOnStartup;
  if (args.run_on_startup != null && args.runOnStartup != null && args.run_on_startup !== args.runOnStartup) {
    return { fields, error: "Choose one run_on_startup value; run_on_startup and runOnStartup disagree." };
  }
  if (runOnStartup != null && typeof runOnStartup !== "boolean") {
    return { fields, error: "run_on_startup must be true or false." };
  }
  if (args.overlap !== undefined && args.overlap !== "skip" && args.overlap !== "queue") {
    return { fields, error: "overlap must be skip or queue." };
  }
  if (args.enabled !== undefined && typeof args.enabled !== "boolean") {
    return { fields, error: "enabled must be true or false." };
  }
  if (args.clear_timeout != null && typeof args.clear_timeout !== "boolean") {
    return { fields, error: "clear_timeout must be true or false." };
  }
  if (args.clear_timeout === true && timeoutMinutes != null) {
    return { fields, error: "Choose timeout_minutes or clear_timeout, not both." };
  }
  if (typeof args.name === "string") fields.name = args.name.trim();
  if (typeof args.instructions === "string") fields.instructions = args.instructions.trim();
  if (args.schedule !== undefined && args.schedule !== null) {
    const normalized = normalizeScheduleInput(args);
    if (normalized.error) return { fields, error: normalized.error };
    fields.schedule = normalized.schedule;
  }
  const trigger = normalizeTrigger(args.trigger);
  if (trigger.error) return { fields, error: trigger.error };
  if (fields.schedule && trigger.trigger) {
    return { fields, error: "Choose exactly one of schedule or trigger." };
  }
  if (trigger.trigger) fields.trigger = trigger.trigger;
  if (runOn != null) fields.runOn = runOn;
  if (args.clear_timeout === true) fields.timeoutMinutes = null;
  else if (timeoutMinutes != null) fields.timeoutMinutes = timeoutMinutes;
  if (typeof args.continuity === "boolean") fields.continuity = args.continuity;
  if (typeof sameConversation === "boolean") fields.sameConversation = sameConversation;
  if (payloadFilterRaw !== undefined) {
    const forWebhook = !trigger.trigger || trigger.trigger.type === "webhook";
    if (!forWebhook && payloadFilterRaw !== null) {
      return { fields, error: "webhook_payload_filter applies only to when trigger.type is webhook." };
    }
    if (payloadFilterRaw === null || (jsonRecord(payloadFilterRaw) && Object.keys(payloadFilterRaw).length === 0)) {
      fields.payloadFilter = null;
    } else if (jsonRecord(payloadFilterRaw)) {
      fields.payloadFilter = Object.fromEntries(
        Object.entries(payloadFilterRaw).map(([field, value]) => [field.trim(), String(value).trim()]),
      );
    }
  }
  if (typeof runOnStartup === "boolean") fields.runOnStartup = runOnStartup;
  if (args.overlap !== undefined) fields.overlap = args.overlap;
  if (typeof args.enabled === "boolean") fields.enabled = args.enabled;
  // 2026-10-26: run only when something changes; checked by the service.
  if (args.watch !== undefined) fields.watch = args.watch;
  // 2026-10-28: the bot's folder to file it in (null: out of its folder).
  if (args.folder !== undefined) fields.folder = args.folder;
  if (typeof deleteWhenFinished === "boolean") fields.deleteWhenFinished = deleteWhenFinished;
  // 2026-11-04: the routine's model (shared/routine-model.ts), checked by the service.
  if (args.model !== undefined) {
    if (args.model !== null && typeof args.model !== "string") return { fields, error: "model must be a model id, or null for the bot's model." };
    fields.model = args.model;
  }
  // #2038: Claude sub-agent model override (shared/claude-subagent-model.ts).
  // null clears; ?? would drop null, so read the key the caller set.
  if (args.subagent_model !== undefined || args.subagentModel !== undefined) {
    if (args.subagent_model != null && args.subagentModel != null && args.subagent_model !== args.subagentModel) {
      return { fields, error: "Choose one subagent_model value; subagent_model and subagentModel disagree." };
    }
    const subagentModel = args.subagent_model !== undefined ? args.subagent_model : args.subagentModel;
    if (subagentModel !== null && typeof subagentModel !== "string") return { fields, error: "subagent_model must be a model id, or null to clear." };
    fields.subagentModel = subagentModel;
  }
  // #1996: the "needs its computer" requirement (Routine.requires.computer).
  const requiresComputer = args.requires_computer ?? args.requiresComputer;
  if (requiresComputer !== undefined) {
    if (typeof requiresComputer !== "boolean") return { fields, error: "requires_computer must be true or false." };
    fields.requiresComputer = requiresComputer;
  }
  // 2026-11-05: the routine's "Au nom de" role (shared/routine-act-as.ts).
  if (args.act_as !== undefined) {
    if (args.act_as !== null && typeof args.act_as !== "string") return { fields, error: "act_as must be a role slug, \"\" for the person's own access, or null." };
    fields.actAs = args.act_as;
  }
  if (args.effort !== undefined) {
    const effort = parseRoutineEffort(args.effort);
    if (!effort.ok) return { fields, error: effort.error };
    fields.effort = effort.effort ?? null;
  }
  // #2696: a goal the runs pursue (shared/routine-goal.ts).
  if (args.goal !== undefined) {
    const goal = parseRoutineGoal(args.goal);
    if (!goal.ok) return { fields, error: goal.error };
    fields.goal = args.goal === null || !goal.goal ? null : { text: goal.goal.text, ...(goal.goal.deadline ? { deadline: goal.goal.deadline } : {}) };
  }
  return { fields };
}

export const HIDDEN_RESULT_KEYS = new Set([
  "webhookKey", "secret", "signingSecret", "pendingToken", "token", "secretHash", "ownerCopiesKey",
]);

/** The model never sees a trigger key, or any string that carries one. */
export function publicProposalValue(value: unknown): unknown {
  if (typeof value === "string") return value.includes("whsec_") ? "[redacted]" : value;
  if (Array.isArray(value)) return value.map(publicProposalValue);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (HIDDEN_RESULT_KEYS.has(key)) continue;
    out[key] = publicProposalValue(child);
  }
  return out;
}

export function ownerKeyNote(result: Json): string {
  if (result.ownerCopiesKey !== true) return "";
  return result.action === "rotate_webhook_key"
    ? "\n\nThe trigger key was rotated; the owner copies its key in the app."
    : "\n\nWebhook created; the owner copies its key in the app";
}

/** Full Access is decided by the harness, not inferred from a model claim or
 * local environment flag. Missing state preserves older pending responses. */
export function completedProposalResult(r: Json, subject: string): { text: string; isError?: boolean } | undefined {
  const state = r.state;
  const result = jsonRecord(r.result) ? r.result : undefined;
  const error = typeof r.error === "string" ? r.error : typeof result?.error === "string" ? result.error : undefined;
  const attention = error ?? (r.settlementPending && typeof r.message === "string" ? r.message : undefined);
  if ((!state || state === "pending") && !error) return undefined;
  const summary = typeof r.summary === "string" && r.summary.trim() ? `\n\n${r.summary.trim()}` : "";
  const details = result ? `\n\nResult: ${JSON.stringify(publicProposalValue(result))}` : "";
  const keyNote = result ? ownerKeyNote(result) : "";
  if (state !== "applied" || (result?.state !== undefined && result.state !== "applied")) {
    return { text: `The request for ${subject} did not complete successfully.${error ? ` ${error}` : ""}${summary}${details}\n\nDo not claim it was applied. Address the reported blocker rather than repeating the request or asking for a duplicate confirmation.`, isError: true };
  }
  return { text: `Applied ${subject}.${summary}${keyNote}${details}${attention ? `\n\nNeeds attention: ${attention}` : ""}\n\nNo additional confirmation is needed. Continue the requested work; do not wait for a review card or ask the user to approve this change again.` };
}

export function confirmationResult(r: Json, fallback: string, noun = "routine"): { text: string; isError?: boolean } {
  const completed = completedProposalResult(r, fallback);
  if (completed) return completed;
  const summary = typeof r.summary === "string" && r.summary.trim() ? `\n\n${r.summary.trim()}` : "";
  return {
    text: `A confirmation card is now visible to the user for ${fallback}.${summary}\n\nThis change has not been applied yet. End this turn and wait for the user to confirm or deny the card; do not claim the ${noun} was created or changed before confirmation.`,
  };
}

/** Who said a recalled line, as the header of a hit or a read. A user-role
 * line another bot delivered with ask_bot is labelled as that bot's: the
 * snippet windows past the provenance note in the text, and a peer's ask
 * recalled as the user's request is the misattribution the note exists to
 * prevent. */
export function recallSpeaker(hit: Json): string {
  if (typeof hit.peer === "string" && hit.peer) return `@${hit.peer} (another bot, via ask_bot, not your user)`;
  const from = typeof hit.from === "string" && hit.from ? hit.from : undefined;
  if (isOutsideLine(hit)) return outsideSpeaker(from);
  if (from) return hit.role === "user" ? `${from} (an application, not your user)` : from;
  return hit.role === "user" ? "user" : "you";
}

export const isPeerDeliveryOutcome = (value: unknown): value is PeerDeliveryOutcome =>
  value === "queued" || value === "injected" || value === "failed";

/** The delivery receipt a peer-send answer carries, as one prose line.
 * Unvalidated JSON stays out: a malformed receipt renders nothing rather
 * than half a line of somebody else's text. */
export function deliveryNote(r: Json): string {
  const receipt = (r as { receipt?: unknown }).receipt;
  if (!receipt || typeof receipt !== "object") return "";
  const { botId, botName, outcome, detail, taskId, requestId } = receipt as Record<string, unknown>;
  if (typeof botId !== "string" || !botId || typeof detail !== "string" || !detail) return "";
  if (!isPeerDeliveryOutcome(outcome)) return "";
  const parsed: PeerDeliveryReceipt = {
    botId,
    ...(typeof botName === "string" && botName ? { botName } : {}),
    outcome,
    detail,
    ...(typeof taskId === "string" && taskId ? { taskId } : {}),
    ...(typeof requestId === "string" && requestId ? { requestId } : {}),
  };
  return renderPeerDeliveryReceipts([parsed]);
}

/** When a recalled line was said, on the machine's own clock. `toISOString()`
 * answers in UTC, which disagrees with every other day the bot is shown: a
 * bare `since`/`until` date is read as local midnight (recent-work.ts
 * parseSince), the recent-work brief's times are local (whenLabel), and the
 * daily memory logs are named after the local day. East of UTC a message
 * from this morning was being dated yesterday, so a search for today's work
 * came back stamped with the wrong date. */
export function recallWhen(at: unknown, dateOnly: boolean): string {
  if (typeof at !== "number" || !Number.isFinite(at)) return "";
  const said = new Date(at);
  if (!Number.isFinite(said.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${said.getFullYear()}-${pad(said.getMonth() + 1)}-${pad(said.getDate())}`;
  return dateOnly ? day : `${day} ${pad(said.getHours())}:${pad(said.getMinutes())}`;
}

/** The act request a wrapper tool stands for: always a plain /api route, so
 * the person's own rights and the bot's approval mode decide. */
export function wrapperAct(name: string, args: Json): Json | { error: string } {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  if (name === "answer_approval") {
    const threadId = str(args.thread_id);
    const requestId = str(args.request_id);
    if (!/^[\w-]+$/.test(threadId) || !requestId) return { error: "answer_approval needs thread_id and request_id." };
    if (args.decision !== "allow" && args.decision !== "deny") return { error: "decision is allow or deny." };
    return { method: "POST", path: `/api/threads/${threadId}/respond`, body: { requestId, behavior: args.decision } };
  }
  if (name === "nudge_person") {
    const principalId = str(args.principal_id);
    const groupId = str(args.group_id);
    if (!principalId === !groupId) return { error: "Give principal_id or group_id, not both." };
    return { method: "POST", path: "/api/nudges", body: principalId ? { principalId } : { groupId } };
  }
  if (name === "manage_pairing") {
    if (args.action === "list") return { method: "GET", path: "/api/auth/pairing" };
    if (args.action === "create") return { method: "POST", path: "/api/auth/pairing", body: Array.isArray(args.scopes) ? { scopes: args.scopes } : {} };
    return { error: "action is list or create." };
  }
  if (args.action === "get") return { method: "GET", path: "/api/config" };
  if (args.action === "patch" && args.patch && typeof args.patch === "object" && !Array.isArray(args.patch)) return { method: "PATCH", path: "/api/config", body: args.patch as Json };
  return { error: "action is get, or patch with a patch object." };
}

/** A teammate request (delegate_bot, ask_bot) sent with one idempotency key
 * for the call: a connection that drops before the answer arrives is
 * retried once with the same key, and the server answers the request it
 * already accepted instead of dispatching it again. A refusal is not retried. */
export async function sendTeammateRequest(api: HarnessClient["api"], path: string, body: Record<string, unknown>): Promise<Json> {
  const init = () => ({ method: "POST", body: JSON.stringify(body), headers: { "idempotency-key": String(body.idempotencyKey) } });
  body.idempotencyKey ??= randomUUID();
  try {
    return await api(path, init());
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return api(path, init());
  }
}

export function githubConnectText(r: Record<string, unknown>): string {
  const login = typeof r.login === "string" ? r.login : "";
  const orgs = typeof r.orgAccessUrl === "string" ? r.orgAccessUrl : "";
  switch (r.state) {
    case "connected":
      return `GitHub is connected as @${login}. Continue the task.${orgs ? ` If a repository of an organization still answers 404 or 403, that organization has not granted access: ask the person to open ${orgs} and click Grant (or Request) next to it, or call connect_github with reconnect true.` : ""}`;
    case "pending": {
      const until = typeof r.expiresAt === "number" ? ` It expires at ${new Date(r.expiresAt).toISOString().slice(11, 16)} UTC.` : "";
      const shown = r.card === true
        ? `A card with the code ${String(r.userCode)}, a Copy code button and an Open link button for ${String(r.verificationUri)} is now in this chat; it turns into "GitHub connected as @login" by itself once they approve. Tell the person, in one short line in their language, to open the link, sign in to GitHub, enter the code and authorize Sagax`
        : `Show the person, in one short message in their language: the code ${String(r.userCode)} and the link ${String(r.verificationUri)}. They open the link, sign in to GitHub, type the code and authorize Sagax`;
      return `${shown}; on that page, next to each organization, they click Grant (or Request when they are not an owner) so their bots reach its repositories.${until} Then end this turn. When they say it is done, call connect_github again to confirm and say "GitHub connected as @login". Never ask for a token or for gh auth login.`;
    }
    case "not_person":
      return "GitHub is connected only on the person's own request in their 1:1 conversation, never from a routine, an automation or another bot's turn. Tell them to ask you directly or to use the GitHub plugin's page (Capabilities > Sources > GitHub connection).";
    case "no_device_flow":
      return `GitHub sign-in with a link and a code is not available on this server right now.${login ? ` GitHub is connected as @${login} with a token that may not cover their organizations.` : ""} Tell the person, in one short line in their language, to try again in a moment from the GitHub plugin's page (Capabilities > Sources > GitHub connection, Connect GitHub). Offer a token only if they ask for one or the link and code keeps failing: then a classic personal access token with the repo and read:org scopes goes under Advanced on that page; a fine-grained token reaches one owner only.`;
    case "error":
      return `GitHub is not usable right now${login ? ` for @${login}` : ""}: ${typeof r.message === "string" ? r.message : "the token was refused"}. Tell the person, in their language, to reconnect GitHub in the GitHub plugin's page (Capabilities > Sources > GitHub connection), or call connect_github with reconnect true. Never ask for gh auth login or a token in chat.`;
    default:
      return typeof r.message === "string" ? r.message : "GitHub sign-in is unavailable right now.";
  }
}

