// Sending an approved draft later (D-20261213-034): the operations of lot 2,
// on the contracts of lot 1 (shared/scheduled-send.ts), on the person's
// protected storage (scheduled-send-store.ts) and on the organization's
// existing rules (scheduled-send-rules.ts, custom-rules.ts, owner-approval.ts).
//
// A scheduled send belongs to the person: every operation names whose sends
// these are, and nobody else reads, changes or cancels one. The person's
// approval is bound to ONE exact draft, connector, account and time: the
// approval of a repeated submission of the same revision returns the same
// id; a changed byte, time, connector or account is another revision to
// approve. The organization's rules still apply, read again at approval and
// again before the claim; no rule of our own is added.
//
// Nothing sends yet and no screen: the service stores, checks, journals,
// cancels and replaces. The claim and the dispatch come with lot 3.

import {
  draftContentOf,
  draftRevisionOf,
  journalLineOf,
  receiptOf,
  scheduledSendPreviewOf,
  validateScheduledSendPreview,
  type DraftRevision,
  type JournalLine,
  type RuleEvidence,
  type ScheduledSendPreview,
  type ScheduledSendReceipt,
  type ScheduledSendRecord,
} from "../../shared/scheduled-send.ts";
import { type EmailConnector, type EmailDraftToSend } from "../../shared/email-draft-send.ts";
import type { CustomRule, RuleProduct } from "../../shared/custom-rules.ts";
import type { OwnerRule } from "../approvals/owner-approval.ts";
import type { Message } from "../store.ts";
import { ScheduledSendStore, ScheduledSendStoreError, type StoredScheduledSend } from "./scheduled-send-store.ts";
import { scheduledSendOperationOf, scheduledSendRuleVerdict } from "./scheduled-send-rules.ts";

/** The person's own: every operation runs for one person and reads only
 * their sends. */
export interface ScheduledSendActor {
  /** The person's id: the record's owner. */
  person: string;
  /** What the journal records as the actor: the person themself, or the
   * system when the server acts (a rule changed under a scheduled send). */
  actor: string;
}

export type ScheduledSendRefusal =
  | { status: 403; code: "not-owner"; error: string }
  | { status: 404; code: "not-found"; error: string }
  | {
      status: 409;
      code:
        | "stale-revision"
        | "conflict"
        | "invalid"
        | "time-past"
        | "draft-changed"
        | "connector-changed"
        | "approval-not-for-this-revision"
        | "rule-denied"
        | "rule-answer-required"
        | "rule-answer-wrong"
        | "duplicate-active"
        | "time-changed"
        | "already-settled";
      error: string;
    };

export interface ScheduledSendOutcome {
  ok: true;
  /** The send id: stable across the revisions of one source draft. A
   * repeated approval of the same revision returns this same id. */
  id: string;
  revision: string;
  receipt: ScheduledSendReceipt;
  /** The approval card the person answered, when one was answered. */
  approvalId?: string;
  created: boolean;
}

export type ScheduledSendResult = ScheduledSendOutcome | { ok: false; refusal: ScheduledSendRefusal };

/** What the service reads: the caller wires the person's stores here, one
 * per server, and passes them per call with the person they belong to. */
export interface ScheduledSendRules {
  /** The rules in the person's words that can apply to this bot. */
  customRules(): CustomRule[];
  /** The owner's saved approval rules. */
  ownerRules(): OwnerRule[];
  /** The products this bot's servers declare, when known. */
  products?(): RuleProduct[];
  /** The person's saved answer to an Ask first rule, read from their own
   * durable approval record. Absent: a submitted answer alone is not taken. */
  answered?(query: { person: string; ruleId: string; operation: string }): ScheduledSendSavedAnswer | null | undefined;
}

/** The answer the draft card's Allow carries: what the person approved on
 * that card, nothing more. */
export interface ScheduledSendApproval {
  /** The approval card this answer came from. */
  approvalId: string;
  /** The person's answer to an Ask first rule for this exact send, when
   * the rules hold one: the approval covers it only with that answer, read
   * against the rule that decides and the operation approved. */
  answeredRule?: { ruleId: string };
}

/** The saved answer to an Ask first rule, read from the person's own
 * durable approval record (the card's answer, kept where it was made). The
 * service never trusts a rule id the caller repeats: it checks the answer
 * against the rule that decides now, on the exact operation approved. */
export interface ScheduledSendSavedAnswer {
  /** The person's id; an answer of another person never covers their send. */
  person: string;
  /** The rule this answer answers. */
  ruleId: string;
  /** The behavior the rule holds where it was answered. */
  behavior: string;
  /** The operation the person approved the answer for. */
  operation: string;
}

/** The person's saved answer to an Ask first rule, or null: the host wires
 * the read of the person's own approval record here, one read per call. */
export type ScheduledSendAnswerLookup = (query: { person: string; ruleId: string; operation: string }) => ScheduledSendSavedAnswer | null;

/** What one answer on a draft card carries: the card's message and the
 * person answering it. */
export interface ScheduledSendCardAnswer {
  threadId: string;
  requestId: string;
  /** The person answering: the bot's owner, never another person. */
  actor: ScheduledSendActor;
}

export interface ScheduledSendApproveInput {
  actor: ScheduledSendActor;
  /** The bot whose draft this is. */
  botId: string;
  threadId: string;
  messageId: string;
  /** The draft as the card holds it. */
  draft: EmailDraftToSend;
  /** The connector and account the send leaves through: part of what the
   * person approved. */
  connector: EmailConnector;
  account: { id: string; label: string };
  /** The chosen time: wall clock, zone, offset, instant (shared). */
  time: { wall: string; timeZone: string; offsetMinutes: number; at: number };
  /** The approval card this answer came from. */
  approvalId: string;
  /** When the person approved: injected for a test, the clock in the
   * service. It is recorded on the record, never hashed into the revision's
   * identity, so a repeated submission of the same approval reads the same
   * revision whatever moment it is submitted. */
  now?: number;
  /** The person's answer to an Ask first rule for this exact send, when
   * the rules hold one. */
  answeredRule?: { ruleId: string };
  /** The id of the revision this replaces ("Cancel and edit"), when any. */
  previous?: string;
  /** The source draft key, when the card carries one. */
  draftKey?: string;
  /** Files with the digest of each one's exact bytes. */
  attachments?: import("../../shared/scheduled-send.ts").AttachmentReference[];
}

function refusal<S extends ScheduledSendRefusal["status"], C extends ScheduledSendRefusal["code"]>(status: S, code: Extract<ScheduledSendRefusal, { status: S }>["code"] & C, error: string): ScheduledSendResult {
  return { ok: false, refusal: { status, code, error } as ScheduledSendRefusal };
}

function isOwnerRecord(send: StoredScheduledSend, actor: ScheduledSendActor): boolean {
  return samePerson(send.owner, actor.person);
}

function samePerson(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Whether a committed row is of the same source draft: the same person,
 * bot, thread and message, and the same draft identity when the caller
 * carries one (a new draft card's key is its own content's hash, which an
 * edit changes, so an edited draft is matched on its stable source alone). */
function sameSource(
  send: { owner: string; botId: string; threadId: string; messageId: string; draftKey: string },
  source: { owner: string; botId: string; threadId: string; messageId: string; draftKey?: string },
): boolean {
  if (!samePerson(send.owner, source.owner)) return false;
  if (send.botId !== source.botId || send.threadId !== source.threadId || send.messageId !== source.messageId) return false;
  return source.draftKey === undefined || sameFileKey(send.draftKey, source.draftKey);
}

function sameFileKey(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The stable identity of one source draft, as the row's stored key: the
 * same person, bot, thread and message, never their content. One copy, the
 * storage's (sourceKey there). */
function sourceKeyOf(source: { owner: string; botId: string; threadId: string; messageId: string }): string {
  return JSON.stringify([source.owner.trim().toLowerCase(), source.botId, source.threadId, source.messageId]);
}

/** The source of an approval input: whose draft, from which bot, thread and
 * message. The draft identity is read from the committed rows (holdsSource),
 * never from content a caller may have edited. */
function sourceOf(input: Pick<ScheduledSendApproveInput, "botId" | "threadId" | "messageId">): { owner: string; botId: string; threadId: string; messageId: string } {
  return { owner: "", botId: input.botId, threadId: input.threadId, messageId: input.messageId };
}

/** The record as the receipt reads it. */
function recordOf(send: StoredScheduledSend): ScheduledSendRecord {
  return {
    id: send.id,
    revision: send.revision,
    digest: send.digest,
    connector: send.connector,
    state: send.state,
    scheduledAt: ((send.revisionRecord as { time?: { at?: number } } | undefined)?.time?.at ?? send.approvedAt),
    ...(send.attempt !== undefined ? { attempt: send.attempt } : {}),
    ...(send.sentAt !== undefined ? { sentAt: send.sentAt } : {}),
    ...(send.cancelledAt !== undefined ? { cancelledAt: send.cancelledAt } : {}),
    ...(send.cancelledBy !== undefined ? { cancelledBy: send.cancelledBy } : {}),
    ...(send.failureReason !== undefined ? { failureReason: send.failureReason } : {}),
    ...(send.providerReceiptId !== undefined ? { providerReceiptId: send.providerReceiptId } : {}),
    ...(send.delivered !== undefined ? { delivered: send.delivered } : {}),
    ...(send.deliveryConfirmed !== undefined ? { deliveryConfirmed: send.deliveryConfirmed } : {}),
  };
}

/** The schedule of one of the person's sends, as the card shows it. */
export function scheduledSendReceipt(store: ScheduledSendStore, id: string, actor: ScheduledSendActor): ScheduledSendReceipt | null {
  const send = store.read(id);
  if (!send || !isOwnerRecord(send, actor)) return null;
  return receiptOf(recordOf(send));
}

/** Approve a draft for a later send: the approval is bound to this exact
 * draft, connector, account and time. A repeated approval of the same
 * revision returns the same id; a stale preview or revision goes back for
 * review, never through. */
export async function approveScheduledSend(
  store: ScheduledSendStore,
  input: ScheduledSendApproveInput,
  rules: ScheduledSendRules,
  // the act joins the person's durable journal, the same one the record's own
  // acts write to, so a rejection or a replacement is never lost to a callback
  journal: (line: JournalLine) => void = (line) => store.note({ event: line.event, id: line.id, revision: line.revision, at: line.at, actor: line.actor, ...(line.reason !== undefined ? { reason: line.reason } : {}), ...(line.approvalId !== undefined ? { approvalId: line.approvalId } : {}) }),
): Promise<ScheduledSendResult> {
  const now = input.now ?? Date.now();
  // the draft's own reader reads the addresses and refuses a draft it
  // cannot send; one copy, never a second reader. An invalid draft is a
  // refusal, never an exception that escapes the caller.
  let content: ReturnType<typeof draftContentOf>;
  try {
    content = draftContentOf(input.draft, input.attachments);
  } catch (error) {
    return refusal(409, "invalid", error instanceof Error ? error.message : "the draft cannot be sent");
  }
  // the source is stable: the same person, bot, thread and message. It reads
  // the committed rows, never the content the caller may have edited: a key
  // derived from the content (the draft card's own) changes with an edit and
  // would look like another message, so the identity of the message alone is
  // the source, and the row's stored key follows it.
  const source = { ...sourceOf(input), owner: input.actor.person };
  const held = store.holdsSource({ ...source, draftKey: sourceKeyOf(source) });
  // the send id is stable across the revisions of one source draft: the
  // active one keeps it, and a repeated approval of its revision returns it
  const active = held && (held.state === "scheduled" || held.state === "leaving") ? held : null;
  // "Cancel and edit": the predecessor is read and checked BEFORE the
  // revision is built, so a failed cancellation never leaves the new row
  // written (D-20261213-073), and the revision carries the confirmed
  // predecessor, never an id the caller guessed.
  let predecessor: StoredScheduledSend | null = null;
  if (input.previous) {
    const old = store.read(input.previous);
    if (!old) return refusal(404, "not-found", "No such scheduled send.");
    if (!isOwnerRecord(old, input.actor)) return refusal(403, "not-owner", "Only the person this send belongs to can edit it.");
    if (!sameSource(old, source)) return refusal(409, "draft-changed", "This send is of another draft: cancel it first.");
    predecessor = old;
  }
  let revision: DraftRevision;
  try {
    revision = draftRevisionOf({
      source: { botId: input.botId, threadId: input.threadId, messageId: input.messageId, ...(predecessor ? { previous: predecessor.id } : {}) },
      connector: input.connector,
      account: input.account,
      draft: content,
      time: input.time,
      approvedBy: input.actor.person,
      approvedAt: now,
    });
  } catch (error) {
    return refusal(409, "invalid", error instanceof Error ? error.message : "the draft or the time cannot be approved");
  }
  // the organization's rules and the person's own, on this exact operation
  const verdict = scheduledSendRuleVerdict({ botId: input.botId, ownerId: input.actor.person }, content, input.connector, {
    customRules: rules.customRules(),
    ownerRules: rules.ownerRules(),
    ...(rules.products ? { products: rules.products() } : {}),
  });
  const evidence: RuleEvidence[] = verdict.evidence.matched.map((row) => ({ ruleId: row.ruleId, decision: row.decision }));
  if (!verdict.ok && verdict.code === "denied") {
    const line = journalLineOf({ event: "rejected", id: revision.id, revision: revision.revision, digest: revision.digest, at: now, actor: input.actor.actor, reason: "rule denied", approvalId: input.approvalId });
    journal(line);
    return refusal(409, "rule-denied", "Your rules refuse this send.");
  }
  // the server derives the owner and validates the versioned preview
  // against the proposed bytes and the current rules and time
  const preview: ScheduledSendPreview = scheduledSendPreviewOf({ ...revision, approvalId: input.approvalId, ruleEvidence: evidence });
  const check = validateScheduledSendPreview(preview, revision, { approvalId: input.approvalId, ruleEvidence: evidence }, now);
  if (!check.ok) {
    const line = journalLineOf({ event: "rejected", id: revision.id, revision: revision.revision, digest: revision.digest, at: now, actor: input.actor.actor, reason: check.reason, approvalId: input.approvalId });
    journal(line);
    return refusal(409, check.reason === "revision-changed" ? "stale-revision" : check.reason, "Review the send again: what you approved changed.");
  }
  // an Ask first rule keeps the person's answer for this exact action: the
  // approval covers it only with that answer recorded on the revision. The
  // answer is checked against the rule that decides NOW, on the exact
  // operation approved: an answer naming another rule, or given for another
  // operation, is not this answer, and the send goes back for review.
  const answerRequired = !verdict.ok && verdict.code === "answer-required";
  const answer = answerRequired ? verdict.evidence.decided?.ruleId : undefined;
  const operation = scheduledSendOperationOf(input.connector);
  if (answerRequired) {
    const named = input.answeredRule?.ruleId;
    if (!named || named !== answer) {
      const line = journalLineOf({ event: "rejected", id: revision.id, revision: revision.revision, digest: revision.digest, at: now, actor: input.actor.actor, reason: "rule answer required", approvalId: input.approvalId });
      journal(line);
      return refusal(409, named && named !== answer ? "rule-answer-wrong" : "rule-answer-required", named && named !== answer ? "That answer is for another rule: review this send again." : "Your rules ask first for this send. Answer to approve it.");
    }
    const saved = rules.answered?.({ person: input.actor.person, ruleId: named, operation });
    if (!saved || !samePerson(saved.person, input.actor.person) || saved.ruleId !== named || saved.operation !== operation) {
      const line = journalLineOf({ event: "rejected", id: revision.id, revision: revision.revision, digest: revision.digest, at: now, actor: input.actor.actor, reason: "rule answer required", approvalId: input.approvalId });
      journal(line);
      return refusal(409, "rule-answer-required", "Your rules ask first for this send. Answer to approve it.");
    }
  }
  // a repeated approval of the same revision returns the same id, whatever
  // state that revision reached: the same draft at the same time through the
  // same connector and account is the same approval, on every device, and a
  // replay never gets a fresh id (a settled row keeps its own).
    const existing = store.list().find((send) => isOwnerRecord(send, input.actor) && send.revision === revision.revision);
  if (existing) {
    return { ok: true, id: existing.id, revision: existing.revision, receipt: receiptOf(recordOf(existing)), approvalId: input.approvalId, created: false };
  }
  // an active row of this source is a different revision of the same draft:
  // the new approval keeps that send's id, stable across its revisions. The
  // id belongs to the send, never to the revision: a replacement that cancels
  // its predecessor keeps a fresh id, its own row.
  if (active && !(predecessor && active.id === predecessor.id)) revision = { ...revision, id: active.id };
  // one active revision per source draft, Leaving included: a second schedule
  // of the same draft while one is active goes back, never beside it. The
  // storage check (create) is the guarantee; this answers the person first.
  // A replacement ("Cancel and edit") cancels its predecessor first, so the
  // one it replaces is no longer counted here.
  if (active && !(predecessor && active.id === predecessor.id)) {
    return refusal(409, "duplicate-active", "This draft already has a scheduled send. Cancel it first to schedule another time.");
  }
  const id = revision.id;
  const send: StoredScheduledSend = {
    id,
    owner: input.actor.person,
    revision: revision.revision,
    digest: revision.digest,
    state: "scheduled",
    connector: input.connector,
    account: input.account,
    botId: input.botId,
    threadId: input.threadId,
    messageId: input.messageId,
    approvalId: input.approvalId,
    draftKey: sourceKeyOf(source),
    ...(predecessor ? { previous: predecessor.id } : {}),
    committedAt: now,
    approvedBy: input.actor.person,
    approvedAt: now,
    ruleEvidence: answerRequired && answer ? [...evidence, { ruleId: answer, decision: "answer" }] : evidence,
    revisionRecord: revision,
  };
  // "Cancel and edit" cancels FIRST (D-20261213-073): the old revision is
  // cancelled before anything else is written, even if editing is abandoned,
  // and nothing leaves until the new version is approved. The old row was
  // checked above (this person's, of this source draft) and the cancellation
  // is the owner-checked one (cancelScheduledSend): a failed cancellation
  // stops the replacement and the old send stays as it is. The replacement
  // is a fresh approval: it never reuses the old approval.
  if (predecessor) {
    // the owner-checked cancellation runs whatever state the old row holds:
    // a settled one returns "already-settled" and stops the replacement
    // (a send already leaving cannot be recalled, D-20261213-073)
    const cancelled = cancelScheduledSend(store, predecessor.id, input.actor, "replaced");
    if (!cancelled.ok) return { ok: false, refusal: cancelled.refusal };
  }
  try {
    store.create(send, "approved", input.approvalId, predecessor?.id);
  } catch (error) {
    if (error instanceof ScheduledSendStoreError) return refusal(409, error.code === "duplicate-source" ? "duplicate-active" : error.code === "conflict" ? "conflict" : "invalid", error.message);
    throw error;
  }
  if (predecessor) {
    journal(journalLineOf({ event: "replaced", id, revision: revision.revision, digest: revision.digest, at: now, actor: input.actor.actor, reason: predecessor.id, approvalId: input.approvalId }));
  }
  journal(journalLineOf({ event: "approved", id, revision: revision.revision, digest: revision.digest, at: now, actor: input.actor.actor, approvalId: input.approvalId }));
  // the receipt is read from the committed record, never from the draft the
  // service built: what the record says is what the card shows
  const committed = store.read(id) ?? send;
  return { ok: true, id, revision: revision.revision, receipt: receiptOf(recordOf(committed)), approvalId: input.approvalId, created: true };
}

/** Cancel the person's scheduled send: it stops, whoever asked. A repeated
 * cancellation returns the same result. */
export function cancelScheduledSend(store: ScheduledSendStore, id: string, actor: ScheduledSendActor, reason = "cancelled"): ScheduledSendResult {
  const send = store.read(id);
  if (!send) return refusal(404, "not-found", "No such scheduled send.");
  if (!isOwnerRecord(send, actor)) return refusal(403, "not-owner", "Only the person this send belongs to can cancel it.");
  if (send.state === "cancelled") {
    return { ok: true, id: send.id, revision: send.revision, receipt: receiptOf(recordOf(send)), created: false };
  }
  if (send.state === "leaving") return refusal(409, "already-settled", "This send is already leaving: it cannot be recalled.");
  if (send.state !== "scheduled") return refusal(409, "already-settled", "This send already settled.");
  const now = Date.now();
  try {
    store.commit({ id, actor: actor.actor, state: "cancelled", expect: { state: "scheduled", revision: send.revision }, cancelledAt: now, cancelledBy: actor.actor, event: "cancelled", reason });
  } catch (error) {
    if (error instanceof ScheduledSendStoreError && error.code === "conflict") return refusal(409, "conflict", "This scheduled send changed since you read it: reload to see the new version.");
    throw error;
  }
  const after = store.read(id)!;
  return { ok: true, id, revision: after.revision, receipt: receiptOf(recordOf(after)), created: false };
}

/** The schedule of every one of the person's sends, newest first. */
export function listScheduledSends(store: ScheduledSendStore, actor: ScheduledSendActor): Array<{ id: string; receipt: ScheduledSendReceipt; botId: string; threadId: string; messageId: string }> {
  return store
    .list()
    .filter((send) => isOwnerRecord(send, actor))
    .map((send) => ({ id: send.id, receipt: receiptOf(recordOf(send)), botId: send.botId, threadId: send.threadId, messageId: send.messageId }));
}

/** The schedule of the send of one of the person's cards: the receipt the
 * card shows, rebuilt from the committed record so a lost UI update cannot
 * claim more than the record says. Null when the card holds no schedule. */
export function scheduledSendForCard(store: ScheduledSendStore, message: Message | undefined | null, actor: ScheduledSendActor): ScheduledSendReceipt | null {
  const id = message?.card?.scheduledSend?.id;
  if (!id) return null;
  return scheduledSendReceipt(store, id, actor);
}

/** The receipt the schedule of one of the person's cards shows today: the
 * committed record's, rebuilt. Null when the record is gone from this
 * person's space: the card then shows nothing, never a stale claim. */
export function scheduledSendReceiptOfCard(store: ScheduledSendStore, message: Message | undefined | null, actor: ScheduledSendActor): ScheduledSendReceipt | null {
  return scheduledSendForCard(store, message, actor);
}

/** The journal of the person's sends: creation, approval, cancellation,
 * replacement, rejection and result, each with actor, time and opaque ids.
 * Bodies, addresses and preference text never enter it. A rejection has no
 * record, so it is the person's when the row names them as its actor. */
export function scheduledSendJournal(store: ScheduledSendStore, actor: ScheduledSendActor, limit = 500): JournalLine[] {
  const owned = new Set(store.list().filter((send) => isOwnerRecord(send, actor)).map((send) => send.id));
  return store.journal(limit)
    .filter((entry) => owned.has(entry.id) || samePerson(entry.actor, actor.person))
    .map((entry) => journalLineOf({
      event: entry.event as JournalLine["event"],
      id: entry.id,
      revision: entry.revision,
      at: entry.at,
      actor: entry.actor,
      ...(entry.reason ? { reason: entry.reason } : {}),
      ...(entry.approvalId ? { approvalId: entry.approvalId } : {}),
    }));
}

/** Recheck the rules just before the claim (lot 3 runs this): a rule that
 * changed under the send blocks it or holds it for the person's answer. */
export function recheckScheduledSendRules(store: ScheduledSendStore, id: string, actor: ScheduledSendActor, rules: ScheduledSendRules): ScheduledSendResult {
  const send = store.read(id);
  if (!send) return refusal(404, "not-found", "No such scheduled send.");
  if (!isOwnerRecord(send, actor)) return refusal(403, "not-owner", "Only the person this send belongs to can act on it.");
  if (send.state !== "scheduled") return { ok: true, id: send.id, revision: send.revision, receipt: receiptOf(recordOf(send)), created: false };
  const revision = send.revisionRecord as DraftRevision | undefined;
  if (!revision) return refusal(409, "stale-revision", "This scheduled send cannot be read: approve it again.");
  const verdict = scheduledSendRuleVerdict({ botId: send.botId, ownerId: actor.person }, revision.draft, revision.connector, {
    customRules: rules.customRules(),
    ownerRules: rules.ownerRules(),
    ...(rules.products ? { products: rules.products() } : {}),
  });
  if (!verdict.ok && verdict.code === "denied") {
    store.commit({ id, actor: actor.actor, state: "failed", expect: { state: "scheduled", revision: send.revision }, failureReason: "Your rules now refuse this send.", event: "result", reason: "rule changed" });
    return refusal(409, "rule-denied", "Your rules now refuse this send.");
  }
  if (!verdict.ok && verdict.code === "answer-required") {
    // the recorded answer must be the rule that asks NOW, and no other
    // answer may remain: a rule changed under the send (another rule asks,
    // the answer was for a rule that no longer decides) needs a fresh
    // answer, never the old one trusted
    const asked = verdict.evidence.decided?.ruleId;
    const answered = asked !== undefined && (send.ruleEvidence ?? []).some((row) => row.ruleId === asked && row.decision === "answer");
    const stale = (send.ruleEvidence ?? []).some((row) => row.decision === "answer" && row.ruleId !== asked);
    if (!answered || stale) return refusal(409, "rule-answer-required", "Your rules now ask first for this send: review and approve again.");
  }
  return { ok: true, id: send.id, revision: send.revision, receipt: receiptOf(recordOf(send)), created: false };
}
