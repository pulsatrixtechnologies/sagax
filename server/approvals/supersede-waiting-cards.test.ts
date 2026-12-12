import { describe, expect, it } from "vitest";
import type { Message } from "../store.ts";
import { waitingCardOpen } from "./waiting-card-skip.ts";
import {
  recordKeysOf,
  supersedeOlderWaiting,
  supersedeRaisedWaiting,
  type SupersedeHost,
} from "./supersede-waiting-cards.ts";
import { SUPERSEDED_QUESTION_EN, SUPERSEDED_QUESTION_FR, supersededAnswerRefusal } from "../../shared/superseded-card.ts";
import { liveDecisionRefusal } from "../../shared/live-approval.ts";
import { waitingItemsFrom } from "../../shared/waiting-items.ts";
import { recordKey, recordMarkdown } from "../../shared/record-cards.ts";
import type { AskFact } from "../../shared/ask-question.ts";

const BLOCK = { product: "tickets", kind: "time_block", id: "tb-1" };
const OTHER_BLOCK = { product: "tickets", kind: "time_block", id: "tb-2" };

function fact(id: string): AskFact {
  return { label: "Time", value: id, record: { product: "tickets", kind: "time_block", id } };
}

function row(over: {
  id: string;
  at: number;
  threadId?: string;
  botId?: string;
  question?: string;
  facts?: AskFact[];
  askKey?: string;
  routineId?: string;
  requestType?: "question" | "permission";
  answered?: string;
  recordText?: string;
  askTo?: { id: string; name: string };
  room?: { dm?: boolean; peopleDm?: boolean };
}): { threadId: string; message: Message } {
  const question = over.question ?? "How should I enter this missing time?";
  return {
    threadId: over.threadId ?? "run-a",
    message: {
      id: over.id,
      at: over.at,
      role: "bot",
      kind: "options",
      ...(over.recordText ? { recordText: over.recordText } : {}),
      from: { botId: over.botId ?? "bot-1", name: "Bot", color: "#000" },
      card: {
        title: "Your bot has a question",
        subtitle: question,
        options: ["Enter it", "Skip"],
        requestId: over.id,
        requestType: over.requestType ?? "question",
        questionRequest: { version: 1, questions: [{ question, options: [{ label: "Enter it" }, { label: "Skip" }] }] },
        ...(over.facts ? { facts: over.facts } : {}),
        ...(over.askKey ? { askKey: over.askKey } : {}),
        ...(over.askTo ? { askTo: over.askTo } : {}),
        ...(over.routineId ? { answerLearning: { routineId: over.routineId, kind: "time" } } : {}),
        ...(over.answered ? { answered: over.answered } : {}),
      },
    } as Message,
  };
}

function peopleOf(map: Record<string, string>) {
  return (_threadId: string, message: Message) => map[message.id] ?? "person-1";
}

function sweep(
  rows: Array<{ threadId: string; message: Message }>,
  raised: { threadId: string; message: Message },
  over: {
    botId?: string;
    personId?: string;
    routineId?: string | undefined;
    locale?: string;
    personOf?: (threadId: string, message: Message) => string;
    routineOf?: (threadId: string, message: Message) => string | undefined;
    roomOf?: (threadId: string) => { dm?: boolean; peopleDm?: boolean } | undefined;
  } = {},
) {
  return supersedeOlderWaiting({
    raised: {
      threadId: raised.threadId,
      messageId: raised.message.id,
      at: raised.message.at,
      botId: over.botId ?? raised.message.from?.botId ?? "bot-1",
      personId: over.personId ?? "person-1",
      ...(over.routineId !== undefined
        ? over.routineId ? { routineId: over.routineId } : {}
        : raised.message.card?.answerLearning?.routineId
          ? { routineId: raised.message.card.answerLearning.routineId }
          : {}),
      question: raised.message.card?.subtitle ?? "",
    },
    rows,
    botOf: (_threadId, message) => message.from?.botId ?? "",
    personOf: over.personOf ?? (() => "person-1"),
    routineOf: over.routineOf ?? ((_threadId, message) => message.card?.answerLearning?.routineId),
    roomOf: over.roomOf,
    patch: (threadId, messageId, card) => {
      const found = rows.find((entry) => entry.threadId === threadId && entry.message.id === messageId);
      if (found) found.message = { ...found.message, card };
    },
    locale: over.locale,
  });
}

/** The inbox badge and Today both count open request cards (not expired). */
function openRows(rows: Array<{ threadId: string; message: Message }>) {
  return rows.filter((entry) => entry.message.kind === "options" && waitingCardOpen(entry.message.card));
}

function todayCount(rows: Array<{ threadId: string; message: Message }>): number {
  const inbox = openRows(rows).map((entry) => ({
    key: `${entry.threadId}:${entry.message.card!.requestId}`,
    threadId: entry.threadId,
    requestId: entry.message.card!.requestId!,
    botId: entry.message.from?.botId ?? "bot-1",
    botName: "Bot",
    scope: "mine" as const,
    kind: (entry.message.card!.requestType === "permission" ? "permission" : "question") as "permission" | "question",
    at: entry.message.at,
    decidable: true,
    bulk: "question" as const,
    messageId: entry.message.id,
    message: entry.message,
  }));
  return waitingItemsFrom(inbox, 5_000).length;
}

describe("supersede waiting cards (M-20261210-023)", () => {
  const ticket = { label: "Ticket", value: "42", record: { product: "tickets", kind: "ticket", id: "42" } };
  const common = { routineId: "time-entry", facts: [ticket] };

  it.each([
    ["different actions", "block-a", "block-b", "Enter time?", "Enter time?", "run-b"],
    ["different questions", undefined, undefined, "Enter 09:00?", "Enter 11:00?", "run-b"],
    ["two asks in one run", "ticket", "ticket", "Enter 09:00?", "Enter 11:00?", "run-a"],
    ["one unkeyed ask", "block-a", undefined, "Enter time?", "Enter time?", "run-b"],
  ] as const)("keeps %s on one ticket", (_, firstKey, secondKey, firstText, secondText, threadId) => {
    const first = row({ ...common, id: "a", at: 1, askKey: firstKey, question: firstText });
    const second = row({ ...common, id: "b", at: 2, askKey: secondKey, question: secondText, threadId });
    expect(sweep([first, second], second).closedRequestIds).toEqual([]);
    expect(openRows([first, second])).toHaveLength(2);
  });

  it("keeps distinct records within a run even when their labels and keys coincide", () => {
    const first = row({ ...common, id: "a", at: 1, askKey: "time" });
    const other = { ...ticket, record: { ...ticket.record, id: "43" } };
    const second = row({ ...common, id: "b", at: 2, askKey: "time", facts: [other] });
    expect(sweep([first, second], second).closedRequestIds).toEqual([]);
  });

  it("keeps two room audiences separate even with a common routine and owner", () => {
    const first = row({ ...common, id: "a", at: 1, threadId: "room-1" });
    const second = row({ ...common, id: "b", at: 2, threadId: "room-2" });
    expect(sweep([first, second], second, { roomOf: () => ({ dm: false }) }).closedRequestIds).toEqual([]);
  });

  it("keeps a permission separate from a question with identical wording", () => {
    const first = row({ ...common, id: "a", at: 1, requestType: "permission" });
    const second = row({ ...common, id: "b", at: 2, threadId: "run-b" });
    expect(sweep([first, second], second).closedRequestIds).toEqual([]);
  });

  it.each([true, false])("keeps room-wide and private cards separate (private first %s)", (privateFirst) => {
    const askTo = { id: "person-1", name: "Ada" };
    const first = row({ ...common, id: "a", at: 1, ...(privateFirst ? { askTo } : {}) });
    const second = row({ ...common, id: "b", at: 2, ...(privateFirst ? {} : { askTo }) });
    expect(sweep([first, second], second, { roomOf: () => ({ dm: false }) }).closedRequestIds).toEqual([]);
    expect(openRows([first, second])).toHaveLength(2);
  });

  it("two runs of the same routine about the same time block leave one waiting card", () => {
    // The wording changes, so the action key establishes that this is the same ask.
    const first = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", askKey: "enter-tb-1", facts: [fact("tb-1")], question: "Enter the 09:00 block?" });
    const second = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", askKey: "enter-tb-1", facts: [fact("tb-1")], question: "The 09:00 block is still missing. How should I enter it?" });
    const rows = [first, second];
    const result = sweep(rows, second);
    expect(result.closedRequestIds).toEqual(["q1"]);
    expect(first.message.card).toMatchObject({ expired: true, options: [], answerNote: SUPERSEDED_QUESTION_EN, requestId: "q1" });
    expect(first.message.card?.answered).toBeUndefined();
    expect(waitingCardOpen(second.message.card)).toBe(true);
    expect(openRows(rows)).toHaveLength(1);
    expect(todayCount(rows)).toBe(1);
    expect(openRows(rows)[0]?.message.id).toBe("q2");
  });

  it("counts only the newest in the inbox badge and Today after three runs", () => {
    const rows = [1, 2, 3].map((at) => row({
      id: `q${at}`, at, threadId: `run-${at}`, routineId: "time-entry", facts: [fact("tb-1")],
    }));
    sweep(rows, rows[2]!);
    expect(openRows(rows).map((entry) => entry.message.id)).toEqual(["q3"]);
    expect(todayCount(rows)).toBe(1);
    expect(rows[0]?.message.card?.answerNote).toBe(SUPERSEDED_QUESTION_EN);
    expect(rows[1]?.message.card?.expired).toBe(true);
  });

  it("keeps cards about different time blocks", () => {
    const first = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", facts: [fact("tb-1")] });
    const second = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", facts: [fact(OTHER_BLOCK.id)] });
    const rows = [first, second];
    const result = sweep(rows, second);
    expect(result.closedRequestIds).toEqual([]);
    expect(openRows(rows)).toHaveLength(2);
    expect(todayCount(rows)).toBe(2);
  });

  it("treats a record link and a fact for the same block as one subject", () => {
    // The wording changes, so the action key establishes that this is the same ask.
    const link = recordMarkdown("09:00", BLOCK);
    const first = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", askKey: "enter-tb-1", question: `Enter ${link}?`, recordText: `Enter ${link}?` });
    const second = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", askKey: "enter-tb-1", facts: [fact("tb-1")], question: "Still missing." });
    expect(recordKeysOf(first.message)).toEqual([recordKey(BLOCK)]);
    expect(recordKeysOf(second.message)).toEqual([recordKey(BLOCK)]);
    const rows = [first, second];
    sweep(rows, second);
    expect(waitingCardOpen(first.message.card)).toBe(false);
    expect(openRows(rows).map((entry) => entry.message.id)).toEqual(["q2"]);
  });

  it("leaves another bot and another person untouched", () => {
    const otherBot = row({ id: "bot-b", at: 1, threadId: "run-b", botId: "bot-2", routineId: "time-entry", facts: [fact("tb-1")] });
    const otherPerson = row({ id: "person-b", at: 2, threadId: "run-p", routineId: "time-entry", facts: [fact("tb-1")] });
    const newest = row({ id: "q3", at: 3, threadId: "run-3", routineId: "time-entry", facts: [fact("tb-1")] });
    const rows = [otherBot, otherPerson, newest];
    sweep(rows, newest, { personOf: peopleOf({ "person-b": "person-2" }) });
    expect(waitingCardOpen(otherBot.message.card)).toBe(true);
    expect(waitingCardOpen(otherPerson.message.card)).toBe(true);
    expect(otherBot.message.card?.expired).toBeUndefined();
    expect(openRows(rows)).toHaveLength(3);
  });

  it("does not undo an answer the person already gave", () => {
    const answered = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", facts: [fact("tb-1")], answered: "answer" });
    const newest = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", facts: [fact("tb-1")] });
    const rows = [answered, newest];
    const result = sweep(rows, newest);
    expect(result.closedRequestIds).toEqual([]);
    expect(result.quiet).toBe(false);
    expect(answered.message.card?.answered).toBe("answer");
    expect(answered.message.card?.expired).toBeUndefined();
    expect(openRows(rows).map((entry) => entry.message.id)).toEqual(["q2"]);
  });

  it("refuses an answer on a superseded card and writes nothing", () => {
    const first = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", facts: [fact("tb-1")] });
    const second = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", facts: [fact("tb-1")] });
    sweep([first, second], second);
    const writes: string[] = [];
    const refusal = supersededAnswerRefusal(first.message.card);
    expect(refusal).toBe(SUPERSEDED_QUESTION_EN);
    if (!refusal) writes.push("engine");
    expect(writes).toEqual([]);
    expect(first.message.card?.answered).toBeUndefined();
    expect(liveDecisionRefusal(first.message.card)).toBe(SUPERSEDED_QUESTION_EN);
    expect(liveDecisionRefusal({ title: "Approval needed", subtitle: "Run a command", options: ["Allow", "Deny"], requestId: "aged", tool: "Bash", expired: true })).toBe("The request is no longer open.");
  });

  it("words the closed card in French and refuses with that sentence", () => {
    const first = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", facts: [fact("tb-1")] });
    const second = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", facts: [fact("tb-1")] });
    sweep([first, second], second, { locale: "fr-CA" });
    expect(first.message.card?.answerNote).toBe(SUPERSEDED_QUESTION_FR);
    expect(supersededAnswerRefusal(first.message.card)).toBe(SUPERSEDED_QUESTION_FR);
    expect(liveDecisionRefusal(first.message.card)).toBe(SUPERSEDED_QUESTION_FR);
  });

  it("does not ring again when the new question repeats one just closed", () => {
    const question = "How should I enter this missing time?";
    const first = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", facts: [fact("tb-1")], question });
    const second = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", facts: [fact("tb-1")], question: "  HOW should I enter this missing time? " });
    const result = sweep([first, second], second);
    expect(result.quiet).toBe(true);
    expect(result.closedRequestIds).toEqual(["q1"]);
  });

  it("still rings when the same block is asked in different words", () => {
    // The wording changes, so the action key establishes that this is the same ask.
    const first = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", askKey: "enter-tb-1", facts: [fact("tb-1")], question: "Enter the 09:00 block?" });
    const second = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", askKey: "enter-tb-1", facts: [fact("tb-1")], question: "The block is still empty." });
    expect(sweep([first, second], second).quiet).toBe(false);
    expect(waitingCardOpen(first.message.card)).toBe(false);
    expect(waitingCardOpen(second.message.card)).toBe(true);
  });

  it("keeps a card from another routine, and a chat card, even for the same block", () => {
    const otherRoutine = row({ id: "other", at: 1, threadId: "run-x", routineId: "payroll", facts: [fact("tb-1")] });
    const chat = row({ id: "chat", at: 2, threadId: "chat-1", facts: [fact("tb-1")] });
    const newest = row({ id: "q3", at: 3, threadId: "run-3", routineId: "time-entry", facts: [fact("tb-1")] });
    const rows = [otherRoutine, chat, newest];
    sweep(rows, newest);
    expect(waitingCardOpen(otherRoutine.message.card)).toBe(true);
    expect(waitingCardOpen(chat.message.card)).toBe(true);
    expect(openRows(rows)).toHaveLength(3);
  });

  it("in one conversation, the same question without a routine collapses, and another conversation stays", () => {
    const older = row({ id: "q1", at: 1, threadId: "chat-1", question: "Which report?" });
    const newer = row({ id: "q2", at: 2, threadId: "chat-1", question: "Which report?" });
    const elsewhere = row({ id: "q3", at: 3, threadId: "chat-2", question: "Which report?" });
    const rows = [older, newer, elsewhere];
    const result = sweep(rows, newer, { routineId: undefined });
    expect(result.quiet).toBe(true);
    expect(waitingCardOpen(older.message.card)).toBe(false);
    expect(waitingCardOpen(newer.message.card)).toBe(true);
    expect(waitingCardOpen(elsewhere.message.card)).toBe(true);
  });

  it("collapses the same ask key when the card names no record", () => {
    const older = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", askKey: "item-9", question: "First wording" });
    const newer = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", askKey: "item-9", question: "Second wording" });
    const rows = [older, newer];
    expect(sweep(rows, newer).quiet).toBe(false);
    expect(openRows(rows).map((entry) => entry.message.id)).toEqual(["q2"]);
  });

  it("closes an approval card about the same record", () => {
    // The wording changes, so the action key establishes that this is the same ask.
    const older = row({ id: "a1", at: 1, threadId: "run-1", routineId: "time-entry", askKey: "enter-tb-1", requestType: "permission", facts: [fact("tb-1")], question: "Allow the time entry?" });
    const newer = row({ id: "a2", at: 2, threadId: "run-2", routineId: "time-entry", askKey: "enter-tb-1", requestType: "permission", facts: [fact("tb-1")], question: "Allow the time entry again?" });
    const rows = [older, newer];
    sweep(rows, newer);
    expect(older.message.card?.expired).toBe(true);
    expect(older.message.card?.requestType).toBe("permission");
    expect(openRows(rows).map((entry) => entry.message.id)).toEqual(["a2"]);
    expect(todayCount(rows)).toBe(1);
  });

  it("closes through the raise host, including a routine known only from its run, and does not ring a repeat", () => {
    const older = row({ id: "q1", at: 1, threadId: "run-1", facts: [fact("tb-1")], question: "How should I enter this missing time?" });
    const newer = row({ id: "q2", at: 2, threadId: "run-2", facts: [fact("tb-1")], question: "How should I enter this missing time?" });
    const rows = [older, newer];
    const forgotten: string[] = [];
    const host: SupersedeHost = {
      openRequestCardRows: () => rows,
      botForApproval: (_threadId, message) => ({ id: message.from?.botId }),
      cardAnswererId: () => "person-1",
      routines: { runForThread: () => ({ routineId: "time-entry" }) },
      store: {
        patchMessage: (threadId, messageId, patch) => {
          const found = rows.find((entry) => entry.threadId === threadId && entry.message.id === messageId);
          if (found) found.message = { ...found.message, card: patch.card };
        },
      },
      askMessageByRequest: { delete: (key) => { forgotten.push(key); } },
    };
    const raised = supersedeRaisedWaiting(host, {
      threadId: "run-2",
      messageId: "q2",
      at: 2,
      botId: "bot-1",
      personId: "person-1",
      routineId: "time-entry",
      question: "How should I enter this missing time?",
      locale: "en",
    });
    expect(raised.quiet).toBe(true);
    expect(raised.replaced).toBe(true);
    expect(older.message.card?.expired).toBe(true);
    expect(forgotten).toEqual(["run-1:q1"]);
    expect(openRows(rows).map((entry) => entry.message.id)).toEqual(["q2"]);
    expect(todayCount(rows)).toBe(1);
  });

  it("leaves another person's addressed room card waiting on the same record", () => {
    const room = () => ({ dm: false, peopleDm: false });
    const addressed = row({ id: "to-a", at: 1, threadId: "room-1", routineId: "time-entry", facts: [fact("tb-1")], askTo: { id: "person-1", name: "A" } });
    const toB = row({ id: "to-b", at: 2, threadId: "room-1", routineId: "time-entry", facts: [fact("tb-1")], askTo: { id: "person-2", name: "B" } });
    const rows = [addressed, toB];
    const result = supersedeOlderWaiting({
      raised: { threadId: "room-1", messageId: "to-b", at: 2, botId: "bot-1", personId: "person-2", routineId: "time-entry", question: toB.message.card!.subtitle ?? "" },
      rows,
      botOf: (_threadId, message) => message.from?.botId ?? "",
      personOf: peopleOf({ "to-a": "person-1" }),
      routineOf: (_threadId, message) => message.card?.answerLearning?.routineId,
      roomOf: room,
      patch: (threadId, messageId, card) => {
        const found = rows.find((entry) => entry.threadId === threadId && entry.message.id === messageId);
        if (found) found.message = { ...found.message, card };
      },
    });
    expect(result.closedRequestIds).toEqual([]);
    expect(waitingCardOpen(addressed.message.card)).toBe(true);
    expect(waitingCardOpen(toB.message.card)).toBe(true);
  });

  it("closes the same person's addressed room card, and an addressed card about another record stays", () => {
    const room = () => ({ dm: false, peopleDm: false });
    const older = row({ id: "to-a1", at: 1, threadId: "room-1", routineId: "time-entry", facts: [fact("tb-1")], askTo: { id: "person-1", name: "A" } });
    const other = row({ id: "to-a2", at: 2, threadId: "room-1", routineId: "time-entry", facts: [fact(OTHER_BLOCK.id)], askTo: { id: "person-1", name: "A" } });
    const newest = row({ id: "to-a3", at: 3, threadId: "room-1", routineId: "time-entry", facts: [fact("tb-1")], askTo: { id: "person-1", name: "A" } });
    const rows = [older, other, newest];
    const result = supersedeOlderWaiting({
      raised: { threadId: "room-1", messageId: "to-a3", at: 3, botId: "bot-1", personId: "person-1", routineId: "time-entry", question: newest.message.card!.subtitle ?? "" },
      rows,
      botOf: (_threadId, message) => message.from?.botId ?? "",
      personOf: () => "person-1",
      routineOf: (_threadId, message) => message.card?.answerLearning?.routineId,
      roomOf: room,
      patch: (threadId, messageId, card) => {
        const found = rows.find((entry) => entry.threadId === threadId && entry.message.id === messageId);
        if (found) found.message = { ...found.message, card };
      },
    });
    expect(result.closedRequestIds).toEqual([older.message.card!.requestId]);
    expect(waitingCardOpen(older.message.card)).toBe(false);
    expect(waitingCardOpen(other.message.card)).toBe(true);
    expect(waitingCardOpen(newest.message.card)).toBe(true);
  });

  it("ignores an address on a card that is not in a room", () => {
    const first = row({ id: "q1", at: 1, threadId: "chat-1", routineId: "time-entry", facts: [fact("tb-1")], askTo: { id: "person-1", name: "A" } });
    const second = row({ id: "q2", at: 2, threadId: "chat-1", routineId: "time-entry", facts: [fact("tb-1")], askTo: { id: "person-2", name: "B" } });
    const rows = [first, second];
    const result = supersedeOlderWaiting({
      raised: { threadId: "chat-1", messageId: "q2", at: 2, botId: "bot-1", personId: "person-1", routineId: "time-entry", question: second.message.card!.subtitle ?? "" },
      rows,
      botOf: (_threadId, message) => message.from?.botId ?? "",
      personOf: () => "person-1",
      routineOf: (_threadId, message) => message.card?.answerLearning?.routineId,
      roomOf: () => undefined,
      patch: (threadId, messageId, card) => {
        const found = rows.find((entry) => entry.threadId === threadId && entry.message.id === messageId);
        if (found) found.message = { ...found.message, card };
      },
    });
    expect(result.closedRequestIds).toEqual([first.message.card!.requestId]);
  });

  it("reports that a card was closed, so the stale banner is replaced", () => {
    const older = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", facts: [fact("tb-1")] });
    const newest = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", facts: [fact("tb-1")] });
    const rows = [older, newest];
    expect(sweep(rows, newest).replaced).toBe(true);
    const alone = [row({ id: "q9", at: 9, threadId: "run-9", routineId: "other", facts: [fact("tb-9")] })];
    expect(sweep(alone, alone[0]!).replaced).toBe(false);
  });

  it("reads the record link a question text carries (a card's text never holds one)", () => {
    // The wording changes, so the action key establishes that this is the same ask.
    const link = recordMarkdown("09:00", BLOCK);
    const first = row({ id: "q1", at: 1, threadId: "run-1", routineId: "time-entry", askKey: "enter-tb-1", question: `Enter ${link}?` });
    const second = row({ id: "q2", at: 2, threadId: "run-2", routineId: "time-entry", askKey: "enter-tb-1", facts: [fact("tb-1")], question: "Still missing." });
    expect(recordKeysOf(first.message)).toEqual([recordKey(BLOCK)]);
    expect(recordKeysOf(second.message)).toEqual([recordKey(BLOCK)]);
    const rows = [first, second];
    sweep(rows, second);
    expect(waitingCardOpen(first.message.card)).toBe(false);
    expect(first.message.recordText).toBeUndefined();
  });
});
