import type { WorkSource } from "./line-provenance.ts";
import type { EffortLevel } from "./model-selection.ts";
/**
 * Durable payload carried by a chat routine confirmation card.
 *
 * Tool input is normalized before it reaches this shape: timestamps are
 * milliseconds, weekly day names are the scheduler's numeric weekday values,
 * and every text field has already been scrubbed for credential-shaped data.
 * Keeping the normalized operation on the card lets a confirmation survive an
 * app restart without asking the model to interpret the request again.
 */

import type { LimitResetRepeat } from "./limit-reset.ts";
import type { RoutineWatchPrecheck } from "./routine-watch.ts";
import type { RoutineCronSchedule } from "./routine-schedule.ts";
import type { RoutineProductEventSchedule } from "./routine-product-event.ts";
import type { RoutineWindowTiming } from "./routine-timing.ts";
import type { RoutineGithubEventSchedule } from "./routine-github.ts";

/** #2696: a goal as proposed or reviewed on a card. */
export interface RoutineRequestGoal {
  text: string;
  deadline?: number;
}

export type RoutineRequestRunOn = "maus" | "cloud";

export interface RoutineRequestIntervalWindow {
  start: string;
  end: string;
}

export type RoutineRequestSchedule =
  | { type: "once"; at: number }
  /** The time is the engine's, derived when the routine is saved. */
  | { type: "limit_reset"; engine: string; repeat: LimitResetRepeat }
  | ({ type: "daily"; time: string; weekdays: number[] } & RoutineWindowTiming)
  | (RoutineCronSchedule & RoutineWindowTiming)
  | ({
    type: "interval";
    everyMinutes: number;
    anchorAt?: number;
    /** Local weekdays (Sunday = 0). Missing means every day. */
    weekdays?: number[];
    /** Local wall-clock window. Missing means all day. */
    window?: RoutineRequestIntervalWindow;
    /** Inclusive epoch-millisecond cutoff. Missing means never. */
    endsAt?: number;
  } & RoutineWindowTiming)
  | { type: "webhook" }
  | { type: "event"; source: "email" }
  | RoutineGithubEventSchedule
  | RoutineProductEventSchedule;

export type RoutineRequestScheduleChanges =
  | Exclude<RoutineRequestSchedule, { type: "interval" }>
  | ({
    type: "interval";
    everyMinutes: number;
    anchorAt?: number;
    /** `null` explicitly restores the every-day default. */
    weekdays?: number[] | null;
    /** `null` explicitly restores the all-day default. */
    window?: RoutineRequestIntervalWindow | null;
    /** `null` explicitly removes an existing end date. */
    endsAt?: number | null;
  } & RoutineWindowTiming);

export interface RoutineRequestDefinition {
  name: string;
  instructions: string;
  schedule: RoutineRequestSchedule;
  runOn: RoutineRequestRunOn;
  /** Legacy calendar/display length. It does not stop an active run. */
  durationMinutes: number;
  /** Optional safety cap for active work. Missing means no timeout. */
  timeoutMinutes?: number;
  /** Carry the previous run's report into the next run. */
  continuity?: boolean;
  /** Each run continues this routine's previous run conversation. */
  sameConversation?: boolean;
  /** Webhook trigger only: optional payload field filter. */
  payloadFilter?: Record<string, string>;
  /** Skip by default, or keep at most one scheduled run waiting. */
  overlap?: "skip" | "queue";
/** 2026-10-26: run only when something changes (shared/routine-watch.ts). */
  watch?: RoutineWatchPrecheck;
  /** 2026-10-28: the bot's folder it sits in (shared/routine-folders.ts). */
  folder?: string;
  /** Delete once the schedule ends and the last run settles (#1648). */
  deleteWhenFinished?: boolean;
  /** 2026-11-04 (shared/routine-model.ts): the model its runs use. */
  model?: string;
  /** #2038: Claude sub-agent model for its runs. */
  subagentModel?: string;
  /** 2026-11-05 (shared/routine-act-as.ts): the role its runs act as ("" = Moi). */
  actAs?: string;
  /** #1996: the routine needs its bot's computer online (Routine.requires.computer). */
  requiresComputer?: boolean;
  /** Reasoning effort for runs only; absent follows the bot. */
  effort?: EffortLevel;
  /** #2696: the goal its runs pursue (text and optional deadline, ms epoch). */
  goal?: RoutineRequestGoal;
  /** Also run once each time Sagax starts. Repeating routines only. */
  runOnStartup?: boolean;
}

export type RoutineRequestChanges =
  & Omit<Partial<RoutineRequestDefinition>, "schedule" | "timeoutMinutes" | "watch" | "folder" | "model" | "subagentModel" | "actAs" | "effort" | "goal" | "payloadFilter">
  & {
    schedule?: RoutineRequestScheduleChanges;
    /** `null` removes an existing safety cap. */
    timeoutMinutes?: number | null;
    /** `null` clears the webhook payload filter. */
    payloadFilter?: Record<string, string> | null;
    /** `null` removes the watch: every due run starts its turn again. */
    watch?: RoutineWatchPrecheck | null;
    /** `null` takes the routine out of its folder. */
    folder?: string | null;
    /** `null` goes back to the bot's model. */
    model?: string | null;
    /** `null` clears the Claude sub-agent override. */
    subagentModel?: string | null;
    /** `null` clears the "Au nom de" choice; "" is "Moi". */
    actAs?: string | null;
    /** null resets to the bot; omission preserves it on updates. */
    effort?: EffortLevel | null;
    goal?: RoutineRequestGoal | null;
  };

/** Another bot in the proposer's section that this proposal targets: a
 * routine scheduled for it, or one of its routines being changed. Captured
 * (id + display name) when the card is created so the card stays meaningful
 * if the bot is later renamed; authority over the card remains with the
 * proposing conversation. */
export interface RoutineRequestTargetBot {
  botId: string;
  name: string;
}

export type RoutineRequestOperation =
  /** `paused`: decided at proposal time, the routine starts paused. Absent
   * on cards stored before routines could start paused: those start live. */
  | { action: "create"; routine: RoutineRequestDefinition; forBot?: RoutineRequestTargetBot; paused?: true }
  | { action: "update"; routineId: string; expectedUpdatedAt: number; changes: RoutineRequestChanges; forBot?: RoutineRequestTargetBot }
  | { action: "pause"; routineId: string; expectedUpdatedAt: number; forBot?: RoutineRequestTargetBot }
  | { action: "resume"; routineId: string; expectedUpdatedAt: number; forBot?: RoutineRequestTargetBot }
  | { action: "run_now"; routineId: string; expectedUpdatedAt: number; forBot?: RoutineRequestTargetBot }
  | { action: "delete"; routineId: string; expectedUpdatedAt: number; forBot?: RoutineRequestTargetBot }
  /** Mint a new key for the webhook or email trigger this routine owns. */
  | { action: "rotate_webhook_key"; routineId: string; expectedUpdatedAt: number; forBot?: RoutineRequestTargetBot };

/** A routine as it stood before a change applied without a person, so Undo
 * can put it back. Room goals keep their room; attachments are not kept, so
 * a routine that has any is not offered an Undo for its update or delete. */
export interface RoutineRequestSnapshot extends RoutineRequestDefinition {
  enabled: boolean;
  /** The routine's pre-check as it stood (a watch or a condition). */
  precheck?: unknown;
  target?: "room-goal";
  groupId?: string;
  resultsThreadId?: string;
  /** Its runs read none of the bot's saved secrets (server/routines/routine-origin.ts): the routine an Undo puts back reads none either. */
  withoutSecrets?: true;
  /** Whose words its instructions were, when not the person's: an Undo gives that back too. */
  madeFrom?: WorkSource;
  /** Whom it ran as, on a server several people share: an Undo gives it back to them. */
  runAs?: string;
}

/** Written on a card whose change applied without a person (the bot's own
 * routine, or Full access): what the one-line receipt shows, and what its
 * Undo needs. */
export interface RoutineRequestUndo {
  /** The routine's name and schedule as the change left them. */
  name: string;
  schedule?: RoutineRequestSchedule;
  /** The routine's revision right after the change; Undo refuses once it moved. */
  appliedUpdatedAt?: number;
  /** The routine before an update or a delete. */
  before?: RoutineRequestSnapshot;
  /** On a Cloud home: the routine was the owner's before the change. */
  ownersBefore?: boolean;
}

export interface RoutineRequestCardData {
  version: 1;
  /** Also used as the scheduler's idempotency key after confirmation. */
  requestId: string;
  /** Authority is fixed when the card is created; an agent cannot redirect it later. */
  botId: string;
  threadId: string;
  createdAt: number;
  operation: RoutineRequestOperation;
  /** Written after a successful confirmation. Useful for support/debugging. */
  appliedAt?: number;
  resultId?: string;
  undo?: RoutineRequestUndo;
  /** The card's print as it was shown (server/routines/routine-origin.ts
   * routineCardPrint); absent on a card that applied on its own or does not
   * show everything its answer writes. A screen that showed the whole request
   * sends it back with the answer (`reviewedSha256`). */
  shown?: string;
  /** Confirming this card gives its routine the bot's saved logins and keys:
   * a screen offers Confirm only once the whole request was in view, and the
   * server takes the person's own answer only with `shown` sent back. */
  reviewFirst?: true;
  /** What the turn that asks for it answers, when that is not the person's own words: the routine it makes keeps it
   * (server/messages/work-source.ts). */
  madeFrom?: WorkSource;
}

/** The print a screen sends back once the whole request was in view, for a
 * card that is confirmed only then; undefined for every other card. */
export function routineReviewPrint(request: Pick<RoutineRequestCardData, "reviewFirst" | "shown"> | undefined): string | undefined {
  return request?.reviewFirst ? request.shown : undefined;
}
