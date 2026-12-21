// Who registered a routine, and which turn a routine's trigger started.
//
// A run a mail or phone trigger woke is confined and reads no saved secret
// (server/mail/bot-inbound-mail.ts). One exception: the turn the trigger of a
// registered routine started keeps its bot's secrets when the person who
// created that routine still owns the bot. Three records carry the proof,
// none of them supplied by a caller:
//
//   - `createdBy`: the signed-in person who created the routine, written once
//     by the routine manager from the request's session. Absent when no
//     signed-in person created it (a server with no accounts, a routine made
//     before this record existed, a change applied without a person).
//   - `changedBy`: set by any write that changes the routine, whatever the
//     field, unless the server knows its author is the creator: another
//     signed-in person, or a write with no signed-in person behind it.
//     Cleared only when the creator, signed in, saves the routine's
//     instructions again.
//   - `registered`: the print of the definition as its creator last left it.
//     The verdict compares it with the routine as stored now, so a write that
//     reached the record by any other way (a path this file does not know)
//     ends the access too.
//   - the run's own record: the queue notes, under the run's identifier, the
//     print of the definition the run was queued from. A run queued while
//     the routine was not as its creator left it stays without the secrets,
//     also when the creator saves the routine while that run is at work.
//   - the turn's own record: the admission step notes, under the turn's
//     identifier, the run whose trigger started it. No other turn of the
//     conversation reads it: not a card's continuation, not the run's extra
//     turn, not a later turn another sender started there.
//
// Pure functions and two small registries.
import { createHash } from "node:crypto";

export interface RoutineOrigin {
  /** Server-private: the signed-in person who created the routine. */
  createdBy?: string;
  /** Server-private: who changed it since, when not its creator. */
  changedBy?: string;
  /** Server-private: the definition's print as its creator last left it. */
  registered?: string;
}

/** A change nobody signed in for (a write with no person behind it). */
export const ROUTINE_CHANGED_UNSIGNED = "unsigned";

const same = (a: string | undefined, b: string | undefined) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

/** What the server keeps on a routine by itself, and what only files it:
 * none of it is the definition a person registered. Every other field is,
 * one added later included. `enabled`, `folder`, `outcome` and
 * `resultsThreadId` are left out of the print because the server or a
 * filing route moves them with no author; the routine manager still marks
 * them when a write that names its author changes them. */
const NOT_THE_DEFINITION = new Set([
  "createdBy", "changedBy", "registered",
  "createdAt", "updatedAt", "nextRunAt", "nominalRunAt", "lastFiredNominalAt", "skippedRuns", "lastSkippedAt", "failureStreak", "failuresClearedAt",
  "autoPaused", "weekRuns", "suspended", "awaySkips", "installedPackage",
  "enabled", "folder", "outcome", "resultsThreadId",
]);

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const field = (value as Record<string, unknown>)[key];
    if (field !== undefined) sorted[key] = canonical(field);
  }
  return sorted;
}

/** The print of a routine's definition: every stored field but the server's
 * own. A goal counts for its words and deadline; its progress is the run's. */
export function routineDefinitionPrint(routine: object): string {
  const definition: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(routine)) {
    if (NOT_THE_DEFINITION.has(key) || value === undefined) continue;
    definition[key] = key === "goal" && value && typeof value === "object"
      ? { text: (value as { text?: unknown }).text, deadline: (value as { deadline?: unknown }).deadline }
      : value;
  }
  return createHash("sha256").update(JSON.stringify(canonical(definition))).digest("hex");
}

/** The origin a new routine starts with. A routine a file wrote (a bot
 * package, a backup) has no creator, whoever brought the file in. */
export function routineOriginAtCreate(actorPrincipalId: string | undefined, fromFile = false): RoutineOrigin {
  const actor = actorPrincipalId?.trim();
  return actor && !fromFile ? { createdBy: actor } : {};
}

/** Record one write on the routine's origin, in place, once the write is on
 * the record.
 * `actorPrincipalId`: the signed-in person the request's session names.
 * `onBehalfOf`: the signed-in person who started the turn in which the bot
 * applied this write (the server's record of that turn, never the bot's
 * word). `changed`: any field differs. `savesInstructions`: the write
 * carries the routine's instructions (the editor's save). `intactBefore`:
 * the routine was as its creator left it. `print`: its definition now. */
export function noteRoutineUpdate(
  routine: RoutineOrigin,
  write: { actorPrincipalId?: string; onBehalfOf?: string; changed: boolean; savesInstructions: boolean; intactBefore: boolean; print: string },
): void {
  const actor = write.actorPrincipalId?.trim();
  if (actor && same(actor, routine.createdBy)) {
    if (write.savesInstructions) {
      delete routine.changedBy;
      routine.registered = write.print;
    } else if (write.intactBefore) routine.registered = write.print;
    return;
  }
  if (!write.changed) return;
  const behalf = actor ? undefined : write.onBehalfOf?.trim();
  if (behalf && same(behalf, routine.createdBy)) {
    // the creator asked for it in their own turn: no mark, and never a clearing
    if (write.intactBefore) routine.registered = write.print;
    return;
  }
  routine.changedBy = actor || behalf || ROUTINE_CHANGED_UNSIGNED;
}

/** Whether `owner` created this routine and it is still as they left it. */
export function routineRegisteredBy(routine: RoutineOrigin | null | undefined, owner: string): boolean {
  return Boolean(routine && same(routine.createdBy, owner) && !routine.changedBy
    && routine.registered && routine.registered === routineDefinitionPrint(routine));
}

/** A restart that is not the start the queue opened (a resend once a person
 * signed in again): it names no run. */
export function withoutRoutineOrigin<T extends object>(opts: T): T & { routineTriggerRunId: undefined } {
  return { ...opts, routineTriggerRunId: undefined };
}

/** The run whose trigger started one turn. */
export interface RoutineTurnOrigin {
  runId: string;
  botId: string;
  threadId: string;
}

const MAX_TURN_ORIGINS = 2_000;

/** Turn identifier to the run whose trigger started that turn. A turn
 * identifier is made once per admitted turn and never reused. */
export class RoutineTurnOrigins {
  private readonly byTurn = new Map<string, RoutineTurnOrigin>();

  record(turn: string, origin: RoutineTurnOrigin): void {
    if (!turn || !origin.runId || !origin.botId || !origin.threadId) return;
    this.byTurn.set(turn, { ...origin });
    if (this.byTurn.size > MAX_TURN_ORIGINS) this.byTurn.delete(this.byTurn.keys().next().value!);
  }

  of(turn: string | undefined): RoutineTurnOrigin | null {
    const origin = turn ? this.byTurn.get(turn) : undefined;
    return origin ? { ...origin } : null;
  }

  forget(turn: string): void {
    this.byTurn.delete(turn);
  }
}

/** The server's one registry (the admission step writes, the secret verdict reads). */
export const routineTurnOrigins = new RoutineTurnOrigins();

/** Run identifier to the print of its routine's definition when the queue
 * took the run: the definition its instructions were read from. Kept in
 * memory like the turns' record: a run queued before a restart has none. */
export class RoutineRunDefinitions {
  private readonly byRun = new Map<string, string>();

  record(runId: string, print: string): void {
    if (!runId || !print) return;
    this.byRun.set(runId, print);
    if (this.byRun.size > MAX_TURN_ORIGINS) this.byRun.delete(this.byRun.keys().next().value!);
  }

  of(runId: string | undefined): string | undefined {
    return runId ? this.byRun.get(runId) : undefined;
  }
}

/** The server's one registry (the routine queue writes, the secret verdict reads). */
export const routineRunDefinitions = new RoutineRunDefinitions();

/** What the verdict reads, all of it live at the moment a secret is asked. */
export interface OwnerRoutineSecretsFacts {
  /** The turn asking (a route's capability), else the conversation's turn under way. */
  turn: string | undefined;
  /** The turn under way on the conversation, by each of the server's two records. */
  currentTurn: string | undefined;
  currentCapabilityTurn: string | undefined;
  threadId: string;
  /** The bot whose conversation this is. */
  botId: string | undefined;
  origin: RoutineTurnOrigin | null;
  run: { id: string; routineId: string; botId: string; threadId?: string; status: string; triggerSource?: string; webhookId?: string } | null;
  routine: (RoutineOrigin & { id: string; botId: string; enabled: boolean }) | null;
  /** The routine the run's trigger record belongs to, when it has one. */
  triggerRoutineId: string | undefined;
  /** The print of the routine's definition when the queue took this run. */
  queuedFrom: string | undefined;
  /** The bot's owner now. */
  owner: string;
  /** Whose secrets this turn reads. */
  secretsOf: string | null | undefined;
}

/** The synthetic trigger id of a routine woken by its mail tag. */
export const mailTagTriggerId = (routineId: string) => `mail-tag:${routineId}`;

/** Whether this turn keeps its bot's secrets: the turn the trigger of a
 * registered routine started, whose creator owns the bot now. */
export function ownerRoutineKeepsSecrets(facts: OwnerRoutineSecretsFacts): boolean {
  const { turn, origin, run, routine } = facts;
  const owner = facts.owner.trim().toLowerCase();
  if (!turn || !owner || !origin || !run || !routine || !facts.botId) return false;
  // this very turn, still the one under way on this conversation
  if (turn !== facts.currentTurn || turn !== facts.currentCapabilityTurn) return false;
  if (origin.threadId !== facts.threadId || origin.botId !== facts.botId || origin.runId !== run.id) return false;
  // the run its trigger queued, still at work here
  if (run.threadId !== facts.threadId || run.botId !== facts.botId || run.triggerSource !== "webhook") return false;
  if (run.status !== "running" && run.status !== "waiting") return false;
  // a registered routine's own trigger
  if (run.routineId !== routine.id || routine.botId !== run.botId || !routine.enabled) return false;
  if (!run.webhookId || (run.webhookId !== mailTagTriggerId(routine.id) && facts.triggerRoutineId !== routine.id)) return false;
  // the run was queued from the definition its creator registered, the one that stands now
  if (!facts.queuedFrom || facts.queuedFrom !== routine.registered) return false;
  // its creator owns the bot now, nobody else changed it, and the secrets are theirs
  if (!routineRegisteredBy(routine, owner)) return false;
  return facts.secretsOf?.trim().toLowerCase() === owner;
}
