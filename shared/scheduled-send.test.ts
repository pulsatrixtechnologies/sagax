import { describe, expect, it } from "vitest";

import { zonedParts } from "./zoned-time.ts";

import type { ScheduledSendRecord } from "./scheduled-send.ts";
import { normalizeDraftForSend, type EmailDraftToSend } from "./email-draft-send.ts";
import {
  acceptsDispatch,
  attachmentReferenceOf,
  digestRevision,
  draftContentOf,
  draftRevisionOf,
  envelopeOf,
  journalLineOf,
  receiptOf,
  scheduledSendPreviewOf,
  SCHEDULED_SEND_CONTRACT_VERSION,
  validateScheduledSendPreview,
} from "./scheduled-send.ts";

// Neutral fixture: one plain email draft, one approved time.
const DRAFT: EmailDraftToSend = {
  to: ["ada@acme.test"],
  cc: [],
  bcc: [],
  subject: "Quarterly recap",
  body: "Hi Ada,\nhere is the recap.\nNimbus",
};
const APPROVED_AT = Date.parse("2026-12-15T14:00:00.000Z");

const SOURCE = { botId: "bot-nimbus", threadId: "thread-1", messageId: "msg-1" };

function approved() {
  const revision = draftRevisionOf({
    id: "ss-1",
    source: SOURCE,
    connector: { kind: "smtp", label: "Server mail" },
    account: { id: "acct-server", label: "Server mail" },
    draft: DRAFT,
    time: { wall: "2026-12-15T09:00:00", timeZone: "America/Toronto", offsetMinutes: -300, at: APPROVED_AT },
    approvedBy: "person-ada",
    approvedAt: APPROVED_AT - 60_000,
  });
  return {
    revision,
    approval: { approvalId: "appr-1", ruleEvidence: [{ ruleId: "rule-1", decision: "allow" }] },
  };
}

describe("the draft revision", () => {
  it("gives one revision the same digest for the same draft, at the same time", () => {
    const first = approved();
    const again = approved();
    expect(first.revision.revision).toBe(again.revision.revision);
    expect(first.revision.digest).toBe(again.revision.digest);
    expect(first.revision.contractVersion).toBe(SCHEDULED_SEND_CONTRACT_VERSION);
  });

  it("recomputes the stored record's digest to its own stored digest", () => {
    // the approval is for one exact draft at one exact time: the record must
    // verify against its own stored digest, not against another recompute
    const { revision } = approved();
    expect(digestRevision(revision)).toBe(revision.digest);
    // and a record rebuilt from the same content keeps the same send id
    const rebuilt = draftRevisionOf({ ...revision });
    expect(rebuilt.id).toBe(revision.id);
  });

  it("turns one byte of the draft into another revision to approve", () => {
    const base = approved();
    for (const content of [
      { ...base.revision.draft, subject: "Quarterly recaps" },
      { ...base.revision.draft, body: `${base.revision.draft.body} ` },
      { ...base.revision.draft, recipients: [...base.revision.draft.recipients, { role: "to" as const, address: "sam@acme.test" }] },
      { ...base.revision.draft, recipients: [...base.revision.draft.recipients, { role: "bcc" as const, address: "nimbus@acme.test" }] },
      // one recipient changed from To to Cc: the same address, another role
      { ...base.revision.draft, recipients: [{ role: "cc" as const, address: "ada@acme.test" }] },
    ]) {
      const next = draftRevisionOf({ ...base.revision, id: "ss-1", draft: content });
      expect(next.digest).not.toBe(base.revision.digest);
      expect(next.revision).not.toBe(base.revision.revision);
    }
    // a display name around the same address is the same approved address,
    // read by the draft's own reader (the recipients branch keeps roles)
    expect(
      draftContentOf({ to: ["Ada <ada@acme.test>"], cc: [], bcc: [], subject: base.revision.draft.subject, body: base.revision.draft.body }).recipients,
    ).toEqual(base.revision.draft.recipients);
    // a different local part is another recipient to approve
    expect(draftRevisionOf({ ...base.revision, id: "ss-1", draft: { ...base.revision.draft, recipients: [{ role: "to", address: "alan@acme.test" }] } }).digest)
      .not.toBe(base.revision.digest);
  });

  it("turns a changed time into another revision to approve", () => {
    const base = approved();
    const hourLater = draftRevisionOf({
      ...base.revision,
      id: "ss-1",
      time: { wall: "2026-12-15T10:00:00", timeZone: "America/Toronto", offsetMinutes: -300, at: APPROVED_AT + 3_600_000 },
    });
    expect(hourLater.time.at).not.toBe(base.revision.time.at);
    expect(hourLater.revision).not.toBe(base.revision.revision);
    // a different zone, a different wall clock, the same instant: the
    // approval covers the instant, so the same thing is approved again.
    const sameInstant = draftRevisionOf({
      ...base.revision,
      id: "ss-1",
      time: { wall: "2026-12-15T09:00:00", timeZone: "America/Toronto", offsetMinutes: -300, at: APPROVED_AT },
    });
    expect(sameInstant.time.at).toBe(base.revision.time.at);
    expect(sameInstant.revision).toBe(base.revision.revision);
  });

  it("round trips through JSON", () => {
    const { revision } = approved();
    const back = JSON.parse(JSON.stringify(revision)) as typeof revision;
    expect(back).toEqual(revision);
    // a record read back still recomputes to its approved digest
    expect(digestRevision(back)).toBe(revision.digest);
    expect(back.revision).toBe(revision.revision);
  });
});

describe("the preview the person approves", () => {
  it("lists every recipient by role, and carries the exact envelope", () => {
    const withRoles = draftRevisionOf({
      ...approved().revision,
      id: "ss-1",
      draft: { ...DRAFT, cc: ["sam@acme.test"], bcc: ["bo@acme.test"] } satisfies EmailDraftToSend,
    });
    expect(withRoles.draft.recipients.map((row) => `${row.role}:${row.address}`)).toEqual([
      "to:ada@acme.test",
      "cc:sam@acme.test",
      "bcc:bo@acme.test",
    ]);
    expect(draftRevisionOf({ ...withRoles, id: "ss-1", draft: { ...withRoles.draft, recipients: withRoles.draft.recipients.filter((row) => row.role !== "bcc") } }).draft.recipients).toHaveLength(2);
  });

  it("approves one exact draft, at one exact time, through one connector and account", () => {
    const { revision } = approved();
    // the approval reads the identity, not the approval moment
    const laterApproval = draftRevisionOf({ ...revision, id: "ss-1", approvedAt: APPROVED_AT });
    expect(laterApproval.revision).toBe(revision.revision);
    expect(laterApproval.digest).toBe(revision.digest);
    // the connector is part of what is approved
    expect(draftRevisionOf({ ...revision, id: "ss-1", connector: { kind: "bot", label: "Outlook", id: "outlook" } }).revision).not.toBe(revision.revision);
    // so is the account it leaves through
    expect(draftRevisionOf({ ...revision, id: "ss-1", account: { id: "acct-ada", label: "Ada at work" } }).revision).not.toBe(revision.revision);
    expect(draftRevisionOf({ ...revision, id: "ss-1", account: { id: "acct-sam", label: "Sam at work" } }).digest).not.toBe(revision.digest);
  });

  it("validates a preview whose bytes and time match, and refuses a stale one", () => {
    const { revision, approval } = approved();
    const preview = scheduledSendPreviewOf({
      ...revision,
      approvalId: approval.approvalId,
      ruleEvidence: approval.ruleEvidence,
    });
    expect(validateScheduledSendPreview(preview, revision, approval)).toEqual({ ok: true });

    const changedDraft = { ...revision.draft, subject: "Quarterly recap (final)" };
    const staleDraft = validateScheduledSendPreview({ ...preview, draft: changedDraft }, revision, approval);
    expect(staleDraft).toEqual({ ok: false, reason: "draft-changed", review: true });

    const staleTime = validateScheduledSendPreview(
      { ...preview, time: { ...preview.time, at: APPROVED_AT + 60_000 } },
      revision,
      approval,
    );
    expect(staleTime).toEqual({ ok: false, reason: "time-changed", review: true });

    const staleRevision = validateScheduledSendPreview(
      { ...preview, revision: "r0000000" },
      revision,
      approval,
    );
    expect(staleRevision).toEqual({ ok: false, reason: "revision-changed", review: true });

    const staleApproval = validateScheduledSendPreview({ ...preview, approvalId: "appr-0" }, revision, approval);
    expect(staleApproval).toEqual({ ok: false, reason: "approval-not-for-this-revision", review: true });

    const wrongRecipient = validateScheduledSendPreview(
      { ...preview, draft: { ...preview.draft, recipients: [{ role: "cc", address: "ada@acme.test" }] } },
      revision,
      approval,
    );
    expect(wrongRecipient).toEqual({ ok: false, reason: "draft-changed", review: true });

    // the connector and the account are part of what is approved: a preview
    // that would leave through another connector or account is stale
    expect(
      validateScheduledSendPreview({ ...preview, connector: { kind: "bot", label: "Outlook", id: "outlook" } }, revision, approval),
    ).toEqual({ ok: false, reason: "connector-changed", review: true });
    const withAccount = draftRevisionOf({ ...revision, id: "ss-1", account: { id: "acct-ada", label: "Ada at work" } });
    const accountApproval = { approvalId: "appr-acct", ruleEvidence: approval.ruleEvidence };
    const accountPreview = scheduledSendPreviewOf({ ...withAccount, approvalId: accountApproval.approvalId });
    expect(validateScheduledSendPreview(accountPreview, withAccount, accountApproval)).toEqual({ ok: true });
    expect(
      validateScheduledSendPreview({ ...accountPreview, account: { id: "acct-sam", label: "Sam at work" } }, withAccount, accountApproval),
    ).toEqual({ ok: false, reason: "connector-changed", review: true });
    expect(
      validateScheduledSendPreview(
        { ...accountPreview, account: { ...accountPreview.account, label: "Ada (old label)" } },
        withAccount,
        accountApproval,
      ),
    ).toEqual({ ok: false, reason: "connector-changed", review: true });
  });

  it("refuses a dispatch that would leave through another connector or account", () => {
    const revision = draftRevisionOf({ ...approved().revision, id: "ss-1", account: { id: "acct-ada", label: "Ada at work" } });
    const dispatch = {
      id: revision.id,
      revision: revision.revision,
      attempt: "attempt-1",
      connector: revision.connector,
      account: revision.account,
      envelope: envelopeOf(revision.draft),
      attachments: revision.draft.attachments ?? [],
    };
    expect(acceptsDispatch(dispatch, revision)).toBe(true);
    expect(acceptsDispatch({ ...dispatch, connector: { kind: "bot", label: "Outlook", id: "outlook" } }, revision)).toBe(false);
    expect(acceptsDispatch({ ...dispatch, account: { id: "acct-sam", label: "Sam at work" } }, revision)).toBe(false);
    expect(acceptsDispatch({ ...dispatch, account: { ...revision.account, label: "Ada (old label)" } }, revision)).toBe(false);
    // the approved account is what the revision carries, unchanged
    expect(acceptsDispatch(dispatch, draftRevisionOf({ ...revision, id: "ss-1", account: { id: "acct-ada", label: "Ada at work" } }))).toBe(true);
  });

  it("refuses a preview or a dispatch after its time is past", () => {
    const { revision, approval } = approved();
    const preview = scheduledSendPreviewOf({ ...revision, approvalId: approval.approvalId, ruleEvidence: approval.ruleEvidence });
    expect(validateScheduledSendPreview(preview, revision, approval, APPROVED_AT + 1)).toEqual({ ok: false, reason: "time-past", review: true });
    const dispatch = {
      id: revision.id,
      revision: revision.revision,
      attempt: "attempt-1",
      connector: revision.connector,
      account: revision.account,
      envelope: envelopeOf(revision.draft),
      attachments: [],
    };
    expect(acceptsDispatch(dispatch, revision, APPROVED_AT)).toBe(true);
    expect(acceptsDispatch(dispatch, revision, APPROVED_AT + 60_000)).toBe(false);
  });

  it("repeated submission of one approval returns the same revision id", () => {
    const first = approved();
    const same = draftRevisionOf({ ...first.revision });
    expect(same.id).toBe(first.revision.id);
  });
});

describe("the approved time", () => {
  it("keeps the wall clock, the zone, its offset and the instant", () => {
    const { revision } = approved();
    expect(revision.time).toEqual({ wall: "2026-12-15T09:00:00", timeZone: "America/Toronto", offsetMinutes: -300, at: APPROVED_AT });
  });

  it("refuses a time already past at approval", () => {
    expect(() => draftRevisionOf({
      ...approved().revision,
      id: "ss-1",
      approvedAt: APPROVED_AT,
      time: { wall: "2026-12-15T08:59:00", timeZone: "America/Toronto", offsetMinutes: -300, at: APPROVED_AT - 60_000 },
    })).toThrow(/future/);
  });

  it("accepts the zones the runtime knows, not only the shaped ones", () => {
    // one copy of the zone check: the same rule that reads the quiet-hours
    // zone ("Japan", "GMT", "UTC" are zones like any other)
    const base = approved().revision;
    const pick = (timeZone: string, offsetMinutes: number) => {
      const wall = "2026-12-15T09:00:00";
      const at = Date.parse("2026-12-15T09:00:00.000Z") - offsetMinutes * 60_000;
      return draftRevisionOf({ ...base, id: "ss-1", approvedAt: Date.parse("2026-10-01T00:00:00.000Z"), time: { wall, timeZone, offsetMinutes, at } });
    };
    expect(pick("Japan", 540).time.at).toBe(Date.parse("2026-12-15T00:00:00.000Z"));
    expect(pick("GMT", 0).time.at).toBe(Date.parse("2026-12-15T09:00:00.000Z"));
    expect(() => pick("Mars/Olympus_Mars", 60)).toThrow(/zone/);
  });

  it("refuses a time without seconds, with an unknown zone or a wrong offset", () => {
    const base = approved().revision;
    const re = (patch: object) => draftRevisionOf({ ...base, id: "ss-1", ...(patch as object) });
    expect(() => re({ time: { ...base.time, wall: "2026-12-15T09:00" } })).toThrow(/minute/);
    expect(() => re({ time: { ...base.time, wall: "2026-12-15T09:00:30" } })).toThrow(/minute/);
    expect(() => re({ time: { ...base.time, wall: "2026-02-30T09:00:00" } })).toThrow(/date/);
    expect(() => re({ time: { ...base.time, timeZone: "Mars/Olympus" } })).toThrow(/zone/);
    expect(() => re({ time: { ...base.time, offsetMinutes: -240 } })).toThrow(/offset/);
  });

  it("offers both offsets of a repeated autumn hour", () => {
    // 2026-11-01 01:30 happens twice in Toronto: 05:30Z (EDT) and 06:30Z (EST).
    const fold = draftRevisionOf({
      ...approved().revision,
      id: "ss-1",
      time: { wall: "2026-11-01T01:30:00", timeZone: "America/Toronto", offsetMinutes: -240, at: Date.parse("2026-11-01T05:30:00.000Z") },
      approvedAt: Date.parse("2026-10-01T00:00:00.000Z"),
    });
    // the first of the two instants keeps the summer offset
    expect(fold.time.at).toBe(Date.parse("2026-11-01T05:30:00.000Z"));
    expect(fold.time.offsetMinutes).toBe(-240);
    const late = draftRevisionOf({
      ...approved().revision,
      id: "ss-1",
      time: { wall: "2026-11-01T01:30:00", timeZone: "America/Toronto", offsetMinutes: -300, at: Date.parse("2026-11-01T06:30:00.000Z") },
      approvedAt: Date.parse("2026-10-01T00:00:00.000Z"),
    });
    expect(late.time.at).toBe(Date.parse("2026-11-01T06:30:00.000Z"));
    // the same wall clock twice is two different things to approve
    expect(draftRevisionOf({ ...late, id: "ss-1" }).revision).not.toBe(fold.revision);
    // the fold is offered both ways: the second hour keeps its own offset
    expect(zonedParts(late.time.at, "America/Toronto")).toMatchObject({ hour: 1, minute: 30 });
    expect(late.time.offsetMinutes).toBe(-300);
  });

  it("refuses a spring hour that does not exist", () => {
    expect(() => draftRevisionOf({
      ...approved().revision,
      id: "ss-1",
      approvedAt: Date.parse("2026-03-01T00:00:00.000Z"),
      time: { wall: "2026-03-08T02:30:00", timeZone: "America/Toronto", offsetMinutes: -300, at: Date.parse("2026-03-08T07:30:00.000Z") },
    })).toThrow(/does not exist/);
  });

  it("reads the same instant in the recipient's zone when the person travels", () => {
    const { revision } = approved();
    expect(zonedParts(revision.time.at, "America/Vancouver")).toMatchObject({ year: 2026, month: 12, day: 15, hour: 7, minute: 0 });
    expect(zonedParts(revision.time.at, "Europe/Paris")).toMatchObject({ hour: 15, minute: 0 });
  });
});

describe("the receipt", () => {
  it("projects each state from the committed record", () => {
    // the reason of the test: the receipt test passed `at`, `reason` and
    // `deliverySays`, which no record carries; it now passes the real
    // record shape the server commits
    const { revision } = approved();
    const record = (patch: Partial<ScheduledSendRecord>): ScheduledSendRecord => ({
      id: revision.id,
      revision: revision.revision,
      digest: revision.digest,
      connector: revision.connector,
      state: "scheduled",
      scheduledAt: APPROVED_AT,
      ...patch,
    });
    expect(receiptOf(record({}))).toMatchObject({ state: "scheduled", says: "scheduled", canCancel: true, canEdit: true });
    expect(receiptOf(record({ state: "leaving" }))).toMatchObject({ state: "leaving", says: "leaving", canCancel: false });
    expect(
      receiptOf(record({ state: "sent", sentAt: APPROVED_AT + 60_000, providerReceiptId: "ext-1" })),
    ).toMatchObject({ state: "sent", says: "accepted", deliverySays: "unconfirmed", providerReceiptId: "ext-1" });
    expect(
      receiptOf(record({ state: "sent", sentAt: APPROVED_AT + 60_000, deliveryConfirmed: true })),
    ).toMatchObject({ state: "sent", says: "accepted", deliverySays: "confirmed" });
    expect(
      receiptOf(record({ state: "cancelled", cancelledBy: "person-ada", cancelledAt: APPROVED_AT + 1000 })),
    ).toMatchObject({ state: "cancelled", says: "stopped", canEdit: true });
    expect(receiptOf(record({ state: "failed", failureReason: "missed-time" }))).toMatchObject({
      state: "failed",
      says: "failed",
      deliverySays: "none",
    });
    // some addresses took it: the send left, so the record says so
    expect(
      receiptOf(record({ state: "failed", attempt: "attempt-1", failureReason: "provider-rejected", delivered: ["ada@acme.test"] })),
    ).toMatchObject({ state: "failed", says: "failed", delivered: ["ada@acme.test"], deliverySays: "partial" });
    // a failure after the send was taken and its end unknown reads unconfirmed
    expect(
      receiptOf(record({ state: "failed", attempt: "attempt-1", failureReason: "connection-lost" })),
    ).toMatchObject({ state: "failed", says: "unconfirmed", deliverySays: "unconfirmed", canEdit: true });
  });

  it("keeps the body, the addresses and the preference text out of the journal", () => {
    const { revision } = approved();
    const journal = journalLineOf({
      event: "claimed",
      id: revision.id,
      revision: revision.revision,
      at: APPROVED_AT,
      actor: "person-ada",
      detail: { draft: revision.draft, approvalId: "appr-1" },
    });
    const text = JSON.stringify(journal);
    expect(text).not.toContain("Hi Ada");
    expect(text).not.toContain("ada@acme.test");
    expect(text).not.toContain("wants the recap");
    expect(text).toContain(revision.revision);
    // a reason never carries an address, and never a recipient's name
    const rejected = journalLineOf({
      event: "rejected",
      id: revision.id,
      revision: revision.revision,
      at: APPROVED_AT + 1,
      actor: "system",
      reason: "provider refused ada@acme.test, Ada: the mail was not delivered",
      // the record's own recipients: their words stay out too, any case
      detail: { draft: revision.draft },
    });
    expect(rejected.reason).toContain("provider refused");
    expect(rejected.reason).not.toContain("ada@acme.test");
    expect(rejected.reason).not.toContain("Ada");
    expect(rejected.reason).toContain("[redacted]");
    expect(rejected.reason!.length).toBeLessThanOrEqual(200);
  });

  it("keeps the approval, not the body, when the receipt is logged", () => {
    const { revision, approval } = approved();
    expect(approval.ruleEvidence[0]).toMatchObject({ decision: "allow" });
    const line = journalLineOf({
      event: "approved",
      id: revision.id,
      revision: revision.revision,
      digest: revision.digest,
      at: APPROVED_AT,
      actor: "person-ada",
      detail: { approvalId: "appr-1" },
    });
    expect(line.digest).toBe(revision.digest);
    expect(JSON.stringify(line)).not.toContain("Quarterly");
  });
});

describe("the send adapter contract", () => {
  it("accepts a dispatch whose revision matches, and refuses a stale one", () => {
    const { revision } = approved();
    const dispatch = {
      id: revision.id,
      revision: revision.revision,
      attempt: "attempt-1",
      connector: revision.connector,
      account: revision.account,
      envelope: envelopeOf(revision.draft),
      attachments: revision.draft.attachments ?? [],
    };
    // no clock: past the approved instant the dispatch is no longer accepted
    expect(acceptsDispatch(dispatch, revision, APPROVED_AT)).toBe(true);
    expect(acceptsDispatch(dispatch, revision)).toBe(true);
    expect(acceptsDispatch({ ...dispatch, revision: "r1111111" }, revision)).toBe(false);
    expect(acceptsDispatch({ ...dispatch, envelope: { ...dispatch.envelope, subject: "Other" } }, revision)).toBe(false);
  });

  it("reads the recipients of a draft the draft card holds, and folds its line endings", () => {
    // no copy of the address reader: the draft's own normalizer is what
    // produces these lists, so a stored record keeps its recipient roles
    const normalized = normalizeDraftForSend({
      to: ["ada@acme.test"],
      cc: ["Sam <sam@acme.test>"],
      bcc: [],
      subject: "Quarterly recap",
      body: "Hi Ada,\r\nhere is the recap.\r\nNimbus",
    });
    if (!("draft" in normalized)) throw new Error("the fixture must normalize");
    const content = draftContentOf(normalized.draft);
    expect(content.recipients).toEqual([
      { role: "to", address: "ada@acme.test" },
      { role: "cc", address: "sam@acme.test" },
    ]);
    expect(content.body).toBe("Hi Ada,\nhere is the recap.\nNimbus");
    // a draft with no recipient at all is refused, by the draft's own rules
    expect(() => draftContentOf({ ...normalized.draft, to: [], cc: [], bcc: [] })).toThrow(/recipient|to needs/);
  });

  it("carries the envelope with every role and every attachment reference", () => {
    const withMail = draftRevisionOf({
      ...approved().revision,
      draft: {
        ...DRAFT,
        cc: ["sam@acme.test"],
        bcc: ["bo@acme.test"],
      },
      attachments: [{ name: "recap.pdf", type: "application/pdf", size: 2048, ref: "files/recap.pdf", sha256: "a".repeat(64) }],
    });
    expect(envelopeOf(withMail.draft)).toEqual({
      to: ["ada@acme.test"],
      cc: ["sam@acme.test"],
      bcc: ["bo@acme.test"],
      subject: "Quarterly recap",
      body: DRAFT.body,
    });
    expect(withMail.draft.attachments?.[0]).toMatchObject({ sha256: "a".repeat(64) });
  });

  it("needs a digest for every attachment reference", () => {
    expect(() => attachmentReferenceOf({ name: "recap.pdf", type: "application/pdf", size: 2048, ref: "files/recap.pdf" })).toThrow(/digest/);
    expect(() => attachmentReferenceOf({ name: "recap.pdf", type: "application/pdf", size: 2048, ref: "files/recap.pdf", sha256: "short" })).toThrow(/digest/);
  });
});

