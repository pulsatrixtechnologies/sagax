// Waiting cards that ask the same thing fold under the newest and nothing
// is closed (D-20261212-104). The measure is one canonical key
// (waitingCardKey): the same bot, conversation and kind, and everything
// the card carries, character for character, at every depth. Only the
// card's own envelope is left out. A rewording, another letter case or one
// more space is a different card. A strict repeat folds, and each original
// stays answerable.
import { describe, expect, it } from "vitest";

import type { InboxApproval } from "./approvals-inbox.ts";
import type { ServedWaitingItem } from "./waiting-item.ts";
import {
  caseInboxRow,
  caseInboxRowWith,
  caseReads,
  caseServedItem,
  caseServedItemWith,
  caseShows,
  generatedCaseSets,
  type CaseCard,
  type CasePair,
} from "./waiting-card-groups.fixtures.ts";
import { formInboxRow, formMessage, formServedItem, walkedForm, walkedRepeats } from "./waiting-card-walk.fixtures.ts";
import {
  groupMembers,
  groupWaitingCards,
  inboxWaitingFace,
  listedWaitingCards,
  servedWaitingFace,
  waitingCardFace,
  waitingCardKey,
  waitingCardsAlike,
  withWaitingGroups,
  type WaitingCardFace,
} from "./waiting-card-groups.ts";

type Asked = { question: string; options?: string[] };

/** A served question card. `card` adds to its card, `item` to the item itself. */
function ask(id: string, at: number, asked: string | Asked[], card: Record<string, unknown> = {}, item: Partial<ServedWaitingItem> = {}): ServedWaitingItem {
  const questions = (typeof asked === "string" ? [{ question: asked }] : asked)
    .map(({ question, options }) => ({ question, options: (options ?? ["Approve", "Skip"]).map((label) => ({ label })) }));
  return {
    id, kind: "question", botId: "atlas", botName: "Atlas", threadId: "conv", at, ageMs: 0,
    title: "", text: "", options: [], answerWith: "option", freeText: true, skippable: true,
    message: { id: `m-${id}`, at, card: { title: "Question", requestId: id, expiresAt: at + 5, questionRequest: { version: 1, questions }, ...card } },
    ...item,
  };
}

function inboxOf(item: ServedWaitingItem): InboxApproval {
  return {
    key: `conv:${item.id}`, threadId: item.threadId, requestId: item.id, botId: item.botId, botName: item.botName,
    scope: "mine", kind: "question", at: item.at, decidable: true, bulk: "question", message: item.message,
  };
}

const groupOf = (items: ServedWaitingItem[]) => groupWaitingCards(items, servedWaitingFace);
const alike = (left: ServedWaitingItem, right: ServedWaitingItem) => waitingCardsAlike(servedWaitingFace(left), servedWaitingFace(right));
const loud = (text: string) => `  ${text.toLocaleUpperCase("en-US")}  `;

/** The pair is never one group, on the served list or in the Inbox, in either order. */
function expectApart(older: ServedWaitingItem, newer: ServedWaitingItem, why: string) {
  expect(alike(older, newer), why).toBe(false);
  expect(groupOf([older, newer]), why).toHaveLength(2);
  expect(groupOf([newer, older]), why).toHaveLength(2);
  expect(groupWaitingCards([inboxOf(older), inboxOf(newer)], inboxWaitingFace), why).toHaveLength(2);
  expect(withWaitingGroups([older, newer]).some((item) => item.groupHead !== undefined), why).toBe(false);
}

describe("waiting cards that ask the same thing", () => {
  it("marks only the folded request in its thread even when another thread reuses both ids", () => {
    const items = [ask("1", 10, "Read report"), ask("2", 11, "Read report"),
      ask("1", 12, "Send invoice", {}, { threadId: "B" }), ask("2", 13, "Other", {}, { threadId: "B" })];
    const marked = withWaitingGroups(items);
    expect(marked.map((item) => item.groupHead)).toEqual(["2", undefined, undefined, undefined]);
    expect(withWaitingGroups(marked.filter((item) => item !== marked[1])).every((item) => !item.groupHead)).toBe(true);
  });

  it("leaves a rewording apart and folds a strict repeat (D-20261212-104)", () => {
    // Reason: a bag of words folded "Replace Alpha with Beta" under its
    // reverse. Only a strict repeat is the same question. A rewording stays
    // beside it, and each original stays answerable.
    const apart = [
      ["Approve the time sheet of week 46?", "Should I approve week 46's time sheet?"],
      ["Approve the time sheet of week 46?", "Please approve the week 46 time sheet now"],
      ["Approve the time sheet of week 46?", "Approve the time sheet of week 46."],
      ["Enter the 09:00 block?", "The 09:00 block is still missing. How should I enter it?"],
      ["Peux-tu approuver la feuille de temps de la semaine 46 ?", "Approuver la feuille de temps de la semaine 46 ?"],
    ];
    for (const [older, newer] of apart) expectApart(ask("old", 1, older!), ask("new", 2, newer!), newer!);
    const text = "Approve the time sheet of week 46?";
    // Reason (seventh review): the repeat used to be written in capitals
    // with spaces around, and it folded. The same lowering made an id "Ab"
    // read as "ab". Text is now compared as it is written, so that copy
    // stays apart and the repeat here is the same text.
    expectApart(ask("old", 1, text), ask("new", 2, loud(text)), "other letter case and spaces around");
    const groups = groupOf([ask("old", 1, text), ask("new", 2, text)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.visible.id).toBe("new");
    expect(groups[0]?.folded.map((item) => item.id)).toEqual(["old"]);
  });

  it("keeps the group where the newest card sat", () => {
    const text = "Approve the time sheet of week 46?";
    // Reason: the repeat is written as its base is, because letter case and spaces now count.
    const groups = groupOf([ask("old", 1, text), ask("other", 2, "Archive the mailbox?"), ask("new", 3, text)]);
    expect(groups.map((group) => group.visible.id)).toEqual(["other", "new"]);
    expect(groups[1]?.folded.map((item) => item.id)).toEqual(["old"]);
    expect(listedWaitingCards(groups, new Set(), (item) => item.id).map((item) => item.id)).toEqual(["other", "new"]);
    expect(listedWaitingCards(groups, new Set(["new"]), (item) => item.id).map((item) => item.id)).toEqual(["other", "new", "old"]);
  });

  it("leaves the folded card open when the visible one leaves the list", () => {
    const text = "Approve the time sheet of week 46?";
    const older = ask("old", 1, text);
    // Reason: the repeat is written as its base is, because letter case and spaces now count.
    expect(groupOf([older, ask("new", 2, text)])[0]?.folded.map((item) => item.id)).toEqual(["old"]);
    expect(groupOf([older])).toEqual([{ visible: older, folded: [] }]);
  });

  it("does not group two different questions", () => {
    const refused = [
      ["Approve the time sheet of week 46?", "Approve the time sheet of week 47?"],
      ["Send the quote to Nimbus?", "Send the invoice to Nimbus?"],
      ["Approve the new laptop for the design team?", "Approve the new monitor for the design team?"],
      ["Approve the invoice?", "Approve the invoice and send it to the client?"],
      ["Archive the mailbox?", "Delete the mailbox?"],
      ["What time should the meeting be?", "What time should the call be?"],
      ["OK", "OK now"],
    ];
    for (const [left, right] of refused) expectApart(ask("a", 1, left!), ask("b", 2, right!), right!);
  });

  it("does not group across bot, conversation, kind, scope or options", () => {
    // The other card is a strict repeat, so only the named field keeps it apart.
    // Reason: the repeat is written as its base is, because letter case and spaces now count.
    const text = "Approve the time sheet of week 46?";
    const base = ask("a", 1, text);
    expect(alike(base, ask("b", 2, text))).toBe(true);
    expectApart(base, ask("b", 2, text, {}, { botId: "nimbus" }), "bot");
    expectApart(base, ask("b", 2, text, {}, { botId: "Atlas" }), "the bot's id in other letter case");
    expectApart(base, ask("b", 2, text, {}, { threadId: "other" }), "conversation");
    expectApart(base, ask("b", 2, text, {}, { threadId: "Conv" }), "the conversation's id in other letter case");
    expect(alike(base, ask("b", 2, text, {}, { kind: "approval" })), "kind").toBe(false);
    expectApart(base, ask("b", 2, [{ question: text, options: ["Yes", "No"] }]), "options");
    const face = (scope: string): WaitingCardFace => waitingCardFace({ key: "k", at: 1, botId: "atlas", threadId: "conv", kind: "question", scope, message: base.message });
    expect(waitingCardsAlike(face(""), face(""))).toBe(true);
    expect(waitingCardsAlike(face(""), face("Draft the follow-ups")), "scope").toBe(false);
  });

  it("folds a strict repeat, and an action key is part of the question, as it is written (D-20261212-104)", () => {
    // Reason: identical text used to stay apart so only a rewording could
    // fold. That fold hid a different question. A strict repeat is the same
    // question. A different action key is a different question.
    // Reason (seventh review): a key of the shape ask- plus 16 hex digits
    // used to count as no key, and the repeat was written in capitals. The
    // key is now read like everything else on the card, as it is written.
    // A generated key is a hash of the words, so a strict repeat carries
    // the same one and still folds.
    const same = "Approve the time sheet of week 46?";
    const keyed = (id: string, at: number, text: string, askKey: string) => ask(id, at, text, { askKey });
    expect(alike(keyed("a", 1, same, "ask-0123456789abcdef"), keyed("b", 2, same, "ask-0123456789abcdef"))).toBe(true);
    expectApart(keyed("a", 1, same, "ask-0123456789abcdef"), ask("b", 2, same), "a generated key against none");
    expectApart(keyed("a", 1, same, "ask-0123456789abcdef"), keyed("b", 2, same, "ask-fedcba9876543210"), "two generated keys");
    expectApart(ask("a", 1, same), keyed("b", 2, same, "sheet:week-46"), "one has an action key");
    expectApart(keyed("a", 1, same, "sheet:week-46"), keyed("b", 2, "Should I approve week 46's time sheet?", "sheet:week-46"), "same key, other words");
    expectApart(keyed("a", 1, same, "sheet:week-46"), keyed("b", 2, same, "sheet:week-47"), "another key");
    expectApart(keyed("a", 1, same, "sheet:week-46"), keyed("b", 2, same, "sheet:Week-46"), "the same key in other letter case");
    expectApart(keyed("a", 1, same, "sheet:week-46"), keyed("b", 2, same, " sheet:week-46"), "the same key after a space");
    expect(groupOf([keyed("a", 1, same, "sheet:week-46"), keyed("b", 2, same, "sheet:week-46")])).toHaveLength(1);
  });

  it("does not fold different asks that share a bot, a thread and yes or no (D-20261212-104)", () => {
    // Same answer options are not likeness. A direction, a one-letter
    // identifier, a positional qualifier, an amount and an action stay bound
    // to their objects, in English and in French, because every letter of
    // the question is compared in its place.
    const refused = [
      ["Move files from Alpha to Beta?", "Move files from Beta to Alpha?"],
      ["Replace Alpha with Beta?", "Replace Beta with Alpha?"],
      ["Remplacer Alpha par Beta ?", "Remplacer Beta par Alpha ?"],
      ["Should Ada approve Bob's request?", "Should Bob approve Ada's request?"],
      ["Approve transfer A?", "Approve transfer B?"],
      ["Store the files over the archive?", "Store the files under the archive?"],
      ["Déplacer de Paris à Québec ?", "Déplacer de Québec à Paris ?"],
      ["Approve transfer S?", "Approve transfer T?"],
      ["Approuver le transfert S ?", "Approuver le transfert T ?"],
      ["Approve transfer I?", "Approve transfer Y?"],
      ["Send 10 to Alpha and 20 to Beta?", "Send 20 to Alpha and 10 to Beta?"],
      ["Envoyer 10 à Alpha et 20 à Beta ?", "Envoyer 20 à Alpha et 10 à Beta ?"],
      ["Send 10 to Alpha and move 20 to Beta?", "Move 10 to Alpha and send 20 to Beta?"],
      ["Approuver Alpha et refuser Beta ?", "Approuver Beta et refuser Alpha ?"],
      ["Send 10 Alpha and 20 Beta?", "Send 20 Alpha and 10 Beta?"],
    ];
    for (const [olderText, newerText] of refused) {
      expectApart(ask("old", 1, [{ question: olderText!, options: ["Yes", "No"] }]), ask("new", 2, [{ question: newerText!, options: ["Yes", "No"] }]), newerText!);
    }
  });

  it("keeps two invoice questions apart when the project subtitle differs, on the served list and in the Inbox (D-20261212-104)", () => {
    // The project subtitle is part of what the card says. The pinned list
    // once read only the question and hid one of two invoices.
    // Reason: "Please approve" is a different question, even for the same
    // project. A strict repeat of that invoice still folds. A different
    // project subtitle stays apart.
    const invoice = (id: string, at: number, subtitle: string, question: string) => ask(id, at, question, { subtitle });
    const older = invoice("old", 1, "Invoice 46", "Approve the invoice?");
    expectApart(older, invoice("new", 2, "Invoice 47", "Please approve the invoice?"), "other invoice, other words");
    expectApart(older, invoice("new", 2, "Invoice 47", "Approve the invoice?"), "other invoice, same words");
    expectApart(older, invoice("reworded", 2, "Invoice 46", "Please approve the invoice?"), "same invoice, other words");
    // Reason (seventh review): the repeat was written in capitals with
    // spaces around. Text is compared as it is written, so that copy stays
    // apart and the repeat is the same text.
    expectApart(older, invoice("loud", 2, "Invoice 46", "  APPROVE THE INVOICE?  "), "same invoice, other letter case and spaces");
    const same = invoice("same", 2, "Invoice 46", "Approve the invoice?");
    expect(groupOf([older, same])).toHaveLength(1);
    expect(groupWaitingCards([inboxOf(older), inboxOf(same)], inboxWaitingFace)).toHaveLength(1);
  });

  it("names the newer card as the head of a group and leaves every card in the list (D-20261212-104)", () => {
    const invoice = (id: string, at: number, subtitle: string, question: string) => ask(id, at, question, { subtitle });
    const marked = withWaitingGroups([
      invoice("old", 1, "Invoice 46", "Approve the invoice?"),
      // Reason: the repeat is written as its base is, because letter case and spaces now count.
      invoice("new", 2, "Invoice 46", "Approve the invoice?"),
      invoice("other", 3, "Invoice 47", "Please approve the invoice?"),
    ]);
    expect(marked.find((item) => item.id === "old")?.groupHead).toBe("new");
    expect(marked.find((item) => item.id === "new")?.groupHead).toBeUndefined();
    expect(marked.find((item) => item.id === "other")?.groupHead).toBeUndefined();
    expect(marked).toHaveLength(3);
  });

  it("compares every question of a card with several questions, each with all its choices (D-20261212-104)", () => {
    // The sixth review: two cards asked the same site and day questions, one
    // offered Monday or Friday and the other Tuesday or Friday. The choices
    // of a card with several questions were not read, so the Monday card
    // was folded under the Tuesday one.
    const card = (id: string, at: number, days: string[]) => ask(id, at, [
      { question: "Which site?", options: ["North", "South"] },
      { question: "Which day?", options: days },
    ]);
    const monday = card("monday", 1, ["Monday", "Friday"]);
    const tuesday = card("tuesday", 2, ["Tuesday", "Friday"]);
    expectApart(monday, tuesday, "Monday or Friday, Tuesday or Friday");
    expectApart(monday, card("reversed", 2, ["Friday", "Monday"]), "the same choices in another order");
    // Reason (seventh review): the repeat's choices were written "  MONDAY "
    // and "friday". A choice is compared as it is written, so that copy
    // stays apart and the repeat offers the same choices.
    expectApart(monday, card("loud", 2, ["  MONDAY ", "friday"]), "the same choices in other letter case");
    const again = card("again", 3, ["Monday", "Friday"]);
    const groups = groupOf([monday, tuesday, again]);
    expect(groups.map((group) => [group.visible.id, group.folded.map((item) => item.id)])).toEqual([["tuesday", []], ["again", ["monday"]]]);
    // the group shows what each member shows: both questions, every choice
    expect(servedWaitingFace(monday).questions).toEqual([
      { text: "Which site?", options: ["North", "South"] },
      { text: "Which day?", options: ["Monday", "Friday"] },
    ]);
  });

  it("never groups a card that cannot be read, even with its twin", () => {
    const text = "Approve the time sheet of week 46?";
    const twins = (card: Record<string, unknown>, item: Partial<ServedWaitingItem> = {}) => [ask("a", 1, text, card, item), ask("b", 2, text, card, item)] as const;
    expect(alike(...twins({}))).toBe(true);
    const unread: Array<[string, readonly [ServedWaitingItem, ServedWaitingItem]]> = [
      ["no message", twins({}, { message: undefined })],
      ["a message without a card", twins({}, { message: { text } })],
      ["arguments that do not parse", twins({ toolInput: "{ not json" })],
      ["arguments that are not a structure", twins({ toolInput: 46 })],
      ["a question list that is not a list", twins({ questionRequest: { version: 1, questions: "Approve?" } })],
      ["an empty question list", twins({ questionRequest: { version: 1, questions: [] } })],
      ["a question without words", twins({ questionRequest: { version: 1, questions: [{ question: " ", options: [] }] } })],
      ["an option without a label", twins({ questionRequest: { version: 1, questions: [{ question: text, options: [{ label: "Approve" }, {}] }] } })],
      ["options that are not a list", twins({ questionRequest: { version: 1, questions: [{ question: text, options: "Approve" }] } })],
      ["a number that is not one", twins({ plain: { title: text, line: Number.NaN } })],
      ["no bot", twins({}, { botId: "" })],
      ["no conversation", twins({}, { threadId: "" })],
    ];
    for (const [why, [left, right]] of unread) {
      expect(waitingCardKey(servedWaitingFace(left)), why).toBeUndefined();
      expect(groupOf([left, right]), why).toHaveLength(2);
    }
  });

  it("does not ignore a value inside the arguments, the questions or the options", () => {
    // Reason: envelope names were skipped at every depth, so two approvals
    // that differed only by a target message id, an expiry inside a change,
    // or an empty object against an empty list became one group. Those names
    // belong to the card itself. Nothing nested in the arguments, the
    // questions or the options is part of that envelope.
    const archive = (id: string, at: number, toolInput: unknown) => ask(id, at, "Archive the message?", { tool: "archive_message", toolInput: JSON.stringify(toolInput) });
    const grouped = (left: ServedWaitingItem, right: ServedWaitingItem) => withWaitingGroups([left, right]).some((item) => item.groupHead !== undefined);
    const byTarget = [archive("a", 1, { target: { messageId: "1" } }), archive("b", 2, { target: { messageId: "2" } })] as const;
    expectApart(byTarget[0], byTarget[1], "a target message id inside the arguments");
    expect(grouped(byTarget[0], byTarget[1]), "a target message id inside the arguments").toBe(false);
    const byExpiry = [archive("a", 1, { changes: [{ expiresAt: "2026-06-01" }] }), archive("b", 2, { changes: [{ expiresAt: "2026-07-01" }] })] as const;
    expectApart(byExpiry[0], byExpiry[1], "an expiry date inside a change");
    expect(grouped(byExpiry[0], byExpiry[1]), "an expiry date inside a change").toBe(false);
    const byTags = [archive("a", 1, { tags: {} }), archive("b", 2, { tags: [] })] as const;
    expectApart(byTags[0], byTags[1], "an empty object and an empty list");
    expect(grouped(byTags[0], byTags[1]), "an empty object and an empty list").toBe(false);
    const text = "Archive the message?";
    const option = (id: string, at: number, messageId: string) => ask(id, at, text, {
      questionRequest: { version: 1, questions: [{ question: text, options: [{ label: "Approve", messageId }, { label: "Skip" }] }] },
    });
    expectApart(option("a", 1, "1"), option("b", 2, "2"), "an id inside an option");
    const asked = (id: string, at: number, expiresAt: string) => ask(id, at, text, {
      questionRequest: { version: 1, questions: [{ question: text, expiresAt, options: [{ label: "Approve" }, { label: "Skip" }] }] },
    });
    expectApart(asked("a", 1, "2026-06-01"), asked("b", 2, "2026-07-01"), "a date inside a question");
    const filled = archive("a", 1, { notes: [] });
    expectApart(filled, archive("b", 2, { notes: ["one"] }), "an empty list against a filled list");
    expectApart(filled, archive("b", 2, { notes: { text: "one" } }), "an empty list against a filled object");
    const sameTarget = (id: string, at: number, extra: Record<string, unknown> = {}) => ask(id, at, "Archive the message?", {
      tool: "archive_message",
      toolInput: JSON.stringify({ target: { messageId: "1" } }),
      ...extra,
    });
    expect(alike(sameTarget("a", 1), sameTarget("b", 2, { requestId: "other", expiresAt: 9 }))).toBe(true);
  });

  it("reads an identifier as it is written: letter case, spaces and long numbers count (D-20261212-104)", () => {
    // The seventh review: two Archive cards whose target message id was
    // "Ab" and "ab" had one key, and so had two options whose ids were "Ab"
    // and "ab", because every text was lowered and trimmed before it was
    // compared.
    const text = "Archive the message?";
    const archive = (id: string, at: number, toolInput: string) => ask(id, at, text, { tool: "archive_message", toolInput });
    const target = (messageId: string) => JSON.stringify({ target: { messageId } });
    expect(alike(archive("a", 1, target("Ab")), archive("b", 2, target("Ab")))).toBe(true);
    expectApart(archive("a", 1, target("Ab")), archive("b", 2, target("ab")), "a target message id, Ab and ab");
    expectApart(archive("a", 1, target("Ab")), archive("b", 2, target("Ab ")), "a target message id and the same with a space");
    expectApart(archive("a", 1, target("e\u0301")), archive("b", 2, target("\u00e9")), "an accent composed two ways");
    expectApart(archive("a", 1, JSON.stringify({ Target: 1 })), archive("b", 2, JSON.stringify({ target: 1 })), "an argument's name, Target and target");
    // two numbers a parser reads as one: the arguments are compared as text
    expectApart(archive("a", 1, '{"messageId":9007199254740992}'), archive("b", 2, '{"messageId":9007199254740993}'), "two long numbers one digit apart");
    expectApart(archive("a", 1, '{"count":1}'), archive("b", 2, '{"count":1.0}'), "one number spelled two ways");
    const option = (id: string, at: number, optionId: string) => ask(id, at, text, {
      questionRequest: { version: 1, questions: [{ question: text, options: [{ label: "Approve", id: optionId }, { label: "Skip" }] }] },
    });
    expect(alike(option("a", 1, "Ab"), option("b", 2, "Ab"))).toBe(true);
    expectApart(option("a", 1, "Ab"), option("b", 2, "ab"), "an option's id, Ab and ab");
    const labelled = (id: string, at: number, label: string) => ask(id, at, [{ question: text, options: [label, "Skip"] }]);
    expectApart(labelled("a", 1, "Approve Ab"), labelled("b", 2, "Approve ab"), "an option's label, Ab and ab");
    expectApart(ask("a", 1, "Archive Ab?"), ask("b", 2, "Archive ab?"), "a question's words, Ab and ab");
    expectApart(ask("a", 1, text, { title: "Ab" }), ask("b", 2, text, { title: "ab" }), "a title, Ab and ab");
    expectApart(ask("a", 1, text, { tool: "Archive" }), ask("b", 2, text, { tool: "archive" }), "a tool, Archive and archive");
    expectApart(ask("a", 1, text, { commandAllowlist: { command: "rm Ab" } }), ask("b", 2, text, { commandAllowlist: { command: "rm ab" } }), "a command, Ab and ab");
  });

  it("leaves out the address a view keeps of its original, and nothing else of it (D-20261212-104)", () => {
    // The eighth review: a permission card shown in another conversation
    // is a view of the original. Each view carries its original's message
    // and request, and its own request id is "origin:" and that message.
    // Two views of the same permission were never grouped. Those ids are
    // the card's address, at known paths. The original's conversation, its
    // grant scope and every id inside the arguments stay in the key.
    const view = (id: string, at: number, origin: Record<string, unknown>, card: Record<string, unknown> = {}): ServedWaitingItem => ({
      id: `origin:${id}`, kind: "approval", botId: "atlas", botName: "Atlas", threadId: "conv", at, ageMs: 0,
      title: "", text: "", options: [], answerWith: "decision", freeText: false, skippable: true,
      message: { id: `v-${id}`, at, kind: "options", card: {
        title: "Approval needed", subtitle: "Read report", tool: "Read", options: ["Allow", "Deny"], requestId: `origin:${id}`,
        approvalOrigin: { threadId: "task", messageId: id, requestId: `r-${id}`, ...origin }, ...card,
      } },
    });
    const first = view("m1", 1, {});
    const second = view("m2", 2, {});
    const groups = groupOf([first, second]);
    expect(groups.map((group) => [group.visible.id, group.folded.map((item) => item.id)])).toEqual([["origin:m2", ["origin:m1"]]]);
    expect(withWaitingGroups([first, second]).map((item) => item.groupHead)).toEqual(["origin:m2", undefined]);
    expect(groupWaitingCards([inboxOf(first), inboxOf(second)], inboxWaitingFace)).toHaveLength(1);
    // each is answered alone: the one that is left stays open, under its own id
    expect(groupOf([first]).map((group) => group.visible.id)).toEqual(["origin:m1"]);
    expect(groupOf([second]).map((group) => group.visible.id)).toEqual(["origin:m2"]);
    // the original's grant scope stays, and the view's own grant key is one more spelling of its address
    const granted = (id: string, at: number, scope: string) => view(id, at, { allowKey: scope }, { allowKey: `origin:${id}` });
    expect(alike(granted("m1", 1, "Read:reports"), granted("m2", 2, "Read:reports"))).toBe(true);
    expectApart(granted("m1", 1, "Read:reports"), granted("m2", 2, "Read:everything"), "another grant scope on the original");
    expectApart(view("m1", 1, {}, { allowKey: "Read:reports" }), view("m2", 2, {}, { allowKey: "Read:everything" }), "another grant key that is not the view's address");
    expectApart(first, view("m2", 2, { threadId: "other-task" }), "an original in another conversation");
    expectApart(first, view("m2", 2, {}, { subtitle: "Read ledger" }), "another subtitle");
    expectApart(view("m1", 1, {}, { toolInput: '{"messageId":"m1"}' }), view("m2", 2, {}, { toolInput: '{"messageId":"m2"}' }), "a message id inside the arguments");
    expectApart(view("m1", 1, { note: { messageId: "a" } }), view("m2", 2, { note: { messageId: "b" } }), "a message id deeper in the origin");
    // the same names on a card that is not a view's address are part of the question
    const nested = (id: string, at: number, messageId: string) => ask(id, at, "Archive the message?", { target: { approvalOrigin: { messageId } } });
    expectApart(nested("a", 1, "m1"), nested("b", 2, "m2"), "an origin that is not the card's own");
    // an original keeps the message of its view: the view's conversation stays
    const original = (id: string, at: number, destination: Record<string, unknown>) => ask(id, at, "Read the report?", { approvalDestination: destination });
    expect(alike(original("a", 1, { threadId: "main", messageId: "v1" }), original("b", 2, { threadId: "main", messageId: "v2" }))).toBe(true);
    expectApart(original("a", 1, { threadId: "main", messageId: "v1" }), original("b", 2, { threadId: "other", messageId: "v2" }), "a view in another conversation");
  });

  it("groups a routine run's form with its strict repeat, on its whole tree and its words (D-20261212-104)", () => {
    // The eighth review: two identical forms of one routine in one
    // conversation were listed apart, because a form is a widget message
    // and carries no card. The form's whole tree and its words are now
    // read like a card.
    const older = formServedItem("one", 500);
    const newer = formServedItem("two", 501);
    expect(groupOf([older, newer]).map((group) => [group.visible.id, group.folded.map((item) => item.id)])).toEqual([["form:w-two", ["form:w-one"]]]);
    expect(withWaitingGroups([older, newer]).map((item) => item.groupHead)).toEqual(["form:w-two", undefined]);
    expect(groupWaitingCards([formInboxRow("one", 500), formInboxRow("two", 501)], inboxWaitingFace)).toHaveLength(1);
    expect(servedWaitingFace(newer).questions).toEqual([{ text: "Evening drafts to send", options: [] }]);
    // answering the newer one leaves the older one open, alone
    expect(groupOf([older])).toEqual([{ visible: older, folded: [] }]);
    // another choice in the tree is another form
    const changed = formMessage("two", 501);
    ((changed.widget as { root: { children: Array<{ label: string }> } }).root.children[1]!).label = "Thank the client";
    expectApart(older, formServedItem("two", 501, changed), "another choice");
    // a form that is settled, or whose tree is missing, is not a form that waits
    expect(waitingCardKey(servedWaitingFace(formServedItem("two", 501, { ...formMessage("two", 501), widget: { v: 1 } })))).toBeUndefined();
    expect(waitingCardKey(servedWaitingFace(formServedItem("two", 501, { ...formMessage("two", 501), kind: "text" })))).toBeUndefined();
    // every one-step change of the tree and of the words keeps the repeat apart
    const cases = walkedForm();
    expect(cases).toHaveLength(FORM_WALK);
    const grouped = cases.filter((each) => {
      const items = [older, formServedItem("other", 2_000, each.message)];
      return groupOf(items).length !== 2 || withWaitingGroups(items).some((item) => item.groupHead !== undefined)
        || groupWaitingCards([formInboxRow("one", 500), formInboxRow("other", 2_000, each.message)], inboxWaitingFace).length !== 2;
    }).map((each) => each.name);
    expect(grouped).toEqual([]);
  });

  it("does not read a card's own bookkeeping as part of the question, and reads everything else", () => {
    const text = "Approve the time sheet of week 46?";
    const base = ask("a", 1, text, { facts: [{ label: "Client", value: "Nimbus" }], remindedAt: 5, factsAt: 6 });
    expect(alike(base, ask("b", 2, text, { facts: [{ label: "Client", value: "Nimbus" }], remindedAt: 50, factsAt: 60, checkRunId: "run-2" }))).toBe(true);
    expectApart(base, ask("b", 2, text, { facts: [{ label: "Client", value: "Orion" }] }), "another fact");
    expectApart(base, ask("b", 2, text, { facts: [{ label: "Client", value: "Nimbus" }], title: "Another title" }), "another title");
    expectApart(base, ask("b", 2, text, { facts: [{ label: "Client", value: "Nimbus" }], proactiveProposal: { id: "p-2" } }), "a field the rule does not know");
    const described = (id: string, at: number, description: string) => ask(id, at, text, { questionRequest: { version: 1, questions: [{ question: text, options: [{ label: "Approve", description }, { label: "Skip" }] }] } });
    expectApart(described("a", 1, "This week only"), described("b", 2, "Every week"), "an option's description");
  });

  it("keeps each argument under its name and in its place (D-20261212-104)", () => {
    const call = (id: string, at: number, toolInput: unknown, tool = "files_move") => ask(id, at, "Move the files?", { tool, toolInput: typeof toolInput === "string" ? toolInput : JSON.stringify(toolInput) });
    const base = call("a", 1, { from: "Alpha", to: "Beta", paths: ["one", "two"] });
    // Reason (seventh review): arguments written with other spacing, other
    // letter case and a space inside a value used to fold. The arguments
    // are now compared as the card carries them, so only the same text is
    // the same arguments.
    expect(alike(base, call("b", 2, { from: "Alpha", to: "Beta", paths: ["one", "two"] }))).toBe(true);
    expectApart(base, call("b", 2, '{ "from": " ALPHA ", "to": "beta", "paths": ["one", "two"] }'), "values in other letter case and with spaces");
    expectApart(base, call("b", 2, '{ "from": "Alpha", "to": "Beta", "paths": ["one", "two"] }'), "the same arguments with other spacing");
    expectApart(base, call("b", 2, { From: "Alpha", to: "Beta", paths: ["one", "two"] }), "a name in other letter case");
    expectApart(base, call("b", 2, { from: "Beta", to: "Alpha", paths: ["one", "two"] }), "values swapped between two names");
    expectApart(base, call("b", 2, { to: "Beta", from: "Alpha", paths: ["one", "two"] }), "names in another order");
    expectApart(base, call("b", 2, { from: "Alpha", to: "Beta", paths: ["two", "one"] }), "a list in another order");
    expectApart(base, call("b", 2, { from: "Alpha", to: "Beta", paths: ["one"] }), "a shorter list");
    expectApart(base, call("b", 2, { from: "Alpha", to: "Beta", paths: ["one", "two"], force: true }), "one argument more");
    expectApart(base, call("b", 2, { from: "Alpha", to: "Beta", paths: ["one", "two"] }, "files_copy"), "another tool");
    expectApart(base, ask("b", 2, "Move the files?", { tool: "files_move" }), "no arguments");
  });
});

// The generated cases (shared/waiting-card-groups.fixtures.ts): twelve
// sentence templates, six in English and six in French, with two or three
// named slots, each as a card with one, two and three questions and as a
// permission card. The same cases are read by the tests of the client
// lists (src/lib/waiting-card-face.test.ts).
const SETS = generatedCaseSets();
const NEAR_COUNT = 2892;
const FORM_WALK = 176;
const WALK_COUNT = { changes: 17424, apart: 16440, envelope: 984 };
const NEAR_COPIES: CasePair[] = SETS.flatMap((set) => set.nearCopies);
const REPEATS: CasePair[] = SETS.flatMap((set) => set.repeats);

const SURFACES = [
  { name: "the served list", group: (cards: CaseCard[]) => groupWaitingCards(cards.map(caseServedItem), servedWaitingFace).map((group) => groupMembers(group).map((item) => item.id.slice(4))) },
  { name: "the Inbox", group: (cards: CaseCard[]) => groupWaitingCards(cards.map(caseInboxRow), inboxWaitingFace).map((group) => groupMembers(group).map((row) => row.requestId.slice(4))) },
];

describe("the canonical key, on generated cards", () => {
  it("covers the same number of cases every run", () => {
    expect(SETS).toHaveLength(48);
    // Reason: the 96 copies in other letter case or with spaces around were
    // counted as repeats. They are near copies now, with ten more spellings
    // per card, and a repeat differs by the card's own envelope only.
    expect({ nearCopies: NEAR_COPIES.length, repeats: REPEATS.length }).toEqual({ nearCopies: NEAR_COUNT, repeats: 144 });
    // no near copy reads the same as its base, and every repeat does: the cases say what they claim
    for (const pair of NEAR_COPIES) expect(caseReads(pair.other), pair.name).not.toBe(caseReads(pair.base));
    for (const pair of REPEATS) expect(caseReads(pair.other), pair.name).toBe(caseReads(pair.base));
  });

  it("never groups a card with a near copy: a swap, one value, one option, the order of options, one question, the action, the tool, the bot or the conversation", () => {
    for (const surface of SURFACES) {
      for (const pair of NEAR_COPIES) {
        expect(surface.group([pair.base, pair.other]), `${surface.name}: ${pair.name}`).toEqual([["base"], ["other"]]);
        expect(surface.group([pair.other, pair.base]), `${surface.name}: ${pair.name}`).toEqual([["other"], ["base"]]);
      }
    }
    for (const pair of NEAR_COPIES) {
      const marked = withWaitingGroups([caseServedItem(pair.base), caseServedItem(pair.other)]);
      expect(marked.map((item) => item.groupHead), pair.name).toEqual([undefined, undefined]);
    }
  });

  it("groups a strict repeat under the newest, and the group shows what each member shows", () => {
    for (const surface of SURFACES) {
      for (const pair of REPEATS) {
        expect(surface.group([pair.base, pair.other]), `${surface.name}: ${pair.name}`).toEqual([["other", "base"]]);
        expect(surface.group([pair.other, pair.base]), `${surface.name}: ${pair.name}`).toEqual([["other", "base"]]);
      }
    }
    // Reason: the comparison lowered both sides. The face now shows each question and each choice as written.
    const shown = (face: WaitingCardFace) => face.questions.map((question) => ({ text: question.text, options: [...question.options] }));
    for (const pair of REPEATS) {
      const marked = withWaitingGroups([caseServedItem(pair.base), caseServedItem(pair.other)]);
      expect(marked.map((item) => item.groupHead), pair.name).toEqual(["req-other", undefined]);
      // every question and every choice of each member, read off the card by the rule, is what the case wrote
      for (const card of [pair.base, pair.other]) {
        expect(shown(servedWaitingFace(caseServedItem(card))), pair.name).toEqual(caseShows(card));
        expect(shown(inboxWaitingFace(caseInboxRow(card))), pair.name).toEqual(caseShows(card));
      }
      expect(caseShows(pair.other), pair.name).toEqual(caseShows(pair.base));
    }
  });

  it("groups a whole list exactly as a person would: the cards that read the same, and no other", () => {
    for (const set of SETS) {
      const cards = [set.base, ...set.repeats.map((pair) => pair.other), ...set.nearCopies.map((pair) => pair.other)]
        .map((card, index): CaseCard => ({ ...card, id: `c${index}`, at: 1_000 + index }));
      const byReading = new Map<string, string[]>();
      for (const card of cards) byReading.set(caseReads(card), [...(byReading.get(caseReads(card)) ?? []), card.id]);
      const expected = [...byReading.values()].map((ids) => [...ids].sort()).sort();
      for (const surface of SURFACES) {
        const groups = surface.group(cards);
        expect(groups.map((ids) => [...ids].sort()).sort(), `${surface.name}: ${set.name}`).toEqual(expected);
        // nothing is lost and nothing is listed twice
        expect(groups.flat().sort(), `${surface.name}: ${set.name}`).toEqual(cards.map((card) => card.id).sort());
        // the newest of a group is the visible card
        for (const ids of groups) expect(ids[0], set.name).toBe(`c${Math.max(...ids.map((id) => Number(id.slice(1))))}`);
      }
    }
  });

  it("answering resolves exactly the members, each through its own card, and ungrouping lists every card", () => {
    for (const set of SETS) {
      const cards = [set.base, ...set.repeats.map((pair) => pair.other), ...set.nearCopies.slice(0, 6).map((pair) => pair.other)]
        .map((card, index): CaseCard => ({ ...card, id: `c${index}`, at: 1_000 + index }))
        .map(caseServedItem);
      const groups = groupOf(cards);
      const ids = (list: readonly ServedWaitingItem[]) => list.map((item) => item.id);
      // open every group: each card is listed once, with its own id to answer
      const open = new Set(groups.map((group) => group.visible.id));
      expect(ids(listedWaitingCards(groups, open, (item) => item.id)).sort(), set.name).toEqual(ids(cards).sort());
      for (const group of groups) {
        const members = groupMembers(group);
        // answering every member leaves exactly the other cards, grouped as before
        const left = cards.filter((card) => !members.includes(card));
        expect(left).toHaveLength(cards.length - members.length);
        expect(groupOf(left), set.name).toEqual(groups.filter((other) => other !== group));
        // answering only the visible card answers that one card: the others stay open, the next newest shows
        const rest = groupOf(cards.filter((card) => card !== group.visible));
        expect(ids(rest.flatMap(groupMembers)).sort(), set.name).toEqual(ids(cards.filter((card) => card !== group.visible)).sort());
        if (group.folded.length > 0) {
          expect(rest.find((other) => other.visible === group.folded[0])?.folded, set.name).toEqual(group.folded.slice(1));
        }
      }
    }
  });
});

// The walk (shared/waiting-card-walk.fixtures.ts): a strict repeat of each
// generated card, then that repeat with ONE thing changed, at every name
// and every value the card carries, at every depth, inside the arguments
// too. No place is named by hand, so a place nobody thought of is walked
// like the others.
describe("the canonical key, on every one-step change of a card", () => {
  const WALKS = SETS.map((set) => ({ set, ...walkedRepeats(set.base) }));
  const served = (set: (typeof SETS)[number], other: CaseCard, message: Record<string, unknown>) => [caseServedItem(set.base), caseServedItemWith(other, message)];

  it("walks the same number of changes every run", () => {
    const cases = WALKS.flatMap((walk) => walk.cases);
    expect({ changes: cases.length, apart: cases.filter((each) => !each.same).length, envelope: cases.filter((each) => each.same).length }).toEqual(WALK_COUNT);
    // every card is walked in its arguments, its questions, its options and its envelope
    for (const walk of WALKS) {
      const names = walk.cases.map((each) => each.name);
      for (const part of ["card.toolInput: ", "card.requestId ", "card.expiresAt ", "card.facts.0.value ", "card.title ", "card.subtitle ", "card.askKey ", "card.tool "]) {
        expect(names.some((name) => name.startsWith(part)), `${walk.set.name}: ${part}`).toBe(true);
      }
      const asked = walk.set.base.shape === "question" ? "card.questionRequest.questions.0.options.0.label " : "card.options.0 ";
      expect(names.some((name) => name.startsWith(asked)), `${walk.set.name}: ${asked}`).toBe(true);
    }
  });

  it("keeps the repeat apart after any change that is not on the card's own envelope, on the served list, its group marks and the Inbox", () => {
    const grouped: string[] = [];
    for (const { set, other, cases } of WALKS) {
      for (const each of cases.filter((one) => !one.same)) {
        const items = served(set, other, each.message);
        const inbox = [caseInboxRow(set.base), caseInboxRowWith(other, each.message)];
        const apart = groupOf(items).length === 2 && groupOf([...items].reverse()).length === 2
          && withWaitingGroups(items).every((item) => item.groupHead === undefined)
          && groupWaitingCards(inbox, inboxWaitingFace).length === 2;
        if (!apart) grouped.push(`${set.name}: ${each.name}`);
      }
    }
    expect(grouped).toEqual([]);
  });

  it("still groups the repeat after a change to the card's own envelope, and only there", () => {
    const apart: string[] = [];
    for (const { set, other, cases } of WALKS) {
      for (const each of cases.filter((one) => one.same)) {
        const items = served(set, other, each.message);
        const inbox = [caseInboxRow(set.base), caseInboxRowWith(other, each.message)];
        const together = groupOf(items).length === 1
          && withWaitingGroups(items)[0]?.groupHead === "req-other" && withWaitingGroups(items)[1]?.groupHead === undefined
          && groupWaitingCards(inbox, inboxWaitingFace).length === 1;
        if (!together) apart.push(`${set.name}: ${each.name}`);
      }
    }
    expect(apart).toEqual([]);
  });

  it("answers one card of a group and leaves the others open, whatever the group", () => {
    // Answering takes one card out of the list. The cards left are the
    // same cards, still open, grouped by the same rule.
    for (const { set, other } of WALKS) {
      const third: CaseCard = { ...set.base, id: "third", at: 3_000 };
      const cards = [set.base, other, third].map((card) => caseServedItem(card));
      const [group] = groupOf(cards);
      expect(groupOf(cards), set.name).toHaveLength(1);
      expect(groupMembers(group!).map((item) => item.id), set.name).toEqual(["req-third", "req-other", "req-base"]);
      for (const answered of cards) {
        const left = cards.filter((card) => card !== answered);
        expect(groupOf(left).flatMap(groupMembers).map((item) => item.id).sort(), set.name).toEqual(left.map((item) => item.id).sort());
      }
    }
  });
});
