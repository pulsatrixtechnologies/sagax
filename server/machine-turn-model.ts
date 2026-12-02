// A bot that runs on a person's computer can only run a model that computer
// published. A conversation keeps the model it used before the bot moved to
// that computer (the organization's Claude, or Auto), so its next turn would
// run another model than the one the conversation shows, with nothing said
// about it (#6019). The conversation follows the bot's model, and says so.
import {
  deviceLacksModel,
  machineDeviceNameForThread,
  machineLog,
  machineTurnActivity,
  type Worker,
} from "./workers.ts";

export interface HostModelStore {
  taskByThread(botId: string, threadId: string): { modelSelection?: { instanceId?: string; model?: string; auto?: boolean } } | undefined;
  followBotModel(botId: string, threadIds: readonly string[], reset?: (from: any, to: any) => object): string[];
  appendMessage(threadId: string, row: Record<string, unknown>): unknown;
}

/** Moves one conversation onto the model its bot's computer has, when its own
 * model cannot run there. Returns whether the conversation moved. */
export function followHostModel(input: {
  store: HostModelStore;
  bot: { id: string; name: string; threadId?: string; modelSelection?: { instanceId?: string; model?: string; auto?: boolean } };
  threadId: string;
  workers: Worker[];
  host: { kind: "machine"; userId: string; deviceId: string };
  hostedModels?: { resetTask: (from: any, to: any) => object };
}): boolean {
  const own = input.store.taskByThread(input.bot.id, input.threadId)?.modelSelection;
  if (!own) return false;
  // Auto is never a model a computer publishes: always move.
  // Unknown (no worker, or no published list) is not missing: leave alone.
  // Only a published list that lacks this model moves the conversation.
  if (own.auto !== true) {
    if (!own.instanceId || !own.model) return false;
    if (!deviceLacksModel(input.workers, input.host.deviceId, input.host.userId, own.instanceId, own.model)) {
      return false;
    }
  }
  const moved = input.store.followBotModel(input.bot.id, [input.threadId],
    (from: any, to: any) => input.hostedModels?.resetTask(from, to) ?? {});
  if (!moved.length) return false;
  const deviceName = machineDeviceNameForThread({
    workers: input.workers,
    deviceId: input.host.deviceId,
    userId: input.host.userId,
    botThreadId: input.bot.threadId,
    threadId: input.threadId,
    hostUserId: input.host.userId,
  });
  const mine = input.bot.modelSelection?.model ?? "its own model";
  input.store.appendMessage(input.threadId, {
    role: "bot",
    kind: "activity",
    tool: machineTurnActivity("modelFollow", deviceName, true, {
      model: own.model || "auto",
      botName: input.bot.name,
      mine,
    }),
  });
  machineLog("modelFollow", { device: input.host.deviceId, bot: input.bot.id });
  return true;
}
