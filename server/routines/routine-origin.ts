// Who registered a routine, and which turn a routine's trigger started.
//
// A run a mail or phone trigger woke is confined and reads no saved secret
// (server/mail/bot-inbound-mail.ts). One exception: the turn the trigger of a
// registered routine started keeps its bot's secrets when the person who
// created that routine still owns the bot. These records carry the proof,
// none of them supplied by a caller:
//
//   - `createdBy`: the person who created the routine with their own hand,
//     on their own sign-in in the app: in the routine editor, or by
//     confirming the routine card their bot drew, when that card still is
//     what it showed (`routineCardPrint`). Written by the routine manager
//     from the request's session. Absent whenever someone or something
//     else wrote it, also in that person's name: the bot applying a routine
//     on its own, whatever the turn; the organization console; an AI client
//     that acts for the person; a bot's copy of a session; a card answered
//     by voice or by a kept rule; a file; a server with no accounts; a
//     routine made before this record existed.
//   - `changedBy`: set by any write that changes the routine, whatever the
//     field, unless the server knows its author is the creator, on their
//     own sign-in. No later write clears it.
//   - `registered`: the print of the definition as its creator last left it.
//     The verdict compares it with the routine as stored now, so a write that
//     reached the record by any other way (a path this file does not know)
//     ends the access too.
//   - `approved`: the print of the request its creator last approved on a
//     card, once the whole of it was on their screen: the stored routine and
//     what the card says beside it. Read by the card of a resume only: the
//     same request resumes without being read again.
//   - `withheld`: the person confirmed, changed or resumed it out of the app
//     (a text message, an AI client, a call), where its whole request could
//     not be shown. Its runs read none of the bot's saved secrets, whatever
//     starts them, a schedule and a webhook included, and nor does the work
//     such a run hands on. The person was told once, where they answered.
//     Nothing clears it but adoption.
//   - the run's own record: the queue notes, under the run's identifier, the
//     print of the definition the run was queued from. A run queued while
//     the routine was not as its creator left it stays without the secrets.
//   - the turn's own record: the admission step notes, under the turn's
//     identifier, the run whose trigger started it. No other turn of the
//     conversation reads it: not a card's continuation, not the run's extra
//     turn, not a later turn another sender started there.
//
// A routine with no creator, or one someone else wrote or changed, gets the
// access one way only: its bot's owner adopts it (`adoptRoutine`), by hand,
// after the server showed them what it does. A save in the editor adopts
// nothing. The adoption route is closed until its screen exists
// (`ROUTINE_ADOPTION_OPEN`).
//
// Pure functions and two small registries.
import { createHash } from "node:crypto";

import type { WorkSource } from "../../shared/line-provenance.ts";
import { keptSource, workSource } from "../messages/work-source.ts";
import { cardLocale } from "./routine-schedule-copy.ts";

export interface RoutineOrigin {
  /** Server-private: the signed-in person who created the routine. */
  createdBy?: string;
  /** Server-private: who changed it since, when not its creator. */
  changedBy?: string;
  /** Server-private: the definition's print as its creator last left it. */
  registered?: string;
  /** Server-private: the print of the request its creator last approved on a card they read whole. */
  approved?: string;
  /** Server-private: its runs read no saved secret, since this write out of the app. */
  withheld?: RoutineWithheld;
  /** Server-private: whose words its instructions are, when not the person's (messages/work-source.ts). */
  madeFrom?: WorkSource;
}

export interface RoutineWithheld {
  /** How the write came (`sessionWritesThrough`, "call", or "routine" for one a withheld run made). */
  through: string;
  /** The card whose answer it was: that answer, and no other, tells the person. */
  request?: string;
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
  "createdBy", "changedBy", "registered", "approved", "withheld", "madeFrom",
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
 * package, a backup) has no creator, whoever brought the file in; nor has
 * one written through a session that is not the person's own (`through`). */
export function routineOriginAtCreate(actorPrincipalId: string | undefined, fromFile = false, through?: string): RoutineOrigin {
  const actor = actorPrincipalId?.trim();
  const madeFrom = workSource();
  return { ...(madeFrom ? { madeFrom } : {}), ...(actor && !fromFile && !through?.trim() ? { createdBy: actor } : {}) };
}

/** How a session wrote, when it is not the person's own sign-in in the app:
 * an act-as session the organization console or an AI client opened in the
 * person's name, or a bot's copy of a session. Such a write is not the
 * person's hand, whoever the session names. */
export function sessionWritesThrough(session: { ephemeral?: boolean; writer?: { via: string } } | null | undefined): { through?: string } {
  if (!session) return { through: "unknown" };
  if (session.writer) return { through: session.writer.via === "console" ? "console" : "client" };
  return session.ephemeral ? { through: "copy" } : {};
}

/** Record one write on the routine's origin, in place, once the write is on
 * the record.
 * `actorPrincipalId`: the signed-in person the request's session names.
 * `through`: the write is not that person's own hand (`sessionWritesThrough`,
 * the bot applying a change on its own, a card answered by voice or one that
 * no longer is what it showed), so it has no author the server can vouch
 * for. `changed`: any field differs. `intactBefore`: the routine was as its
 * creator left it. `print`: its definition now. `approval`: the write is a card
 * the creator read whole. */
export function noteRoutineUpdate(
  routine: RoutineOrigin,
  write: { actorPrincipalId?: string; through?: string; changed: boolean; intactBefore: boolean; print: string; approval?: RoutineApprovalFacts },
): void {
  const through = write.through?.trim();
  const actor = through ? undefined : write.actorPrincipalId?.trim();
  if (same(actor, routine.createdBy)) {
    // the creator's own change, by hand: no mark. It never clears a mark and
    // never adopts what it finds.
    if (write.intactBefore) routine.registered = write.print;
    noteRoutineApproval(routine, write.approval);
    return;
  }
  if (!write.changed) return;
  routine.changedBy = through ? `through:${through}` : actor || ROUTINE_CHANGED_UNSIGNED;
}

/** A trigger whose runs are confined on their own (an email:
 * server/mail/bot-inbound-mail.ts): only a routine still as its creator left
 * it reads the secrets there. A run by hand of that same routine is not
 * confined. */
const confinedTrigger = (schedule: unknown) => {
  const { type, source } = (schedule ?? {}) as { type?: string; source?: string };
  return type === "event" && source === "email";
};

/** What a write out of the app takes away, on the routine's origin, in place.
 * A new routine (`before` absent) and one changed or resumed there run
 * without the saved secrets from now on, whatever starts them: also one woken
 * by an email that nobody registered, since a person can run it by hand. A
 * pause alone asks for nothing: it takes away only what `noteRoutineUpdate`
 * already took. Nothing is noted twice. */
export function withholdRoutineSecrets(
  routine: RoutineOrigin & { schedule?: unknown; mailAlias?: string; enabled?: boolean },
  write: { through?: string; request?: string; before?: { intact: boolean; enabled: boolean; onlyEnabled: boolean } },
): void {
  const through = write.through?.trim();
  if (!through || routine.withheld) return;
  const { before } = write;
  const paused = before?.onlyEnabled && before.enabled && !routine.enabled;
  if (paused && !(before.intact && (confinedTrigger(routine.schedule) || routine.mailAlias))) return;
  routine.withheld = { through, ...(write.request ? { request: write.request } : {}) };
}

/** What a routine's runs are asked to do, read as whose words it is. Its goal is in its instructions (`/goal`). */
const asked = (routine: object): string => {
  const { prompt, attachments, precheck, requires, botId, target, groupId } = routine as Record<string, unknown>;
  return JSON.stringify([prompt, attachments, precheck, requires, botId, target, groupId]);
};

/** Whose words its work is after a write, in place: work that is not the person's makes it so only when it rewrites it
 * (another time, a name or a pause is not), and the person's own save of its instructions, whole, makes them theirs again. */
function noteWhoseWords(routine: RoutineOrigin, rewrites: boolean, saved: boolean): void {
  const from = workSource();
  const madeFrom = from ? (rewrites ? keptSource(from, routine.madeFrom) : routine.madeFrom) : saved ? undefined : routine.madeFrom;
  if (madeFrom) routine.madeFrom = madeFrom;
  else delete routine.madeFrom;
}

/** What a routine was before a write, whatever the field; the function it
 * answers records that write on the routine's origin once it is made. */
export function watchRoutineWrite(routine: RoutineOrigin & { schedule?: unknown; mailAlias?: string; enabled?: boolean; folder?: string; outcome?: string; resultsThreadId?: string }) {
  const filed = () => JSON.stringify([routine.folder, routine.outcome, routine.resultsThreadId]);
  const before = { intact: routineOriginView(routine).intact, enabled: routine.enabled === true };
  const printBefore = routineDefinitionPrint(routine);
  const filedBefore = filed();
  const askedBefore = asked(routine);
  /** `saved`: the write says its instructions, and someone made it (not this server by itself). */
  return ({ actorPrincipalId, through, approval, outside, request, saved }: { actorPrincipalId?: string; through?: string; approval?: RoutineApprovalFacts; outside?: { through: string }; request?: string; saved?: boolean }): void => {
    noteWhoseWords(routine, askedBefore !== asked(routine), saved === true);
    const print = routineDefinitionPrint(routine);
    const onlyEnabled = print === printBefore && filedBefore === filed();
    const changed = !onlyEnabled || before.enabled !== (routine.enabled === true);
    noteRoutineUpdate(routine, { actorPrincipalId, through, changed, intactBefore: routine.registered === printBefore, print, approval });
    if (changed) withholdRoutineSecrets(routine, { ...outside, request, before: { ...before, onlyEnabled } });
  };
}

/** The adoption route answers nobody until its screen exists: a new screen
 * is chosen from mock-ups first. The route and the manager's `adopt` are
 * ready and tested behind this switch. */
export const ROUTINE_ADOPTION_OPEN = false;

/** What the owner must send back to adopt a routine: a print of the routine
 * the server showed them. It stops matching as soon as anything they were
 * shown changes. Never the stored `registered` value. */
export function routineAdoptionSeen(routine: { id: string }): string {
  return createHash("sha256").update(`adopt\n${routine.id}\n${routineDefinitionPrint(routine)}`).digest("hex");
}

/** The bot's owner adopts the routine as it stands, in place: they become
 * its creator and it is registered as they saw it. The caller checked who
 * asks, on which session, and what they were shown. */
export function adoptRoutine(routine: RoutineOrigin, owner: string): void {
  routine.createdBy = owner.trim();
  delete routine.changedBy;
  delete routine.withheld;
  routine.registered = routineDefinitionPrint(routine);
}

/** Whether `owner` created this routine and it is still as they left it. */
export function routineRegisteredBy(routine: RoutineOrigin | null | undefined, owner: string): boolean {
  return Boolean(routine && same(routine.createdBy, owner) && !routine.changedBy && !routine.withheld
    && routine.registered && routine.registered === routineDefinitionPrint(routine));
}

/** What the bot's owner is shown before they adopt a routine: whether it
 * already is theirs as they left it, and the print to send back. Null when
 * no such routine. */
export function routineAdoptionView(routine: (RoutineOrigin & { id: string }) | undefined, owner: string): { adopted: boolean; seen: string } | null {
  return routine ? { adopted: routineRegisteredBy(routine, owner), seen: routineAdoptionSeen(routine) } : null;
}

/** The bot's owner adopts the routine as the server showed it to them:
 * `seen` is the print of that view. The route checked who asks and on
 * which session. "stale" when the routine is no longer what they saw.
 * `commit` runs the change as one saved mutation of the routine manager. */
export function adoptShownRoutine(routine: (RoutineOrigin & { id: string }) | undefined, owner: string, seen: string, commit: (work: () => void) => void): "adopted" | "stale" | null {
  if (!routine || !owner.trim()) return null;
  if (!seen || seen !== routineAdoptionSeen(routine)) return "stale";
  commit(() => adoptRoutine(routine, owner));
  return "adopted";
}

/** How a routine was written: the part of a write's facts (RoutineWriteMeta, routines.ts) this file reads. */
export interface RoutineWriteOrigin {
  /** The write is not the person's own hand on their own sign-in in the app
   * (the organization console, an AI client acting for them, a bot's copy,
   * the bot applying it on its own, a card answered any other way): it names
   * no creator and marks the routine. `actorPrincipalId` still says who it runs as. */
  through?: string;
  /** `fromFile`: a file wrote this routine (a bot package, a backup), it has no creator. `approval`: the write is a card its creator read whole.
   * `outside`: the person wrote it out of the app, or a run without the saved secrets did (withholdRoutineSecrets). */
  fromFile?: boolean; approval?: RoutineApprovalFacts; outside?: { through: string };
}

/** What a routine card says that the routine's record does not hold: whose
 * saved logins it gives, and the time zone its schedule reads in. */
export interface RoutineApprovalFacts {
  owner: string;
  timeZone: string;
}

/** The print of a request as its card shows it: the whole stored definition
 * (the bot, the instructions, what wakes it and its watch included), the
 * folder, and what the card says beside them. Whether the routine is on, and
 * the dates of its next runs, are not what is asked. */
export function routineApprovalPrint(routine: object, facts: RoutineApprovalFacts): string {
  const { folder } = routine as { folder?: string };
  return createHash("sha256").update(`approved\n${JSON.stringify([routineDefinitionPrint(routine), folder ?? null, facts.owner.trim().toLowerCase(), facts.timeZone])}`).digest("hex");
}

/** Keep what its creator just approved on a card, in place. Nothing is kept
 * when the routine is not as they left it, or when they do not own the bot. */
export function noteRoutineApproval(routine: RoutineOrigin, facts: RoutineApprovalFacts | undefined): void {
  if (facts && routineRegisteredBy(routine, facts.owner)) routine.approved = routineApprovalPrint(routine, facts);
}

/** What a routine card is bound to: the print of the stored definition,
 * whether the routine is still as its creator left it, and whether it still
 * is the request they approved (never when either side is unknown). */
export function routineOriginView(routine: RoutineOrigin, facts?: RoutineApprovalFacts): { print: string; intact: boolean; approved: boolean; withheld?: RoutineWithheld; madeFrom?: WorkSource } {
  const print = routineDefinitionPrint(routine);
  return {
    print,
    intact: Boolean(routine.createdBy && !routine.changedBy && !routine.withheld && routine.registered === print),
    approved: Boolean(facts && routine.approved && routineRegisteredBy(routine, facts.owner) && routine.approved === routineApprovalPrint(routine, facts)),
    ...(routine.withheld ? { withheld: { ...routine.withheld } } : {}),
    ...(routine.madeFrom ? { madeFrom: routine.madeFrom } : {}),
  };
}

/** The print of a routine card as its reader was shown it: the card's own
 * text, the operation it carries and, for a change to a routine, that
 * routine's definition as it stood. The request service stamps it on a card
 * that shows all it writes, and compares it when the card is answered: an
 * answer names its author only for the card that was shown. */
export function routineCardPrint(card: { requestId: string; text: string; operation: unknown; base?: string; reviewFirst?: boolean }): string {
  return createHash("sha256").update(`card\n${JSON.stringify(canonical({ requestId: card.requestId, text: card.text, operation: card.operation, base: card.base ?? null, reviewFirst: card.reviewFirst === true }))}`).digest("hex");
}

/** A write the person's AI client makes on the routine routes, in their
 * name: out of the app, its request shown on no screen. */
export function outsideWrite(actor: { through?: string } | undefined): { outside?: { through: string } } {
  return actor?.through === "client" ? { outside: { through: "client" } } : {};
}

/** Told to a person who confirms before the whole request was on screen. */
export const ROUTINE_REVIEW_FIRST = "See the whole request before you confirm it: open this card in the Sagax app.";

/** Why a person's own answer cannot confirm this card yet, or null. A card
 * that gives its routine the bot's saved logins is confirmed only from a
 * screen that showed the whole request: that screen sends the card's print
 * back. An answer that names no creator (`through`, or nobody signed) gives
 * nothing, so it is not held here. */
export function routineReviewRefusal(
  card: { reviewFirst?: boolean; shown?: string } | undefined,
  answer: { actorPrincipalId?: string; through?: string; reviewedSha256?: string },
): string | null {
  if (!card?.reviewFirst || !answer.actorPrincipalId || answer.through) return null;
  return answer.reviewedSha256 && answer.reviewedSha256 === card.shown ? null : ROUTINE_REVIEW_FIRST;
}

const HOW_TO_GIVE = "to give it access, open the Sagax app and ask me to set it up again: you will see the whole request there before you confirm.";
const HOW_TO_GIVE_FR = "pour lui donner l’accès, ouvre l’app Sagax et demande-moi de la refaire : tu y verras la demande complète avant de confirmer.";

/** Said once, where the person answered, when a routine they confirmed out
 * of the app (a text message, an AI client, a call) runs without the saved
 * secrets: a new one, or one that had them until they changed or resumed it
 * there. */
export function routineWithoutSecretsLine(language: string | undefined, kept = false): string {
  if (language === "fr") return `${kept ? "Cette routine continue" : "J’ai créé cette routine"} sans mes identifiants ni mes clés enregistrés; ${HOW_TO_GIVE_FR}`;
  return `${kept ? "This routine now runs" : "I created this routine"} without my saved logins and keys; ${HOW_TO_GIVE}`;
}

/** The line a routine route answered its caller with, for the AI client to
 * read as its answer's `message`. */
export function routineNotice(body: unknown): { message?: string } {
  const notice = body && typeof body === "object" ? (body as { notice?: unknown }).notice : undefined;
  return typeof notice === "string" && notice ? { message: notice } : {};
}

/** What the routine routes answer once they made a routine out of the app. */
export function withheldNotice(routines: { originOf(id: string): { withheld?: RoutineWithheld } | undefined }, id: string, language: string | undefined): string | undefined {
  return routines.originOf(id)?.withheld ? routineWithoutSecretsLine(cardLocale(language)) : undefined;
}

/** The mark the speaker of such a routine's run carries: its later turns and
 * the work it hands on keep it (TurnSpeaker `withoutSecrets`). */
export function withheldRunMark(routines: { getRoutine(id: string): RoutineOrigin | null } | null | undefined, run: { routineId?: string }): { withoutSecrets?: true } {
  return run.routineId && routines?.getRoutine(run.routineId)?.withheld ? { withoutSecrets: true } : {};
}

/** What a run of such a routine is told when it asks for a saved secret. */
export const ROUTINE_WITHHELD_REFUSED = "This routine was confirmed, changed or resumed outside the Sagax app, so its runs can't use or ask for a saved login, API key or secret. Do what you can here; its owner can open the app and ask you to set the routine up again, then confirm the whole request there.";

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
  if (routine.withheld) return false;
  if (!facts.queuedFrom || facts.queuedFrom !== routine.registered) return false;
  // its creator owns the bot now, nobody else changed it, and the secrets are theirs
  if (!routineRegisteredBy(routine, owner)) return false;
  return facts.secretsOf?.trim().toLowerCase() === owner;
}
