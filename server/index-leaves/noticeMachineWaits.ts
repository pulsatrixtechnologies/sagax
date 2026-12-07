// @ts-nocheck
/** noticeMachineWaits (#6019): a turn held for a computer that never took it
 * says so in its conversation, once. A computer busy with another turn says
 * that instead of "not answering". */
import { workerKey } from "../worker-lifecycle.ts";
import { machineDeviceNameForThread, machineLog, machineTurnActivity, machineTurnWaits } from "../workers.ts";
export type Host = Record<string, any>;

export function createNoticeMachineWaits(getHost: () => Host): any {
function noticeMachineWaits(now = Date.now()) {
  const host = getHost();

  for (const row of host.queuedWorkerTurns) {
    if (!machineTurnWaits(row, now)) continue;
    // once per hold: the line never repeats while the row waits
    row.noticedAt = now;
    const bot = row.botId ? host.store.bot(row.botId) : undefined;
    const threadId = host.locateChannelMessage(row.messageId)?.threadId ?? bot?.threadId;
    if (!threadId) continue;
    const inflight = host.inflightWorkerTurns?.get(workerKey(row)) ?? [];
    const busy = inflight.some((id: string) => id !== row.messageId);
    const answering = (host.registeredWorkers as any[]).some((worker) => worker.online && worker.deviceId === row.deviceId && worker.userId === row.userId);
    const stage = busy ? "busy" : "notTaken";
    machineLog(busy ? "busy" : answering ? "notTaken" : "notTakenOffline", { device: row.deviceId, turn: row.messageId, bot: row.botId });
    const deviceName = machineDeviceNameForThread({
      workers: host.registeredWorkers,
      deviceId: row.deviceId,
      userId: row.userId,
      botThreadId: bot?.threadId,
      threadId,
      hostUserId: bot?.host?.userId ?? row.userId,
    });
    const appended = host.store.appendMessage(threadId, {
      role: "bot",
      kind: "activity",
      ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
      tool: machineTurnActivity(stage, deviceName, false),
    });
    if (appended?.id) row.noticedMessageId = appended.id;
  }

}
  return noticeMachineWaits;
}
