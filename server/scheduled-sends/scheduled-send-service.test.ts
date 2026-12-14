// The operations of lot 2: the approval bound to ONE exact draft, connector,
// account and time; the organization's rule checks; the journal; cancel and
// replace. A scheduled send belongs to the person: nobody else reads, changes
// or cancels it. Each test fails without the change.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { CustomRule } from "../../shared/custom-rules.ts";
import type { EmailDraftToSend } from "../../shared/email-draft-send.ts";
import type { OwnerRule } from "../approvals/owner-approval.ts";
import {
  approveScheduledSend,
  cancelScheduledSend,
  listScheduledSends,
  recheckScheduledSendRules,
  scheduledSendJournal,
  scheduledSendReceipt,
  type ScheduledSendActor,
  type ScheduledSendSavedAnswer,
} from "./scheduled-send-service.ts";
import { scheduledSendOperationOf } from "./scheduled-send-rules.ts";
import { ScheduledSendStore } from "./scheduled-send-store.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const ADA: ScheduledSendActor = { person: "ada", actor: "ada" };
const BOB: ScheduledSendActor = { person: "bob", actor: "bob" };

const DRAFT: EmailDraftToSend = {
  to: ["ada@acme.test"],
  cc: [],
  bcc: [],
  subject: "Quarterly recap",
  body: "Hi Ada,\nhere is the recap.\nNimbus",
};
const CONNECTOR = { kind: "smtp" as const, label: "Server mail" };
const ACCOUNT = { id: "acct-server", label: "Server mail" };
const TIME = { wall: "2026-12-15T09:00:00", timeZone: "America/Toronto", offsetMinutes: -300, at: Date.parse("2026-12-15T14:00:00.000Z") };
const SOURCE = { botId: "bot-nimbus", threadId: "thread-1", messageId: "msg-1" };

function store(): ScheduledSendStore {
  const dir = mkdtempSync(join(tmpdir(), "scheduled-send-service-"));
  dirs.push(dir);
  return new ScheduledSendStore({ root: join(dir, "scheduled-sends"), now: () => Date.parse("2026-12-13T12:00:00.000Z") });
}

const NO_RULES = { customRules: () => [] as CustomRule[], ownerRules: () => [] as OwnerRule[] };

// each test gets its own store, held so a second approval hits the same one
let store_: ScheduledSendStore;

// the approval moment is injected: the store's clock, so the identity of a
// revision never reads the real clock and a repeated submission of the same
// approval reads the same revision
const APPROVED_AT = Date.parse("2026-12-13T12:00:00.000Z");

function approve(overrides: Partial<Parameters<typeof approveScheduledSend>[1]> = {}) {
  return approveScheduledSend(store_, {
    actor: ADA,
    ...SOURCE,
    draft: DRAFT,
    connector: CONNECTOR,
    account: ACCOUNT,
    time: TIME,
    approvalId: "appr-1",
    now: APPROVED_AT,
    ...overrides,
  }, NO_RULES);
}

describe("the approval bound to one exact draft, connector, account and time", () => {
  it("schedules one send and records the person's approval", async () => {
    store_ = store();
    const result = await approve();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.created).toBe(true);
    expect(result.receipt.state).toBe("scheduled");
    expect(result.receipt.says).toBe("scheduled");
    expect(result.receipt.canCancel).toBe(true);
    // the journal holds the approval, with the person as the actor
    const journal = scheduledSendJournal(store_, ADA);
    expect(journal.map((line) => line.event)).toContain("approved");
    expect(journal.find((line) => line.event === "approved")?.actor).toBe("ada");
  });

  it("returns the same id when the same approval is submitted again", async () => {
    store_ = store();
    const first = await approve();
    const again = await approve();
    if (!first.ok || !again.ok) throw new Error("both approvals must stand");
    expect(again.id).toBe(first.id);
    expect(again.created).toBe(false);
    // one send, not two
    expect(listScheduledSends(store_, ADA)).toHaveLength(1);
  });

  it("holds a second schedule of the same draft while one is active", async () => {
    store_ = store();
    await approve();
    const later = await approve({
      time: { wall: "2026-12-16T09:00:00", timeZone: "America/Toronto", offsetMinutes: -300, at: Date.parse("2026-12-16T14:00:00.000Z") },
      approvalId: "appr-2",
    });
    expect(later.ok).toBe(false);
    if (later.ok) return;
    expect(later.refusal.code).toBe("duplicate-active");
  });

  it("reports the approved moment on the receipt, the same on creation and reload", async () => {
    // the receipt's scheduledAt is the approved revision's time.at, the same
    // instant the person approved, on creation and after a reload
    store_ = store();
    const result = await approveScheduledSend(store_, {
      actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1", now: APPROVED_AT,
    }, NO_RULES);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.receipt.scheduledAt).toBe(TIME.at);
    // the same instant after a reload of the same store
    const reloaded = listScheduledSends(store_, ADA)[0]!;
    expect(reloaded.receipt.scheduledAt).toBe(TIME.at);
    expect(reloaded.receipt.id).toBe(result.id);
  });

  it("refuses a time already in the past", async () => {
    store_ = store();
    const result = await approve({
      time: { wall: "2020-01-01T09:00:00", timeZone: "America/Toronto", offsetMinutes: -300, at: Date.parse("2020-01-01T14:00:00.000Z") },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("invalid");
  });
});

describe("the organization's rules on the scheduled send", () => {
  it("refuses a send the rules deny, and journals the refusal", async () => {
    store_ = store();
    const deny: CustomRule = { id: "rule-deny", ownerId: "ada", botId: null, when: "jamais envoyer un courriel", behavior: "deny", riskScope: [], enabled: true, createdAt: 0, updatedAt: 0, org: true };
    const result = await approveScheduledSend(store_, {
      actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1",
    }, { customRules: () => [deny], ownerRules: () => [] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("rule-denied");
    expect(scheduledSendJournal(store_, ADA).map((line) => line.event)).toContain("rejected");
    // nothing was scheduled
    expect(listScheduledSends(store_, ADA)).toHaveLength(0);
  });

  it("holds a send for the person's answer when a rule asks first", async () => {
    store_ = store();
    const ask: CustomRule = { id: "rule-ask", ownerId: "ada", botId: null, when: "envoi de courriel", behavior: "ask", riskScope: [], enabled: true, createdAt: 0, updatedAt: 0 };
    const unanswered = await approveScheduledSend(store_, {
      actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1",
    }, { customRules: () => [ask], ownerRules: () => [] });
    expect(unanswered.ok).toBe(false);
    if (unanswered.ok) return;
    expect(unanswered.refusal.code).toBe("rule-answer-required");

    // answered on the person's own durable record, the approval stands and
    // the answer is recorded on the record
    const ANSWERED_AT = Date.parse("2026-12-13T12:30:00.000Z");
    const saved: ScheduledSendSavedAnswer = { person: "ada", ruleId: "rule-ask", behavior: "ask", operation: scheduledSendOperationOf(CONNECTOR) };
    const answered = await approveScheduledSend(store_, {
      actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1", now: ANSWERED_AT, answeredRule: { ruleId: "rule-ask" },
    }, { customRules: () => [ask], ownerRules: () => [], answered: () => saved });
    expect(answered.ok).toBe(true);
    if (!answered.ok) return;
    expect(answered.receipt.state).toBe("scheduled");

    // a rule changed under the send: another rule asks now, the old answer
    // does not cover it, and the schedule needs a fresh answer
    const other: CustomRule = { id: "rule-other", ownerId: "ada", botId: null, when: "envoi de courriel", behavior: "ask", riskScope: [], enabled: true, createdAt: 0, updatedAt: 1, org: true };
    const recheck = recheckScheduledSendRules(store_, answered.id, ADA, { customRules: () => [ask, other], ownerRules: () => [] });
    expect(recheck.ok).toBe(false);
    if (recheck.ok) return;
    expect(recheck.refusal.code).toBe("rule-answer-required");
  });

  it("refuses an answer to an Ask first rule that names another rule", async () => {
    store_ = store();
    const ask: CustomRule = { id: "rule-ask", ownerId: "ada", botId: null, when: "envoi de courriel", behavior: "ask", riskScope: [], enabled: true, createdAt: 0, updatedAt: 0 };
    const result = await approveScheduledSend(store_, {
      actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1", now: APPROVED_AT, answeredRule: { ruleId: "rule-autre" },
    }, {
      customRules: () => [ask], ownerRules: () => [],
      answered: () => ({ person: "ada", ruleId: "rule-autre", behavior: "ask", operation: scheduledSendOperationOf(CONNECTOR) }),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("rule-answer-wrong");
    // nothing was scheduled
    expect(listScheduledSends(store_, ADA)).toHaveLength(0);
  });

  it("refuses an answer saved for another operation or another person", async () => {
    store_ = store();
    const ask: CustomRule = { id: "rule-ask", ownerId: "ada", botId: null, when: "envoi de courriel", behavior: "ask", riskScope: [], enabled: true, createdAt: 0, updatedAt: 0 };
    const base = { actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1", now: APPROVED_AT, answeredRule: { ruleId: "rule-ask" } };
    const otherOperation = await approveScheduledSend(store_, { ...base }, {
      customRules: () => [ask], ownerRules: () => [],
      answered: () => ({ person: "ada", ruleId: "rule-ask", behavior: "ask", operation: "other__send" }),
    });
    expect(otherOperation.ok).toBe(false);
    if (otherOperation.ok) return;
    expect(otherOperation.refusal.code).toBe("rule-answer-required");
    const otherPerson = await approveScheduledSend(store_, { ...base }, {
      customRules: () => [ask], ownerRules: () => [],
      answered: () => ({ person: "bob", ruleId: "rule-ask", behavior: "ask", operation: scheduledSendOperationOf(CONNECTOR) }),
    });
    expect(otherPerson.ok).toBe(false);
    if (otherPerson.ok) return;
    expect(otherPerson.refusal.code).toBe("rule-answer-required");
    // no answer read at all: the submitted rule id alone is not taken
    const unsaved = await approveScheduledSend(store_, { ...base }, { customRules: () => [ask], ownerRules: () => [] });
    expect(unsaved.ok).toBe(false);
    if (unsaved.ok) return;
    expect(unsaved.refusal.code).toBe("rule-answer-required");
  });
});

describe("a scheduled send belongs to the person", () => {
  it("shows nobody else's send to another person", async () => {
    store_ = store();
    await approve();
    expect(listScheduledSends(store_, ADA)).toHaveLength(1);
    expect(listScheduledSends(store_, BOB)).toHaveLength(0);
    // the receipt of one of the person's sends reads null for another
    const id = listScheduledSends(store_, ADA)[0]!.id;
    expect(scheduledSendReceipt(store_, id, ADA)).not.toBeNull();
    expect(scheduledSendReceipt(store_, id, BOB)).toBeNull();
  });

  it("lets nobody else cancel the person's send", async () => {
    store_ = store();
    await approve();
    const id = listScheduledSends(store_, ADA)[0]!.id;
    const result = cancelScheduledSend(store_, id, BOB);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("not-owner");
    // it is still scheduled
    expect(scheduledSendReceipt(store_, id, ADA)?.state).toBe("scheduled");
  });

  it("keeps the journal to the person's own sends", async () => {
    store_ = store();
    await approve();
    // Bob has no send of his own here: his journal is empty even though the
    // store holds Ada's rows, because the journal reads only her sends
    expect(scheduledSendJournal(store_, BOB)).toHaveLength(0);
    expect(scheduledSendJournal(store_, ADA).length).toBeGreaterThan(0);
  });
});

describe("cancel and replace", () => {
  it("cancels the person's send, and a repeated cancel returns the same result", async () => {
    store_ = store();
    await approve();
    const id = listScheduledSends(store_, ADA)[0]!.id;
    const first = cancelScheduledSend(store_, id, ADA);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.receipt.state).toBe("cancelled");
    expect(first.receipt.says).toBe("stopped");
    const again = cancelScheduledSend(store_, id, ADA);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.created).toBe(false);
    expect(again.receipt.cancelledAt).toBe(first.receipt.cancelledAt);
  });

  it("cancels the old revision when the person edits (Cancel and edit)", async () => {
    store_ = store();
    const first = await approve();
    if (!first.ok) throw new Error("the first approval must stand");
    const oldId = first.id;
    // a changed body is a new revision to approve; it replaces the old one
    const edited: EmailDraftToSend = { ...DRAFT, body: `${DRAFT.body}\n(edited)` };
    const second = await approveScheduledSend(store_, {
      actor: ADA, ...SOURCE, draft: edited, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-2", now: APPROVED_AT, previous: oldId,
    }, NO_RULES);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.created).toBe(true);
    // the old revision is cancelled, the new one stands
    expect(scheduledSendReceipt(store_, oldId, ADA)?.state).toBe("cancelled");
    expect(scheduledSendReceipt(store_, second.id, ADA)?.state).toBe("scheduled");
    const journal = scheduledSendJournal(store_, ADA);
    expect(journal.map((line) => line.event)).toContain("replaced");
    // the cancellation is written BEFORE the replacement stands: nothing
    // leaves until the new version is approved (D-20261213-073)
    const events = journal.map((line) => line.event);
    expect(events.indexOf("cancelled")).toBeLessThan(events.lastIndexOf("replaced"));
    expect(events.lastIndexOf("replaced")).toBeLessThan(events.lastIndexOf("approved"));
  });

  it("cancels first and refuses the replacement when the cancellation fails", async () => {
    // an old revision that is leaving cannot be cancelled: the replacement
    // stops, nothing is written beside it, and the old send stays as it is
    store_ = store();
    const first = await approve();
    if (!first.ok) throw new Error("the first approval must stand");
    store_.commit({ id: first.id, actor: "ada", state: "leaving", expect: { state: "scheduled", revision: first.revision }, attempt: "attempt-1", event: "claimed" });
    // the claim happens after the approval: the replacement is approved later
    const edited: EmailDraftToSend = { ...DRAFT, body: `${DRAFT.body}\n(edited)` };
    const second = await approveScheduledSend(store_, {
      actor: ADA, ...SOURCE, draft: edited, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-2", now: Date.parse("2026-12-13T12:00:30.000Z"), previous: first.id,
    }, NO_RULES);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.refusal.code).toBe("already-settled");
    // nothing new was written: still one send, still the old one leaving
    expect(listScheduledSends(store_, ADA)).toHaveLength(1);
    expect(scheduledSendReceipt(store_, first.id, ADA)?.state).toBe("leaving");
  });

  it("refuses to replace a send of another source draft", async () => {
    // "Cancel and edit" binds the replacement to the very draft it cancels:
    // another message of the same person is not it
    store_ = store();
    const first = await approve();
    if (!first.ok) throw new Error("the first approval must stand");
    const second = await approveScheduledSend(store_, {
      actor: ADA, ...SOURCE, messageId: "msg-2", draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-2", now: APPROVED_AT, previous: first.id,
    }, NO_RULES);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.refusal.code).toBe("draft-changed");
    // the old send is untouched, still scheduled
    expect(scheduledSendReceipt(store_, first.id, ADA)?.state).toBe("scheduled");
  });

  it("refuses to cancel and edit a send of another person", async () => {
    store_ = store();
    await approve();
    const id = listScheduledSends(store_, ADA)[0]!.id;
    const edited: EmailDraftToSend = { ...DRAFT, body: `${DRAFT.body}\n(edited)` };
    const second = await approveScheduledSend(store_, {
      actor: BOB, ...SOURCE, draft: edited, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-2", now: APPROVED_AT, previous: id,
    }, NO_RULES);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.refusal.code).toBe("not-owner");
  });

  it("refuses to cancel a send that already settled", async () => {
    store_ = store();
    await approve();
    const id = listScheduledSends(store_, ADA)[0]!.id;
    cancelScheduledSend(store_, id, ADA);
    // move it out of scheduled so a further cancel is refused as settled
    store_.commit({ id, actor: "ada", state: "leaving", expect: { state: "cancelled", revision: store_.read(id)!.revision }, attempt: "attempt-1", event: "claimed" });
    const result = cancelScheduledSend(store_, id, ADA);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("already-settled");
  });

  it("refuses a cancel of a send that is not there", () => {
    store_ = store();
    const result = cancelScheduledSend(store_, "ss-missing", ADA);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("not-found");
  });
});