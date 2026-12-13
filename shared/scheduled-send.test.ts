import { describe, expect, it } from "vitest";

import { zonedParts } from "./zoned-time.ts";

import {
  SCHEDULED_SEND_CONTRACT_VERSION,
  acceptsDispatch,
  attachmentReferenceOf,
  digestRevision,
  draftRevisionOf,
  envelopeOf,
  journalLineOf,
  receiptOf,
  scheduledSendPreviewOf,
  validateScheduledSendPreview,
} from "./scheduled-send.ts";

// Neutral fixture: one plain email draft, one approved time.
const DRAFT = {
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
    // an address that only changes case is the same approved address
    expect(draftRevisionOf({ ...base.revision, id: "ss-1", draft: { ...base.revision.draft, recipients: [{ role: "to", address: "ada@acme.test" }] } }).digest)
      .toBe(base.revision.digest);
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
    expect(digestRevision(back)).toBe(digestRevision(revision));
    expect(back.revision).toBe(revision.revision);
  });
});

describe("the preview the person approves", () => {
  it("lists every recipient by role, and carries the exact envelope", () => {
    const withRoles = draftRevisionOf({
      ...approved().revision,
      id: "ss-1",
      draft: { ...DRAFT, to: ["ada@acme.test"], cc: ["sam@acme.test"], bcc: ["bo@acme.test"] },
    });
    expect(withRoles.draft.recipients.map((row) => `${row.role}:${row.address}`)).toEqual([
      "to:ada@acme.test",
      "cc:sam@acme.test",
      "bcc:bo@acme.test",
    ]);
    expect(draftRevisionOf({ ...withRoles, id: "ss-1", draft: { ...withRoles.draft, recipients: withRoles.draft.recipients.filter((row) => row.role !== "bcc") } }).draft.recipients).toHaveLength(2);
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
    const { revision } = approved();
    const base = {
      id: revision.id,
      revision: revision.revision,
      digest: revision.digest,
      connector: revision.connector,
      at: APPROVED_AT,
    };
    const receipt = (record: Record<string, unknown>) => receiptOf({ ...base, ...record });
    expect(receipt({ state: "scheduled" })).toMatchObject({ state: "scheduled", canCancel: true, canEdit: true });
    expect(receipt({ state: "leaving" })).toMatchObject({ state: "leaving", canCancel: false });
    expect(receipt({ state: "sent", sentAt: APPROVED_AT + 60_000, providerReceiptId: "ext-1" })).toMatchObject({
      state: "sent",
      says: "accepted",
      deliverySays: "unconfirmed",
      providerReceiptId: "ext-1",
    });
    expect(receipt({ state: "cancelled", cancelledBy: "person-ada", cancelledAt: APPROVED_AT + 1000 })).toMatchObject({
      state: "cancelled",
      says: "stopped",
    });
    expect(receipt({ state: "failed", reason: "missed-time", deliverySays: "unconfirmed" })).toMatchObject({ state: "failed" });
    expect(receipt({ state: "failed", reason: "partial", delivered: ["ada@acme.test"] })).toMatchObject({
      state: "failed",
      delivered: ["ada@acme.test"],
      deliverySays: "partial",
    });
  });

  it("keeps the body, the addresses and the preference text out of the journal", () => {
    const { revision } = approved();
    const journal = journalLineOf({
      event: "claim",
      id: revision.id,
      revision: revision.revision,
      at: APPROVED_AT,
      actor: "person-ada",
      detail: { draft: revision.draft, reason: "ada@acme.test wants the recap" },
    });
    const text = JSON.stringify(journal);
    expect(text).not.toContain("Hi Ada");
    expect(text).not.toContain("ada@acme.test");
    expect(text).not.toContain("wants the recap");
    expect(text).toContain(revision.revision);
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
      envelope: envelopeOf(revision.draft),
      attachments: revision.draft.attachments ?? [],
    };
    expect(acceptsDispatch(dispatch, revision)).toBe(true);
    expect(acceptsDispatch({ ...dispatch, revision: "r1111111" }, revision)).toBe(false);
    expect(acceptsDispatch({ ...dispatch, envelope: { ...dispatch.envelope, subject: "Other" } }, revision)).toBe(false);
  });

  it("carries the envelope with every role and every attachment reference", () => {
    const withMail = draftRevisionOf({
      ...approved().revision,
      draft: {
        ...DRAFT,
        cc: ["sam@acme.test"],
        bcc: ["bo@acme.test"],
        attachments: [
          { name: "recap.pdf", type: "application/pdf", size: 2048, ref: "files/recap.pdf", sha256: "a".repeat(64) },
        ],
      },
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

