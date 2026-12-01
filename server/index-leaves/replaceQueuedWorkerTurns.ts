// @ts-nocheck
/** replaceQueuedWorkerTurns (#1388). Pure move from server/index.ts. */
import { machineDeviceName, machineLog, machineTurnNote } from "../workers.ts";
export type Host = Record<string, any>;

export function createReplaceQueuedWorkerTurns(getHost: () => Host): any {
function replaceQueuedWorkerTurns(next: DeviceQueuedTurn[]) {
  const host = getHost();

  const keyOf = (item: DeviceQueuedTurn) => `${item.deviceId}\0${item.userId}\0${item.messageId}\0${item.botId ?? ""}`;
  const prev = new Set(host.queuedWorkerTurns.filter((item) => !item.started).map(keyOf));
  host.queuedWorkerTurns = next;
  for (const item of next) {
    if (item.botId) host.machineTurnBots.set(`${item.deviceId}\0${item.messageId}`, item.botId);
    if (item.started || prev.has(keyOf(item))) continue;
    host.turnBell.notify(item.deviceId, item.userId);
    // One line per hold, on the surface every hold shares (#6019). A computer
    // that is off is said so by name; a computer that is on answers in about a
    // second, so it stays quiet until the waiting sweep has something to say.
    machineLog("held", { device: item.deviceId, turn: item.messageId, bot: item.botId, online: machineOnline(host, item) ? 1 : 0 });
    if (machineOnline(host, item)) continue;
    const bot = item.botId ? host.store.bot(item.botId) : undefined;
    const threadId = host.locateChannelMessage(item.messageId)?.threadId ?? bot?.threadId;
    if (!threadId) continue;
    // one line per hold: the waiting sweep never repeats what the hold said
    item.noticedAt = Date.now();
    host.store.appendMessage(threadId, {
      role: "bot",
      kind: "activity",
      ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
      tool: { name: machineTurnNote("offline", machineDeviceName(host.registeredWorkers, item.deviceId, item.userId)), ok: false }
    });
  }

}

/** Is that device's Sagax app answering right now? */
function machineOnline(host: Host, item: DeviceQueuedTurn): boolean {
  return (host.registeredWorkers as any[]).some((worker) => worker.online && worker.deviceId === item.deviceId && worker.userId === item.userId);
}
  return replaceQueuedWorkerTurns;
}
