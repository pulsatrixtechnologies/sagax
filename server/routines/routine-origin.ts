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
//   - `changedBy`: set when someone other than the creator changed the
//     routine's definition, or when its work changed with no signed-in
//     person behind the write. Cleared only when the creator saves the
//     routine's instructions again.
//   - the turn's own record: the admission step notes, under the turn's
//     identifier, the run whose trigger started it. No other turn of the
//     conversation reads it: not a card's continuation, not the run's extra
//     turn, not a later turn another sender started there.
//
// Pure functions and one small registry. No import on purpose.

export interface RoutineOrigin {
  /** Server-private: the signed-in person who created the routine. */
  createdBy?: string;
  /** Server-private: who changed it since, when not its creator. */
  changedBy?: string;
}

/** A work change nobody signed in for (a write with no person behind it). */
export const ROUTINE_CHANGED_UNSIGNED = "unsigned";

const same = (a: string | undefined, b: string | undefined) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

/** The origin a new routine starts with. */
export function routineOriginAtCreate(actorPrincipalId: string | undefined): RoutineOrigin {
  const actor = actorPrincipalId?.trim();
  return actor ? { createdBy: actor } : {};
}

/** Record an update on the routine's origin, in place.
 * `definitionChanged`: a field of its definition differs; `workChanged`: a
 * field that says what it does differs; `savesInstructions`: the write
 * carries the routine's instructions (the editor's save). */
export function noteRoutineUpdate(
  routine: RoutineOrigin,
  write: { actorPrincipalId?: string; definitionChanged: boolean; workChanged: boolean; savesInstructions: boolean },
): void {
  const actor = write.actorPrincipalId?.trim();
  if (actor && same(actor, routine.createdBy)) {
    if (write.savesInstructions) delete routine.changedBy;
    return;
  }
  if (actor && write.definitionChanged) routine.changedBy = actor;
  else if (!actor && write.workChanged) routine.changedBy = ROUTINE_CHANGED_UNSIGNED;
}

/** Whether `owner` created this routine and nobody else changed it since. */
export function routineRegisteredBy(routine: RoutineOrigin | null | undefined, owner: string): boolean {
  return Boolean(routine && same(routine.createdBy, owner) && !routine.changedBy);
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
  // its creator owns the bot now, nobody else changed it, and the secrets are theirs
  if (!routineRegisteredBy(routine, owner)) return false;
  return facts.secretsOf?.trim().toLowerCase() === owner;
}
