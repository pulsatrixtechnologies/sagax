// @ts-nocheck
/** noticeMachineWaits (#6019): a turn held for a computer that never took it
 * says so in its conversation, once, naming that computer. */
import { machineDeviceName, machineLog, machineTurnNote, machineTurnWaits } from "../workers.ts";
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
    const answering = (host.registeredWorkers as any[]).some((worker) => worker.online && worker.deviceId === row.deviceId && worker.userId === row.userId);
    machineLog(answering ? "notTaken" : "notTakenOffline", { device: row.deviceId, turn: row.messageId, bot: row.botId });
    host.store.appendMessage(threadId, {
      role: "bot",
      kind: "activity",
      ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
      tool: { name: machineTurnNote("notTaken", machineDeviceName(host.registeredWorkers, row.deviceId, row.userId)), ok: false }
    });
  }

}
  return noticeMachineWaits;
}
