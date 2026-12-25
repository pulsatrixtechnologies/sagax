import { expect, it, vi } from "vitest";
import { queuedLineMarks } from "../messages/written-by.ts";
import { cancelSteeredMessage, queueSteeredMessage } from "../turns/steer-queue.ts";
import { createBotsMessagesQueueSteerRoutes } from "./bots-messages-queue.ts";
import type { RouteContext } from "./table.ts";

/** Steer pressed on a queued line, with the turn under way ready to take it. */
async function steer(threadId: string, queueId: string, outcome = "steered") {
  const bot = { id: "nimbus", threadId, busy: true };
  const json = vi.fn();
  const appendMessage = vi.fn((_thread: string, line: Record<string, unknown>) => ({ id: `line-${appendMessage.mock.calls.length}`, at: 1, ...line }));
  await createBotsMessagesQueueSteerRoutes({
    requirePinnedClientThread: () => {}, requestedTaskBot: () => bot, clearUnattended: () => {}, drainQueuedSends: () => {},
    store: { projectBotForTask: () => bot, taskByThread: () => ({}), appendMessage, setTaskAskedAt: () => {} },
    runningTurnInstance: () => ({ adapter: { capabilities: { queueing: true }, steer: async () => outcome } }),
    botmailConfined: { mayJoin: () => true, joining: () => () => {} }, handoffs: { current: () => undefined, steered: () => {} },
  })({ method: "POST", path: `/api/bots/${bot.id}/queue/${queueId}/steer`, auth: { kind: "session" }, readBody: async () => ({ threadId }), json } as unknown as RouteContext);
  return { reply: json.mock.calls[0]![2], lines: appendMessage.mock.calls.map(([, line]) => line) };
}

it.each(["steered", "indeterminate"])("every queued line that joins the running turn keeps its own marks (%s)", async (outcome) => {
  const threadId = `t-marks-${outcome}`;
  const items = [
    { confined: true as const, unattended: true, peerAsk: { botId: "atlas", name: "Atlas", unattended: true } },
    { typed: false, pressedOn: { threadId, messageId: "m-1" } },
    { typed: true },
    {},
  ];
  const queued = items.map((item, index) => queueSteeredMessage("nimbus", threadId, `Line ${index}`, item));
  const { reply, lines } = await steer(threadId, queued[0]!.id, outcome);
  expect(reply).toMatchObject({ ok: true, steered: true, queueIds: queued.map((item) => item.id) });
  expect(lines[0]).toMatchObject({ text: "Line 0", steered: true, confinedOpening: true });
  const marks = lines.map((line) => Object.fromEntries(["typed", "pressedOn", "confinedOpening", "provenance"].filter((mark) => mark in line).map((mark) => [mark, line[mark]])));
  expect(marks, "the marks a drained queue writes").toEqual(items.map((item) => queuedLineMarks(item)));
  expect(cancelSteeredMessage("nimbus", queued[0]!.id, threadId), "no longer queued").toBe(false);
});
