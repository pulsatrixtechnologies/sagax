// @ts-nocheck
/** replaceQueuedWorkerTurns (#1388). Pure move from server/index.ts. */
import { machineDeviceNameForThread, machineLog, machineTurnActivity } from "../workers.ts";
export type Host = Record<string, any>;

export function createReplaceQueuedWorkerTurns(getHost: () => Host): any {
function replaceQueuedWorkerTurns(next: DeviceQueuedTurn[]) {
  const host = getHost();

  const keyOf = (item: DeviceQueuedTurn) => `${item.deviceId}\0${item.userId}\0${item.messageId}\0${item.botId ?? ""}`;
  const prevByKey = new Map(host.queuedWorkerTurns.map((item) => [keyOf(item), item]));
  const prevPending = new Set(host.queuedWorkerTurns.filter((item) => !item.started).map(keyOf));
  // A turn that left the queue (taken) drops its waiting line so "busy" / "not
  // answering" does not linger once the computer has the turn.
  for (const [key, prev] of prevByKey) {
    if (next.some((item) => keyOf(item) === key && !item.started)) continue;
    if (prev.noticedMessageId) {
      const bot = prev.botId ? host.store.bot(prev.botId) : undefined;
      const threadId = host.locateChannelMessage(prev.messageId)?.threadId ?? bot?.threadId;
      if (threadId) host.store.removeMessage?.(threadId, prev.noticedMessageId);
    }
  }
  host.queuedWorkerTurns = next;
  for (const item of next) {
    if (item.botId) host.machineTurnBots.set(`${item.deviceId}\0${item.messageId}`, item.botId);
    if (item.started || prevPending.has(keyOf(item))) continue;
    host.turnBell.notify(item.deviceId, item.userId);
    // One line per hold, on the surface every hold shares (#6019). A computer
    // that is off is said so; a computer that is on answers in about a
    // second, so it stays quiet until the waiting sweep has something to say.
    machineLog("held", { device: item.deviceId, turn: item.messageId, bot: item.botId, online: machineOnline(host, item) ? 1 : 0 });
    if (machineOnline(host, item)) continue;
    const bot = item.botId ? host.store.bot(item.botId) : undefined;
    const threadId = host.locateChannelMessage(item.messageId)?.threadId ?? bot?.threadId;
    if (!threadId) continue;
    // one line per hold: the waiting sweep never repeats what the hold said
    item.noticedAt = Date.now();
    const deviceName = machineDeviceNameForThread({
      workers: host.registeredWorkers,
      deviceId: item.deviceId,
      userId: item.userId,
      botThreadId: bot?.threadId,
      threadId,
      hostUserId: bot?.host?.userId ?? item.userId,
    });
    const appended = host.store.appendMessage(threadId, {
      role: "bot",
      kind: "activity",
      ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
      tool: machineTurnActivity("offline", deviceName, false),
    });
    if (appended?.id) item.noticedMessageId = appended.id;
  }

}

/** Is that device's Sagax app answering right now? */
function machineOnline(host: Host, item: DeviceQueuedTurn): boolean {
  return (host.registeredWorkers as any[]).some((worker) => worker.online && worker.deviceId === item.deviceId && worker.userId === item.userId);
}
  return replaceQueuedWorkerTurns;
}
