// A bot that runs on a person's computer can only run a model that computer
// published. A conversation keeps the model it used before the bot moved to
// that computer (the organization's Claude, or Auto), so its next turn would
// run another model than the one the conversation shows, with nothing said
// about it (#6019). The conversation follows the bot's model, and says so.
import { deviceHasModel, machineDeviceName, machineLog, type Worker } from "./workers.ts";

export interface HostModelStore {
  taskByThread(botId: string, threadId: string): { modelSelection?: { instanceId?: string; model?: string; auto?: boolean } } | undefined;
  followBotModel(botId: string, threadIds: readonly string[], reset?: (from: any, to: any) => object): string[];
  appendMessage(threadId: string, row: Record<string, unknown>): unknown;
}

/** Moves one conversation onto the model its bot's computer has, when its own
 * model cannot run there. Returns whether the conversation moved. */
export function followHostModel(input: {
  store: HostModelStore;
  bot: { id: string; name: string; modelSelection?: { instanceId?: string; model?: string; auto?: boolean } };
  threadId: string;
  workers: Worker[];
  host: { kind: "machine"; userId: string; deviceId: string };
  hostedModels?: { resetTask: (from: any, to: any) => object };
}): boolean {
  const own = input.store.taskByThread(input.bot.id, input.threadId)?.modelSelection;
  if (!own) return false;
  if (own.auto !== true && own.instanceId && own.model &&
    deviceHasModel(input.workers, input.host.deviceId, input.host.userId, own.instanceId, own.model)) return false;
  const moved = input.store.followBotModel(input.bot.id, [input.threadId],
    (from: any, to: any) => input.hostedModels?.resetTask(from, to) ?? {});
  if (!moved.length) return false;
  const deviceName = machineDeviceName(input.workers, input.host.deviceId, input.host.userId);
  const mine = input.bot.modelSelection?.model ?? "its own model";
  input.store.appendMessage(input.threadId, {
    role: "bot",
    kind: "activity",
    tool: {
      name: `notice: This conversation's model (${own.model || "auto"}) is not on ${deviceName}, which ${input.bot.name} runs on. It uses ${mine} there now.`,
      ok: true
    }
  });
  machineLog("modelFollow", { device: input.host.deviceId, bot: input.bot.id });
  return true;
}
