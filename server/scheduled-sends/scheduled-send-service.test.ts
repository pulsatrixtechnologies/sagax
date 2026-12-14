// The operations of lot 2: the approval bound to ONE exact draft, connector,
// account and time; the organization's rule checks; the journal; cancel and
// replace. A scheduled send belongs to the person: nobody else reads, changes
// or cancels it. Each test fails without the change.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { savePreview, submit } from "./scheduled-send.fixture.ts";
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
import { ScheduledSendStore, ScheduledSendStoreError } from "./scheduled-send-store.ts";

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

// One clock for every operation, including rules and cancellation after
// the fixture date. Move that clock explicitly for later answers and replay.
function store(): ScheduledSendStore {
  const dir = mkdtempSync(join(tmpdir(), "scheduled-send-service-"));
  dirs.push(dir);
  return new ScheduledSendStore({ root: join(dir, "scheduled-sends"), now: () => APPROVED_AT });
}

const NO_RULES = { customRules: () => [] as CustomRule[], ownerRules: () => [] as OwnerRule[] };

// each test gets its own store, held so a second approval hits the same one
let store_: ScheduledSendStore;

// the approval moment is injected: the store's clock, so the identity of a
// revision never reads the real clock and a repeated submission of the same
// approval reads the same revision
const APPROVED_AT = Date.parse("2026-12-13T12:00:00.000Z");

function approve(overrides: Partial<Parameters<typeof approveScheduledSend>[1]> = {}) {
  return submit(store_, {
    actor: ADA,
    ...SOURCE,
    draft: DRAFT,
    connector: CONNECTOR,
    account: ACCOUNT,
    time: TIME,
    approvalId: "appr-1",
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
    const result = await submit(store_, {
      actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1",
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
    const result = await submit(store_, {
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
    const unanswered = await submit(store_, {
      actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1",
    }, { customRules: () => [ask], ownerRules: () => [] });
    expect(unanswered.ok).toBe(false);
    if (unanswered.ok) return;
    expect(unanswered.refusal.code).toBe("rule-answer-required");

    // answered on the person's own durable record, the approval stands and
    // the answer is recorded on the record
    const ANSWERED_AT = Date.parse("2026-12-13T12:30:00.000Z");

    store_ = new ScheduledSendStore({ root: store_.root, now: () => ANSWERED_AT });
    const answered = await submit(store_, {
      actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1", answeredRule: { ruleId: "rule-ask" },
    }, { customRules: () => [ask], ownerRules: () => [], answered: key => ({ ...key, behavior: "ask", allowed: true }) });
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
    const result = await submit(store_, {
      actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1", answeredRule: { ruleId: "rule-autre" },
    }, {
      customRules: () => [ask], ownerRules: () => [],
      answered: key => ({ ...key, allowed: true, person: "ada", ruleId: "rule-autre", behavior: "ask", operation: scheduledSendOperationOf(CONNECTOR) }),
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
    const base = { actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1", answeredRule: { ruleId: "rule-ask" } };
    const otherOperation = await submit(store_, { ...base }, {
      customRules: () => [ask], ownerRules: () => [],
      answered: key => ({ ...key, allowed: true, person: "ada", ruleId: "rule-ask", behavior: "ask", operation: "other__send" }),
    });
    expect(otherOperation.ok).toBe(false);
    if (otherOperation.ok) return;
    expect(otherOperation.refusal.code).toBe("rule-answer-required");
    const otherPerson = await submit(store_, { ...base }, {
      customRules: () => [ask], ownerRules: () => [],
      answered: key => ({ ...key, allowed: true, person: "bob", ruleId: "rule-ask", behavior: "ask", operation: scheduledSendOperationOf(CONNECTOR) }),
    });
    expect(otherPerson.ok).toBe(false);
    if (otherPerson.ok) return;
    expect(otherPerson.refusal.code).toBe("rule-answer-required");
    // no answer read at all: the submitted rule id alone is not taken
    const unsaved = await submit(store_, { ...base }, { customRules: () => [ask], ownerRules: () => [] });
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
    const second = await submit(store_, {
      actor: ADA, ...SOURCE, draft: edited, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-2", previous: oldId,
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
    store_ = new ScheduledSendStore({ root: store_.root, now: () => APPROVED_AT + 30_000 });
    const second = await submit(store_, {
      actor: ADA, ...SOURCE, draft: edited, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-2", previous: first.id,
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
    const second = await submit(store_, {
      actor: ADA, ...SOURCE, messageId: "msg-2", draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-2", previous: first.id,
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
    const second = await submit(store_, {
      actor: BOB, ...SOURCE, draft: edited, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-2", previous: id,
    }, NO_RULES);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.refusal.code).toBe("not-owner");
  });

  it("refuses to cancel a send that already settled", async () => {
    store_ = store();
    await approve();
    const id = listScheduledSends(store_, ADA)[0]!.id;
    const revision = store_.read(id)!.revision;
    // move it out of scheduled so a further cancel is refused as settled:
    // the send is claimed, then sent. (The setup used to cancel the send and
    // then claim the cancelled row; the store refuses that move now, a
    // cancelled send never leaves, D-20261213-073.)
    store_.commit({ id, actor: "ada", state: "leaving", expect: { state: "scheduled", revision }, attempt: "attempt-1", event: "claimed" });
    store_.commit({ id, actor: "ada", state: "sent", expect: { state: "leaving", revision }, sentAt: APPROVED_AT, event: "result" });
    const result = cancelScheduledSend(store_, id, ADA);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("already-settled");
    expect(scheduledSendReceipt(store_, id, ADA)?.state).toBe("sent");
  });

  it("never lets a cancelled send be claimed", async () => {
    // D-20261213-073: nothing leaves after a cancel. The claim of a cancelled
    // send is refused by the store whatever the claimer names, and the
    // recheck before the claim does not answer ok for it either
    store_ = store();
    await approve();
    const id = listScheduledSends(store_, ADA)[0]!.id;
    const revision = store_.read(id)!.revision;
    cancelScheduledSend(store_, id, ADA);
    for (const state of ["cancelled", "scheduled"] as const) {
      expect(() => store_.commit({ id, actor: "ada", state: "leaving", expect: { state, revision }, attempt: "attempt-1", event: "claimed" })).toThrow(ScheduledSendStoreError);
    }
    expect(scheduledSendReceipt(store_, id, ADA)?.state).toBe("cancelled");
    expect(recheckScheduledSendRules(store_, id, ADA, NO_RULES)).toMatchObject({ ok: false, refusal: { code: "already-settled" } });
  });

  it("refuses a cancel of a send that is not there", () => {
    store_ = store();
    const result = cancelScheduledSend(store_, "ss-missing", ADA);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("not-found");
  });
});

const submission = { actor: ADA, ...SOURCE, draft: DRAFT, connector: CONNECTOR, account: ACCOUNT, time: TIME, approvalId: "appr-1" };

it("requires a personal approved preview before the first submission", async () => {
  store_ = store();
  expect(await approveScheduledSend(store_, submission, NO_RULES)).toMatchObject({ ok: false });
});

it("rejects a changed first submission against the saved preview", async () => {
  store_ = store();
  savePreview(store_, submission);
  const changed = { ...submission, draft: { ...DRAFT, subject: "changed" } };
  expect(await approveScheduledSend(store_, changed, NO_RULES)).toMatchObject({ ok: false });
  expect(store_.list()).toEqual([]);
});

it("refuses an approval saved for another draft of the same message", async () => {
  // the person's Allow was given on the card of draft "one": the same
  // content submitted for draft "two" with that approval is not what they
  // approved, and nothing is stored
  store_ = store();
  savePreview(store_, { ...submission, draftKey: "one" });
  expect(await approveScheduledSend(store_, { ...submission, draftKey: "two" }, NO_RULES))
    .toMatchObject({ ok: false, refusal: { code: "approval-not-for-this-revision" } });
  expect(store_.list()).toEqual([]);
  // the draft it was given for takes it
  expect(await approveScheduledSend(store_, { ...submission, draftKey: "one" }, NO_RULES)).toMatchObject({ ok: true, created: true });
});

it("answers the recheck ok only for a send that is still scheduled", async () => {
  // a failed send stays failed, and the recheck never answers ok for it
  // again, even once the rule that failed it is gone
  store_ = store();
  await approve();
  const id = store_.list()[0]!.id;
  expect(recheckScheduledSendRules(store_, id, ADA, NO_RULES)).toMatchObject({ ok: true, receipt: { state: "scheduled" } });
  recheckScheduledSendRules(store_, id, ADA, { ...NO_RULES, customRules: () => [askRule] });
  expect(store_.read(id)?.state).toBe("failed");
  expect(recheckScheduledSendRules(store_, id, ADA, NO_RULES)).toMatchObject({ ok: false, refusal: { code: "already-settled" } });
  expect(store_.read(id)?.state).toBe("failed");
});

it("consumes an approval once across cancellation, edits and late replay", async () => {
  store_ = store();
  const first = await approve();
  if (!first.ok) throw Error("expected approval");
  cancelScheduledSend(store_, first.id, ADA);
  expect(await approve({ account: { ...ACCOUNT, id: "other" } })).toMatchObject({ ok: false });
  store_ = new ScheduledSendStore({ root: store_.root, now: () => TIME.at + 1 });
  expect(await approve()).toMatchObject({ ok: true, created: false, receipt: { state: "cancelled" } });
  expect(store_.list()).toHaveLength(1);
});

it("distinguishes drafts on one message and refuses a cross-draft edit", async () => {
  store_ = store();
  const first = await approve({ draftKey: "one" });
  if (!first.ok) throw Error("expected approval");
  expect(await approve({ draftKey: "two", approvalId: "two" })).toMatchObject({ created: true });
  expect(await approve({ draftKey: "three", approvalId: "three", previous: first.id })).toMatchObject({ ok: false, refusal: { code: "draft-changed" } });
  expect(store_.read(first.id)?.state).toBe("scheduled");
});

it("commits just one complete approval event without a reason", async () => {
  store_ = store();
  await approve();
  const audit = scheduledSendJournal(store_, ADA);
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({ event: "approved", digest: store_.list()[0]!.digest, approvalId: "appr-1" });
  expect(audit[0]).not.toHaveProperty("reason");
});

it("takes cancellation time from the approval clock", async () => {
  store_ = store();
  await approve();
  const id = store_.list()[0]!.id;
  cancelScheduledSend(store_, id, ADA);
  expect(store_.read(id)?.cancelledAt).toBe(APPROVED_AT);
});

it("settles an unanswered Ask at recheck", async () => {
  store_ = store();
  await approve();
  const id = store_.list()[0]!.id;
  recheckScheduledSendRules(store_, id, ADA, { ...NO_RULES, customRules: () => [askRule] });
  expect(store_.read(id)?.state).toBe("failed");
});

const askRule: CustomRule = { id: "rule-ask", ownerId: "ada", botId: null, when: "envoi de courriel", behavior: "ask", riskScope: [], enabled: true, createdAt: 0, updatedAt: 0 };

it.each([{ allowed: false }, { digest: "other" }, { approvalId: "other" }, { accountId: "other" }, { ruleVersion: "other" }])(
  "refuses an unrelated or negative saved answer %j", async patch => {
    store_ = store();
    const result = await submit(store_, { ...submission, answeredRule: { ruleId: askRule.id } }, {
      ...NO_RULES, customRules: () => [askRule],
      answered: key => ({ ...key, behavior: "ask", allowed: true, ...patch }),
    });
    expect(result).toMatchObject({ ok: false, refusal: { code: "rule-answer-required" } });
  },
);

it("fails a send when the deciding rule changes under the same id", async () => {
  store_ = store();
  const rules = { ...NO_RULES, customRules: () => [askRule] };
  const result = await submit(store_, { ...submission, answeredRule: { ruleId: askRule.id } }, {
    ...rules, answered: (key): ScheduledSendSavedAnswer => ({ ...key, behavior: "ask", allowed: true }),
  });
  if (!result.ok) throw Error("expected approval");
  expect(recheckScheduledSendRules(store_, result.id, ADA, rules).ok).toBe(true);
  const changed = { ...rules, customRules: () => [{ ...askRule, updatedAt: 2 }] };
  expect(recheckScheduledSendRules(store_, result.id, ADA, changed).ok).toBe(false);
  expect(store_.read(result.id)?.state).toBe("failed");
});

it("rechecks a pinned provider on the stored operation", async () => {
  store_ = store();
  const first = await approve({ connector: { ...CONNECTOR, id: "acme-mail" } });
  if (!first.ok) throw Error("expected approval");
  const deny: CustomRule = { ...askRule, org: true, behavior: "deny", products: ["acme-mail"] };
  expect(recheckScheduledSendRules(store_, first.id, ADA, { ...NO_RULES, customRules: () => [deny] })).toMatchObject({ ok: false });
  expect(store_.read(first.id)?.state).toBe("failed");
});

it("does not replay an unrelated row sharing the short revision prefix", async () => {
  store_ = store();
  const first = await approve();
  if (!first.ok) throw Error("expected approval");
  const row = store_.read(first.id)!;
  const other = { ...submission, messageId: "another", approvalId: "another" };
  savePreview(store_, other);
  const preview = store_.approval(ADA.person, other.approvalId)!.preview;
  store_.create({ ...row, id: "unrelated", approvalId: "unrelated", messageId: "third",
    revision: preview.revision, digest: preview.digest.slice(0, 7) + "0".repeat(57) }, "approved");
  expect(await approveScheduledSend(store_, other, NO_RULES)).toMatchObject({ created: true, id: preview.revisionId });
});
