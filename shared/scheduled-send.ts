// Sending an approved draft later (D-20261213-034): the contracts of the
// durable send. One revision is one exact draft at one exact time, leaving
// through one exact connector and account; the person's approval covers
// that revision and nothing else. A changed byte, a changed time, another
// connector or another account is a different revision, a different thing
// to approve.
//
// Pure: the revision's digest, the timing, the preview check the server
// runs against the proposed bytes, the receipt projected from committed
// state, the journal line, and the adapter contract. Nothing sends,
// nothing stores, no route, no screen (lot 1 of the send-later plan).
//
// What is reused, never duplicated: the draft's own shape and its address
// reader (shared/email-draft-send.ts), the IANA zone rule
// (shared/reach-me.ts validTimeZone) and the zone math (shared/zoned-time.ts),
// and the canonical text (shared/canonical-json.ts). The inventory of the
// connectors that can send is beside this file, in
// shared/scheduled-send-capabilities.ts.

import { createHash } from "node:crypto";

import { type EmailConnector, type EmailDraftAttachment, type EmailDraftToSend, normalizeDraftForSend } from "./email-draft-send.ts";
import { canonicalJson } from "./canonical-json.ts";
import { validTimeZone } from "./reach-me.ts";
import { zonedOffsetMs } from "./zoned-time.ts";

/** Bumped when a stored shape changes: a record of another version is
 * checked, not assumed. */
export const SCHEDULED_SEND_CONTRACT_VERSION = 1;

/** The largest instant a chosen time may name (Date's own bound). */
export const MAX_SCHEDULE_DATE_MS = 8_640_000_000_000_000;

/** A recipient of the draft by its role. */
export type RecipientRole = "to" | "cc" | "bcc";

export interface DraftRecipient {
  role: RecipientRole;
  /** A plain address, already normalized by the draft's own reader. */
  address: string;
}

/** The exact draft to send: the approved bytes, every recipient with its
 * role, and files only as references. */
export interface ScheduledDraftContent {
  recipients: DraftRecipient[];
  subject: string;
  /** The approved body, line endings folded to `\n`. */
  body: string;
  /** Immutable references with their byte digests, never the bytes. */
  attachments?: AttachmentReference[];
}

/** A file the draft keeps with the send: a reference the adapter reads at
 * dispatch and its digest, so a changed file is a different revision. */
export interface AttachmentReference {
  name: string;
  type: string;
  size: number;
  /** The protected content store's reference (its own id), never a path
   * under the installation. */
  ref: string;
  /** SHA-256 of the exact bytes, hex. */
  sha256: string;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;
const WALL_CLOCK = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:00$/;

/** The chosen time, exactly: the wall clock the person picked, the zone it
 * was picked in, that zone's offset then, and the one UTC instant it names.
 * Travel changes the local display of `at`, never `at`. */
export interface ScheduledSendTime {
  /** `YYYY-MM-DDTHH:MM`, whole minutes, seconds always zero. */
  wall: string;
  /** A named IANA zone, never a numeric offset. */
  timeZone: string;
  /** Minutes ahead of UTC at that wall clock, as the zone's rules then. */
  offsetMinutes: number;
  /** The one UTC instant, on the minute. */
  at: number;
}

/** What the send leaves through: the connector's kind and its stable id,
 * and the account on that connector. Credentials and live request handles
 * are resolved at dispatch, never stored here. */
export interface SendAccount {
  id: string;
  label: string;
}

/** The approved draft at the approved time, through the approved connector
 * and account: one thing to approve. */
export interface DraftRevision {
  /** The send id: stable across the revisions of one source draft. */
  id: string;
  /** This revision's identity: `r` plus a digest prefix of its content. */
  revision: string;
  /** SHA-256 of the whole revision: draft bytes, time, connector, account
   * and contract version. Any change makes a different value. */
  digest: string;
  contractVersion: number;
  draft: ScheduledDraftContent;
  time: ScheduledSendTime;
  /** Where the send leaves through, resolved by stable ids. */
  connector: EmailConnector;
  /** The account it leaves through. Part of what is approved: sending
   * through another account is a different revision. */
  account: SendAccount;
  /** The source: which conversation, message and bot hold the draft. */
  source: {
    botId: string;
    threadId: string;
    messageId: string;
    /** The revision this one replaces ("Cancel and edit"), when any. */
    previous?: string;
  };
  /** The person who approved this exact revision. Not part of the
   * revision's identity: the approval moment is recorded on the record,
   * never hashed into it. */
  approvedBy: string;
}

/** The evidence of the organization's rules that let this send: which
 * rule allowed it and what the person answered when one is Ask first.
 * Recorded here; the rules themselves stay theirs (no rule of our own). */
export interface RuleEvidence {
  ruleId: string;
  decision: string;
  /** The person's answer for this exact action under an Ask first rule. */
  answer?: string;
}

/** The versioned preview the person reads and approves. */
export interface ScheduledSendPreview {
  contractVersion: number;
  revisionId: string;
  /** The revision the preview was built from; dispatch refuses another. */
  revision: string;
  digest: string;
  draft: ScheduledDraftContent;
  time: ScheduledSendTime;
  connector: EmailConnector;
  account: SendAccount;
  /** The approval card this preview is offered on. */
  approvalId: string;
  ruleEvidence: RuleEvidence[];
}

/** Why a dispatch was accepted or refused. */
export type DispatchRefusal =
  /** The revision or the bytes moved since approval: review again. */
  | "draft-changed"
  /** The approved instant moved: review again. */
  | "time-changed"
  /** The approved connector or account moved: review again. */
  | "connector-changed"
  | "revision-changed"
  | "approval-not-for-this-revision"
  /** The approved time is already behind us. */
  | "time-past";

export type PreviewCheck = { ok: true } | ({ ok: false; review: true } & { reason: DispatchRefusal });

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The digest of a record's content: any byte moved, and the value is
 * another one. */
function digestContent(content: unknown): string {
  return sha256(canonicalJson(content));
}

/** The digest of a revision, the two derived identity fields (`digest`,
 * `revision`) left out: any other byte of the record moved since approval,
 * and it is not the approved one. `digestRevision(record)` reads back the
 * value the record stored, whatever built it. */
export function digestRevision(revision: DraftRevision): string {
  // the derived identity and the send id are rebuilt the same way the
  // revision was built: only the record's own bytes are hashed here
  const { digest: _stored, revision: _derived, id, ...content } = revision;
  return derivedIdentity(content, id ?? "").digest;
}

/** The content a revision's identity is derived from: the approved bytes,
 * the time, the connector, the account, the source and the contract
 * version. The send id and the digest field are derived; the approval
 * moment is recorded on the record, never in the identity. */
type RevisionContent = Omit<DraftRevision, "id" | "revision" | "digest">;

/** A revision input: everything but the derived identity and digest. The
 * approval moment is an input too, recorded on the record and never in the
 * digest: the identity reads the draft, the time, the connector and the
 * account only. */
export type DraftRevisionInput = Omit<RevisionContent, "draft" | "contractVersion"> & {
  /** The draft as the card holds it, or a stored record read back. */
  draft: EmailDraftToSend | ScheduledDraftContent;
  /** The attached files with the digest of each one's exact bytes: the
   * revision needs a digest for every file it keeps. Without it the file's
   * bytes are not identified, and the input is refused. */
  attachments?: readonly (AttachmentReference | (EmailDraftAttachment & { sha256?: string }))[];
  /** The stored shape to build against: another contract version's record
   * is checked, not assumed to be this one. Defaults to this version. */
  contractVersion?: number;
  /** Absent when the revision is built from another record: it keeps the
   * send id of that record. */
  id?: string;
  /** When the person approved: recorded, not hashed. Absent when the
   * record already carries it. */
  approvedAt?: number;
};

/** The exact content of a draft, ready for approval. An input that is not
 * a draft (`to`, `cc` and `bcc` lists, a string subject and body) is
 * refused: a stored record read back keeps its recipient roles. The
 * attachments keep the digest of their exact bytes: an input with a file
 * whose bytes are not digested is refused. */
export function draftContentOf(
  draft: EmailDraftToSend | ScheduledDraftContent,
  attachments?: readonly (AttachmentReference | (EmailDraftAttachment & { sha256?: string }))[],
): ScheduledDraftContent {
  if ("recipients" in draft) {
    if (!draft.recipients?.length) throw new Error("a scheduled send needs at least one recipient");
    return {
      recipients: draft.recipients.map((row) => ({ role: row.role, address: row.address })),
      subject: draft.subject,
      body: draft.body.replace(/\r\n?/g, "\n"),
      ...(draft.attachments?.length ? { attachments: draft.attachments.map(attachmentReferenceOf) } : {}),
    };
  }
  // the draft's own reader reads the addresses (a display name around an
  // address is read as the plain address it names) and refuses a draft it
  // cannot send; one copy, never a second address reader
  const normalized = normalizeDraftForSend({
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    body: draft.body,
    ...(draft.attachments ? { attachments: draft.attachments } : {}),
  });
  if ("problems" in normalized) throw new Error(`the draft cannot be sent: ${normalized.problems.join("; ")}`);
  const carried = attachments ?? (draft as { attachments?: readonly (AttachmentReference | (EmailDraftAttachment & { sha256?: string }))[] }).attachments ?? [];
  const attachmentsOut = carried.map(attachmentReferenceOf);
  return {
    recipients: recipientsOf(normalized.draft),
    subject: normalized.draft.subject,
    body: normalized.draft.body.replace(/\r\n?/g, "\n"),
    ...(attachmentsOut.length ? { attachments: attachmentsOut } : {}),
  };
}

/** The recipients of a draft by role, in the order the draft keeps them. */
function recipientsOf(draft: EmailDraftToSend): DraftRecipient[] {
  const rows: DraftRecipient[] = [];
  for (const [role, list] of [["to", draft.to], ["cc", draft.cc], ["bcc", draft.bcc]] as const) {
    for (const address of list) rows.push({ role, address });
  }
  return rows;
}

/** A file reference with its digest, or the reason it is not one. */
export function attachmentReferenceOf(attachment: {
  name: string;
  type: string;
  size: number;
  ref?: string;
  sha256?: string;
}): AttachmentReference {
  if (!attachment.ref) throw new Error("an attachment needs a content reference");
  if (!attachment.sha256 || !SHA256_HEX.test(attachment.sha256)) throw new Error("an attachment needs a digest of its bytes");
  return { name: attachment.name, type: attachment.type, size: attachment.size, ref: attachment.ref, sha256: attachment.sha256 };
}

function wallComponents(wall: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const year = Number(wall.slice(0, 4));
  const month = Number(wall.slice(5, 7));
  const day = Number(wall.slice(8, 10));
  const hour = Number(wall.slice(11, 13));
  const minute = Number(wall.slice(14, 16));
  return { year, month, day, hour, minute };
}

/** Checks the chosen time and returns it. Throws when it cannot be
 * approved: no zone, no minute, a wrong offset, a past time, a spring hour
 * that does not exist. A repeated autumn hour is fine: both instants are
 * different revisions, each with its own offset. */
export function scheduledSendTimeOf(input: { wall: string; timeZone: string; offsetMinutes: number; at: number }, now: number): ScheduledSendTime {
  const wall = input.wall ?? "";
  if (!WALL_CLOCK.test(wall)) throw new Error("choose a whole minute of a day, with no seconds");
  if (!validTimeZone(input.timeZone)) throw new Error("choose an IANA timezone such as America/New_York, Asia/Kolkata, or UTC");
  const { year, month, day, hour, minute } = wallComponents(wall);
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  if (!Number.isFinite(naive) || Math.abs(naive) > MAX_SCHEDULE_DATE_MS) throw new Error("choose a valid date and time");
  // an impossible calendar date (February 30) rolls over: it is not this day
  const back = new Date(naive);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) {
    throw new Error("choose a valid date and time");
  }
  const at = input.at;
  if (!Number.isSafeInteger(at) || at % 60_000 !== 0 || Math.abs(at) > MAX_SCHEDULE_DATE_MS) throw new Error("choose a valid date and time");
  if (at < now) throw new Error("choose a time in the future");
  // every offset this wall clock can name: one for a normal hour, two for
  // a repeated autumn hour (the person chooses, both are offered), none
  // for a spring hour that does not exist (refused).
  const pairs = wallClockInstants(naive, input.timeZone);
  if (!pairs.length) throw new Error("that hour does not exist on that day (a spring hour is skipped)");
  const chosen = pairs.find((pair) => pair.offsetMinutes === input.offsetMinutes);
  if (!chosen) {
    const said = pairs.map((pair) => `${pair.offsetMinutes >= 0 ? "+" : "-"}${formatOffset(Math.abs(pair.offsetMinutes))}`).join(" or ");
    throw new Error(`the offset at that wall clock is ${said}`);
  }
  // the instant must be one the chosen wall clock and offset name together
  if (chosen.at !== at) throw new Error("that instant is not the chosen wall clock in that zone");
  return { wall, timeZone: input.timeZone, offsetMinutes: input.offsetMinutes, at };
}

/** Every offset, in minutes ahead of UTC, a wall clock can name in a zone,
 * and for each the instant it names. A normal hour gives one pair; a
 * repeated autumn hour gives two, both offered to the person; a spring hour
 * that does not exist gives none. An offset counts only when the zone's
 * rules really show that wall clock at the instant it names. */
export function wallClockInstants(naive: number, timeZone: string): Array<{ offsetMinutes: number; at: number }> {
  const offsetAt = (instant: number) => Math.round(zonedOffsetMs(instant, timeZone) / 60_000);
  const shown = (offset: number) => {
    const at = naive - offset * 60_000;
    return offsetAt(at) === offset ? { offsetMinutes: offset, at } : null;
  };
  const pairs = new Map<number, { offsetMinutes: number; at: number }>();
  for (const anchor of [naive - 86_400_000, naive, naive + 86_400_000]) {
    for (const offset of [offsetAt(anchor), offsetAt(naive - offsetAt(anchor) * 60_000)]) {
      const pair = shown(offset);
      if (pair) pairs.set(pair.offsetMinutes, pair);
    }
  }
  return [...pairs.values()].sort((a, b) => a.at - b.at);
}

function formatOffset(minutes: number): string {
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  return `${hours}:${String(minutes % 60).padStart(2, "0")}`;
}

/** The revision of a draft at a time: its identity and digest derived from
 * the bytes, the time and the connector it leaves through. The same draft
 * at the same time through the same connector and account is always the
 * same revision, on every device; anything else is a different revision.
 * The approval moment never enters the identity. */
export function draftRevisionOf(input: DraftRevisionInput): DraftRevision {
  const time = scheduledSendTimeOf(input.time, input.approvedAt ?? Number.NEGATIVE_INFINITY);
  // the two draft shapes are one input, read by draftContentOf: a stored
  // record read back and a draft as the card holds it
  const draft = draftContentOf(input.draft, input.attachments);
  // the derived identity is left out of the content: a record holds the
  // bytes it was approved with, and the digest is always recomputed from
  // the whole record.
  const content: RevisionContent = {
    // the stored shape is part of what is approved: a record of another
    // contract version is checked, not assumed to be this one.
    contractVersion: input.contractVersion ?? SCHEDULED_SEND_CONTRACT_VERSION,
    draft,
    time,
    connector: input.connector,
    account: input.account,
    source: {
      botId: input.source.botId,
      threadId: input.source.threadId,
      messageId: input.source.messageId,
      ...(input.source.previous ? { previous: input.source.previous } : {}),
    },
    approvedBy: input.approvedBy,
  };
  // a record rebuilt without an id gets a deterministic one: derived from
  // the content it is built from, so a repeated submission of the same
  // approval reads the same revision on every device and at every moment.
  // An edited record always carries the id it is built from.
  const id = input.id ?? `ss-${derivedIdentity(content, "").digest.slice(0, 16)}`;
  const derived = derivedIdentity(content, id);
  return {
    ...content,
    id,
    revision: derived.revision,
    digest: derived.digest,
  };
}

/** The digest and the revision id of the exact content that is approved:
 * the draft, the time, the connector, the account, the source and the
 * contract version. The send id, the revision id and the digest field are
 * derived, never part of it. */
function derivedIdentity(content: RevisionContent, sendId: string): { digest: string; revision: string } {
  // the send id is part of what is approved: two different sends of the
  // same bytes at the same time through the same connector are two
  // approvals, each with its own digest
  const digest = digestContent({ ...content, id: sendId });
  return { digest, revision: `r${digest.slice(0, 7)}` };
}

/** The preview a person reads and approves. */
export function scheduledSendPreviewOf(revision: DraftRevision & { approvalId: string; ruleEvidence?: RuleEvidence[] }): ScheduledSendPreview {
  return {
    contractVersion: revision.contractVersion,
    revisionId: revision.id,
    revision: revision.revision,
    digest: revision.digest,
    draft: revision.draft,
    time: revision.time,
    connector: revision.connector,
    account: revision.account,
    approvalId: revision.approvalId,
    ruleEvidence: revision.ruleEvidence ?? [],
  };
}

/** The check the server runs against the proposed bytes just before the
 * approval is committed: the preview is stale when it no longer matches
 * the revision it was offered for, its bytes, its time or the connector it
 * leaves through. `now` is the server's clock: a preview whose approved
 * time is already behind it goes back for review, never through. */
export function validateScheduledSendPreview(
  preview: ScheduledSendPreview,
  revision: DraftRevision,
  approval: { approvalId: string; ruleEvidence: RuleEvidence[] },
  now?: number,
): PreviewCheck {
  if (preview.revisionId !== revision.id || preview.revision !== revision.revision || preview.digest !== revision.digest) {
    return { ok: false, reason: "revision-changed", review: true };
  }
  if (preview.approvalId !== approval.approvalId) return { ok: false, reason: "approval-not-for-this-revision", review: true };
  if (now !== undefined && revision.time.at < now) return { ok: false, reason: "time-past", review: true };
  if (canonicalJson(preview.draft) !== canonicalJson(revision.draft)) return { ok: false, reason: "draft-changed", review: true };
  if (canonicalJson(preview.time) !== canonicalJson(revision.time)) return { ok: false, reason: "time-changed", review: true };
  if (
    canonicalJson(preview.connector) !== canonicalJson(revision.connector) ||
    canonicalJson(preview.account) !== canonicalJson(revision.account)
  ) {
    return { ok: false, reason: "connector-changed", review: true };
  }
  return { ok: true };
}

/** How far a scheduled send got. One durable record per approved revision;
 * these are the states the plan names. */
export type ScheduledSendState = "scheduled" | "leaving" | "sent" | "cancelled" | "failed";

/** The receipt, projected from committed state: a lost UI update rebuilds
 * it, and it never claims more than the record says. */
export interface ScheduledSendReceipt {
  id: string;
  revision: string;
  digest: string;
  connector: EmailConnector;
  state: ScheduledSendState;
  /** What the person is told. "accepted" says the provider took it; it
   * says nothing about reading or final delivery. */
  says: "scheduled" | "leaving" | "accepted" | "stopped" | "failed" | "unconfirmed";
  /** Whether the message arrived at every address, from the record only.
   * "unconfirmed" never reads as "nothing left"; "none" reads as nothing
   * left, and only when the record proves it. */
  deliverySays: "none" | "confirmed" | "partial" | "unconfirmed";
  /** Addresses that already received it (a partial acceptance). */
  delivered?: string[];
  canCancel: boolean;
  canEdit: boolean;
  scheduledAt: number;
  sentAt?: number;
  cancelledAt?: number;
  cancelledBy?: string;
  /** A readable, sanitized cause on a failure. Never a secret. */
  failureReason?: string;
  /** The provider's own receipt id, when it gave one. */
  providerReceiptId?: string;
}

/** The committed record a receipt is projected from. */
export type ScheduledSendRecord = {
  id: string;
  revision: string;
  digest: string;
  connector: EmailConnector;
  state: ScheduledSendState;
  scheduledAt: number;
  /** The dispatch attempt, persisted with the claim: when it is absent the
   * send never left the record. */
  attempt?: string;
  sentAt?: number;
  cancelledAt?: number;
  cancelledBy?: string;
  failureReason?: string;
  providerReceiptId?: string;
  /** Addresses the provider accepted, kept separate on a partial send. */
  delivered?: string[];
  /** Whether delivery at every address is proven by the record. */
  deliveryConfirmed?: boolean;
};

export function receiptOf(record: ScheduledSendRecord): ScheduledSendReceipt {
  const base = {
    id: record.id,
    revision: record.revision,
    digest: record.digest,
    connector: record.connector,
    state: record.state,
    scheduledAt: record.scheduledAt,
    ...(record.sentAt !== undefined ? { sentAt: record.sentAt } : {}),
    ...(record.cancelledAt !== undefined ? { cancelledAt: record.cancelledAt } : {}),
    ...(record.cancelledBy !== undefined ? { cancelledBy: record.cancelledBy } : {}),
    ...(record.failureReason !== undefined ? { failureReason: record.failureReason } : {}),
    ...(record.providerReceiptId !== undefined ? { providerReceiptId: record.providerReceiptId } : {}),
    ...(record.delivered !== undefined ? { delivered: record.delivered } : {}),
  };
  switch (record.state) {
    case "scheduled":
      return { ...base, says: "scheduled", deliverySays: "none", canCancel: true, canEdit: true };
    case "leaving":
      return { ...base, says: "leaving", deliverySays: "unconfirmed", canCancel: false, canEdit: false };
    case "sent": {
      const delivered = record.deliveryConfirmed === true;
      return { ...base, says: "accepted", deliverySays: delivered ? "confirmed" : "unconfirmed", canCancel: false, canEdit: false };
    }
    case "cancelled":
      return { ...base, says: "stopped", deliverySays: "none", canCancel: false, canEdit: true };
    case "failed": {
      // no attempt: the send never left, the person is told so, not asked
      // to go verify a send that never happened
      if (!record.attempt) return { ...base, says: "failed", deliverySays: "none", canCancel: false, canEdit: true };
      const partial = (record.delivered?.length ?? 0) > 0;
      return {
        ...base,
        says: record.deliveryConfirmed ? "accepted" : partial ? "failed" : "unconfirmed",
        deliverySays: record.deliveryConfirmed ? "confirmed" : partial ? "partial" : "unconfirmed",
        canCancel: false,
        canEdit: true,
      };
    }
  }
}

/** One journal event: creation, approval, cancellation, replacement,
 * claim, rejection and result, each with actor, UTC time and opaque ids.
 * Bodies, addresses and preference text never enter a log: the detail is
 * reduced to the revision digest, the approval id and the rule decision,
 * and a reason never carries an address or a subject word. */
export type JournalEvent = "created" | "approved" | "cancelled" | "replaced" | "claimed" | "rejected" | "result";

export interface JournalLine {
  event: JournalEvent;
  id: string;
  revision: string;
  digest?: string;
  at: number;
  actor: string;
  /** The sanitized reason, at most JOURNAL_REASON_MAX characters. */
  reason?: string;
  approvalId?: string;
}

export const JOURNAL_REASON_MAX = 200;

/** A reason with every address and every recipient name taken out: an
 * address, an `Ada <ada@acme.test>` pair and each word of a recipient's
 * name become `[redacted]`; a word inside another word is left alone. The
 * names are the record's own recipient words, whatever the detail held. */
function sanitizedReason(reason: string, words: Iterable<string>): string | undefined {
  const cleaned = reason.replace(/\s+/g, " ").trim();
  // the whole angle-bracket form goes, name and address together; a bare
  // address goes alone
  const without = cleaned
    .replace(/<[^<>]*@[^<>]*>/g, "[redacted]")
    .replace(/[^\s<>"[\],;:]*@[^\s<>"[\],;:]*/g, "[redacted]");
  let text = without;
  for (const word of new Set(words)) {
    if (word.length < 2) continue;
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu"), "[redacted]");
  }
  const trimmed = text.trim().slice(0, JOURNAL_REASON_MAX);
  return trimmed || undefined;
}

export function journalLineOf(input: {
  event: JournalEvent;
  id: string;
  revision: string;
  digest?: string;
  at: number;
  actor: string;
  reason?: string;
  approvalId?: string;
  /** Anything else about the record: kept out of the line. */
  detail?: Record<string, unknown>;
}): JournalLine {
  const reason = input.reason ? sanitizedReason(String(input.reason), recipientWords(input.detail)) : undefined;
  return {
    event: input.event,
    id: input.id,
    revision: input.revision,
    ...(input.digest !== undefined ? { digest: input.digest } : {}),
    at: input.at,
    actor: input.actor,
    ...(reason ? { reason } : {}),
    ...(input.approvalId !== undefined ? { approvalId: input.approvalId } : {}),
  };
}

/** Every word of the record's own recipients, plain or in a display name:
 * words a reason must not carry either (the provider's refusal often
 * quotes them). */
function recipientWords(detail: Record<string, unknown> | undefined): string[] {
  const words: string[] = [];
  const collect = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) collect(item);
      return;
    }
    const record = value as Record<string, unknown>;
    if (record.role === "to" || record.role === "cc" || record.role === "bcc") {
      const address = typeof record.address === "string" ? record.address : "";
      const name = /<([^<>]+)>/.exec(address)?.[1];
      const forms = [...(name ? [name] : []), address.split("@")[0] ?? ""];
      for (const form of forms) {
        for (const part of form.split(/[^\p{L}\p{N}]+/u)) if (part.length >= 2) words.push(part);
      }
    }
    for (const item of Object.values(record)) collect(item);
  };
  collect(detail);
  return words;
}

/** The exact envelope the adapter sends, every role and the exact bytes. */
export interface SendEnvelope {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
}

export function envelopeOf(draft: ScheduledDraftContent): SendEnvelope {
  const to: string[] = [];
  const cc: string[] = [];
  const bcc: string[] = [];
  for (const row of draft.recipients) (row.role === "to" ? to : row.role === "cc" ? cc : bcc).push(row.address);
  return { to, cc, bcc, subject: draft.subject, body: draft.body };
}

/** What the single winner of the claim sends: the revision it won and the
 * attempt it persists. The adapter reads the record again before the call;
 * nothing here carries credentials or live request handles. */
export interface SendDispatch {
  id: string;
  revision: string;
  /** The attempt id persisted with the claim. */
  attempt: string;
  connector: EmailConnector;
  /** The account the revision was approved with. */
  account: SendAccount;
  envelope: SendEnvelope;
  attachments: AttachmentReference[];
}

/** Whether the dispatch is still the approved revision, byte for byte, and
 * still inside its time. `now` is the server's clock: a dispatch of a time
 * already behind it is refused, so an approved instant is checked at every
 * claim, not only when the revision was built. */
export function acceptsDispatch(dispatch: SendDispatch, revision: DraftRevision, now?: number): boolean {
  if (now !== undefined && revision.time.at < now) return false;
  return (
    dispatch.id === revision.id &&
    dispatch.revision === revision.revision &&
    canonicalJson(dispatch.connector) === canonicalJson(revision.connector) &&
    canonicalJson(dispatch.account) === canonicalJson(revision.account) &&
    canonicalJson(dispatch.envelope) === canonicalJson(envelopeOf(revision.draft)) &&
    canonicalJson(dispatch.attachments) === canonicalJson(revision.draft.attachments ?? [])
  );
}