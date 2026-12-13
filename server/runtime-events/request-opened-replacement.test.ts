import { expect, it, vi } from "vitest";
import type { Message } from "../store.ts";
import { pushesForFrame } from "../push/frames.ts";
import { buildApnsRequest } from "../push/payload.ts";
import { presentRequestOpened } from "./request-opened-present.ts";

vi.mock("../decision-log.ts", () => ({ appendDecision: vi.fn() }));

// D-20261213-013: even an exact repeat keeps its own address and remains open.
it.each([[true, true], [true, false], [false, true], [false, false]])("keeps both requests (repeat %s, same thread %s)", (repeat, sameThread) => {
  const asker = { id: "bot", name: "Ada" };
  const rows: { threadId: string; message: Message }[] = [];
  const notify = vi.fn();
  const host = {
    notify,
    askMessageByRequest: new Map(),
    cardAnswererId: () => "person",
    botForApproval: () => asker,
    openRequestCardRows: () => rows,
    routines: { runForThread: () => ({ routineId: "time" }) },
    store: {
      messagesFor: (id: string) => rows.filter(row => row.threadId === id).map(row => row.message),
      patchMessage: (id: string, messageId: string, patch: Partial<Message>) =>
        Object.assign(rows.find(row => row.threadId === id && row.message.id === messageId)!.message, patch),
      taskByThread: vi.fn(), setTaskActivity: vi.fn(),
    },
    originApprovals: { notificationFor: (threadId: string, messageId: string) => ({
      threadId, messageId, requestId: rows.find(row => row.message.id === messageId)!.message.card!.requestId,
    }) },
    pendingExpireDaysForThread: vi.fn(), pendingApprovalExpiresAt: () => null,
    routineApprovalWaitMs: vi.fn(), languageOfPerson: () => "en", showWaitingOnPersonChip: vi.fn(),
  };
  for (const at of [1, 2]) {
    const threadId = sameThread ? "run-1" : "run-" + at;
    const pushMessage = (data: Message) => {
      const message = { ...data, id: "card-" + at, at };
      rows.push({ threadId, message });
      return message;
    };
    const summary = at === 1 || repeat ? "Enter time?" : "Still enter this block?";
    const choices = ["Enter", "Skip"];
    presentRequestOpened({
      threadId, requestId: "ask-" + at, harnessAsk: true, askCard: { askKey: "block-1" },
      summary, choices, questions: [{ question: summary, options: choices.map(label => ({ label })) }],
    }, { pushMessage, bot: asker }, host, { asker, permission: false, cardAnswerer: "person" });
  }
  expect(rows.map(row => row.message.card?.expired)).toEqual([undefined, undefined]);
  expect(host.askMessageByRequest.size).toBe(2);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify.mock.calls[0]?.[0].silent).toBeUndefined();
  const notification = notify.mock.calls[1]?.[0];
  expect(notification).toMatchObject({ requestId: "ask-2", cardId: "card-2", choices: ["Enter", "Skip"] });
  const [message] = pushesForFrame({ kind: "notify", notification }, {
    notificationPeople: () => ["person"], muted: () => false,
    achievementNotifications: () => false, achievementName: () => undefined, now: () => 2,
  });
  expect(message).toMatchObject({ requestId: "ask-2", cardId: "card-2" });
  const body = JSON.parse(buildApnsRequest({ message: message!, bundleId: "app", nowMs: 2 }).body);
  expect(body).toMatchObject({ requestId: "ask-2", cardId: "card-2", choices: ["Enter", "Skip"] });
  expect(body.aps.sound).toBe(repeat && sameThread ? undefined : "default");
  expect(body.aps.alert).toBeDefined();
});
