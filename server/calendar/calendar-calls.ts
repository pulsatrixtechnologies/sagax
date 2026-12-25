import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import type { WorkSource } from "../../shared/line-provenance.ts";
import { keptSource, storedWorkSource, workSource } from "../messages/work-source.ts";
import { nextOccurrence } from "../routines/routines.ts";

export type CalendarCallSchedule =
  | { type: "once"; at: number }
  | { type: "daily"; time: string; weekdays: number[] };

export type CalendarCallAttachmentKind = "file" | "image";

export interface CalendarCallAttachment {
  id: string;
  name: string;
  /** Stored as opaque event-reference metadata; this manager never opens the path. */
  path: string;
  size: number;
  kind: CalendarCallAttachmentKind;
}

export interface CalendarCall {
  id: string;
  name: string;
  description: string;
  botIds: string[];
  schedule: CalendarCallSchedule;
  durationMinutes: number;
  attachments: CalendarCallAttachment[];
  roomId?: string;
  nextRunAt: number | null;
  createdAt: number;
  updatedAt: number;
  /** Server-private: whose words it is, when not the person's (messages/work-source.ts). Given to `onDue` only. */
  madeFrom?: WorkSource;
}

export interface CalendarCallInput {
  name: string;
  description?: string;
  botIds: string[];
  schedule: CalendarCallSchedule;
  durationMinutes?: number;
  attachments?: CalendarCallAttachment[];
}

export type CalendarCallPatch = Partial<CalendarCallInput>;

export interface CalendarCallManagerOptions {
  file?: string;
  now?: () => number;
  botExists: (botId: string) => boolean;
  onDue?: (call: CalendarCall, scheduledFor: number) => void | Promise<void>;
  /** Wall-clock zone for this call (owner timezone, same as routines). */
  timeZoneFor?: (call: { botIds: string[] }) => string | undefined;
}

interface CalendarCallFile {
  version: 1;
  calls: CalendarCall[];
}

const MAX_BOTS = 100;
const MAX_ATTACHMENTS = 50;

const scheduleSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("once"), at: z.number().finite() }),
  z.object({
    type: z.literal("daily"),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  }),
]);
const attachmentSchema = z.object({
  id: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(255),
  path: z.string().trim().min(1).max(4_096),
  size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  kind: z.enum(["file", "image"]),
});
const callSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  description: z.string(),
  botIds: z.array(z.string().min(1)).min(1).max(MAX_BOTS),
  schedule: scheduleSchema,
  durationMinutes: z.number().int().min(5).max(240),
  attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS),
  roomId: z.string().min(1).optional(),
  nextRunAt: z.number().finite().nonnegative().nullable().optional(),
  createdAt: z.number().finite().nonnegative(),
  updatedAt: z.number().finite().nonnegative(),
  madeFrom: storedWorkSource,
});
const fileSchema = z.object({
  version: z.literal(1),
  calls: z.array(z.unknown()),
});

function cloneSchedule(schedule: CalendarCallSchedule): CalendarCallSchedule {
  return schedule.type === "once"
    ? { type: "once", at: schedule.at }
    : { type: "daily", time: schedule.time, weekdays: [...schedule.weekdays] };
}

function sameRoster(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const wanted = new Set(left);
  return right.every((id) => wanted.has(id));
}

function cloneCall(call: CalendarCall): CalendarCall {
  return {
    ...call,
    botIds: [...call.botIds],
    schedule: cloneSchedule(call.schedule),
    attachments: call.attachments.map((attachment) => ({ ...attachment })),
  };
}

/** An entry as an app or a route reads it. */
function publicCall(call: CalendarCall): CalendarCall {
  const { madeFrom: _whose, ...shown } = cloneCall(call);
  return shown;
}

function cleanSchedule(value: CalendarCallSchedule): CalendarCallSchedule {
  const parsed = scheduleSchema.safeParse(value);
  if (!parsed.success) throw new Error("Choose a valid call schedule");
  if (parsed.data.type === "once") return { type: "once", at: parsed.data.at };
  const weekdays = [...new Set(parsed.data.weekdays)].sort((a, b) => a - b);
  if (!weekdays.length) throw new Error("Choose at least one day");
  return { type: "daily", time: parsed.data.time, weekdays };
}

function cleanAttachments(value: CalendarCallAttachment[] | undefined): CalendarCallAttachment[] {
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

function cleanInput(
  input: CalendarCallInput,
  botExists: CalendarCallManagerOptions["botExists"],
): Omit<CalendarCall, "id" | "roomId" | "nextRunAt" | "createdAt" | "updatedAt" | "madeFrom"> {
  const name = String(input.name ?? "").trim().slice(0, 120);
  const description = String(input.description ?? "").trim().slice(0, 20_000);
  if (!name) throw new Error("Give the call a title");

  if (!Array.isArray(input.botIds)) throw new Error("Add at least one bot");
  const botIds = [...new Set(input.botIds.map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (!botIds.length) throw new Error("Add at least one bot");
  if (botIds.length > MAX_BOTS) throw new Error(`Add no more than ${MAX_BOTS} bots`);
  if (botIds.some((botId) => !botExists(botId))) throw new Error("One or more bots no longer exist");

  const duration = input.durationMinutes ?? 30;
  if (!Number.isInteger(duration) || duration < 5 || duration > 240) {
    throw new Error("Call duration must be between 5 and 240 minutes");
  }

  return {
    name,
    description,
    botIds,
    schedule: cleanSchedule(input.schedule),
    durationMinutes: duration,
    attachments: cleanAttachments(input.attachments),
  };
}

export class CalendarCallManager {
  private readonly file: string;
  private readonly now: () => number;
  private readonly botExists: CalendarCallManagerOptions["botExists"];
  private readonly onDue: CalendarCallManagerOptions["onDue"];
  private readonly timeZoneFor: CalendarCallManagerOptions["timeZoneFor"];
  private calls: CalendarCall[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  /** The file existed but could not be read (corrupt JSON or a row that
   * fails validation). Saves are refused while set so a fresh empty state
   * can never overwrite whatever is on disk (#1712). Missing means a first run.
   * Read by account deletion too: a list that could not be read may name a file. */
  unreadable = false;

  constructor(options: CalendarCallManagerOptions) {
    this.file = options.file ?? join(DATA_DIR, "calendar-calls.json");
    this.now = options.now ?? Date.now;
    this.botExists = options.botExists;
    this.onDue = options.onDue;
    this.timeZoneFor = options.timeZoneFor;
    let migrated = false;
    try {
      const parsed = fileSchema.safeParse(JSON.parse(readFileSync(this.file, "utf8")));
      if (!parsed.success) throw parsed.error;
      this.calls = parsed.data.calls.map((candidate) => {
        const call = callSchema.safeParse(candidate);
        if (!call.success) throw new Error("invalid call entry");
        if (call.data.nextRunAt === undefined) migrated = true;
        const nextRunAt = call.data.nextRunAt === undefined
          ? this.loadedOccurrence(call.data.schedule, call.data)
          : call.data.nextRunAt;
        return cloneCall({ ...call.data, nextRunAt });
      });
    } catch (error) {
      this.calls = [];
      // Missing means no calls yet. Any other read/validation failure
      // disables overwriting the file: the next save must not replace it
      // with nothing (#1712).
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        this.unreadable = true;
        // JSON.parse echoes a fragment of its input in some messages, so a
        // malformed file must never be copied into the server log.
        const reason = error instanceof SyntaxError ? "invalid JSON"
          : error instanceof Error ? error.message : "unable to read calendar calls";
        console.error(`calendar calls: ignoring unreadable ${this.file}: ${reason}`);
      }
    }
    if (migrated) {
      try {
        this.save();
      } catch (error) {
        console.error("calendar calls: could not persist schedule migration", error);
      }
    }
  }

  list(): CalendarCall[] {
    return this.calls.map(publicCall);
  }

  get(id: string): CalendarCall | null {
    const call = this.calls.find((candidate) => candidate.id === id);
    return call ? publicCall(call) : null;
  }

  create(input: CalendarCallInput): CalendarCall {
    this.assertWritable();
    const clean = cleanInput(input, this.botExists);
    const timestamp = this.now();
    const madeFrom = workSource();
    const call: CalendarCall = {
      id: randomUUID(),
      ...clean,
      nextRunAt: this.initialOccurrence(clean.schedule, timestamp, clean),
      createdAt: timestamp,
      updatedAt: timestamp,
      ...(madeFrom ? { madeFrom } : {}),
    };
    this.commit(() => this.calls.push(call));
    if (this.timer) queueMicrotask(() => this.tickInBackground());
    return publicCall(call);
  }

  update(id: string, patch: CalendarCallPatch): CalendarCall {
    this.assertWritable();
    const index = this.calls.findIndex((call) => call.id === id);
    if (index < 0) throw new Error("Call not found");
    const previous = this.calls[index]!;
    const clean = cleanInput({
      name: patch.name ?? previous.name,
      description: patch.description ?? previous.description,
      botIds: patch.botIds ?? previous.botIds,
      schedule: patch.schedule ?? previous.schedule,
      durationMinutes: patch.durationMinutes ?? previous.durationMinutes,
      attachments: patch.attachments ?? previous.attachments,
    }, this.botExists);
    // the person's own save of its words makes them theirs again; work that is not theirs takes only what it rewrites
    const [from, words] = [workSource(), patch.name !== undefined || patch.description !== undefined];
    const rewritten = clean.name !== previous.name || clean.description !== previous.description;
    const madeFrom = from ? (rewritten ? keptSource(from, previous.madeFrom) : previous.madeFrom) : words ? undefined : previous.madeFrom;
    const updated: CalendarCall = {
      id: previous.id,
      ...clean,
      roomId: patch.botIds && !sameRoster(clean.botIds, previous.botIds) ? undefined : previous.roomId,
      nextRunAt: this.initialOccurrence(clean.schedule, this.now(), clean),
      createdAt: previous.createdAt,
      updatedAt: this.now(),
      ...(madeFrom ? { madeFrom } : {}),
    };
    this.commit(() => {
      this.calls[index] = updated;
    });
    if (this.timer) queueMicrotask(() => this.tickInBackground());
    return publicCall(updated);
  }

  linkRoom(id: string, roomId: string): CalendarCall {
    this.assertWritable();
    const call = this.calls.find((candidate) => candidate.id === id);
    if (!call) throw new Error("Call not found");
    if (call.roomId === roomId) return publicCall(call);
    this.commit(() => {
      call.roomId = roomId;
    });
    return publicCall(call);
  }

  remove(id: string): boolean {
    this.assertWritable();
    const index = this.calls.findIndex((call) => call.id === id);
    if (index < 0) return false;
    this.commit(() => {
      this.calls.splice(index, 1);
    });
    return true;
  }

  /** Keep calendar plans usable when a participant is archived permanently.
   * A call with other guests survives; an empty call no longer has meaning. */
  removeBot(botId: string): number {
    if (this.unreadable) return 0;
    const affected = this.calls.filter((call) => call.botIds.includes(botId)).length;
    if (!affected) return 0;
    this.commit(() => {
      this.calls = this.calls.flatMap((call) => {
        if (!call.botIds.includes(botId)) return [call];
        const botIds = call.botIds.filter((id) => id !== botId);
        return botIds.length ? [{ ...call, botIds, updatedAt: this.now() }] : [];
      });
    });
    return affected;
  }

  get isTicking(): boolean { return this.ticking; }

  start(): void {
    if (this.timer) return;
    this.tickInBackground();
    this.timer = setInterval(() => this.tickInBackground(), 10_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** A scheduler pass nobody awaits (the timer, a wake after create/update).
   * A failure in it (a save on a full disk) is logged here: unhandled, the
   * rejection would take the server down (#1713). */
  private tickInBackground(): void {
    this.tick().catch((error) => console.error("calendar calls: a scheduler pass failed", error));
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = this.now();
      for (const call of this.calls) {
        if (call.nextRunAt == null || call.nextRunAt > now) continue;
        const windowStart = now - call.durationMinutes * 60_000;
        const scheduledFor = call.schedule.type === "daily" && call.nextRunAt <= windowStart
          ? nextOccurrence(call.schedule, windowStart, this.zoneOf(call))
          : call.nextRunAt;
        if (scheduledFor !== null && scheduledFor <= now && scheduledFor > windowStart) {
          try {
            await this.onDue?.({ ...cloneCall(call), nextRunAt: scheduledFor }, scheduledFor);
          } catch (error) {
            console.error(`calendar call ${call.id}: scheduled room kickoff failed`, error);
            continue;
          }
        }
        call.nextRunAt = call.schedule.type === "once"
          ? null
          : nextOccurrence(call.schedule, now, this.zoneOf(call));
        this.save();
      }
    } finally {
      this.ticking = false;
    }
  }

  /** Recompute daily call deadlines after the owner's time zone changed
   * (Settings > Bot > Time Zone), same as routines.rescheduleWallClock. */
  rescheduleWallClock(filter: (call: { botIds: string[] }) => boolean = () => true): number {
    if (this.unreadable) return 0;
    const now = this.now();
    let changed = 0;
    for (const call of this.calls) {
      if (call.schedule.type === "once") continue;
      if (call.nextRunAt !== null && call.nextRunAt <= now) continue;
      if (!filter(call)) continue;
      const next = nextOccurrence(call.schedule, now, this.zoneOf(call));
      if (next === call.nextRunAt) continue;
      call.nextRunAt = next;
      changed++;
    }
    if (changed) this.save();
    return changed;
  }

  private zoneOf(call: { botIds: string[] }): string | undefined {
    return this.timeZoneFor?.(call);
  }

  private initialOccurrence(schedule: CalendarCallSchedule, now: number, call?: { botIds: string[] }): number | null {
    return schedule.type === "once" ? schedule.at : nextOccurrence(schedule, now, call ? this.zoneOf(call) : undefined);
  }

  /** Old calendar calls were reminders only. Start recurring reminders from
   * the next future slot and never replay an already-past one-time reminder. */
  private loadedOccurrence(schedule: CalendarCallSchedule, call?: { botIds: string[] }): number | null {
    const now = this.now();
    if (schedule.type === "once") return schedule.at > now ? schedule.at : null;
    return nextOccurrence(schedule, now, call ? this.zoneOf(call) : undefined);
  }

  private commit(mutate: () => void): void {
    const before = this.calls.map(cloneCall);
    try {
      mutate();
      this.save();
    } catch (error) {
      this.calls = before;
      throw error;
    }
  }

  private assertWritable(): void {
    if (this.unreadable) {
      throw Object.assign(new Error("Saved calendar calls could not be read. Repair calendar-calls.json before changing them."), { status: 503 });
    }
  }

  private save(): void {
    // The file on disk failed to load, so it may still hold calls this
    // process cannot see. Management writes refuse above; background saves
    // (ticks) skip here rather than replacing it with nothing (#1712).
    if (this.unreadable) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileAtomic(this.file, JSON.stringify({ version: 1, calls: this.calls } satisfies CalendarCallFile, null, 2), {
      mode: 0o600,
    });
  }
}
