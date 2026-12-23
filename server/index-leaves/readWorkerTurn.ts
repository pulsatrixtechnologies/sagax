// @ts-nocheck
/** readWorkerTurn (#1388). Pure move from server/index.ts. */
import { unprovenLineText } from "../messages/written-by.ts";
import { workerKey } from "../worker-lifecycle.ts";
import {
  deviceHasModel,
  deviceLacksModel,
  machineDeviceNameForThread,
  machineLog,
  machineTurnActivity,
} from "../workers.ts";
export type Host = Record<string, any>;

export function createReadWorkerTurn(getHost: () => Host): any {
function readWorkerTurn(input: {
  deviceId: string;
  userId: string;
  messageId: string;
  botId?: string;
  /** Skip the model-on-computer check (a failed write must still settle). */
  allowMissingModel?: boolean;
}): WorkerTurnView | { status: number; error: string } | null {
  const host = getHost();
  const { machineApprovals } = host;

  const queued = host.queuedWorkerTurns.some((item) => item.messageId === input.messageId && item.deviceId === input.deviceId && item.userId === input.userId && (!input.botId || item.botId === input.botId));
  const inflight = (host.inflightWorkerTurns.get(workerKey(input)) ?? []).includes(input.messageId);
  if (!queued && !inflight && !host.machineTurnDone.has(input.messageId)) return null;
  const held = host.machineTurnDone.get(input.messageId);
  const remembered = host.machineTurnBots.get(`${input.deviceId}\0${input.messageId}`);
  const bot = host.machineBotFrom(input.botId) ?? host.machineBotFrom(held?.botId) ?? host.machineBotFrom(remembered);
  let threadId = held?.threadId ?? host.locateChannelMessage(input.messageId)?.threadId ?? null;
  if (!threadId && bot) {
    for (const task of host.store.tasks(bot.id)) {
      if (host.store.messagesFor(task.threadId).some((message) => message.id === input.messageId)) {
        threadId = task.threadId;
        break;
      }
    }
  }
  if (!bot || !threadId) return { status: 404, error: "no such turn" };
  if (bot.host?.kind !== "machine" || bot.host.deviceId !== input.deviceId || bot.host.userId !== input.userId) {
    return { status: 403, error: "forbidden" };
  }
  // A bot keeps its model when that computer's engines change. The person then
  // gets a reason instead of a turn that stops on that computer for nothing
  // (#6019): the model its list names, and this one, no longer agree.
  const selection = bot.modelSelection;
  if (!input.allowMissingModel && selection?.instanceId && selection.model &&
    deviceLacksModel(host.registeredWorkers, input.deviceId, input.userId, selection.instanceId, selection.model)) {
    const deviceName = machineDeviceNameForThread({
      workers: host.registeredWorkers,
      deviceId: input.deviceId,
      userId: input.userId,
      botThreadId: bot.threadId,
      threadId,
      hostUserId: bot.host?.userId,
    });
    const tool = machineTurnActivity("modelNotHere", deviceName, false, { model: selection.model });
    const from = { botId: bot.id, name: bot.name, color: bot.color };
    host.store.appendMessage(threadId, { role: "bot", kind: "activity", from, tool });
    // Settle server-side: a failed write used to hit the same 409 and stay silent.
    if (host.machineTurnDone.has(input.messageId)) {
      host.finishMachineTurn(input.messageId, { ok: false, text: tool.name });
    } else {
      host.queuedWorkerTurns = host.queuedWorkerTurns.filter((item) => item.messageId !== input.messageId);
      host.forgetInflight(input.messageId);
      host.store.setTaskActivity(bot.id, threadId, "idle");
    }
    machineLog("turnRefused", { device: input.deviceId, turn: input.messageId, status: 409, code: "model_not_here" });
    return { status: 409, error: tool.name };
  }
  const messages = host.store.messagesFor(threadId);
  const current = messages.find((message) => message.id === input.messageId);
  const prompt = (current?.text ?? host.machinePrompts.get(input.messageId) ?? "").slice(0, 100_000);
  const history = messages.filter((message) => message.kind === "text" && message.text && message.id !== input.messageId).slice(-12).map((message) => ({
    role: message.role === "user" ? "user" as const : "assistant" as const,
    text: message.application ? unprovenLineText(message.text!.slice(0, 4_000), message.application) : message.text!.slice(0, 4_000)
  }));
  const approvals = [...machineApprovals.values()].filter((row) => row.threadId === threadId).map((row) => ({
    requestId: row.requestId,
    tool: row.tool,
    summary: row.summary,
    ...(row.behavior ? { behavior: row.behavior } : {}),
    ...(row.message ? { message: row.message } : {})
  }));
  // Prefer the conversation's model when that computer has it; otherwise the bot's.
  const taskModel = host.store.taskByThread?.(bot.id, threadId)?.modelSelection;
  const model = taskModel?.instanceId && taskModel?.model && !taskModel.auto &&
    deviceHasModel(host.registeredWorkers, input.deviceId, input.userId, taskModel.instanceId, taskModel.model)
    ? taskModel
    : bot.modelSelection;
  return {
    messageId: input.messageId,
    botId: bot.id,
    threadId,
    prompt,
    model,
    bot: { id: bot.id, name: bot.name, ...(bot.soul ? { soul: bot.soul.slice(0, 8_000) } : {}) },
    history,
    approvals
  };

}
  return readWorkerTurn;
}
