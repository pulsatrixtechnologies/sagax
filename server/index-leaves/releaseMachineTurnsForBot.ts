// @ts-nocheck
/** releaseMachineTurnsForBot (#6019): when a bot leaves its computer for the
 * organization server, every turn still waiting there fails with a line. */
import { machineLog, machineTurnActivity } from "../workers.ts";
export type Host = Record<string, any>;

export function createReleaseMachineTurnsForBot(getHost: () => Host): any {
function releaseMachineTurnsForBot(botId: string) {
  const host = getHost();
  const bot = host.store.bot(botId);
  const held = host.queuedWorkerTurns.filter((item) => item.botId === botId && !item.started);
  const tool = machineTurnActivity("hostMoved", undefined, false);
  for (const item of held) {
    const threadId = host.locateChannelMessage(item.messageId)?.threadId
      ?? host.machineTurnDone.get(item.messageId)?.threadId
      ?? bot?.threadId;
    if (threadId) {
      host.store.appendMessage(threadId, {
        role: "bot",
        kind: "activity",
        ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
        tool,
      });
    }
    if (host.machineTurnDone.has(item.messageId)) {
      host.finishMachineTurn(item.messageId, { ok: false, text: tool.name });
    } else {
      host.queuedWorkerTurns = host.queuedWorkerTurns.filter((row) => row.messageId !== item.messageId || row.botId !== botId);
      host.forgetInflight(item.messageId);
      if (threadId && bot) host.store.setTaskActivity(bot.id, threadId, "idle");
    }
    machineLog("failed", { turn: item.messageId, bot: botId, code: "host_moved" });
  }
  // Also settle 1:1 holds already marked done-waiting but not finished.
  for (const [messageId, row] of host.machineTurnDone.entries()) {
    if (row.botId !== botId) continue;
    if (held.some((item) => item.messageId === messageId)) continue;
    host.store.appendMessage(row.threadId, {
      role: "bot",
      kind: "activity",
      ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
      tool,
    });
    host.finishMachineTurn(messageId, { ok: false, text: tool.name });
    machineLog("failed", { turn: messageId, bot: botId, code: "host_moved" });
  }
}
  return releaseMachineTurnsForBot;
}
